// Jev (TypeSafe System One) chỉ quyết định thoát sớm cho các bản sao trong bảng "Bot Jev".
// Vào lệnh, sizing, SL/TP, thanh lý, giá khớp, phí và trượt giá vẫn do engine.mjs xử lý.
import { RULES, STEP, close, protective } from './engine.mjs';

const num=(v,d)=>{const n=Number(v);return Number.isFinite(n)&&v!==''&&v!==undefined?n:d;};
export function jevConfig(env=process.env){
  return {
    key:env.JEV_API_KEY||'',
    url:env.JEV_API_URL||'https://api.typesafe.ai/v1/systemone',
    model:env.JEV_MODEL||'jev-latest',
    threshold:num(env.JEV_EXIT_THRESHOLD,0.75),      // xác suất EXIT_EARLY tối thiểu
    minHoldMs:num(env.JEV_MIN_HOLD_MIN,10)*60000,     // lần xét đầu sau khi mở ít nhất 10 phút
    cooldownMs:num(env.JEV_COOLDOWN_MIN,15)*60000,    // tối đa 1 lần đánh giá mỗi vị thế trong 15 phút
    progress:num(env.JEV_PROGRESS,0.5),               // đi được 50% quãng đường tới SL hoặc TP
    dailyBudget:num(env.JEV_DAILY_BUDGET,60),         // lượt đánh giá vị thế mỗi ngày cho cả 5 bot
    timeoutMs:num(env.JEV_TIMEOUT_MS,8000),
    maxAgeMs:num(env.JEV_MAX_AGE_MS,90000),           // phản hồi quá hạn này thì bỏ
  };
}
export const dayKey=t=>new Date(t+7*3600000).toISOString().slice(0,10); // ngày theo giờ Việt Nam
export const replayKey=(botId,symbol,side,bar)=>botId+'|'+symbol+'|'+side+'|'+bar;

const pct=(a,b)=>b?100*(a-b)/Math.abs(b):0;
const avg=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:0;
const r2=v=>Math.round(v*100)/100;
// PnL sau phí nếu đóng ở price: trượt giá + phí đóng + phí mở đã trả
export function netIfClosed(p,price){
  const exit=price*(1-p.side*RULES.slippage);
  return Math.max(-p.margin,p.side*p.qty*(exit-p.entry)-p.qty*exit*RULES.fee)-p.fee;
}
function ema(values,n){const k=2/(n+1);let e=values[0];const out=[e];for(let i=1;i<values.length;i++){e+=(values[i]-e)*k;out.push(e);}return out;}

// Điều kiện kích hoạt đánh giá. bars: nến 5m đã đóng (mới nhất cuối), cần ≥ 25 nến.
export function triggers(p,bars,cfg){
  const x=bars.at(-1),price=x.c,side=p.side,out=[];
  const toStop=Math.abs(p.entry-p.stop),toTake=Math.abs(p.take-p.entry);
  const sl=toStop?side*(p.entry-price)/toStop:0,tp=toTake?side*(price-p.entry)/toTake:0;
  const bands=v=>[cfg.progress,(1+cfg.progress)/2,0.9].filter(b=>v>=b).length;
  const bandSL=bands(sl),bandTP=bands(tp),last=p.jev||{};
  if(bandSL>(last.bandSL||0))out.push('Giá đi '+Math.round(sl*100)+'% quãng đường tới SL');
  if(bandTP>(last.bandTP||0))out.push('Giá đi '+Math.round(tp*100)+'% quãng đường tới TP');
  const closes=bars.map(b=>b.c),e=ema(closes,20),n=bars.length;
  if(side*(closes[n-2]-e[n-2])>0&&side*(closes[n-1]-e[n-1])<0)out.push('Nến 5m đóng cắt ngược EMA 20');
  const against=b=>side*(b.c-b.o)<0;
  if(n>=5&&bars.slice(-3).every(against)&&!against(bars[n-4]))out.push('3 nến 5m liên tiếp đóng ngược chiều vị thế');
  const atr=avg(bars.slice(-13,-1).map(b=>b.h-b.l)),vol=avg(bars.slice(-49,-1).map(b=>b.v));
  if(against(x)&&Math.abs(x.c-x.o)>1.2*atr&&x.v>2*vol)out.push('Nến 5m ngược chiều thân dài, khối lượng > 2× trung bình');
  return {list:out,bandSL,bandTP,priority:Math.max(sl,tp),sl,tp};
}

// Chọn vị thế cần hỏi Jev sau khi nến 5m đóng. barsOf(symbol) trả nến 5m đã đóng.
export function candidates(accounts,bots,barsOf,cfg,remaining){
  const out=[];
  accounts.forEach((a,i)=>{
    if(!bots[i].jev)return;
    for(const p of Object.values(a.positions)){
      const bars=barsOf(p.symbol);
      if(!bars||bars.length<25)continue;
      const x=bars.at(-1),closedAt=x.t+STEP;
      if(closedAt-p.t<cfg.minHoldMs)continue;
      if(p.jev?.bar===x.t)continue;                               // không gửi lại trên cùng một nến
      if(p.jev?.at&&closedAt-p.jev.at<cfg.cooldownMs)continue;    // cooldown mỗi vị thế
      const tr=triggers(p,bars,cfg);
      if(tr.list.length)out.push({a,bot:bots[i],p,bars,bar:x.t,closedAt,...tr});
    }
  });
  return out.sort((u,v)=>v.priority-u.priority).slice(0,Math.max(0,remaining)); // ưu tiên vị thế gần SL/TP hơn
}
// Đánh dấu đã đánh giá ngay khi gửi (kể cả khi API lỗi) để giữ cooldown
export function markSent(c){c.p.jev={bar:c.bar,at:c.closedAt,bandSL:Math.max(c.bandSL,c.p.jev?.bandSL||0),bandTP:Math.max(c.bandTP,c.p.jev?.bandTP||0),n:(c.p.jev?.n||0)+1};}

export function positionState(c){
  const {p,bot,bars}=c,x=bars.at(-1),price=x.c,net=netIfClosed(p,price);
  const vol=avg(bars.slice(-49,-1).map(b=>b.v))||1,e=ema(bars.map(b=>b.c),20).at(-1);
  return {
    bot:bot.name,strategy:bot.strategy,strategy_rule:bot.description,
    side:p.side>0?'Long':'Short',leverage:p.leverage,
    holding_minutes:Math.round((c.closedAt-p.t)/60000),
    pnl_after_fees_usdt:r2(net),pnl_after_fees_pct_of_margin:r2(100*net/p.margin),
    price_to_stop_loss_pct:r2(Math.abs(pct(p.stop,price))),price_to_take_profit_pct:r2(Math.abs(pct(p.take,price))),
    progress_toward_stop_loss_pct:Math.round(Math.max(0,c.sl)*100),progress_toward_take_profit_pct:Math.round(Math.max(0,c.tp)*100),
    review_triggers:c.list,
    closed_5m_candles:{
      return_last_15m_pct:r2(pct(price,bars.at(-4).c)),return_last_60m_pct:r2(pct(price,bars.at(-13).c)),
      atr_12_pct:r2(100*avg(bars.slice(-12).map(b=>b.h-b.l))/price),
      volume_last_15m_vs_4h_avg:r2(avg(bars.slice(-3).map(b=>b.v))/vol),
      close_vs_ema20_pct:r2(pct(price,e)),
      last_6:bars.slice(-6).map(b=>({change_pct:r2(pct(b.c,b.o)),range_pct:r2(100*(b.h-b.l)/b.o),volume_vs_avg:r2(b.v/vol)})),
    },
  };
}
const CRITERIA={
  HOLD:'Keep the position open. Its fixed stop-loss and take-profit stay in charge; nothing in the closed candles shows the trade idea has failed.',
  EXIT_EARLY:'Close the position now at market, before stop-loss or take-profit, because the closed candles show momentum has turned against the position or the remaining reward no longer justifies the risk of reaching the stop-loss.',
};
// Gom mọi vị thế vào một request; mỗi vị thế một câu hỏi Choice riêng, trả kết quả riêng
export function buildRequest(items,cfg){
  const state={context:'Simulated USDT perpetual futures. Each entry in `positions` is one open position held by a rule-based bot. Prices and volumes come from closed 5-minute candles. PnL already includes estimated fees and slippage.',positions:{}},questions={};
  items.forEach((c,i)=>{
    const k='p'+i;state.positions[k]=positionState(c);
    questions[k]={type:'choice',instructions:'For the position `positions.'+k+'`, should the bot keep holding it under its stop-loss and take-profit, or close it early right now?',criteria:CRITERIA};
  });
  return {model:cfg.model,state,questions};
}
export function parseAnswer(ans){
  if(!ans||ans.type!=='choice'||!['HOLD','EXIT_EARLY'].includes(ans.choice))return null;
  const pr=ans.probabilities||{},pExit=Number(pr.EXIT_EARLY),pHold=Number(pr.HOLD);
  if(!(pExit>=0&&pExit<=1)||!(pHold>=0&&pHold<=1))return null;
  return {choice:ans.choice,pExit,pHold};
}
export const wantsExit=(parsed,cfg)=>Boolean(parsed&&parsed.choice==='EXIT_EARLY'&&parsed.pExit>=cfg.threshold);

export async function askJev(items,cfg,fetchImpl=fetch){
  const r=await fetchImpl(cfg.url,{method:'POST',headers:{authorization:'Bearer '+cfg.key,'content-type':'application/json'},body:JSON.stringify(buildRequest(items,cfg)),signal:AbortSignal.timeout(cfg.timeoutMs)});
  if(!r.ok)throw new Error('Jev HTTP '+r.status);
  const d=await r.json();
  return items.map((_,i)=>parseAnswer(d?.answers?.['p'+i]));
}

// Áp một quyết định. Kiểm tra lại ID vị thế, độ mới, rồi SL/TP/thanh lý trước khi đóng.
export function applyDecision(a,item,parsed,ctx,cfg){
  const p=a.positions[item.symbol];
  if(!p||p.pid!==item.pid)return {status:'stale_position'};
  if(!ctx.fresh||ctx.bar!==item.bar||ctx.now-item.sentAt>cfg.maxAgeMs)return {status:'stale_data'};
  const guard=protective(a,p,{o:ctx.price,h:ctx.price,l:ctx.price},ctx.now);
  if(guard)return {status:'protected',event:guard};
  if(!parsed)return {status:'invalid'};
  if(!wantsExit(parsed,cfg))return {status:'hold'};
  const event=close(a,p,ctx.price,ctx.now,'jev_exit');
  a.jevExits=(a.jevExits||0)+1;
  (a.jevLock??={})[item.symbol]=p.side;
  return {status:'exit',event};
}

// Backtest: replay phản hồi Jev đã ghi. Thiếu phản hồi thì vị thế giữ theo luật gốc.
export function replayHooks(bots,records,cfg){
  // records: mảng phản hồi đã ghi, hoặc hàm key → phản hồi (dùng trong kiểm thử)
  const lookup=typeof records==='function'?records:(m=>k=>m.get(k))(new Map(records.map(r=>[r.key,r])));
  const budget={};let pending=[];const stats={reviews:0,replayed:0,missing:0,exits:0};
  return {
    atOpen({accounts,bars,t}){
      const events=[];
      for(const it of pending){
        const b=bars[it.symbol];if(!b)continue;
        const res=applyDecision(accounts[it.index],it,it.parsed,{price:b.o,now:t,fresh:true,bar:it.bar},{...cfg,maxAgeMs:Infinity});
        if(res.event)events.push(res.event);
        if(res.status==='exit')stats.exits++;
      }
      pending=[];return events;
    },
    atClose({accounts,t,closed}){
      const day=dayKey(t),used=budget[day]||0,list=candidates(accounts,bots,closed,cfg,cfg.dailyBudget-used);
      budget[day]=used+list.length;
      for(const c of list){
        markSent(c);stats.reviews++;
        const rec=lookup(replayKey(c.a.id,c.p.symbol,c.p.side,c.bar));
        if(!rec){stats.missing++;continue;}
        stats.replayed++;
        pending.push({index:accounts.indexOf(c.a),symbol:c.p.symbol,pid:c.p.pid,bar:c.bar,sentAt:t,parsed:rec.parsed});
      }
    },
    result:()=>({jev:{...stats,evaluated:stats.replayed>0,note:stats.replayed?'Đã replay '+stats.replayed+'/'+stats.reviews+' lượt đánh giá từ phản hồi Jev đã ghi; '+stats.missing+' lượt thiếu phản hồi nên giữ theo luật gốc.':'Chưa có phản hồi Jev đã ghi cho giai đoạn này: chưa đánh giá được tác động của Jev, bản sao chạy giống hệt bot gốc.'}}),
  };
}
