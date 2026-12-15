import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { config } from '../autonomous.mjs';
import { BAR_COUNT, SYMBOL } from '../cuty-backtest.mjs';
import { STEP } from '../engine.mjs';

const cfg=config({OPENAI_API_KEY:'test-only'}),jev={key:'test-only',model:'mock'};
const hold={action:'HOLD',symbol:SYMBOL,side:0,margin:0,leverage:0,stop:0,take:0,fraction:0,
  reason:'Chờ tín hiệu',invalidation:'',lesson:'',reviewMinutes:60,watchPrice:0,
  strategy:'Pullback',sizingReason:'',holdReason:'Chờ xác nhận',scenarios:[]};
const candle=t=>({t,o:100,c:100,h:101,l:99,q:1000,v:10,tb:5});
function generateLegacy(end){
  const start=end-BAR_COUNT*STEP;
  const bars=Array.from({length:BAR_COUNT},(_,i)=>candle(start+i*STEP));
  const higher={[SYMBOL]:{}};
  for(const [key,step] of [['h1',3600000],['h4',14400000]]){
    const aligned=Math.floor(start/step)*step;
    higher[SYMBOL][key]=Array.from({length:300+Math.floor((end-aligned)/step)},(_,i)=>candle(aligned+(i-300)*step));
  }
  const decisions=Array.from({length:399},(_,i)=>({at:bars[66+2*i].t,decision:hold,status:'hold'}));
  decisions[0]={at:decisions[0].at,decision:{...hold,action:'OPEN',side:-1},status:'rejected',critic:{choice:'REJECT',approved:false,confidence:.29}};
  return {version:2,symbol:SYMBOL,start,end,bars,higher,decisions,result:{roi:0},events:[]};
}

test('V2 reference is pinned, replay loads only pre-roll, resumes V3 on disk and never replays the baseline',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'cuty-v3-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  process.env.RAILWAY_VOLUME_MOUNT_PATH='';
  process.env.ARENA_DATA_DIR=dir;
  const {createBacktestApi}=await import('../cuty-backtest-api.mjs');
  const {backtestDir,REFERENCE_END:end,runSavedBacktest,readBacktest}=await import('../cuty-backtest-store.mjs');
  const original=generateLegacy(end),raw=JSON.stringify(original);
  const file=join(backtestDir,'btc-3d-v2-'+end+'.json');
  mkdirSync(backtestDir);
  writeFileSync(file,raw);
  let fetches=0,asks=0;
  const fetchImpl=async url=>{
    assert.equal(++fetches,1);
    assert.equal(+url.searchParams.get('endTime'),original.start-1);
    return Response.json(Array.from({length:BAR_COUNT},(_,i)=>{
      const at=original.start+(i-BAR_COUNT)*STEP;
      return [at,100,101,99,100,10,at+STEP-1,1000,0,5];
    }));
  };
  let signalFirst;
  const started=new Promise(resolve=>{signalFirst=resolve;});
  const ask=async(ctx,cfg,fetch,signal)=>{
    if(++asks===1){
      assert.equal(ctx.at,original.decisions[0].at);
      assert.equal(ctx.memory.recent.length,0);
      assert.equal(ctx.market[SYMBOL].frames.m5.count,864);
      return {decision:hold,usage:{input:1,output:1}};
    }
    if(asks===2){
      signalFirst();
      return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
    }
    if(asks===3)assert.equal(ctx.at,original.decisions[0].at+3600000);
    return {decision:hold,usage:{input:1,output:1}};
  };
  let task;
  const handler=createBacktestApi({cfg,jev,token:'test',runJob:(end,options)=>
    (task=runSavedBacktest(end,{...options,fetchImpl,ask}))});
  function get(query='mode=reference'){
    return handler(new Request('http://localhost/'),new URLSearchParams(query)).json();
  }
  function post(query){
    return handler(new Request('http://localhost/',{method:'POST',headers:{authorization:'Bearer test'}}),new URLSearchParams(query));
  }
  const before=await get();
  assert.equal(before.status,'idle');
  assert.equal(before.reference.stats.reviews,399);
  assert.equal(before.reference.stats.holds,398);
  assert.equal(before.reference.stats.proposals,1);
  assert.equal((await get('mode=latest')).version,2);
  assert.equal(post('mode=reference&action=start').status,202);
  await started;
  const live=await get('mode=latest');
  assert.equal(live.mode,'reference');
  assert.equal(live.count,1);
  assert.equal(live.progress,100*3600000/(end-original.decisions[0].at));
  assert.equal(post('mode=latest&action=stop&end='+end).status,409);
  assert.equal(post('mode=reference&action=stop&end='+end).status,202);
  await assert.rejects(task,{name:'AbortError'});
  await setImmediate();
  assert.equal((await get()).status,'paused');
  assert.equal(post('mode=reference&action=resume&end=123').status,409);
  assert.equal(post('mode=reference&action=resume&end='+end).status,202);
  await task;
  await setImmediate();
  const report=await get();
  assert.equal(report.status,'completed');
  assert.equal(report.progress,100);
  assert.equal(report.stats.reviews,Math.ceil(798/12));
  assert.equal(report.usage.openai,report.stats.reviews+1);
  assert.equal(report.start,original.decisions[0].at);
  assert.equal(report.simulatedAt,end);
  assert.equal(post('mode=reference&action=start').status,200);
  assert.equal(readBacktest(end).version,2);
  assert.equal(readBacktest(end,'reference').version,3);
  assert.equal(readFileSync(file,'utf8'),raw);
  assert.equal(fetches,1);
  assert.equal(asks,report.usage.openai);
});
