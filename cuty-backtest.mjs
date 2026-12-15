import { AUTONOMOUS_BOT, LOOKBACK, RULES, STEP, account, close, metrics, protective, updateRisk } from './engine.mjs';
import { askAI, critique, execute, marketContext, memory, plan, wakeReason, reviewMemory, expireScenarios } from './autonomous.mjs';
import { HIGHER_TIMEFRAMES, HIGHER_WINDOW } from './cuty-timeframes.mjs';
import { beginShadow, advanceShadows } from './cuty-report.mjs';

export const BACKTEST_VERSION = 3;
export const SYMBOL = 'BTCUSDT';
export const BAR_COUNT = 3 * 24 * 12;
export const WARMUP_BARS = LOOKBACK;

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

export function newBacktest(bars,model,higher,warmup,{mode='latest',tradeStart=bars[0].t}={}){
  const start=bars[0].t, next=(tradeStart-start)/STEP;
  if(!Number.isInteger(next)||next<0||next>=bars.length||warmup?.length!==WARMUP_BARS||
     warmup.some((bar,i)=>bar.t!==start+(i-WARMUP_BARS)*STEP)||bars.some((bar,i)=>bar.t!==start+i*STEP)){
    throw new Error('Thiếu nến khởi tạo hoặc thời điểm bắt đầu không hợp lệ.');
  }
  return {version:BACKTEST_VERSION,mode,symbol:SYMBOL,start,tradeStart,simulatedAt:tradeStart,
    end:bars.at(-1).t+STEP,model,warmup,bars,higher,next,
    account:account(AUTONOMOUS_BOT),memory:memory(null,tradeStart),decisions:[],events:[],
    equity:[[tradeStart,RULES.capital]],usage:{openai:0,jev:0,input:0,output:0}};
}

// Only closed candles and the last observed price enter the AI request.
// The current bar (including its opening price) is used only after both replies.
function reviewContext(run,observed,marks,at,wake,cfg){
  const a=run.account,day=observed.slice(-288),prior=observed.at(-289);
  const ticker={[SYMBOL]:{change:(marks[SYMBOL]/prior.c-1)*100,volume:day.reduce((sum,b)=>sum+b.q,0)}};
  const market=marketContext({[SYMBOL]:observed},marks,ticker,at,run.higher);
  const frames=market[SYMBOL]?.frames;
  if(!frames||['m5','m15','h1','h4'].some(tf=>!Number.isFinite(frames[tf]?.ema200))){
    throw new Error('Thiếu lịch sử đa khung tại '+new Date(at).toISOString());
  }
  return {at,market,wakeReason:wake,
    portfolio:{cash:a.cash,...metrics(a,marks),positions:structuredClone(a.positions),history:a.history.slice(0,20)},
    rules:{...RULES,maxTradeRisk:cfg.maxTradeRisk,maxPortfolioRisk:cfg.maxPortfolioRisk},
    memory:reviewMemory(run.memory,at),
    backtest:'Historical BTCUSDT only. Reviews and price alerts are checked at closed M5 boundaries. Use only supplied observations.'};
}

export async function runBacktest(run,{cfg,jev,save,signal,ask=askAI,review=critique}){
  const {bars,account:a,memory:m,usage}=run;
  const history=run.warmup.concat(bars);
  for(let i=run.next;i<bars.length;i++){
    signal?.throwIfAborted();
    const bar=bars[i],at=bar.t,last=history[WARMUP_BARS+i-1];
    const marks={[SYMBOL]:last.c},closed={[SYMBOL]:last};
    const wake=wakeReason(m,marks,at,closed);
    if(wake){
      const observed=history.slice(i,i+WARMUP_BARS);
      const context=reviewContext(run,observed,marks,at,wake,cfg);
      const getDecision=async input=>{
        signal?.throwIfAborted();
        usage.openai++;save(run);
        const {decision,usage:tokens}=await ask(input,cfg,undefined,signal);
        signal?.throwIfAborted();
        usage.input+=tokens.input;usage.output+=tokens.output;
        return decision;
      };
      let decision=await getDecision(context),critic=null;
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

      // Commit the decision, its memory and the fill bar together. No await after this point.
      const entry={at,wake,decision,critic},fill=bar.o;
      const position=a.positions[SYMBOL];
      const gapExit=position&&protective(a,position,{o:fill,h:fill,l:fill},at);
      let result;
      if(gapExit){
        run.events.push(gapExit);
        result={status:'protected'};
      }else if(decision.action!=='HOLD'&&Math.abs(fill/last.c-1)>.003){
        result={status:'stale',reason:'Giá mở nến kế lệch hơn 0,3% so với giá lúc đánh giá'};
      }else{
        const ctx={marks:{[SYMBOL]:fill},symbols:[SYMBOL],now:at,cfg,approved:critic?.approved===true};
        beginShadow(run,entry,ctx);
        result=execute(a,decision,ctx);
        run.events.push(...result.events);
      }
      entry.status=result.status;
      entry.reason=result.reason??null;
      entry.scenarioEvents=plan(m,decision,marks,at,{status:result.status,observations:closed});
      entry.nextAt=m.nextAt;
      run.decisions.push(entry);
      const {shadow,...logEntry}=entry;
      m.log.unshift(logEntry);m.log=m.log.slice(0,60);
    }

    // Even while the AI sleeps, every 5m candle can close a position.
    const closeAt=at+STEP-1,position=a.positions[SYMBOL];
    if(position){
      const exit=protective(a,position,bar,closeAt);
      if(exit)run.events.push(exit);
      else if(closeAt===run.end-1)run.events.push(close(a,position,bar.c,closeAt,'backtest_end'));
    }
    advanceShadows(run,bar);
    const currentMarks={[SYMBOL]:bar.c};
    updateRisk(a,currentMarks);
    run.equity.push([closeAt,metrics(a,currentMarks).equity]);
    run.next=i+1;run.simulatedAt=at+STEP;
    if(run.next===bars.length){
      run.finalScenarioEvents=expireScenarios(m,run.end);
      run.result=metrics(a,currentMarks);
    }
    if(wake||run.result)save(run);
  }
  return run;
}
