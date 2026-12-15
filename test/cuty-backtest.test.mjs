import assert from 'node:assert/strict';
import { test } from 'node:test';
import { config } from '../autonomous.mjs';
import { STEP } from '../engine.mjs';
import { BAR_COUNT, SYMBOL, WARMUP_BARS, loadBars, newBacktest, runBacktest } from '../cuty-backtest.mjs';

const start=Date.UTC(2026,11,12);
const end=start+BAR_COUNT*STEP;
const decision={action:'HOLD',symbol:SYMBOL,side:0,margin:0,leverage:0,stop:0,take:0,
  fraction:0,reason:'test',invalidation:'',lesson:'',reviewMinutes:10,watchPrice:0};
const response=overrides=>({decision:{...decision,...overrides},usage:{input:2,output:1}});

function series(start,count,step=STEP){
  return Array.from({length:count},(_,i)=>({t:start+i*step,o:100,h:101,l:99,c:100,v:10,q:1000,tb:5}));
}

function freshRun(){
  const higher={[SYMBOL]:{}};
  for(const [key,step] of [['h1',3600000],['h4',14400000]]){
    higher[SYMBOL][key]=series(start-300*step,300+(end-start)/step,step);
  }
  return newBacktest(series(start,BAR_COUNT),'mock',higher,series(start-WARMUP_BARS*STEP,WARMUP_BARS));
}

test('Cu Tý starts fully warmed up, sees only closed BTC candles and resumes the saved portfolio',async()=>{
  const run=freshRun();
  const firstReview=start;
  const secondReview=firstReview+2*STEP;
  let saved;
  const deps={cfg:config({}),jev:{},save:s=>{saved=structuredClone(s);},review:async()=>({approved:true})};
  await assert.rejects(runBacktest(run,{...deps,ask:async context=>{
    if(context.at===secondReview)throw new Error('API unavailable');
    assert.equal(context.at,firstReview);
    assert.equal(context.market[SYMBOL].frames.m5.bar,context.at-STEP);
    const market=context.market[SYMBOL];
    assert.equal(market.volume24h,288000);
    assert.equal(market.change24h,0);
    for(const frame of Object.values(market.frames)){
      assert.equal(frame.ema200,100);
      assert.ok(frame.bar<context.at);
    }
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
  assert.equal(saved.decisions.length,BAR_COUNT/2);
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
  const run=freshRun();
  const controller=new AbortController();
  const deps={cfg:config({}),jev:{},save:()=>{}};
  const first=start;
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
  assert.equal(run.next,2);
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

test('a wick wakes the AI once, a rejected trade stays independent and protection runs during sleep',async()=>{
  const run=freshRun();
  const setup={operation:'upsert',symbol:SYMBOL,side:1,low:101,high:102,watchPrice:102,
    expiresMinutes:120,thesis:'Tăng',trigger:'Đóng trên 102',invalidation:'Gãy 95',strategy:'Breakout',
    triggered:false,evidence:'Đang tăng'};
  const open={action:'OPEN',side:1,margin:50,leverage:3,stop:95,take:110,reviewMinutes:60};
  const times=[];
  run.bars[1].h=103;
  run.bars[4].h=111;
  run.bars[16].l=94;
  await runBacktest(run,{cfg:config({}),jev:{},save:()=>{},
    review:async ctx=>ctx.at===start+2*STEP?{choice:'REJECT',confidence:.3,approved:false}:{choice:'APPROVE',confidence:.91,approved:true},
    ask:async ctx=>{
      const i=(ctx.at-start)/STEP;
      times.push(i);
      assert.equal(JSON.stringify(ctx).includes('shadow'),false);
      if(i===0){
        assert.equal(ctx.market[SYMBOL].frames.m5.priorHigh,101);
        return response({reviewMinutes:60,scenarios:[setup],strategy:'Breakout',holdReason:'Chờ xác nhận',sizingReason:''});
      }
      if(i===2){
        assert.match(ctx.wakeReason,/102/);
        assert.equal(ctx.memory.scenarios.length,1);
        assert.equal(ctx.market[SYMBOL].frames.m5.recent.at(-1)[2],103);
        return response(open);
      }
      if(i===14){
        assert.equal(ctx.portfolio.cash,1000);
        assert.deepEqual(ctx.portfolio.history,[]);
        assert.equal(ctx.memory.scenarios[0].status,'triggered');
        return response(open);
      }
      if(i===26){
        assert.equal(ctx.memory.scenarios.length,0);
        assert.equal(ctx.portfolio.history[0].type,'stop');
        return response({reviewMinutes:5});
      }
      return response({reviewMinutes:60});
    }});
  assert.deepEqual(times.slice(0,6),[0,2,14,26,27,39]);
  assert.equal(run.decisions[1].shadow.type,'take');
  assert.equal(run.events.length,2);
  assert.equal(run.events[1].type,'stop');
  assert.equal(run.events[1].t,start+17*STEP-1);
  assert.equal(run.usage.jev,2);
  assert.equal(run.equity.length,BAR_COUNT+1);
  assert.equal(run.simulatedAt,end);
});

test('stopping during Jev review and resuming preserves watch, scenario and the exact pending bar',async()=>{
  const run=freshRun(),controller=new AbortController();
  const open={action:'OPEN',side:-1,margin:30,leverage:3,stop:105,take:90};
  const ask=async ctx=>{
    if(ctx.at===start)return response({reviewMinutes:60,watchPrice:99,holdReason:'Chờ xác nhận',strategy:'Trend',sizingReason:'',
      scenarios:[{operation:'upsert',symbol:SYMBOL,side:-1,low:98,high:99,watchPrice:99,expiresMinutes:60,
        thesis:'Giảm',trigger:'Chạm 99',invalidation:'Tăng',strategy:'Trend',triggered:false,evidence:'Nến giảm'}]});
    if(ctx.at===start+STEP)return response(open);
    return response({reviewMinutes:60});
  };
  let saved;
  await assert.rejects(runBacktest(run,{cfg:config({}),jev:{},ask,signal:controller.signal,
    save:r=>{saved=JSON.parse(JSON.stringify(r));},review:async()=>{controller.abort();return {approved:true};}}),{name:'AbortError'});
  assert.equal(saved.next,1);
  assert.equal(saved.memory.scenarios.length,1);
  assert.equal(saved.memory.watch.price,99);
  assert.equal(saved.decisions.length,1);
  assert.equal(saved.events.length,0);
  await runBacktest(saved,{cfg:config({}),jev:{},ask,save:()=>{},review:async()=>({approved:true})});
  assert.equal(saved.events.filter(e=>e.type==='open').length,1);
  assert.equal(saved.decisions[1].at,start+STEP);
  assert.equal(saved.decisions[1].scenarioEvents.at(-1).type,'opened');
  assert.equal(saved.equity.length,BAR_COUNT+1);
});

test('missing H4 history blocks a new run before an OpenAI call',async()=>{
  const run=freshRun();
  run.higher[SYMBOL].h4=[];
  await assert.rejects(runBacktest(run,{cfg:config({}),save:()=>{},ask:()=>assert.fail()}),/Thiếu lịch sử/);
  assert.equal(run.usage.openai,0);
});
