import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { Server } from 'node:http';
import { join } from 'node:path';
import { setImmediate as flush } from 'node:timers/promises';
import { account, AUTONOMOUS_BOT, open, STEP } from '../../engine.mjs';
import { dayKey } from '../../jev.mjs';

// The fixture is also discoverable by a bare `node --test`. Only run in
// the isolated child that owns a temporary data directory and test credentials.
if(process.env.CUTY_LIVE_FIXTURE==='1')await exerciseServer();

async function exerciseServer(){
  const start=Date.UTC(2026,11,15,16,40,5); // 23:40 in Vietnam
  const file=join(process.env.ARENA_DATA_DIR,'arena-v2.json');
  const symbols=['BTCUSDT','ETHUSDT'],bot=account(AUTONOMOUS_BOT);
  const oldTrade={symbol:'ETHUSDT',pnl:7,t:start-2*STEP};
  bot.history.push(oldTrade);
  bot.cash+=7;
  open(bot,{targetMargin:25,leverage:2,stop:0.05,take:0.1},'ETHUSDT',1,100,start-STEP,{ETHUSDT:100});
  writeFileSync(file,JSON.stringify({
    number:9,start:start-3*STEP,end:start+86400000,symbols,accounts:[bot],events:[],archive:[],
    processed:{},lastMarks:{},curves:{[bot.id]:[[start-3*STEP,1000]]},
    cuTy:{day:dayKey(start),used:1,jevCalls:0,lessons:['Bài học cũ'],log:[],nextAt:start,watch:null,usage:{input:12,output:4}},
  }));

  const setup={operation:'upsert',symbol:'BTCUSDT',side:1,strategy:'Breakout',thesis:'Đang tăng',
    low:100,high:102,trigger:'Vượt 101',invalidation:'Dưới 95',expiresMinutes:60,watchPrice:101,
    triggered:false,evidence:'Áp lực mua tăng'};
  const hold={action:'HOLD',symbol:setup.symbol,side:0,margin:0,leverage:0,stop:0,take:0,
    fraction:0,reason:'Theo dõi BTC',invalidation:'Dưới 95',lesson:'',reviewMinutes:45,watchPrice:0,
    strategy:setup.strategy,holdReason:'Chờ xác nhận',sizingReason:'',scenarios:[setup]};
  const proposal={...hold,action:'OPEN',side:1,margin:50,leverage:3,stop:95,take:110,reason:'Đã xác nhận',
    reviewMinutes:5,holdReason:'',sizingReason:'Rủi ro dưới 10 USDT',scenarios:[]};

  let now=start,btc=100,cycle,server;
  const calls=[],verdicts=[];
  const request=globalThis.fetch;
  Date.now=()=>now;
  globalThis.fetch=async(resource,init)=>{
    const {hostname,pathname,searchParams:q}=new URL(resource);
    if(hostname==='model.invalid'){
      calls.push(JSON.parse(JSON.parse(init.body).messages[1].content));
      const content=JSON.stringify(calls.length===1?hold:proposal);
      return Response.json({choices:[{finish_reason:'stop',message:{content}}],usage:{prompt_tokens:10,completion_tokens:5}});
    }
    if(hostname==='critic.invalid'){
      verdicts.push(JSON.parse(init.body).state.proposal.action);
      const p=verdicts.length===1?0.79:0.8;
      return Response.json({answers:{review:{type:'choice',choice:'APPROVE',probabilities:{APPROVE:p,REJECT:1-p}}}});
    }
    assert.equal(hostname,'market.invalid');
    if(pathname==='/fapi/v1/premiumIndex'){
      return Response.json(symbols.map(symbol=>({symbol,time:now,markPrice:symbol==='BTCUSDT'?btc:100})));
    }
    if(pathname==='/fapi/v1/ticker/24hr'){
      return Response.json(symbols.map(symbol=>({symbol,priceChangePercent:0,quoteVolume:1000,lastPrice:100})));
    }
    assert.equal(pathname,'/fapi/v1/klines');
    const step={'5m':STEP,'1h':12*STEP,'4h':48*STEP}[q.get('interval')],count=Number(q.get('limit'));
    const end=q.has('endTime')?Number(q.get('endTime'))+1:Math.floor(now/step)*step;
    return Response.json(Array.from({length:count},(_,i)=>{
      const t=end-(count-i)*step;
      return [t,100,100.1,99.9,100,10,t+step-1,1000,10,5];
    }));
  };

  // Capture the scheduled callback so each market update is deterministic. Bind
  // the real Node HTTP handler to a private, automatically assigned port.
  const listen=Server.prototype.listen,interval=globalThis.setInterval;
  Server.prototype.listen=function(){server=this;return listen.call(this,0,'127.0.0.1');};
  globalThis.setInterval=fn=>{cycle=fn;};
  await import('../../server.mjs');
  Server.prototype.listen=listen;
  globalThis.setInterval=interval;
  async function snapshot(offset,price=100){
    now=start+offset;
    btc=price;
    if(offset)await cycle();
    await flush(); // let asynchronous model and critic responses finish
    const res=await request('http://127.0.0.1:'+server.address().port+'/api/arena');
    assert.equal(res.status,200);
    const state=await res.json();
    assert.equal(state.online,true,state.error);
    return state.cuTy;
  }

  try{
    const first=await snapshot(0);
    assert.equal(first.version,3);
    assert.equal(first.status,'hold',first.log[0]?.reason);
    assert.equal(first.used,2);
    assert.equal(first.nextAt,start+45*60000);
    assert.equal(first.scenarios[0].watchPrice,101);
    assert.equal(first.lesson,'Bài học cũ');
    assert.deepEqual(calls[0].portfolio.history,[oldTrade]);
    assert.deepEqual(calls[0].portfolio.positions,bot.positions);
    assert.equal(calls[0].portfolio.cash,bot.cash);
    assert.equal(calls[0].market.BTCUSDT.frames.h4.count,300);
    assert.equal(calls[0].budget.remainingCalls,2);

    // The crossing happens while the last closed M5 is too old to review.
    await snapshot(STEP/2,102);
    assert.equal(calls.length,1);
    const touched=await snapshot(STEP);
    assert.equal(touched.status,'budget_exhausted');
    assert.equal(touched.log[0].status,'rejected');
    assert.equal(touched.log[0].critic.confidence,0.79);
    assert.match(touched.log[0].wake,/BTCUSDT 101/);
    assert.equal(touched.scenarios[0].watchPrice,0);
    assert.equal(touched.scenarios[0].status,'triggered');
    assert.equal(calls[1].memory.scenarios[0].id,first.scenarios[0].id);
    assert.equal(calls[1].market.BTCUSDT.mark,100);
    assert.equal(calls[1].budget.remainingCalls,1);
    await snapshot(2*STEP);
    assert.equal(calls.length,2);

    const reset=await snapshot(4*STEP);
    assert.equal(reset.used,1);
    assert.equal(reset.status,'executed');
    assert.equal(reset.scenarios.length,0);
    assert.equal(calls[2].budget.remainingCalls,3);
    assert.deepEqual(verdicts,['OPEN','OPEN']);
    const saved=JSON.parse(readFileSync(file));
    const portfolio=saved.accounts.find(a=>a.id===bot.id);
    assert.deepEqual(portfolio.positions.ETHUSDT,bot.positions.ETHUSDT);
    assert.equal(portfolio.positions.BTCUSDT.t,start+4*STEP);
    assert.deepEqual(portfolio.history,[oldTrade]);
    assert.equal(saved.number,9);
    assert.equal(saved.cuTy.usage.input,42);
  }finally{server.close();}
}
