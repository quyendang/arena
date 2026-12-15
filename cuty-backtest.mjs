import { AUTONOMOUS_BOT, LOOKBACK, RULES, STEP, account, close, metrics, protective, updateRisk } from './engine.mjs';
import { askAI, critique, execute, marketContext, memory, plan } from './autonomous.mjs';
import { HIGHER_TIMEFRAMES, HIGHER_WINDOW } from './cuty-timeframes.mjs';

export const BACKTEST_VERSION = 2;
export const SYMBOL = 'BTCUSDT';
export const BAR_COUNT = 3 * 24 * 12;
export const WARMUP_BARS = 66;
export const REVIEW_COUNT = (BAR_COUNT - WARMUP_BARS) / 2;

async function loadRange(start,end,interval,step,{fetchImpl=fetch,base=process.env.BINANCE_FUTURES_URL||'https://fapi.binance.com',signal}={}){
  const count=(end-start)/step;
  const url=new URL('/fapi/v1/klines',base);
  url.search=new URLSearchParams({symbol:SYMBOL,interval,startTime:start,endTime:end-1,limit:count});
  const timeout=AbortSignal.timeout(15000);
  const response=await fetchImpl(url,{signal:signal?AbortSignal.any([signal,timeout]):timeout});
  if(!response.ok)throw new Error('Binance HTTP '+response.status);
  const rows=await response.json();
  if(!Array.isArray(rows)||rows.length!==count)throw new Error('Cần đủ '+count+' nến BTC '+interval);
  return rows.map((row,i)=>{
    const [t,o,h,l,c,v,closed,q,,tb]=row.map(Number);
    if(t!==start+i*step||closed!==t+step-1||![o,h,l,c].every(x=>x>0&&Number.isFinite(x))||
       ![v,q,tb].every(x=>x>=0&&Number.isFinite(x))||l>Math.min(o,c)||h<Math.max(o,c)){
      throw new Error('Nến BTC thiếu hoặc không hợp lệ tại '+new Date(start+i*step).toISOString());
    }
    return {t,o,h,l,c,v,q,tb};
  });
}

export function loadBars(end,fetchImpl,base,signal){
  return loadRange(end-BAR_COUNT*STEP,end,'5m',STEP,{fetchImpl,base,signal});
}

export async function loadHigherHistory(start,end,options){
  const frames=await Promise.all(Object.entries(HIGHER_TIMEFRAMES).map(async ([key,{interval,step}])=>{
    const from=Math.floor(start/step)*step-HIGHER_WINDOW*step;
    const to=Math.floor(end/step)*step;
    return [key,await loadRange(from,to,interval,step,options)];
  }));
  return {[SYMBOL]:Object.fromEntries(frames)};
}

export function newBacktest(bars,model,higher={}){
  const start=bars[0].t;
  return {version:BACKTEST_VERSION, symbol:SYMBOL,start,end:bars.at(-1).t+STEP,model,bars,higher,next:WARMUP_BARS,
    account:account(AUTONOMOUS_BOT),memory:memory(null,start),decisions:[],events:[],
    equity:[[start,RULES.capital]],usage:{openai:0,jev:0,input:0,output:0}};
}

export async function runBacktest(run,{cfg,jev,save,signal,ask=askAI,review=critique}){
  const {bars,account:a,memory:m,usage}=run;
  const risk={...RULES,maxTradeRisk:cfg.maxTradeRisk,maxPortfolioRisk:cfg.maxPortfolioRisk};
  for(let i=run.next;i<bars.length;i+=2){
    signal?.throwIfAborted();
    const {t:at,o:fill}=bars[i];
    const observed=bars.slice(Math.max(0,i-LOOKBACK),i);
    const previous=observed.at(-1).c, marks={[SYMBOL]:previous};
    const day=observed.slice(-288), prior=observed.at(-289);
    const ticker=prior?{[SYMBOL]:{change:(previous/prior.c-1)*100,volume:day.reduce((sum,b)=>sum+b.q,0)}}:{};
    const context={at,market:marketContext({[SYMBOL]:observed},marks,ticker,at,run.higher),
      portfolio:{cash:a.cash,...metrics(a,marks),positions:structuredClone(a.positions),history:a.history.slice(0,20)},
      rules:risk,memory:{lessons:m.lessons,recent:m.log.slice(0,6)},
      backtest:'Historical BTCUSDT only. Use only supplied observations. Reviews are every 10 minutes; reviewMinutes and watchPrice have no effect.'};
    const getDecision=async input=>{
      signal?.throwIfAborted();
      usage.openai++;save(run);
      const {decision,usage:tokens}=await ask(input,cfg,undefined,signal);
      signal?.throwIfAborted();
      usage.input+=tokens.input;usage.output+=tokens.output;
      return decision;
    };
    let decision=await getDecision(context), critic=null;
    if(decision.action==='INSPECT'&&decision.symbol===SYMBOL){
      context.inspection={symbol:SYMBOL,candles:observed.slice(-120)};
      decision=await getDecision({...context,instruction:'Inspection supplied. Choose a final action; do not INSPECT again.'});
    }
    if(decision.symbol===SYMBOL&&['OPEN','ADD','MODIFY'].includes(decision.action)){
      signal?.throwIfAborted();
      usage.jev++;save(run);
      try{critic=await review(context,decision,jev,undefined,signal);}
      catch{signal?.throwIfAborted();critic={approved:false,choice:'ERROR',confidence:null};}
    }

    signal?.throwIfAborted();
    const events=[];
    const existing=a.positions[SYMBOL];
    const gapExit=existing&&protective(a,existing,{o:fill,h:fill,l:fill},at);
    if(gapExit)events.push(gapExit);
    let result={status:'protected'};
    if(!gapExit){
      if(decision.action!=='HOLD'&&Math.abs(fill/previous-1)>.003){
        result={status:'stale',reason:'Giá mở nến kế lệch hơn 0,3% so với giá lúc đánh giá'};
      }else{
        result=execute(a,decision,{marks:{[SYMBOL]:fill},symbols:[SYMBOL],now:at,cfg,approved:critic?.approved===true});
        events.push(...result.events);
        if(['executed','hold'].includes(result.status))plan(m,decision,marks,at,cfg,Boolean(a.positions[SYMBOL]));
      }
    }
    for(const bar of bars.slice(i,i+2)){
      const position=a.positions[SYMBOL], closeAt=bar.t+STEP-1;
      if(position){
        const exit=protective(a,position,bar,closeAt);
        if(exit)events.push(exit);
      }
      if(closeAt===run.end-1&&a.positions[SYMBOL]){
        events.push(close(a,a.positions[SYMBOL],bar.c,closeAt,'backtest_end'));
      }
      const currentMarks={[SYMBOL]:bar.c};
      updateRisk(a,currentMarks);
      run.equity.push([closeAt,metrics(a,currentMarks).equity]);
    }
    const entry={at,decision,critic,status:result.status,reason:result.reason??null};
    run.decisions.push(entry);
    run.events.push(...events);
    m.log.unshift(entry);m.log=m.log.slice(0,60);
    run.next=i+2;
    if(run.next===bars.length)run.result=metrics(a,{[SYMBOL]:bars.at(-1).c});
    save(run);
  }
  return run;
}
