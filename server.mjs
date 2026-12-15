import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { BOTS as SIGNAL_BOTS, LIVE_BOTS as BOTS, LOOKBACK, RULES, STEP, account, backtest, close, metrics, protective, route as routeSignal, rsiSeries, signals, standings, updateRisk } from './engine.mjs';
import { dayKey, jevConfig } from './jev.mjs';
import { createPushover } from './pushover.mjs';
import { createBacktestApi } from './cuty-backtest-api.mjs';
import { createHigherFrameCache } from './cuty-timeframes.mjs';
import { CU_TY_ID, config as cuConfig, memory as cuMemory, marketContext, askAI, critique, execute, wakeReason, reviewMemory, plan } from './autonomous.mjs';
const cuCfg=cuConfig();
const pushover=createPushover();
const BASE=process.env.BINANCE_FUTURES_URL || 'https://fapi.binance.com';
const DIR=process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.ARENA_DATA_DIR || './data';
// Đổi tên file = mở lại đấu trường từ đầu (mùa 1, 1.000 USDT mỗi bot). File cũ arena.json vẫn được giữ trên volume.
const PATH=resolve(DIR,'arena-v2.json');
const CU_LOG=resolve(DIR,'cuty-decisions.jsonl');
const jevCfg=jevConfig();
const cutyBacktest=createBacktestApi({cfg:cuCfg,jev:jevCfg});
const CHARTS={'5m':STEP,'15m':900000,'1h':3600000,'4h':14400000};
const assets=Object.fromEntries(['index.html','app.js','style.css'].map(name=>[name,readFileSync(new URL('./web/'+name,import.meta.url),'utf8')]));
const versionedAssets=new Map(['app.js','style.css'].map(file=>{
  const hash=createHash('sha256').update(assets[file]).digest('hex').slice(0,16);
  const url='/assets/'+hash+'/'+file;
  assets['index.html']=assets['index.html'].replace('"/'+file+'"','"'+url+'"');
  return [url,file];
}));
let state=null;
try{ state=JSON.parse(readFileSync(PATH,'utf8')); }
catch(error){if(error.code!=='ENOENT')throw error;}
// Roster đổi giữa mùa: ghép tài khoản theo id, bot mới vào với vốn đầu mùa
const liveIds=new Set(BOTS.map(bot=>bot.id));
if(state){
  state.accounts=BOTS.map(bot=>state.accounts.find(a=>a.id===bot.id)||account(bot));
  for(const bot of BOTS)state.curves[bot.id]??=[[Date.now(),RULES.capital]];
  for(const id of Object.keys(state.curves))if(!liveIds.has(id))delete state.curves[id];
  state.events=state.events.filter(e=>liveIds.has(e.id));
  delete state.jev;
}
const market={marks:{},observed:{},ticker:{},pricesAt:0,successfulAt:0,error:'Đang kết nối Binance Futures'};
let lastKlines=0,lastSnapshot=0,lastTicker=0,busy=false,dirty=false;
const chartCache=new Map(), chartInflight=new Map(), historyCache=new Map();
let activeBacktest=null;
const backtestCache=new Map();

function nextMonth(time){
  const offset=7*3600000, d=new Date(time+offset), day=d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth()+1);
  const days=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
  d.setUTCDate(Math.min(day,days));
  return +d-offset;
}
function persist(){
  mkdirSync(DIR,{recursive:true});
  const tmp=PATH+'.tmp';
  writeFileSync(tmp,JSON.stringify(state));
  renameSync(tmp,PATH);
}
async function api(path,query={}){
  const url=new URL(path,BASE);
  url.search=new URLSearchParams(query).toString();
  const r=await fetch(url,{signal:AbortSignal.timeout(6500),headers:{accept:'application/json'}});
  if(!r.ok)throw new Error('Binance HTTP '+r.status);
  return r.json();
}
const candle=row=>({t:+row[0],o:+row[1],h:+row[2],l:+row[3],c:+row[4],v:+row[5],end:+row[6],tb:+row[9]});
async function fetchBars(symbol,interval,options){
  const rows=await api('/fapi/v1/klines',{symbol,interval,...options});
  if(!Array.isArray(rows))throw new Error('Binance trả dữ liệu nến không hợp lệ');
  return rows.map(candle).filter(b=>Number.isFinite(b.t)&&Number.isFinite(b.c)&&b.c>0);
}
const cuHigherFrames=createHigherFrameCache(fetchBars);
async function tickers(){
  const rows=await api('/fapi/v1/ticker/24hr');
  market.ticker=Object.fromEntries(rows.map(x=>[x.symbol,{change:+x.priceChangePercent,volume:+x.quoteVolume,last:+x.lastPrice}]));
  lastTicker=Date.now();
}
async function topTen(){
  const [info]=await Promise.all([api('/fapi/v1/exchangeInfo'),tickers()]);
  const top=info.symbols.filter(x=>x.status==='TRADING'&&x.contractType==='PERPETUAL'&&x.quoteAsset==='USDT')
    .map(x=>x.symbol).filter(s=>market.ticker[s]?.volume>0)
    .sort((a,b)=>market.ticker[b].volume-market.ticker[a].volume).slice(0,10);
  if(top.length!==10)throw new Error('Chưa nhận đủ 10 cặp Binance Futures');
  return top;
}
function record(e){
  if(!e)return;
  const notice=pushover.notice(e);
  if(notice)(state.pushoverOutbox??=[]).push(notice);
  state.events.unshift(e);
  if(state.events.length>250)state.events.pop();
  dirty=true;
}
function seasonSummary(season){
  return {number:season.number,start:season.start,end:season.end,symbols:season.symbols};
}
async function rotate(){
  const top=await topTen();
  await marks();
  const now=Date.now();
  if(top.some(s=>!fresh(s,now)))throw new Error('Chưa nhận đủ giá mark để mở mùa');
  const archive=state?.archive||[];
  if(state){
    const openPositions=state.accounts.flatMap(a=>Object.values(a.positions));
    if(openPositions.some(p=>!fresh(p.symbol,now)))throw new Error('Đang chờ giá mark để tất toán mùa');
    for(const a of state.accounts){
      for(const p of Object.values(a.positions))record(close(a,p,market.marks[p.symbol],now,'season_end'));
      updateRisk(a,market.marks);
    }
    archive.unshift({...seasonSummary(state),settled:now,rows:standings(state.accounts,market.marks),events:state.events,curves:state.curves});
  }
  const cuTy=state?.cuTy, pushoverOutbox=state?.pushoverOutbox;
  if(cuTy){
    cuTy.scenarios=(cuTy.scenarios??[]).filter(s=>top.includes(s.symbol));
    if(!top.includes(cuTy.watch?.symbol))cuTy.watch=null;
    cuTy.observations={};
  }
  state={cuTy,pushoverOutbox,number:(state?.number||0)+1,start:now,end:nextMonth(now),symbols:top,accounts:BOTS.map(account),events:[],curves:Object.fromEntries(BOTS.map(b=>[b.id,[[now,RULES.capital]]])),processed:{},lastMarks:{},archive};
  dirty=true;
  lastKlines=0;
}
async function marks(){
  const list=await api('/fapi/v1/premiumIndex');
  if(!Array.isArray(list)||!list.length)throw new Error('Binance chưa trả giá mark');
  for(const x of list)if(+x.markPrice>0&&+x.time>=(market.observed[x.symbol]||0)){
    market.marks[x.symbol]=+x.markPrice;market.observed[x.symbol]=+x.time;
  }
  market.pricesAt=Date.now();
}
const fresh=(symbol,now=Date.now())=>market.observed[symbol]>=now-20000;
async function liveSignals(now){
  const list=state.symbols;
  const reads=await Promise.allSettled(list.map(s=>fetchBars(s,'5m',{limit:LOOKBACK+2})));
  const series={};
  for(const [i,result] of reads.entries()){
    if(result.status==='fulfilled'){series[list[i]]=result.value.filter(b=>b.end<now).slice(-LOOKBACK);lastClosedBar[list[i]]=series[list[i]].at(-1)?.t;}
  }
  for(const s of state.symbols){
    const a=series[s], b=a?.at(-1);
    if(!b||a.length<65||!fresh(s)||b.end<state.start||now-b.end>90000||state.processed[s]>=b.t)continue;
    signals(a).forEach((side,i)=>routeSignal(state.accounts[i],SIGNAL_BOTS[i],s,side,market.marks[s],now,market.marks).forEach(event=>record(event)));
    state.processed[s]=b.t;dirty=true;
  }
  reviewCuTy(series,now);
  if(reads.some(result=>result.status==='rejected'))throw new Error('Một số cặp chưa nhận được nến mới');
}
let cuInflight=false;
function cuSummary(now=Date.now()){
  const m=state?.cuTy;
  return {version:3,scenarios:(m?.scenarios??[]).filter(s=>s.expiresAt>now),enabled:cuCfg.enabled,model:cuCfg.model,configured:Boolean(cuCfg.key),criticConfigured:Boolean(jevCfg.key),
    status:!cuCfg.enabled?'disabled':cuInflight?'analyzing':m?.day===dayKey(now)&&m.used>=cuCfg.dailyBudget?'budget_exhausted':m?.log?.[0]?.status??'waiting',
    used:m?.day===dayKey(now)?m.used:0,budget:cuCfg.dailyBudget,jevCalls:m?.day===dayKey(now)?m.jevCalls:0,usage:m?.usage??{},
    nextAt:Math.max(m?.nextAt||0,m?.retryAt||0)||null,watch:m?.watch??null,lesson:m?.lessons?.[0]??'',log:(m?.log??[]).slice(0,12),joinedAt:state?.curves[CU_TY_ID]?.[0]?.[0]??null};
}
function reviewCuTy(series,now){
  if(!cuCfg.enabled||cuInflight||!state||now>=state.end)return;
  const season=state,a=season.accounts.find(x=>x.id===CU_TY_ID);
  if(!a||season.symbols.some(s=>!fresh(s,now)))return;
  const m=season.cuTy=cuMemory(season.cuTy,now);
  if(m.used>=cuCfg.dailyBudget||now<m.retryAt)return;
  const observations=m.observations??{};
  const contextMarks=Object.fromEntries(season.symbols.map(s=>[s,market.marks[s]]));
  const wake=wakeReason(m,contextMarks,now,observations);
  if(!wake)return;
  const marketData=marketContext(series,contextMarks,market.ticker,now);
  if(season.symbols.some(s=>!marketData[s]))return;
  const context={at:now,wakeReason:wake,market:marketData,portfolio:{cash:a.cash,...metrics(a,market.marks),positions:structuredClone(a.positions),history:a.history.slice(0,20)},
    rules:{...RULES,maxTradeRisk:cuCfg.maxTradeRisk,maxPortfolioRisk:cuCfg.maxPortfolioRisk},memory:reviewMemory(m,now),
    budget:{remainingCalls:cuCfg.dailyBudget-m.used,reset:'00:00 UTC+7',includesInspection:true}};
  const fingerprint=JSON.stringify(a.positions);
  const charge=()=>{m.used++;dirty=true;persist();};
  const note=(entry)=>{entry.wake=wake;entry.nextAt=Math.max(m.nextAt,m.retryAt||0);m.log.unshift(entry);m.log=m.log.slice(0,60);dirty=true;
    try{appendFileSync(CU_LOG,JSON.stringify({season:season.number,context,...entry})+'\n');}catch{console.error('Cu Ty audit write failed');}};
  cuInflight=true;
  m.observations={};
  const run=async()=>{
    let d,critic=null,model=cuCfg.model,committed=false;
    const ask=async ctx=>{const r=await askAI(ctx,cuCfg);model=r.model;
      m.usage.input+=r.usage.input;m.usage.output+=r.usage.output;dirty=true;return r.decision;};
    try{
      const higher=await cuHigherFrames(season.symbols,now);
      if(state!==season||Date.now()>=season.end||season.symbols.some(s=>!fresh(s))||
         Object.keys(marketData).some(s=>lastClosedBar[s]!==marketData[s].frames.m5.bar))return;
      // Preserve the armed watches until a complete response consumes them.
      m.retryAt=now+STEP;
      context.market=marketContext(series,contextMarks,market.ticker,now,higher);
      charge();
      d=await ask(context);
      if(d.action==='INSPECT'){
        if(!Object.hasOwn(marketData,d.symbol)||m.used>=cuCfg.dailyBudget)throw Error('Inspection unavailable or budget exhausted');
        if(state!==season||dayKey(Date.now())!==m.day)throw Error('Expired inspection');
        charge();context.inspection={symbol:d.symbol,candles:series[d.symbol].slice(-120).map(({t,o,h,l,c,v,tb})=>({t,o,h,l,c,v,tb}))};
        d=await ask({...context,instruction:'Inspection supplied. Now choose a final action; do not INSPECT again.'});
      }
      if(state!==season)return;
      if(['OPEN','ADD','MODIFY'].includes(d.action)){
        if(!Object.hasOwn(marketData,d.symbol))throw Error('Invalid proposal symbol');
        m.jevCalls++;dirty=true;persist();
        try{critic=await critique(context,d,jevCfg);}catch{critic={approved:false,choice:'ERROR',confidence:null};}
      }
      const at=Date.now(),mark=market.marks[d.symbol],prev=marketData[d.symbol]?.mark;
      const stale=state!==season||at>=season.end||at-now>cuCfg.maxAge||JSON.stringify(a.positions)!==fingerprint||
        season.symbols.some(s=>!fresh(s,at))||Object.keys(marketData).some(s=>lastClosedBar[s]!==marketData[s].frames.m5.bar)||
        (d.action!=='HOLD'&&(!prev||!mark||Math.abs(mark/prev-1)>0.003));
      if(state!==season)return;
      if(stale){note({at,model,decision:d,critic,status:'stale'});return;}
      const result=execute(a,d,{marks:market.marks,symbols:season.symbols,now:at,cfg:cuCfg,approved:critic?.approved===true});
      result.events.forEach(e=>record(e));
      const scenarioEvents=plan(m,d,contextMarks,now,{status:result.status,observations});
      committed=true;delete m.retryAt;
      note({at,model,decision:d,critic,status:result.status,reason:result.reason??null,events:result.events,scenarioEvents});persist();
    }catch(e){if(state===season)note({at:Date.now(),model,decision:d??null,critic,status:'error',reason:String(e.message).slice(0,180)});}
    finally{
      // Preserve pre-request touches on provider failures and stale snapshots.
      if(!committed&&state===season){
        for(const [symbol,old] of Object.entries(observations)){
          const recent=m.observations[symbol];
          m.observations[symbol]=recent?{...recent,l:Math.min(old.l,recent.l),h:Math.max(old.h,recent.h)}:old;
        }
      }
      cuInflight=false;dirty=true;
    }
  };
  void run();
}
const lastClosedBar={};
async function cycle(){
  if(busy)return;
  busy=true;
  try{
    if(!state||Date.now()>=state.end)await rotate();
    else await marks();
    const now=Date.now();
    const current=state.symbols.filter(s=>fresh(s,now));
    for(const s of current){
      const price=market.marks[s];
      state.lastMarks[s]=price;
      // Keep brief mark touches until fresh candles allow an AI review.
      if(cuCfg.enabled&&state.cuTy){
        const ranges=state.cuTy.observations??={};
        const old=ranges[s];
        ranges[s]={l:Math.min(old?.l??price,price),h:Math.max(old?.h??price,price),observedAt:now};
      }
    }
    for(const a of state.accounts){
      for(const p of Object.values(a.positions)){
        if(!fresh(p.symbol,now))continue;
        const price=market.marks[p.symbol];
        record(protective(a,p,{o:price,h:price,l:price},now));
      }
    }
    if(now-lastKlines>=12000 && now<state.end){
      lastKlines=now;
      await liveSignals(now);
    }
    if(now-lastTicker>=60000)await tickers();
    if(current.length!==state.symbols.length)throw new Error('Một số cặp chưa có giá mark mới');
    market.successfulAt=now;market.error=null;
  }catch(error){market.error=error.message; if(!state || !market.successfulAt)console.warn(market.error);}
  finally{
    if(state){
      const now=Date.now(),due=now-lastSnapshot>=60000;
      for(const a of state.accounts){
        updateRisk(a,state.lastMarks);
        if(due){
          const curve=state.curves[a.id];
          curve.push([now,metrics(a,state.lastMarks).equity]);
          if(curve.length>900){
            const first=curve[0],older=curve.slice(1,451).filter((_,i)=>i%2===0);
            state.curves[a.id]=[first,...older,...curve.slice(451)];
          }
        }
      }
      if(due){dirty=true;lastSnapshot=now;}
      if(dirty){
        try{persist();dirty=false;}
        catch(error){console.error('Could not persist the arena',error.message);market.error='Không thể lưu trạng thái mùa';}
      }
    }
    if(!dirty&&state?.pushoverOutbox?.length)pushover.flush(state.pushoverOutbox,()=>{dirty=true;});
    busy=false;
  }
}
// Rút gọn đường vốn gửi cho dashboard (đủ để vẽ), số liệu so sánh vẫn tính trên đường đầy đủ
function thin(curve,max=200){
  if(!curve||curve.length<=max)return curve;
  const step=(curve.length-1)/(max-1);
  return Array.from({length:max},(_,i)=>curve[Math.round(i*step)]);
}
function valueAt(curve,t){let v=curve?.[0]?.[1];for(const [x,y] of curve||[]){if(x>t)break;v=y;}return v;}
function snapshot(){
  const now=Date.now(), marks={...state?.lastMarks};
  for(const s of state?.symbols||[])if(fresh(s,now))marks[s]=market.marks[s];
  const recent=state?.events||[], accounts=state?.accounts||BOTS.map(account);
  const rows=standings(accounts,marks), traded=recent.some(x=>x.type==='open')||accounts.some(a=>a.count||Object.keys(a.positions).length);
  return {now, cuTy:cuSummary(now), rules:RULES, season:state?seasonSummary(state):null,
    archives:state?.archive.map(({number,start,end,settled,rows})=>({number,start,end,settled,winner:rows[0]}))||[],
    rows:traded?rows:BOTS.map(bot=>rows.find(x=>x.id===bot.id)),
    markets:(state?.symbols||[]).map(s=>({symbol:s,mark:marks[s],fresh:fresh(s,now),...market.ticker[s]})),
    positions:accounts.flatMap(a=>Object.values(a.positions).map(p=>({...p,id:a.id,pnl:p.side*p.qty*((marks[p.symbol]||p.entry)-p.entry)}))),
    events:recent.slice(0,60),curves:Object.fromEntries(Object.entries(state?.curves||{}).filter(([id])=>BOTS.some(b=>b.id===id)).map(([id,c])=>[id,thin(c)])),
    dayAgo:Object.fromEntries(BOTS.map(b=>[b.id,valueAt(state?.curves[b.id],now-86400000)])),online:!market.error&&now-market.successfulAt<20000,error:market.error,updated:market.successfulAt||null,
  };
}
async function chart(symbol,interval){
  const key=symbol+':'+interval, cached=chartCache.get(key);
  if(cached&&Date.now()-cached.updated<4000)return cached;
  if(!chartInflight.has(key)){
    const request=fetchBars(symbol,interval,{limit:180}).then(rows=>{
      if(!rows.length)throw new Error('Cặp này chưa có dữ liệu nến');
      const period=14, rsi=rsiSeries(rows.map(b=>b.c),period);
      const result={symbol,interval,rows:rows.map((b,i)=>({...b,rsi:i>=period?rsi[i]:null})),updated:Date.now()};
      chartCache.set(key,result);return result;
    }).catch(error=>{if(cached)return {...cached,stale:true};throw error;}).finally(()=>chartInflight.delete(key));
    chartInflight.set(key,request);
  }
  return chartInflight.get(key);
}
async function history(symbol,start,end){
  const key=symbol+':'+start+':'+end;
  if(historyCache.has(key))return historyCache.get(key);
  const rows=[];
  let cursor=start-LOOKBACK*STEP;
  while(cursor<end){
    const page=await fetchBars(symbol,'5m',{startTime:cursor,endTime:end-1,limit:1000});
    if(!page.length)break;
    rows.push(...page);
    const next=page.at(-1).t+STEP;
    if(next<=cursor)throw new Error('Binance trả dữ liệu lịch sử sai thứ tự');
    cursor=next;
  }
  if(historyCache.size>=32)historyCache.delete(historyCache.keys().next().value);
  historyCache.set(key,rows);
  return rows;
}
async function runBacktest(symbols,days){
  const end=Math.floor(Date.now()/STEP)*STEP, start=end-days*86400000;
  const key=symbols.join(',')+':'+start+':'+end;
  if(backtestCache.has(key))return backtestCache.get(key);
  if(activeBacktest?.key===key)return activeBacktest.promise;
  if(activeBacktest)throw Object.assign(new Error('Đang chạy lượt backtest khác. Vui lòng thử lại sau.'),{status:429});
  const promise=(async()=>{
    const list=symbols, data={};
    for(let i=0;i<list.length;i+=3){
      await Promise.all(list.slice(i,i+3).map(async s=>{data[s]=await history(s,start,end);}));
    }
    const coverage=Object.fromEntries(list.map(s=>[s,data[s].filter(c=>c.t>=start&&c.t<end).length]));
    if(symbols.some(s=>coverage[s]<2))throw new Error('Thiếu nến lịch sử cho ít nhất một cặp trong khoảng chọn');
    const result={...backtest(symbols,data,start,end),coverage,expected:days*288};
    if(backtestCache.size>=6)backtestCache.delete(backtestCache.keys().next().value);
    backtestCache.set(key,result);
    return result;
  })();
  activeBacktest={key,promise};
  try{return await promise;}finally{activeBacktest=null;}
}
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
async function route(request){
  const url=new URL(request.url),p=url.pathname,q=url.searchParams;
  if(p==='/api/cuty/backtest')return cutyBacktest(request,q);
  if(request.method!=='GET')return json({error:'Phương thức không hợp lệ'},405);
  if(p==='/health')return json({ok:true,market:snapshot().online,persistent:Boolean(process.env.RAILWAY_VOLUME_MOUNT_PATH||process.env.ARENA_DATA_DIR)});
  if(p==='/api/arena')return json(snapshot());
  if(p==='/api/cuty')return json(cuSummary());
  if(p==='/api/season'){
    const archived=state?.archive.find(s=>s.number===Number(q.get('number')));
    return archived?json(archived):json({error:'Không tìm thấy mùa'},404);
  }
  if(p==='/api/bot'){
    const i=BOTS.findIndex(b=>b.id===q.get('id')), a=state?.accounts[i];
    if(!a)return json({error:'Không tìm thấy bot'},404);
    const marks={...state.lastMarks};
    for(const s of state.symbols)if(fresh(s))marks[s]=market.marks[s];
    return json({id:a.id,history:a.history||[],positions:Object.values(a.positions).map(x=>({...x,mark:marks[x.symbol],pnl:x.side*x.qty*((marks[x.symbol]||x.entry)-x.entry)}))});
  }
  if(p==='/api/chart'){
    const s=q.get('symbol'),i=q.get('interval');
    if(!state?.symbols.includes(s)||!Object.hasOwn(CHARTS,i))return json({error:'Cặp hoặc khung thời gian không hợp lệ'},400);
    try{return json(await chart(s,i));}catch(e){return json({error:e.message},503);}
  }
  if(p==='/api/backtest'){
    const s=q.get('symbol'),days=Number(q.get('days'));
    if(!state||![7,14,30].includes(days)||!(s==='all'||state.symbols.includes(s)))return json({error:'Cặp hoặc khoảng thời gian không hợp lệ'},400);
    try{return json(await runBacktest(s==='all'?[...state.symbols]:[s],days));}catch(e){return json({error:e.message},e.status||503);}
  }
  const versionedFile=versionedAssets.get(p);
  const file=versionedFile??(p==='/'?'index.html':p.slice(1));
  if(!Object.hasOwn(assets,file))return new Response('Not found',{status:404});
  const cacheControl=versionedFile?'public, max-age=31536000, immutable':'no-cache';
  return new Response(assets[file],{headers:{'Content-Type':({'index.html':'text/html','app.js':'text/javascript','style.css':'text/css'})[file]+'; charset=utf-8','X-Content-Type-Options':'nosniff','Cache-Control':cacheControl,'Content-Security-Policy':"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; frame-ancestors 'none'"}});
}
const port=Number(process.env.PORT||3000);
if(typeof Bun!=='undefined')Bun.serve({port,hostname:'0.0.0.0',idleTimeout:90,fetch:route});
else{
  const {createServer}=await import('node:http');
  createServer(async(req,res)=>{
    try{
      const response=await route(new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers}));
      res.writeHead(response.status,Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    }catch(error){console.error(error.message);res.writeHead(500);res.end();}
  }).listen(port,'0.0.0.0');
}
console.log('Futures Arena listening on port '+port);
cycle();
setInterval(cycle,4000);
