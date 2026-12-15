import { AUTONOMOUS_BOT, LOOKBACK, RULES, STEP, account, close, metrics, protective, updateRisk } from './engine.mjs';
import { askAI, critique, execute, marketContext, memory, plan } from './autonomous.mjs';

export const SYMBOL = 'BTCUSDT';
export const BAR_COUNT = 3 * 24 * 12;
export const WARMUP_BARS = 66;
export const REVIEW_COUNT = (BAR_COUNT - WARMUP_BARS) / 2;

export async function loadBars(end, fetchImpl=fetch, base=process.env.BINANCE_FUTURES_URL || 'https://fapi.binance.com'){
  const start=end-BAR_COUNT*STEP;
  const url=new URL('/fapi/v1/klines',base);
  url.search=new URLSearchParams({symbol:SYMBOL,interval:'5m',startTime:start,endTime:end-1,limit:BAR_COUNT});
  const response=await fetchImpl(url,{signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw new Error('Binance HTTP '+response.status);
  const rows=await response.json();
  if(!Array.isArray(rows)||rows.length!==BAR_COUNT)throw new Error('Cần đủ '+BAR_COUNT+' nến BTC 5 phút');
  return rows.map((row,i)=>{
    const [t,o,h,l,c,v,closed,q,,tb]=row.map(Number);
    if(t!==start+i*STEP||closed!==t+STEP-1||![o,h,l,c].every(x=>x>0&&Number.isFinite(x))||
       ![v,q,tb].every(x=>x>=0&&Number.isFinite(x))||l>Math.min(o,c)||h<Math.max(o,c)){
      throw new Error('Nến BTC thiếu hoặc không hợp lệ tại '+new Date(start+i*STEP).toISOString());
    }
    return {t,o,h,l,c,v,q,tb};
  });
}

export function newBacktest(bars,model){
  const start=bars[0].t;
  return {version:1, symbol:SYMBOL,start,end:bars.at(-1).t+STEP,model,bars,next:WARMUP_BARS,
    account:account(AUTONOMOUS_BOT),memory:memory(null,start),decisions:[],events:[],
    equity:[[start,RULES.capital]],usage:{openai:0,jev:0,input:0,output:0}};
}

export async function runBacktest(run,{cfg,jev,save,ask=askAI,review=critique}){
  const {bars,account:a,memory:m,usage}=run;
  const risk={...RULES,maxTradeRisk:cfg.maxTradeRisk,maxPortfolioRisk:cfg.maxPortfolioRisk};
  for(let i=run.next;i<bars.length;i+=2){
    const {t:at,o:fill}=bars[i];
    const observed=bars.slice(Math.max(0,i-LOOKBACK),i);
    const previous=observed.at(-1).c, marks={[SYMBOL]:previous};
    const day=observed.slice(-288), prior=observed.at(-289);
    const ticker=prior?{[SYMBOL]:{change:(previous/prior.c-1)*100,volume:day.reduce((sum,b)=>sum+b.q,0)}}:{};
    const context={at,market:marketContext({[SYMBOL]:observed},marks,ticker,at),
      portfolio:{cash:a.cash,...metrics(a,marks),positions:structuredClone(a.positions),history:a.history.slice(0,20)},
      rules:risk,memory:{lessons:m.lessons,recent:m.log.slice(0,6)},
      backtest:'Historical BTCUSDT only. Use only supplied observations. Reviews are every 10 minutes; reviewMinutes and watchPrice have no effect.'};
    const getDecision=async input=>{
      usage.openai++;save(run);
      const {decision,usage:tokens}=await ask(input,cfg);
      usage.input+=tokens.input;usage.output+=tokens.output;
      return decision;
    };
    let decision=await getDecision(context), critic=null;
    if(decision.action==='INSPECT'&&decision.symbol===SYMBOL){
      context.inspection={symbol:SYMBOL,candles:observed.slice(-120)};
      decision=await getDecision({...context,instruction:'Inspection supplied. Choose a final action; do not INSPECT again.'});
    }
    if(decision.symbol===SYMBOL&&['OPEN','ADD','MODIFY'].includes(decision.action)){
      usage.jev++;save(run);
      try{critic=await review(context,decision,jev);}
      catch{critic={approved:false,choice:'ERROR',confidence:null};}
    }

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
