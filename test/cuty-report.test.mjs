import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTONOMOUS_BOT, STEP, account, closingFill } from '../engine.mjs';
import { config } from '../autonomous.mjs';
import { advanceShadows, beginShadow, summarize } from '../cuty-report.mjs';

const symbol='BTCUSDT';
const decision={action:'OPEN',symbol,side:1,margin:50,leverage:3,stop:95,take:110,fraction:0,
  reason:'test',invalidation:'',lesson:'',reviewMinutes:10,watchPrice:0};
const veto={choice:'REJECT',approved:false,confidence:0.29};
const below={choice:'APPROVE',approved:false,confidence:0.79};
const approved={choice:'APPROVE',approved:true,confidence:0.8};
const error={choice:'ERROR',approved:false,confidence:null};
const fresh=()=>({account:account(AUTONOMOUS_BOT),decisions:[],events:[],end:STEP*3,tradeStart:0});
const candle=(t,changes={})=>({t,o:100,h:101,l:99,c:100,...changes});
function submit(run,critic,changes={}){
  const at=run.decisions.length*STEP;
  const entry={at,decision:{...decision,...changes},critic,status:'rejected'};
  beginShadow(run,entry,{symbols:[symbol],marks:{[symbol]:100},now:at,cfg:config({}),approved:critic.approved});
  run.decisions.push(entry);
}

test('vetoed proposals settle independently across a checkpoint without touching the primary account',()=>{
  let run=fresh();
  const before=structuredClone(run.account);
  submit(run,veto);
  advanceShadows(run,candle(0));
  run=JSON.parse(JSON.stringify(run));
  submit(run,below,{side:-1,stop:105,take:90});
  assert.equal(summarize(run).shadow.pending,2);
  const [long,short]=run.pendingShadows.map(s=>s.position);
  advanceShadows(run,candle(STEP,{h:111}));
  const [a,b]=run.decisions.map(d=>d.shadow);
  assert.equal(a.type,'take');
  assert.equal(a.pnl,closingFill(long,110).pnl);
  assert.equal(b.type,'stop');
  assert.equal(b.pnl,closingFill(short,105).pnl);
  assert.deepEqual(summarize(run).shadow,{total:2,wins:1,losses:1,flat:0,pending:0,pnl:a.pnl+b.pnl});
  assert.deepEqual(run.account,before);
  assert.deepEqual(run.events,[]);
  assert.deepEqual(run.pendingShadows,[]);
});

test('shadows respect the fill candle, gaps, liquidation, and end-of-window fees',()=>{
  for(const [bar,type] of [[candle(0,{h:111,l:94}),'stop'],[candle(STEP,{o:92,l:90}),'stop'],
    [candle(STEP,{o:50,l:45}),'liquidation'],[candle(2*STEP),'backtest_end']]){
    const run=fresh();
    submit(run,veto);
    for(let t=0;t<bar.t;t+=STEP)advanceShadows(run,candle(t));
    assert.deepEqual(run.decisions[0].shadow,{pending:true});
    advanceShadows(run,bar);
    const shadow=run.decisions[0].shadow;
    assert.equal(shadow.type,type);
    assert.equal(shadow.t,bar.t+STEP-1);
    assert.ok(shadow.pnl<0);
  }
});

test('errors, approvals, invalid protection, sizing and risk failures never create shadows',()=>{
  const run=fresh();
  for(const critic of [error,approved,{...below,confidence:0.8},{...veto,confidence:null}])submit(run,critic);
  for(const changes of [{action:'ADD'},{margin:101},{stop:101},{stop:80},{take:85},{leverage:11}]){
    submit(run,veto,changes);
  }
  assert.equal(summarize(run).shadow.total,0);
  assert.deepEqual(run.account,account(AUTONOMOUS_BOT));
});

test('V3 report separates OPEN reviews, Jev verdicts and full positions from individual fills',()=>{
  const run=fresh();
  run.simulatedAt=86400000/2;
  for(const c of [veto,below,approved,error])submit(run,c);
  run.decisions[2].status='executed';
  run.decisions.push({decision:{action:'ADD'},critic:approved,status:'executed'},
    {decision:{action:'HOLD',holdReason:'Chờ xác nhận',strategy:'Pullback'},
      scenarioEvents:[{type:'created'},{type:'updated'},{type:'triggered'},{type:'cancelled'}]});
  run.finalScenarioEvents=[{type:'expired'}];
  run.events=[{type:'open',symbol},{type:'ai_reduce',symbol,pnl:4},{type:'ai_close',symbol,pnl:-3},
    {type:'open',symbol},{type:'stop',symbol,pnl:-7},{type:'open',symbol},{type:'ai_reduce',symbol,pnl:20}];
  const stats=summarize(run);
  assert.equal(stats.reviews,6);
  assert.equal(stats.holds,1);
  assert.deepEqual(stats.holdReasons,{'Chờ xác nhận':1});
  assert.deepEqual(stats.strategies,{Pullback:1});
  assert.deepEqual(stats.scenarios,{created:1,triggered:1,cancelled:1,expired:1});
  assert.equal(stats.proposals,4);
  assert.equal(stats.opens,1);
  assert.equal(stats.proposalRate,400/6);
  assert.equal(stats.proposalsPerDay,8);
  for(const key of ['approvals','rejections','belowThreshold','errors'])assert.equal(stats[key],1);
  assert.equal(stats.closed,2);
  assert.equal(stats.winRate,50);
  assert.equal(stats.avgPnl,-3);
});

test('legacy comparison starts at first review, excluding indicator warm-up',()=>{
  const decisions=Array.from({length:399},(_,i)=>({at:(66+2*i)*STEP,decision:{action:'HOLD'}}));
  decisions[22]={...decisions[22],decision:{...decision,side:-1},status:'rejected',critic:veto};
  const stats=summarize({decisions,start:0,end:864*STEP});
  assert.equal(stats.holds,398);
  assert.equal(stats.short,1);
  assert.equal(stats.proposalsPerDay,86400000/(798*STEP));
  assert.equal(stats.shadow.total,0);
  assert.equal(stats.winRate,null);
  assert.equal(stats.avgPnl,null);
  assert.equal(summarize({decisions:[]}).proposalRate,null);
});
