import assert from 'node:assert/strict';
import {test} from 'node:test';
import {askAI,config,expireScenarios,memory,plan,reviewMemory,valid,wakeReason} from '../autonomous.mjs';
import {STEP} from '../engine.mjs';

const now=Date.UTC(2026,11,13),minute=60000;
const symbol='BTCUSDT',marks={[symbol]:100},market={[symbol]:{mark:100}};
const cfg=config({});
const scenario={
  operation:'upsert',symbol,side:1,strategy:'Breakout',thesis:'M15 tăng',low:101,high:103,
  trigger:'M15 đóng trên 102',invalidation:'M15 đóng dưới 98',expiresMinutes:180,
  watchPrice:102,triggered:false,evidence:'Khối lượng tăng',
};
const decision={
  action:'HOLD',symbol,side:0,margin:0,leverage:0,stop:0,take:0,fraction:0,reason:'Chờ nến M15',
  invalidation:'M15 đóng dưới 98',lesson:'',reviewMinutes:60,watchPrice:0,
  strategy:'Breakout',holdReason:'Chờ xác nhận',sizingReason:'',scenarios:[scenario],
};
const record=(m,d,t,status='hold',bars={})=>plan(m,d,marks,t,{status,observations:bars});
const types=events=>events.map(e=>e.type);

test('legacy memory keeps lessons, previous reviews and budget while adding independent scenario memory',()=>{
  const legacy=memory(null,now);
  delete legacy.scenarios;
  legacy.used=4;
  legacy.lessons=['old'];
  legacy.log=Array.from({length:8},(_,i)=>({at:now-i*STEP,status:'hold',decision,events:['audit']}));
  const m=memory(legacy,now);
  assert.equal(m.used,4);
  assert.deepEqual(m.scenarios,[]);
  for(let i=0;i<22;i++)record(m,{...decision,lesson:'lesson'+i},now+i*STEP);
  const ctx=reviewMemory(m,now+22*STEP);
  assert.equal(ctx.recent.length,6);
  assert.equal(ctx.recent[0].decision.reason,decision.reason);
  assert.ok(!('scenarios' in ctx.recent[0].decision));
  assert.ok(!('events' in ctx.recent[0]));
  assert.equal(ctx.lessons.length,20);
  assert.equal(ctx.lessons[0],'lesson21');
  assert.equal(ctx.scenarios.length,1);
  assert.equal(ctx.scenarios[0].createdAt,now);
});

test('AI may schedule 5..60 minutes regardless of account state. Invalid schedules default to ten minutes',()=>{
  for(const [requested,effective] of [[5,5],[60,60],[23,23],[0,10],[61,10],[undefined,10],[7.2,10]]){
    const m=memory(null,now);
    plan(m,{...decision,scenarios:[],reviewMinutes:requested},marks,now);
    assert.equal(m.nextAt,now+effective*minute);
    assert.equal(wakeReason(m,marks,m.nextAt-1),'');
    assert.equal(wakeReason(m,marks,m.nextAt),'scheduled');
  }
});

test('one-shot watch sees a closed wick without falsely confirming a scenario or reopening a consumed level',()=>{
  const m=memory(null,now);
  const watch={...decision,watchPrice:102};
  const bar={o:100,h:103,l:100,c:100,t:now};
  const closed={[symbol]:bar};
  assert.deepEqual(types(record(m,watch,now)),['created']);
  assert.equal(wakeReason(m,marks,now+STEP-1,closed),'');
  assert.equal(wakeReason(m,marks,now+STEP,{[symbol]:{...bar,t:now-STEP}}),'');
  assert.match(wakeReason(m,marks,now+STEP,closed),/BTCUSDT 102/);
  assert.deepEqual(types(record(m,watch,now+STEP,'hold',closed)),['updated']);
  assert.equal(m.watch,null);
  assert.equal(m.scenarios[0].watchPrice,0);
  assert.equal(m.scenarios[0].status,'watching');
  assert.equal(wakeReason(m,{[symbol]:104},now+2*STEP),'');
  assert.equal(wakeReason(JSON.parse(JSON.stringify(m)),marks,now+2*STEP,closed),'');
});

test('live mark and downside scenario alert wake before schedule even if no candle data supplied',()=>{
  const m=memory(null,now);
  record(m,{...decision,scenarios:[{...scenario,side:-1,watchPrice:98}],watchPrice:103},now);
  assert.match(wakeReason(m,{[symbol]:97},now+STEP),/BTCUSDT 98/);
  assert.match(wakeReason(m,{[symbol]:103},now+STEP),/BTCUSDT 103/);
  assert.equal(wakeReason(m,{[symbol]:100},now+STEP),'');
});

test('live sampled extrema retain brief touches and ignore pre-arm or future observations',()=>{
  const m=memory(null,now);
  const d={...decision,watchPrice:97};
  record(m,d,now);
  const extrema=observedAt=>({[symbol]:{l:96,h:103,observedAt}});
  assert.equal(wakeReason(m,marks,now+STEP,extrema(now-1)),'');
  assert.equal(wakeReason(m,marks,now+STEP,extrema(now+STEP+1)),'');
  const window=extrema(now+minute);
  assert.match(wakeReason(m,marks,now+STEP,window),/BTCUSDT 97.*BTCUSDT 102/);
  record(m,d,now+STEP,'hold',window);
  assert.equal(wakeReason(m,marks,now+2*STEP,window),'');
  assert.equal(m.watch,null);
  assert.equal(m.scenarios[0].watchPrice,0);
});

test('tracks both sides, survives serialization, counts trigger once and retires only a filled scenario',()=>{
  let m=memory(null,now);
  const events=record(m,{...decision,scenarios:[scenario,{...scenario,side:-1}]},now);
  assert.deepEqual(types(events),['created','created']);
  assert.notEqual(events[0].id,events[1].id);
  m=JSON.parse(JSON.stringify(m));
  const confirmed={...decision,scenarios:[{...scenario,triggered:true,evidence:'M15 đã đóng trên 102'}]};
  assert.deepEqual(types(record(m,confirmed,now+STEP)),['updated','triggered']);
  assert.equal(m.scenarios[0].id,events[0].id);
  assert.equal(m.scenarios[0].triggeredAt,now+STEP);
  assert.equal(m.scenarios[0].status,'triggered');
  const open={...decision,action:'OPEN',side:1,scenarios:[]};
  assert.deepEqual(types(record(m,open,now+2*STEP,'rejected')),[]);
  assert.equal(m.scenarios.length,2);
  assert.equal(m.nextAt,now+2*STEP+60*minute);
  assert.deepEqual(types(record(m,open,now+3*STEP,'executed')),['opened']);
  assert.equal(m.scenarios.length,1);
  assert.equal(m.scenarios[0].side,-1);
});

test('a matching proposal itself confirms the setup, but a veto keeps it in memory',()=>{
  const m=memory(null,now);
  record(m,decision,now);
  assert.deepEqual(types(record(m,{...decision,action:'OPEN',side:1,scenarios:[]},now+STEP,'rejected')),['triggered']);
  assert.equal(m.scenarios[0].status,'triggered');
});

test('replacement changes ID, expiry hides the old thesis and logs an event once',()=>{
  const m=memory(null,now);
  const first=record(m,decision,now)[0];
  const replacement={...decision,scenarios:[{...scenario,operation:'cancel'},{...scenario,expiresMinutes:5}]};
  assert.equal(valid(replacement),true);
  const replaced=record(m,replacement,now+STEP);
  assert.deepEqual(types(replaced),['cancelled','created']);
  assert.notEqual(first.id,replaced[1].id);
  const expired=now+2*STEP;
  assert.equal(reviewMemory(m,expired).scenarios.length,0);
  assert.equal(wakeReason(m,{[symbol]:110},expired),'');
  assert.equal(memory(m,expired).scenarios.length,1);
  assert.deepEqual(types(expireScenarios(m,expired)),['expired']);
  assert.deepEqual(expireScenarios(m,expired),[]);
});

test('strict schema and memory updates validated in both proxy protocols',async()=>{
  for(const protocol of ['chat','responses']){
    const response=async(url,req)=>{
      const body=JSON.parse(req.body);
      const schema=protocol==='chat'?body.response_format.json_schema.schema:body.text.format.schema;
      const item=schema.properties.scenarios.items;
      assert.equal(item.additionalProperties,false);
      assert.deepEqual(item.required,Object.keys(item.properties));
      assert.ok(schema.required.includes('sizingReason'));
      const text=JSON.stringify({...decision,reviewMinutes:180});
      return Response.json(protocol==='chat'?{choices:[{finish_reason:'stop',message:{content:text}}]}:
        {status:'completed',output:[{content:[{type:'output_text',text}]}]});
    };
    const result=await askAI({market},{...cfg,protocol},response);
    assert.deepEqual(result.decision,{...decision,reviewMinutes:10});
  }
});

test('legacy replay is accepted locally while missing or invalid model fields are rejected',async()=>{
  const {holdReason,scenarios,sizingReason,strategy,...legacy}=decision;
  assert.equal(valid(legacy),true);
  const invalid=[
    legacy,{...decision,holdReason:''},{...decision,action:'OPEN',sizingReason:''},
    {...decision,symbol:'ETHUSDT'},{...decision,symbol:'',watchPrice:10},
    {...decision,scenarios:[scenario,scenario]}, {...decision,scenarios:[...Array(5).fill(scenario)]},
    ...[{symbol:'ETHUSDT'},{side:0},{evidence:''},{watchPrice:-1},{triggered:'true'},{low:104},
      {expiresMinutes:4},{expiresMinutes:4321},{extra:1}].map(change=>({...decision,scenarios:[{...scenario,...change}]})),
  ];
  for(const bad of invalid){
    const reply=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(bad)}}]});
    await assert.rejects(askAI({market},cfg,reply),/Invalid AI decision/);
  }
});
