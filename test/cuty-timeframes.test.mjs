import assert from 'node:assert/strict';
import { test } from 'node:test';
import { marketContext } from '../autonomous.mjs';
import { STEP } from '../engine.mjs';
import { createHigherFrameCache, HIGHER_TIMEFRAMES, HIGHER_WINDOW } from '../cuty-timeframes.mjs';

const now=Date.UTC(2026,11,15,20);
const bars=(end,step,count,value=100)=>Array.from({length:count},(_,i)=>({
  t:end-(count-i)*step,o:value,h:value+1,l:value-1,c:value,v:10,tb:5,
}));

test('the higher-timeframe cache loads a full window once and then only newly closed candles',async()=>{
  const requests=[];
  const load=createHigherFrameCache(async(symbol,interval,{limit,endTime})=>{
    requests.push([symbol,interval,limit,endTime]);
    const {step}=Object.values(HIGHER_TIMEFRAMES).find(x=>x.interval===interval);
    return bars(endTime+1,step,limit);
  });
  const first=await load(['BTCUSDT'],now);
  assert.equal(first.BTCUSDT.h1.length,HIGHER_WINDOW);
  assert.equal(first.BTCUSDT.h4.length,HIGHER_WINDOW);
  await load(['BTCUSDT'],now+5*STEP);
  assert.deepEqual(requests.map(([,tf,n])=>[tf,n]),[['1h',300],['4h',300]]);
  const hourLater=await load(['BTCUSDT'],now+3600000);
  assert.deepEqual(requests.at(-1),['BTCUSDT','1h',1,now+3600000-1]);
  assert.equal(hourLater.BTCUSDT.h1.length,HIGHER_WINDOW);
  assert.equal(hourLater.BTCUSDT.h1.at(-1).t,now);
  assert.equal(hourLater.BTCUSDT.h4.at(-1).t,now-14400000);
});

test('market context exposes full H1/H4 indicators and excludes bars not yet closed',()=>{
  const market=marketContext(
    {BTCUSDT:bars(now,STEP,66)}, {BTCUSDT:100},{},now,
    {BTCUSDT:Object.fromEntries(Object.entries(HIGHER_TIMEFRAMES).map(([key,{step}])=>[key,[
      ...bars(now,step,300),...bars(now+2*step,step,2,999),
    ]]))},
  ).BTCUSDT;
  for(const [key,{step}] of Object.entries(HIGHER_TIMEFRAMES)){
    const frame=market.frames[key];
    assert.equal(frame.count,300);
    assert.equal(frame.bar,now-step);
    assert.equal(frame.close,100);
    assert.equal(frame.ema200,100);
  }
});
