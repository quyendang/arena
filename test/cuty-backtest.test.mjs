import assert from 'node:assert/strict';
import { test } from 'node:test';
import { config } from '../autonomous.mjs';
import { STEP } from '../engine.mjs';
import { BAR_COUNT, REVIEW_COUNT, SYMBOL, WARMUP_BARS, loadBars, newBacktest, runBacktest } from '../cuty-backtest.mjs';

const start=Date.UTC(2026,11,12);
const end=start+BAR_COUNT*STEP;
const decision={action:'HOLD',symbol:SYMBOL,side:0,margin:0,leverage:0,stop:0,take:0,
  fraction:0,reason:'test',invalidation:'',lesson:'',reviewMinutes:60,watchPrice:0};
const response=overrides=>({decision:{...decision,...overrides},usage:{input:2,output:1}});

test('Cu Tý advances two closed BTC candles at a time and resumes the saved portfolio',async()=>{
  const bars=Array.from({length:BAR_COUNT},(_,i)=>({t:start+i*STEP,o:100,h:101,l:99,c:100,v:10,q:1000,tb:5}));
  const run=newBacktest(bars,'mock');
  const firstReview=start+WARMUP_BARS*STEP;
  const secondReview=firstReview+2*STEP;
  let saved;
  const deps={cfg:config({}),jev:{},save:s=>{saved=structuredClone(s);},review:async()=>({approved:true})};
  await assert.rejects(runBacktest(run,{...deps,ask:async context=>{
    if(context.at===secondReview)throw new Error('API unavailable');
    assert.equal(context.at,firstReview);
    assert.equal(context.market[SYMBOL].frames.m5.bar,context.at-STEP);
    if(!context.inspection)return response({action:'INSPECT'});
    assert.ok(context.inspection.candles.every(b=>b.t+STEP<=context.at));
    return response({action:'OPEN',side:1,margin:50,leverage:3,stop:95,take:110});
  }}),/API unavailable/);

  assert.equal(saved.decisions.length,1);
  assert.equal(saved.account.positions[SYMBOL].side,1);
  assert.equal(saved.events[0].t,firstReview);
  await runBacktest(saved,{...deps,save:()=>{},ask:async context=>{
    assert.deepEqual(Object.keys(context.market),[SYMBOL]);
    assert.equal(context.market[SYMBOL].frames.m5.bar,context.at-STEP);
    if(context.at===secondReview)assert.equal(context.portfolio.positions[SYMBOL].side,1);
    return response();
  }});
  assert.equal(saved.decisions.length,REVIEW_COUNT);
  assert.equal(saved.decisions.at(-1).at,end-2*STEP);
  assert.ok(saved.decisions.every((d,i)=>d.at===firstReview+i*2*STEP));
  assert.equal(saved.events.at(-1).type,'backtest_end');
  assert.equal(saved.result.positions,0);
  assert.equal(saved.usage.jev,1);
});

test('BTC candle loader rejects a hole in the requested 3-day window',async()=>{
  const rows=Array.from({length:BAR_COUNT},(_,i)=>{
    const t=start+i*STEP;
    return [t,100,101,99,100,10,t+STEP-1,1000,10,5];
  });
  const fetchBars=async url=>{
    assert.equal(url.searchParams.get('symbol'),SYMBOL);
    assert.equal(url.searchParams.get('interval'),'5m');
    assert.equal(+url.searchParams.get('endTime'),end-1);
    return Response.json(rows);
  };
  assert.equal((await loadBars(end,fetchBars)).length,BAR_COUNT);
  rows[40]=rows[41];
  await assert.rejects(loadBars(end,fetchBars),/Nến BTC thiếu hoặc không hợp lệ/);
});

test('the public backtest log paginates saved reviews and rejects unauthorized starts',async()=>{
  const {mkdirSync,mkdtempSync,rmSync,writeFileSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const dir=mkdtempSync(join(tmpdir(),'cuty-backtest-'));
  process.env.RAILWAY_VOLUME_MOUNT_PATH='';
  process.env.ARENA_DATA_DIR=dir;
  try{
    const {createBacktestApi}=await import('../cuty-backtest-api.mjs');
    mkdirSync(join(dir,'cuty-backtests'));
    const decisions=Array.from({length:21},(_,i)=>({at:start+i*2*STEP,decision,status:'hold'}));
    writeFileSync(join(dir,'cuty-backtests',`btc-3d-${end}.json`),JSON.stringify({result:{roi:0},decisions}));
    const handle=createBacktestApi({token:'test',cfg:{},jev:{}});
    const url='http://localhost/api/cuty/backtest';
    const result=await handle(new Request(url),new URLSearchParams('page=2')).json();
    assert.equal(result.status,'completed');
    assert.equal(result.start,start);
    assert.equal(result.count,21);
    assert.equal(result.pages,2);
    assert.deepEqual(result.reviews,[decisions[0]]);
    assert.equal(handle(new Request(url,{method:'POST'}),new URLSearchParams()).status,401);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('stopping an in-flight review leaves the last checkpoint ready to resume',async()=>{
  const bars=Array.from({length:BAR_COUNT},(_,i)=>({t:start+i*STEP,o:100,h:101,l:99,c:100,v:10,q:1000,tb:5}));
  const run=newBacktest(bars,'mock');
  const controller=new AbortController();
  const deps={cfg:config({}),jev:{},save:()=>{}};
  const first=start+WARMUP_BARS*STEP;
  let pending;
  const inFlight=new Promise(resolve=>{pending=resolve;});
  const task=runBacktest(run,{...deps,signal:controller.signal,ask:async(context,cfg,fetchImpl,signal)=>{
    if(context.at===first)return response();
    return new Promise((resolve,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
      pending(context.at);
    });
  }});
  const interrupted=await inFlight;
  controller.abort();
  await assert.rejects(task,{name:'AbortError'});
  assert.equal(run.decisions.length,1);
  assert.equal(run.next,WARMUP_BARS+2);
  assert.equal(run.events.length,0);
  assert.equal(run.usage.openai,2);
  const restart=new AbortController();
  await assert.rejects(runBacktest(run,{...deps,signal:restart.signal,ask:async context=>{
    assert.equal(context.at,interrupted);
    restart.abort();
    return response({action:'OPEN'});
  }}),{name:'AbortError'});
  assert.equal(run.decisions.length,1);
});
