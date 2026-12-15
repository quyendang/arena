import { AUTONOMOUS_BOT, STEP, account, close, protective } from './engine.mjs';
import { execute } from './autonomous.mjs';

// Only a valid OPEN blocked by Jev is a useful counterfactual. The caller has
// already checked the gap and quote freshness. All other checks still apply.
export function beginShadow(run,entry,ctx){
  const {decision,critic}=entry;
  if(decision.action!=='OPEN'||ctx.approved||critic?.approved!==false)return;
  const {choice,confidence}=critic;
  if(!Number.isFinite(confidence)||confidence<0||confidence>1)return;
  if(choice!=='REJECT'&&!(choice==='APPROVE'&&confidence<0.8))return;

  const copy=structuredClone(run.account);
  if(execute(copy,decision,{...ctx,approved:true}).status!=='executed')return;
  entry.shadow={pending:true};
  (run.pendingShadows??=[]).push({index:run.decisions.length,position:copy.positions[decision.symbol]});
}

// Each shadow has its own fixed protection. Only the position and its review
// index survive a checkpoint, so overlapping proposals cannot share capital.
export function advanceShadows(run,bar){
  if(!run.pendingShadows?.length)return;
  const at=bar.t+STEP-1;
  run.pendingShadows=run.pendingShadows.filter(({index,position})=>{
    const paper=account(AUTONOMOUS_BOT);
    paper.positions[position.symbol]=position;
    let exit=protective(paper,position,bar,at);
    if(!exit&&at===run.end-1)exit=close(paper,position,bar.c,at,'backtest_end');
    if(!exit)return true;
    run.decisions[index].shadow={entry:position.entry,exit:exit.price,pnl:exit.pnl,type:exit.type,t:exit.t};
    return false;
  });
}

// Engine counts REDUCE as an exit. A trade here spans OPEN through the final
// exit, including all partial closes, even when the account history is capped.
function closedTrades(events){
  const partial=new Map();
  let closed=0,wins=0,total=0;
  for(const {type,symbol,pnl} of events){
    if(!Number.isFinite(pnl))continue;
    const net=(partial.get(symbol)??0)+pnl;
    if(type==='ai_reduce'){
      partial.set(symbol,net);
      continue;
    }
    partial.delete(symbol);
    closed++;
    if(net>0)wins++;
    total+=net;
  }
  return {closed,winRate:closed?100*wins/closed:null,avgPnl:closed?total/closed:null};
}

export function summarize(run){
  const reviews=run.decisions??[];
  const holdReasons=new Map(),strategies=new Map();
  const tally=(map,key)=>map.set(key,(map.get(key)??0)+1);
  const scenarios={created:0,triggered:0,cancelled:0,expired:0};
  const countEvents=events=>{
    for(const {type} of events??[])if(Object.hasOwn(scenarios,type))scenarios[type]++;
  };
  const shadow={total:0,wins:0,losses:0,flat:0,pnl:0,pending:0};
  const stats={reviews:reviews.length,holds:0,proposals:0,long:0,short:0,opens:0,
    approvals:0,rejections:0,belowThreshold:0,errors:0,scenarios,shadow};
  for(const {decision:d,critic,status,scenarioEvents,shadow:outcome} of reviews){
    countEvents(scenarioEvents);
    if(d?.strategy)tally(strategies,d.strategy);
    if(d?.action==='HOLD'){
      stats.holds++;
      tally(holdReasons,d.holdReason||'Chưa phân loại');
    }
    if(d?.action!=='OPEN')continue;
    stats.proposals++;
    if(d.side===1)stats.long++;
    if(d.side===-1)stats.short++;
    if(status==='executed')stats.opens++;
    if(critic?.approved)stats.approvals++;
    else if(critic?.choice==='REJECT')stats.rejections++;
    else if(critic?.choice==='APPROVE')stats.belowThreshold++;
    else if(critic?.choice==='ERROR')stats.errors++;
    if(outcome){
      shadow.total++;
      if(outcome.pending)shadow.pending++;
      else{
        shadow.pnl+=outcome.pnl;
        if(outcome.pnl>0)shadow.wins++;
        else if(outcome.pnl<0)shadow.losses++;
        else shadow.flat++;
      }
    }
  }
  countEvents(run.finalScenarioEvents);
  const elapsed=(run.simulatedAt??run.end)-(run.tradeStart??reviews[0]?.at);
  return {...stats,...closedTrades(run.events??[]),
    holdReasons:Object.fromEntries(holdReasons),strategies:Object.fromEntries(strategies),
    proposalRate:reviews.length?100*stats.proposals/reviews.length:null,
    proposalsPerDay:elapsed>0?stats.proposals*86400000/elapsed:null};
}
