import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LIVE_BOTS as BOTS, JEV_MISSING, LOOKBACK, RULES, STEP, account, backtest, close, metrics, protective, route as routeSignal, signals, standings, updateRisk } from './engine.mjs';
import { applyDecision, askJev, candidates, dayKey, jevConfig, markSent, replayHooks, replayKey, trackPeak } from './jev.mjs';
import { LET_RUN_VERSION, isLetRunPilot, letRunReport } from './jev-let-run.mjs';

import { CU_TY_ID, config as cuConfig, memory as cuMemory, marketContext, askAI, critique, execute, due, plan } from './autonomous.mjs';
const cuCfg=cuConfig();
const BASE=process.env.BINANCE_FUTURES_URL || 'https://fapi.binance.com';
const DIR=process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.ARENA_DATA_DIR || './data';
// Đổi tên file = mở lại đấu trường từ đầu (mùa 1, 1.000 USDT mỗi bot). File cũ arena.json vẫn được giữ trên volume.
const PATH=resolve(DIR,'arena-v2.json');
const CU_LOG=resolve(DIR,'cuty-decisions.jsonl');
const JEV_LOG=resolve(DIR,'jev-responses.jsonl'); // phản hồi Jev đã ghi, dùng để replay trong backtest
const jevCfg=jevConfig();
if(JEV_MISSING.length)console.warn('Thiếu bot gốc cho bảng Bot Jev: '+JEV_MISSING.join(', '));
const CHARTS={'5m':STEP,'15m':900000,'1h':3600000,'4h':14400000};
const assets=Object.fromEntries(['index.html','app.js','style.css'].map(name=>[name,readFileSync(new URL('./web/'+name,import.meta.url),'utf8')]));
let state=null;
try{ state=JSON.parse(readFileSync(PATH,'utf8')); }
catch(error){if(error.code!=='ENOENT')throw error;}
// Roster đổi giữa mùa: ghép tài khoản theo id, bot mới vào với vốn đầu mùa
if(state){
  state.accounts=BOTS.map(bot=>state.accounts.find(a=>a.id===bot.id)||account(bot));
  for(const bot of BOTS)state.curves[bot.id]??=[[Date.now(),RULES.capital]];
}
function jevState(){
  if(!state)return null;
  state.jev??={startedAt:Date.now(),day:dayKey(Date.now()),used:0,calls:0,errors:0,lastError:null,log:[]};
  if(state.jev.day!==dayKey(Date.now())){state.jev.day=dayKey(Date.now());state.jev.used=0;}
  return state.jev;
}
jevState();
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
function record(e,position){
  if(!e)return;
  if(jevCfg.letRunShadow&&e.type==='take'&&position&&isLetRunPilot(e.id)){
    const {pid,t,symbol,side,entry,qty,margin,fee,take}=position;
    jevAppend({version:LET_RUN_VERSION,kind:'let_run_take',bot:e.id,symbol,at:e.t,
      price:e.price/(1-side*RULES.slippage),seasonEnd:state.end,
      position:{pid,t,symbol,side,entry,qty,margin,fee,take}});
  }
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
  const cuTy=state?.cuTy;
  state={cuTy,number:(state?.number||0)+1,start:now,end:nextMonth(now),symbols:top,accounts:BOTS.map(account),events:[],curves:Object.fromEntries(BOTS.map(b=>[b.id,[[now,RULES.capital]]])),processed:{},lastMarks:{},archive};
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
  if(jevCfg.letRunShadow){
    for(const a of state.accounts.filter(a=>isLetRunPilot(a.id))){
      for(const p of Object.values(a.positions)){
        if(trackPeak(p,series[p.symbol]??[]))dirty=true;
      }
    }
  }
  for(const s of state.symbols){
    const a=series[s], b=a?.at(-1);
    if(!b||a.length<65||!fresh(s)||b.end<state.start||now-b.end>90000||state.processed[s]>=b.t)continue;
    signals(a).forEach((side,i)=>routeSignal(state.accounts[i],BOTS[i],s,side,market.marks[s],now,market.marks).forEach(event=>record(event)));
    state.processed[s]=b.t;dirty=true;
  }
  jevReview(series,now);
  reviewCuTy(series,now);
  if(reads.some(result=>result.status==='rejected'))throw new Error('Một số cặp chưa nhận được nến mới');
}
let cuInflight=false;
function cuSummary(now=Date.now()){
  const m=state?.cuTy;
  return {enabled:cuCfg.enabled,model:cuCfg.model,configured:Boolean(cuCfg.key),criticConfigured:Boolean(jevCfg.key),
    status:!cuCfg.enabled?'disabled':cuInflight?'analyzing':m?.day===dayKey(now)&&m.used>=cuCfg.dailyBudget?'budget_exhausted':m?.log?.[0]?.status??'waiting',
    used:m?.day===dayKey(now)?m.used:0,budget:cuCfg.dailyBudget,jevCalls:m?.day===dayKey(now)?m.jevCalls:0,usage:m?.usage??{},
    nextAt:m?.nextAt??null,watch:m?.watch??null,lesson:m?.lessons?.[0]??'',log:(m?.log??[]).slice(0,12),joinedAt:state?.curves[CU_TY_ID]?.[0]?.[0]??null};
}
function reviewCuTy(series,now){
  if(!cuCfg.enabled||cuInflight||!state||now>=state.end)return;
  const season=state,a=season.accounts.find(x=>x.id===CU_TY_ID);
  if(!a||season.symbols.some(s=>!fresh(s,now)))return;
  const m=season.cuTy=cuMemory(season.cuTy,now);
  if(m.used>=cuCfg.dailyBudget||!due(m,market.marks,now))return;
  const marketData=marketContext(series,market.marks,market.ticker,now);
  if(season.symbols.some(s=>!marketData[s]))return;
  const context={at:now,market:marketData,portfolio:{cash:a.cash,...metrics(a,market.marks),positions:structuredClone(a.positions),history:a.history.slice(0,20)},
    rules:{...RULES,maxTradeRisk:cuCfg.maxTradeRisk,maxPortfolioRisk:cuCfg.maxPortfolioRisk},memory:{lessons:m.lessons,recent:m.log.slice(0,6)}};
  const fingerprint=JSON.stringify(a.positions);
  const charge=()=>{m.used++;dirty=true;persist();};
  const note=(entry)=>{m.log.unshift(entry);m.log=m.log.slice(0,60);dirty=true;
    try{appendFileSync(CU_LOG,JSON.stringify({season:season.number,context,...entry})+'\n');}catch{console.error('Cu Ty audit write failed');}};
  m.lastAt=now;m.nextAt=now+(Object.keys(a.positions).length?cuCfg.activeMinutes:cuCfg.flatMinutes)*60000;m.watch=null;
  try{charge();}catch{console.error('Cu Ty state persistence failed');return;}
  cuInflight=true;
  const run=async()=>{
    let d,critic=null,model=cuCfg.model;
    const ask=async ctx=>{const r=await askAI(ctx,cuCfg);model=r.model;
      m.usage.input+=r.usage.input;m.usage.output+=r.usage.output;dirty=true;return r.decision;};
    try{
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
      if(result.status==='executed'||result.status==='hold')plan(m,d,market.marks,at,cuCfg,Object.keys(a.positions).length>0);
      note({at,model,decision:d,critic,status:result.status,reason:result.reason??null,events:result.events});persist();
    }catch(e){if(state===season)note({at:Date.now(),model,decision:d??null,critic,status:'error',reason:String(e.message).slice(0,180)});}
    finally{cuInflight=false;dirty=true;}
  };
  void run();
}
let jevInflight=false;
const lastClosedBar={}; // nến 5m đã đóng mới nhất của mỗi cặp, để kiểm tra độ mới của phản hồi Jev
function jevAppend(entry){
  try{appendFileSync(JEV_LOG,JSON.stringify(entry)+'\n');}
  catch(error){console.error('Không ghi được dữ liệu Jev',error.message);}
}
function jevNote(entry){
  const j=jevState();j.log.unshift(entry);if(j.log.length>120)j.log.pop();dirty=true;
  jevAppend(entry);
}
function reviewLog(it,at,parsed,status,pnl){
  return {key:replayKey(it.a.id,it.symbol,it.p.side,it.bar),at,bot:it.a.id,symbol:it.symbol,side:it.p.side,bar:it.bar,
    pid:it.pid,triggers:it.list,parsed,status,pnl,
    ...(it.letRun?{version:LET_RUN_VERSION,expiresAt:Math.min(it.sentAt+jevCfg.maxAgeMs+1,it.bar+2*STEP)}:{})};
}
// Sau khi nến 5m đóng: chọn vị thế đủ điều kiện, gom một request, áp kết quả khi phản hồi về.
function jevReview(series,now){
  const j=jevState();
  if(!jevCfg.key||jevInflight||!j)return;
  const list=candidates(state.accounts,BOTS,s=>series[s],jevCfg,jevCfg.dailyBudget-j.used);
  if(!list.length)return;
  const items=list.map(c=>{markSent(c);return {...c,symbol:c.p.symbol,pid:c.p.pid,sentAt:now};});
  j.used+=items.length;j.calls++;jevInflight=true;dirty=true;
  askJev(items,jevCfg).then(answers=>{
    const at=Date.now();
    items.forEach((it,k)=>{
      const parsed=answers[k],price=market.marks[it.symbol];
      const res=applyDecision(it.a,it,parsed,{price,now:at,fresh:fresh(it.symbol,at),bar:lastClosedBar[it.symbol]},jevCfg);
      if(res.event)record(res.event,it.p);
      jevNote(reviewLog(it,at,parsed,res.status,res.event?.pnl));
    });
  }).catch(error=>{
    const j=jevState();j.errors++;j.lastError=error.name==='TimeoutError'?'Jev quá thời gian chờ':error.message;
    for(const it of items)jevNote(reviewLog(it,Date.now(),null,'error'));
  }).finally(()=>{jevInflight=false;dirty=true;});
}
async function cycle(){
  if(busy)return;
  busy=true;
  try{
    if(!state||Date.now()>=state.end)await rotate();
    else await marks();
    const now=Date.now();
    const current=state.symbols.filter(s=>fresh(s,now));
    for(const s of current)state.lastMarks[s]=market.marks[s];
    for(const a of state.accounts){
      for(const p of Object.values(a.positions)){
        if(!fresh(p.symbol,now))continue;
        const price=market.marks[p.symbol];
        record(protective(a,p,{o:price,h:price,l:price},now),p);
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
function jevSummary(rows,now){
  const j=jevState();
  const pairs=BOTS.filter(b=>b.jev).map(b=>{
    const clone=rows.find(r=>r.id===b.id),src=rows.find(r=>r.id===b.source),since=state?.curves[b.id]?.[0]?.[0]??now;
    const base=valueAt(state?.curves[b.source],since)??RULES.capital;
    let peak=base,dd=0;
    for(const [t,v] of [...(state?.curves[b.source]||[]).filter(([t])=>t>=since),[now,src.equity]]){peak=Math.max(peak,v);dd=Math.max(dd,100*(peak-v)/peak);}
    return {id:b.id,source:b.source,since,
      jev:{roi:clone.roi,pnl:clone.pnl,drawdown:clone.drawdown,exits:clone.jevExits,count:clone.count},
      original:{roi:(src.equity/base-1)*100,pnl:src.equity-base,drawdown:dd,count:src.count}};
  });
  return {enabled:Boolean(jevCfg.key),missing:JEV_MISSING,threshold:jevCfg.threshold,budget:jevCfg.dailyBudget,used:j?.used||0,day:j?.day,
    letRunShadow:jevCfg.letRunShadow,letRunThreshold:jevCfg.letRunThreshold,
    calls:j?.calls||0,errors:j?.errors||0,lastError:j?.lastError||null,startedAt:j?.startedAt,pairs,
    log:(j?.log||[]).slice(0,20).map(({at,bot,symbol,side,triggers,parsed,status,pnl})=>({at,bot,symbol,side,triggers,
      pExit:parsed?.pExit??null,pLetRun:parsed?.pLetRun??null,choice:parsed?.choice??null,status,pnl}))};
}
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
    dayAgo:Object.fromEntries(BOTS.map(b=>[b.id,valueAt(state?.curves[b.id],now-86400000)])),jev:jevSummary(rows,now),online:!market.error&&now-market.successfulAt<20000,error:market.error,updated:market.successfulAt||null,
  };
}
async function chart(symbol,interval){
  const key=symbol+':'+interval, cached=chartCache.get(key);
  if(cached&&Date.now()-cached.updated<4000)return cached;
  if(!chartInflight.has(key)){
    const request=fetchBars(symbol,interval,{limit:180}).then(rows=>{
      if(!rows.length)throw new Error('Cặp này chưa có dữ liệu nến');
      const result={symbol,interval,rows,updated:Date.now()};chartCache.set(key,result);return result;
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
    let records=[];
    try{
      if(existsSync(JEV_LOG)){
        for(const line of readFileSync(JEV_LOG,'utf8').split('\n').filter(Boolean)){
          try{records.push(JSON.parse(line));}
          catch{console.warn('Bỏ qua một dòng nhật ký Jev không hợp lệ');}
        }
      }
    }
    catch(error){console.error('Không đọc được phản hồi Jev đã ghi',error.message);}
    records=records.filter(r=>r&&typeof r==='object');
    const result={...backtest(symbols,data,start,end,replayHooks(BOTS,records.filter(r=>r.parsed),jevCfg)),
      letRun:letRunReport(data,start,end,records),coverage,expected:days*288};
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
  const file=p==='/'?'index.html':p.slice(1);
  if(!Object.hasOwn(assets,file))return new Response('Not found',{status:404});
  return new Response(assets[file],{headers:{'Content-Type':({'index.html':'text/html','app.js':'text/javascript','style.css':'text/css'})[file]+'; charset=utf-8','X-Content-Type-Options':'nosniff','Cache-Control':'no-cache','Content-Security-Policy':"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; frame-ancestors 'none'"}});
}
const port=Number(process.env.PORT||3000);
if(typeof Bun!=='undefined')Bun.serve({port,hostname:'0.0.0.0',idleTimeout:90,fetch:route});
else{
  const {createServer}=await import('node:http');
  createServer(async(req,res)=>{
    try{
      const response=await route(new Request('http://127.0.0.1'+req.url,{method:req.method}));
      res.writeHead(response.status,Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    }catch(error){console.error(error.message);res.writeHead(500);res.end();}
  }).listen(port,'0.0.0.0');
}
console.log('Futures Arena listening on port '+port);
cycle();
setInterval(cycle,4000);
