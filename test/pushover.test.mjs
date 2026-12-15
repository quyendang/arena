import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUTONOMOUS_BOT, account, protective } from '../engine.mjs';
import { config, execute } from '../autonomous.mjs';
import { createPushover } from '../pushover.mjs';

const env={PUSHOVER_APP_TOKEN:'fake-app-token',PUSHOVER_USER_KEY:'fake-user-key'};

test('Cu Tý fills send opening and protective exit notifications',async()=>{
  const requests=[];
  const pushover=createPushover(env,async(url,request)=>{
    requests.push({url,method:request.method,body:Object.fromEntries(request.body)});
    return new Response('{"status":1}');
  });
  const a=account(AUTONOMOUS_BOT);
  const decision={action:'OPEN',symbol:'BTCUSDT',side:1,margin:50,leverage:3,
    stop:95,take:110,fraction:0,reason:'test',invalidation:'',lesson:'',reviewMinutes:10,watchPrice:0};
  const result=execute(a,decision,{marks:{BTCUSDT:100},symbols:['BTCUSDT'],now:1000,cfg:config({}),approved:true});
  const opening=result.events[0];
  const exit=protective(a,a.positions.BTCUSDT,{o:94,h:94,l:94},2000);
  const queue=[pushover.notice(opening),pushover.notice(exit),pushover.notice({...opening,side:-1})];
  assert.equal(pushover.notice({...opening,id:'ranger'}),null);
  assert.equal(pushover.notice({...opening,type:'ai_modify'}),null);
  assert.equal(createPushover({PUSHOVER_APP_TOKEN:env.PUSHOVER_APP_TOKEN}).notice(opening),null);
  assert.match(pushover.notice({...exit,type:'ai_reduce'}).message,/Đóng một phần/);
  for(let i=0;i<3;i++)await pushover.flush(queue,()=>{});
  assert.equal(queue.length,0);
  assert.deepEqual(requests.map(r=>[r.url,r.method,r.body.token,r.body.user]),Array(3).fill([
    'https://api.pushover.net/1/messages.json','POST',env.PUSHOVER_APP_TOKEN,env.PUSHOVER_USER_KEY,
  ]));
  assert.match(requests[0].body.title,/Cu Tý 1993 · BTCUSDT Long/);
  assert.match(requests[0].body.message,/Mở vị thế.*Ký quỹ 50 USDT · 3×/s);
  assert.match(requests[1].body.message,/Dừng lỗ.*PnL sau phí -/s);
  assert.deepEqual(requests.map(r=>r.body.sound),['pnl','pnl','cash']);
});

test('A temporary Pushover failure keeps the message queued for retry',async()=>{
  let calls=0,changes=0;
  const pushover=createPushover(env,async()=>++calls===1?new Response('',{status:503}):new Response('{"status":1}'));
  const queue=[pushover.notice({id:AUTONOMOUS_BOT.id,type:'ai_close',symbol:'BTCUSDT',side:-1,price:100,pnl:5,t:1000})];
  await pushover.flush(queue,()=>changes++);
  assert.equal(queue[0].attempts,1);
  assert.ok(queue[0].nextAt>Date.now());
  await pushover.flush(queue,()=>changes++);
  assert.equal(calls,1);
  queue[0].nextAt=0;
  await pushover.flush(queue,()=>changes++);
  assert.equal(changes,2);
  assert.equal(queue.length,0);
});
