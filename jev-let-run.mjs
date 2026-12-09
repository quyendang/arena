import { BOTS, LOOKBACK, RULES, STEP, closingFill, signals } from './engine.mjs';

export const LET_RUN_VERSION=2;
const pilotIds=['jev_ranger','jev_summit','jev_nomad'];
export const isLetRunPilot=id=>pilotIds.includes(id);
const distanceAtr=2;

export function wilderAtr(bars){
  let first=bars.length-1;
  while(first>0&&bars[first].t-bars[first-1].t===STEP)first--;
  if(bars.length-first<15)return null;
  let atr=0;
  for(let i=first+1;i<bars.length;i++){
    const {h,l}=bars[i],prev=bars[i-1],n=i-first;
    const range=Math.max(h-l,Math.abs(h-prev.c),Math.abs(l-prev.c));
    atr=n<=14?atr+range/14:(13*atr+range)/14;
  }
  return atr>0&&Number.isFinite(atr)?atr:null;
}

function stopFor(p,best,atr){
  const breakEven=(p.side*p.entry+p.fee/p.qty)/
    ((p.side-RULES.fee)*(1-p.side*RULES.slippage));
  return p.side>0?Math.max(breakEven,best-distanceAtr*atr):Math.min(breakEven,best+distanceAtr*atr);
}

export function trailingStop(p,price,atr){
  if(!atr)return null;
  const stop=stopFor(p,price,atr);
  return stop>0&&p.side*(price-stop)>0?stop:null;
}

function simulate(anchor,bars,index,end,signalAt){
  const {position:p,price,at}=anchor,bar=bars[index];
  if(bars[index-1]?.t!==bar.t-STEP)return {missingPrices:true};
  const atr=wilderAtr(bars.slice(Math.max(0,index-LOOKBACK),index));
  if(!atr)return {missingPrices:true};
  let stop=trailingStop(p,price,atr),best=price;
  if(stop===null)return {price,at,peak:price,reason:'take'};
  const adverse=b=>p.side>0?b.l:b.h;
  // Mark chạm TP trong nến; OHLC không xác định cực trị xảy ra trước hay sau mốc đó.
  if(p.side*(adverse(bar)-stop)<=0){
    if(at!==bar.t||p.side*(bar.o-p.take)<0)return {ambiguous:true};
    return {price:stop,at:bar.t+STEP-1,peak:best,reason:'trailing'};
  }
  const cutoff=Math.min(end,anchor.seasonEnd??end);
  for(let i=index+1;i<bars.length&&bars[i].t<cutoff;i++){
    const next=bars[i];
    if(next.t-bars[i-1].t!==STEP)return {missingPrices:true};
    if(p.side*(next.o-stop)<=0)return {price:next.o,at:next.t,peak:best,reason:'trailing'};
    if(signalAt(i)===-p.side)return {price:next.o,at:next.t,peak:best,reason:'reverse'};
    if(p.side*(adverse(next)-stop)<=0)return {price:stop,at:next.t+STEP-1,peak:best,reason:'trailing'};
    const favorable=p.side>0?next.h:next.l;
    if(p.side*(favorable-best)>0){
      best=favorable;
      const tightened=stopFor(p,best,atr);
      if(p.side*(tightened-stop)>0)stop=tightened;
    }
  }
  const last=bars.findLast(b=>b.t<cutoff);
  if(!last||last.t+STEP<cutoff)return {missingPrices:true};
  return {price:last.c,at:cutoff-1,peak:best,reason:cutoff<end?'season_end':'window_end'};
}

const variants=['fixed','trailing','jev'];
function group(id,name){
  return {id,name,reviews:0,tp:0,matched:0,compared:0,letRun:0,missing:0,ambiguous:0,missingPrices:0,windowEnd:0,
    baselineSamples:0,baselineFixedPnl:0,baselineTrailingPnl:0,
    results:Object.fromEntries(variants.map(k=>[k,{pnl:0,giveback:0,extraMinutes:0}]))};
}

function include(stats,fixed,trailing,decision,anchor){
  stats.tp++;
  if(decision)stats.matched++;
  else stats.missing++;
  if(trailing.ambiguous){stats.ambiguous++;return;}
  if(trailing.missingPrices){stats.missingPrices++;return;}
  const p=anchor.position;
  const pnl=result=>closingFill(p,result.price).pnl;
  if(trailing.reason==='window_end'){
    stats.windowEnd++;
    return;
  }
  stats.baselineSamples++;
  stats.baselineFixedPnl+=pnl(fixed);
  stats.baselineTrailingPnl+=pnl(trailing);
  if(!decision)return;
  stats.compared++;
  const letRun=decision.status==='let_run_shadow';
  if(letRun)stats.letRun++;
  for(const [name,result] of Object.entries({fixed,trailing,jev:letRun?trailing:fixed})){
    const metric=stats.results[name];
    metric.pnl+=pnl(result);
    metric.giveback+=Math.max(0,closingFill(p,result.peak).pnl-pnl(result));
    metric.extraMinutes+=(result.at-anchor.at)/60000;
  }
}

export function letRunReport(data,start,end,records){
  const rows=pilotIds.map(id=>group(id,BOTS.find(b=>b.id===id).name)), total=group('total','Tổng');
  const choices=new Map(), anchors=new Map(), markets={}, signalCache=new Map();
  for(const [symbol,bars] of Object.entries(data)){
    markets[symbol]={bars,indices:new Map(bars.map((b,i)=>[b.t,i]))};
  }
  for(const r of records){
    if(r?.version!==LET_RUN_VERSION||!isLetRunPilot(r.bot)||!Object.hasOwn(data,r.symbol))continue;
    const row=rows.find(b=>b.id===r.bot);
    if(r.kind==='let_run_take'){
      const p=r.position;
      if(p?.pid&&p.symbol===r.symbol&&[1,-1].includes(p.side)&&[p.entry,p.take,p.qty,p.margin,r.price].every(n=>Number.isFinite(n)&&n>0)&&
        Number.isFinite(p.t)&&Number.isFinite(p.fee)&&p.t<=r.at&&r.at>=start&&r.at<end&&!anchors.has(p.pid)){
        anchors.set(p.pid,r);
      }
      continue;
    }
    if(r.at>=start&&r.at<end){row.reviews++;total.reviews++;}
    if(!Number.isFinite(r.bar)||!Number.isFinite(r.at)||!Number.isFinite(r.expiresAt)||
      r.at<r.bar+STEP||r.at>=r.expiresAt||!r.parsed||!['hold','let_run_shadow'].includes(r.status))continue;
    const previous=choices.get(r.pid);
    if(!previous||r.at<previous.at)choices.set(r.pid,r);
  }
  for(const anchor of anchors.values()){
    const row=rows.find(b=>b.id===anchor.bot),{bars,indices}=markets[anchor.symbol];
    const position=anchor.position,index=indices.get(Math.floor(anchor.at/STEP)*STEP);
    const review=choices.get(position.pid);
    const decision=review&&review.bot===anchor.bot&&review.symbol===position.symbol&&review.side===position.side&&
      review.bar>=position.t&&review.at<anchor.at?review:null;
    const fixed={price:anchor.price,at:anchor.at,peak:anchor.price};
    const botIndex=BOTS.findIndex(b=>b.id===anchor.bot);
    const trailing=index===undefined?{missingPrices:true}:simulate(anchor,bars,index,end,i=>{
      const key=anchor.symbol+'|'+i;
      if(!signalCache.has(key))signalCache.set(key,signals(bars.slice(Math.max(0,i-LOOKBACK),i)));
      return signalCache.get(key)[botIndex];
    });
    for(const stats of [row,total])include(stats,fixed,trailing,decision,anchor);
  }
  return {rows,total,atrMultiplier:distanceAtr};
}
