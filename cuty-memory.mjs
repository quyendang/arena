// A watch wakes the reviewer. Only a decision can confirm a setup or request a trade.
import { STEP } from './engine.mjs';
import { dayKey } from './jev.mjs';

const minute=60000;
const positive=x=>Number.isFinite(x)&&x>0;
const shortText=(value,limit=500)=>typeof value==='string'&&value.length<=limit;
const scenarioFields={
  operation:{type:'string',enum:['upsert','cancel']},symbol:{type:'string'},side:{type:'integer',enum:[-1,1]},
  strategy:{type:'string'},thesis:{type:'string'},low:{type:'number'},high:{type:'number'},
  trigger:{type:'string'},invalidation:{type:'string'},expiresMinutes:{type:'integer'},
  watchPrice:{type:'number'},triggered:{type:'boolean'},evidence:{type:'string'}
};
export const scenarioSchema={type:'array',items:{
  type:'object',properties:scenarioFields,required:Object.keys(scenarioFields),additionalProperties:false,
}};

export function validScenarios(updates,market){
  if(!Array.isArray(updates)||updates.length>4)return false;
  const seen=new Map();
  for(const s of updates){
    if(!s||Object.keys(s).length!==scenarioSchema.items.required.length||
       !['upsert','cancel'].includes(s.operation)||![1,-1].includes(s.side)||!shortText(s.symbol,32)||!s.symbol||
       (market&&!Object.hasOwn(market,s.symbol))||!shortText(s.strategy,120)||typeof s.triggered!=='boolean'||
       !['thesis','trigger','invalidation','evidence'].every(k=>shortText(s[k]))||!s.evidence.trim()||
       !['low','high','watchPrice'].every(k=>Number.isFinite(s[k])&&s[k]>=0)||!Number.isInteger(s.expiresMinutes))return false;
    if(s.operation==='upsert'&&(!positive(s.low)||s.high<s.low||s.expiresMinutes<5||s.expiresMinutes>4320||
       !['strategy','thesis','trigger','invalidation'].every(k=>s[k].trim())))return false;
    // Cancel then upsert replaces a thesis with a new ID. Other duplicates are ambiguous.
    const key=s.symbol+':'+s.side;
    if(seen.has(key)&&!(seen.get(key)==='cancel'&&s.operation==='upsert'))return false;
    seen.set(key,s.operation);
  }
  return true;
}

export function memory(old,now){
  const m=old??{},day=dayKey(now);
  if(m.day!==day){m.day=day;m.used=0;m.jevCalls=0;}
  m.used??=0;
  m.jevCalls??=0;
  m.log??=[];
  m.lessons??=[];
  m.scenarios??=[];
  m.nextAt??=0;
  m.watch??=null;
  m.usage??={input:0,output:0};
  return m;
}

export function reviewMemory(m,now){
  // Avoid repeating scenario snapshots, executions and other audit data in every model call.
  const recent=m.log.slice(0,6).map(({at,status,reason,critic,decision})=>{
    if(!decision)return {at,status,reason};
    const {action,symbol,side,strategy,reason:why,invalidation}=decision;
    const summary={action,symbol,side,strategy,reason:why,invalidation};
    if(action==='OPEN'||action==='ADD'||action==='MODIFY'){
      const {margin,leverage,stop,take}=decision;
      Object.assign(summary,{margin,leverage,stop,take});
    }
    return {at,status,reason,critic,decision:summary};
  });
  return {lessons:m.lessons.slice(0,20),recent,scenarios:m.scenarios.filter(s=>s.expiresAt>now)};
}

function event(s,type,at){
  return {id:s.id,symbol:s.symbol,side:s.side,strategy:s.strategy,type,at};
}

export function expireScenarios(m,now){
  const expired=m.scenarios.filter(s=>s.expiresAt<=now);
  if(expired.length)m.scenarios=m.scenarios.filter(s=>s.expiresAt>now);
  return expired.map(s=>event(s,'expired',s.expiresAt));
}

function hits(m,marks,now,closedBars){
  const found=new Map();
  function check(symbol,price,above,armedAt){
    if(!positive(price)||!positive(marks[symbol]))return;
    const bar=closedBars[symbol];
    // Live samples are mark extrema since the last request. Replay uses a closed M5 only.
    const observable=bar&&(Object.hasOwn(bar,'observedAt')
      ?Number.isFinite(bar.observedAt)&&bar.observedAt>=armedAt&&bar.observedAt<=now
      :bar.t>=armedAt&&bar.t+STEP<=now);
    const hit=above
      ?marks[symbol]>=price||(observable&&bar.h>=price)
      :marks[symbol]<=price||(observable&&bar.l<=price);
    if(hit){
      found.set(symbol+':'+price,symbol+' '+price);
    }
  }
  const w=m.watch;
  if(w)check(w.symbol,w.price,w.above,m.lastAt??0);
  for(const s of m.scenarios)if(s.expiresAt>now)check(s.symbol,s.watchPrice,s.above,s.updatedAt);
  return found;
}

export function wakeReason(m,marks,now,closedBars={}){
  if(now-(m.lastAt??-Infinity)>=120000){
    const touched=hits(m,marks,now,closedBars);
    if(touched.size)return 'Chạm mốc '+[...touched.values()].join(', ');
  }
  return now>=m.nextAt?'scheduled':'';
}

export function due(m,marks,now){return Boolean(wakeReason(m,marks,now));}

export const reviewMinutes=value=>Number.isInteger(value)&&value>=5&&value<=60?value:10;

export function plan(m,d,marks,now,{status='hold',observations={}}={}){
  const events=expireScenarios(m,now);
  const touched=hits(m,marks,now,observations);
  const canArm=(symbol,price)=>positive(marks[symbol])&&positive(price)&&price!==marks[symbol]&&!touched.has(symbol+':'+price);
  m.lastAt=now;
  m.nextAt=now+reviewMinutes(d.reviewMinutes)*minute;
  m.watch=canArm(d.symbol,d.watchPrice)?{symbol:d.symbol,price:d.watchPrice,above:d.watchPrice>marks[d.symbol]}:null;
  if(d.lesson&&!m.lessons.includes(d.lesson))m.lessons=[d.lesson,...m.lessons].slice(0,20);

  const active=m.scenarios.map(s=>touched.has(s.symbol+':'+s.watchPrice)?{...s,watchPrice:0,lastTouchAt:now}:s);
  const confirm=s=>{
    if(s.triggeredAt!=null)return;
    s.triggeredAt=now;
    s.status='triggered';
    events.push(event(s,'triggered',now));
  };
  for(const u of d.scenarios??[]){
    if(!positive(marks[u.symbol]))continue;
    const index=active.findIndex(s=>s.symbol===u.symbol&&s.side===u.side);
    const previous=active[index];
    if(u.operation==='cancel'){
      if(previous){
        events.push({...event(previous,'cancelled',now),evidence:u.evidence});
        active.splice(index,1);
      }
      continue;
    }
    if(!previous&&active.length>=20)continue;
    const {symbol,side,strategy,thesis,low,high,trigger,invalidation,evidence}=u;
    const watchPrice=canArm(symbol,u.watchPrice)?u.watchPrice:0;
    const scenario={
      ...previous,id:previous?.id??[symbol,side,now].join(':'),symbol,side,strategy,thesis,low,high,trigger,invalidation,evidence,
      createdAt:previous?.createdAt??now,updatedAt:now,expiresAt:now+u.expiresMinutes*minute,
      watchPrice,above:watchPrice>marks[symbol],status:previous?.status??'watching',
    };
    if(previous)active[index]=scenario;
    else active.push(scenario);
    events.push(event(scenario,previous?'updated':'created',now));
    if(u.triggered)confirm(scenario);
  }
  if(d.action==='OPEN'){
    const index=active.findIndex(s=>s.symbol===d.symbol&&s.side===d.side);
    if(index>=0){
      const s={...active[index]};
      confirm(s);
      if(status==='executed'){
        events.push(event(s,'opened',now));
        active.splice(index,1);
      }else active[index]=s;
    }
  }
  m.scenarios=active;
  return events;
}
