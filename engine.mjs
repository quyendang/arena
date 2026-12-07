export const RULES = Object.freeze({capital:10000, margin:4000, perPosition:1000, leverage:10, maxPositions:4, fee:0.0005, slippage:0.0002, maintenance:0.005});
export const STEP = 300000;
export const LOOKBACK = 480; // 40 giờ nến 5m: đủ cho EMA200, ADX, Ichimoku và nến 1 giờ
// id, tên, chiến lược, mô tả, đòn bẩy, ký quỹ mục tiêu, stop, take, màu, crazy
export const BOTS = [
  ['atlas','Atlas','EMA Crossover','Theo xu hướng khi EMA 9 cắt EMA 26.',3,650,0.016,0.032,'#a69cff',false],
  ['bastion','Bastion','Donchian Breakout','Theo cú phá đỉnh hoặc đáy của 20 nến trước.',4,700,0.018,0.035,'#77d6bc',false],
  ['ranger','Ranger','EMA Trend Pullback','Khi ADX > 25 và giá nằm cùng phía EMA 50/200, chờ giá hồi về EMA 50 rồi lấy lại EMA 21.',3,900,0.025,0.05,'#5fb3ff',false],
  ['kumo','Kumo','Ichimoku TK Cross','Tenkan cắt Kijun khi giá đã ở ngoài mây Ichimoku và ADX > 25.',3,900,0.025,0.05,'#ff8fb8',false],
  ['ember','Ember','Heikin-Ashi Trend','Vào lệnh khi nến Heikin-Ashi đổi màu sau 3 nến ngược, cùng hướng EMA 200 và ADX > 25.',3,900,0.025,0.05,'#ffb35c',false],
  ['summit','Summit','1H EMA 9/21 Cross','Gộp nến 5m thành nến 1 giờ, giao dịch khi EMA 9 cắt EMA 21 lúc đóng nến giờ.',3,900,0.03,0.06,'#8fd16a',false],
  ['meridian','Meridian','MACD + EMA 200','MACD cắt đường tín hiệu dưới 0 khi giá trên EMA 200 (và ngược lại), chỉ khi ADX > 25.',3,900,0.025,0.05,'#c9a7ff',false],
  ['blackout','Blackout','Volatility Squeeze','Theo cú bung biên khi Bollinger nén vào Keltner rồi mở rộng với lực giá.',9,950,0.013,0.035,'#f98f9a',true],
  ['thrust','Thrust','Volume Thrust','Theo nến thân dài hơn 1,5× ATR với khối lượng gấp 2,5× trung bình, cùng xu hướng và ADX > 25.',8,1000,0.025,0.05,'#ff9e76',true],
  ['nomad','Nomad','Turtle 55 Breakout','Phá đỉnh hoặc đáy 55 nến (quy tắc Turtle) cùng hướng EMA 50/200, chỉ khi ADX > 25.',6,1000,0.025,0.06,'#6fe0e8',true]
].map(([id,name,strategy,description,leverage,margin,stop,take,color,crazy])=>({id,name,strategy,description,leverage,targetMargin:margin,stop,take,color,crazy}));

const mean = a => a.reduce((sum,x)=>sum+x,0)/a.length;
const std = (a,m=mean(a)) => Math.sqrt(mean(a.map(x=>(x-m)**2)));
const ema = (a,n) => a.reduce((last,x,i)=>i ? last+(x-last)*2/(n+1) : x,0);
function emaSeries(a,n){const k=2/(n+1),out=[a[0]];for(let i=1;i<a.length;i++)out.push(out[i-1]+(a[i]-out[i-1])*k);return out;}
function tr(a){
  return a.slice(1).map((c,i)=>Math.max(c.h-c.l,Math.abs(c.h-a[i].c),Math.abs(c.l-a[i].c)));
}
// ADX/DMI Wilder 14, trả giá trị ở nến cuối
function adx(a,n=14){
  let atr=0,plus=0,minus=0,value=0;
  for(let i=1;i<a.length;i++){
    const up=a[i].h-a[i-1].h,down=a[i-1].l-a[i].l,range=Math.max(a[i].h-a[i].l,Math.abs(a[i].h-a[i-1].c),Math.abs(a[i].l-a[i-1].c));
    atr+=range-atr/n;plus+=(up>down&&up>0?up:0)-plus/n;minus+=(down>up&&down>0?down:0)-minus/n;
    const pdi=atr?plus/atr:0,mdi=atr?minus/atr:0,dx=pdi+mdi?100*Math.abs(pdi-mdi)/(pdi+mdi):0;
    value=i<=n?dx:(value*(n-1)+dx)/n;
  }
  return value;
}
const cross=(previous,current)=>previous<=0&&current>0?1:previous>=0&&current<0?-1:0;
const bands=a=>{const values=a.slice(-20).map(c=>c.c),m=mean(values),s=2*std(values,m);return [m-s,m+s];};
const high=a=>Math.max(...a.map(c=>c.h)),low=a=>Math.min(...a.map(c=>c.l)),mid=a=>(high(a)+low(a))/2;
function ichimoku(a){
  const n=a.length,line=k=>({tenkan:mid(a.slice(n-k-9,n-k)),kijun:mid(a.slice(n-k-26,n-k))});
  const past=a.slice(0,n-26),spanA=(mid(past.slice(-9))+mid(past.slice(-26)))/2,spanB=mid(past.slice(-52));
  return {now:line(0),before:line(1),top:Math.max(spanA,spanB),bottom:Math.min(spanA,spanB)};
}
function heikinColors(a){
  let open=(a[0].o+a[0].c)/2;
  return a.map(c=>{const close=(c.o+c.h+c.l+c.c)/4,color=close>open?1:-1;open=(open+close)/2;return color;});
}

// Mỗi bot trả 1 (long), -1 (short) hoặc 0. Kết quả xếp theo thứ tự BOTS.
export function signals(a){
  if(a.length<65)return BOTS.map(()=>0);
  const prev=a.slice(0,-1), c=a.at(-1), p=prev.at(-1), closes=a.map(row=>row.c), n=a.length;
  const s={};
  // --- 3 bot giữ lại ---
  const spread=xs=>ema(xs,9)-ema(xs,26);
  s.atlas=cross(spread(closes.slice(0,-1)),spread(closes));
  const hi20=high(prev.slice(-20)),lo20=low(prev.slice(-20));
  s.bastion=c.c>hi20?1:c.c<lo20?-1:0;
  const [lowBand,highBand]=bands(a);
  const squeeze=rows=>{const vals=rows.slice(-20).map(row=>row.c),basis=ema(vals,20),[l,h]=bands(rows),width=1.5*mean(tr(rows.slice(-21)));return l>basis-width&&h<basis+width;};
  s.blackout=squeeze(prev)&&!squeeze(a)?(c.c>highBand?1:c.c<lowBand?-1:0):0;
  // --- 7 bot mới: cần đủ lịch sử cho EMA 200 ---
  if(n>=300){
    const e200=emaSeries(closes,200),e50=emaSeries(closes,50),e21=emaSeries(closes,21);
    const above=c.c>e200[n-1], up=above&&e50[n-1]>e200[n-1], down=!above&&e50[n-1]<e200[n-1];
    if(adx(a)>25){
      const last6=a.slice(-6);
      const touchedLow=last6.some((x,i)=>x.l<=e50[n-6+i]),touchedHigh=last6.some((x,i)=>x.h>=e50[n-6+i]);
      s.ranger=up&&touchedLow&&p.c<=e21[n-2]&&c.c>e21[n-1]?1:down&&touchedHigh&&p.c>=e21[n-2]&&c.c<e21[n-1]?-1:0;
      const k=ichimoku(a);
      s.kumo=k.before.tenkan<=k.before.kijun&&k.now.tenkan>k.now.kijun&&c.c>k.top?1:k.before.tenkan>=k.before.kijun&&k.now.tenkan<k.now.kijun&&c.c<k.bottom?-1:0;
      const ha=heikinColors(a),flip=ha.slice(-4,-1);
      s.ember=ha[n-1]===1&&flip.every(v=>v===-1)&&up?1:ha[n-1]===-1&&flip.every(v=>v===1)&&down?-1:0;
      const e12=emaSeries(closes,12),e26=emaSeries(closes,26),macd=e12.map((v,i)=>v-e26[i]),signal=emaSeries(macd,9);
      const m=cross(macd[n-2]-signal[n-2],macd[n-1]-signal[n-1]);
      s.meridian=m===1&&macd[n-1]<0&&above?1:m===-1&&macd[n-1]>0&&!above?-1:0;
      const atr=mean(a.slice(-15,-1).map(x=>x.h-x.l)),volume=mean(a.slice(-49,-1).map(x=>x.v)),body=c.c-c.o;
      const hi55=high(prev.slice(-55)),lo55=low(prev.slice(-55));
      s.nomad=c.c>hi55&&p.c<=hi55&&up?1:c.c<lo55&&p.c>=lo55&&down?-1:0;
      s.thrust=c.v>2.5*volume&&body>1.5*atr&&up?1:c.v>2.5*volume&&-body>1.5*atr&&down?-1:0;
    }
    // nến 5m cuối cùng của mỗi giờ (mở lúc phút 55)
    if((c.t+STEP)%3600000===0){
      const hourly=[];for(let i=n-1;i>=11;i-=12)hourly.unshift(a[i].c);
      const f=emaSeries(hourly,9),sl=emaSeries(hourly,21);
      s.summit=cross(f.at(-2)-sl.at(-2),f.at(-1)-sl.at(-1));
    }
  }
  return BOTS.map(b=>s[b.id]||0);
}

export function account(bot) {
  return {id:bot.id,cash:RULES.capital,positions:{},count:0,wins:0,liquidations:0,peak:RULES.capital,drawdown:0,history:[],bySymbol:{}};
}
export const unrealized=(p,price)=>p.side*p.qty*(price-p.entry);
export function metrics(a,marks) {
  const positions=Object.values(a.positions);
  const openPnl=positions.reduce((n,p)=>n+unrealized(p,marks[p.symbol]||p.entry),0);
  const equity=a.cash+openPnl;
  return {equity,margin:positions.reduce((n,p)=>n+p.margin,0),positions:positions.length,pnl:equity-RULES.capital,roi:(equity/RULES.capital-1)*100,openPnl,count:a.count,wins:a.wins,liquidations:a.liquidations,drawdown:a.drawdown};
}
export function updateRisk(a,marks){
  const {equity}=metrics(a,marks);
  a.peak=Math.max(a.peak,equity);
  a.drawdown=Math.max(a.drawdown,100*(a.peak-equity)/a.peak);
}
const execution=(price,side)=>price*(1+side*RULES.slippage);
const liquidation=p=>(p.entry-p.side*p.margin/p.qty)/(1-p.side*(RULES.maintenance+RULES.fee));
export function open(a,bot,symbol,side,price,t,marks){
  const m=metrics(a,marks);
  const margin=Math.min(bot.targetMargin,RULES.perPosition,RULES.margin-m.margin,m.equity-m.margin,a.cash-m.margin);
  const fee=margin*bot.leverage*RULES.fee;
  if(a.positions[symbol]||m.positions>=RULES.maxPositions||margin<100||Math.min(a.cash,m.equity)-m.margin<margin+fee)return null;
  const entry=execution(price,side);
  const p={symbol,side,entry,qty:margin*bot.leverage/entry,margin,leverage:bot.leverage,fee,t,stop:entry*(1-side*bot.stop),take:entry*(1+side*bot.take)};
  p.liquidation=liquidation(p);
  a.cash-=fee;
  a.positions[symbol]=p;
  return {id:a.id,symbol,side,price:entry,t,type:'open'};
}
export function close(a,p,price,t,reason){
  const exit=execution(price,-p.side),fee=p.qty*exit*RULES.fee;
  const net=Math.max(-p.margin,unrealized(p,exit)-fee);
  a.cash+=net;
  const pnl=net-p.fee;
  delete a.positions[p.symbol];
  a.count++;
  a.wins+=Number(pnl>0);
  a.liquidations+=Number(reason==='liquidation');
  const stats=a.bySymbol[p.symbol]??={pnl:0,count:0};
  stats.pnl+=pnl;stats.count++;
  (a.history??=[]).unshift({symbol:p.symbol,side:p.side,leverage:p.leverage,margin:p.margin,entry:p.entry,exit,opened:p.t,t,pnl,type:reason});
  if(a.history.length>200)a.history.pop();
  return {id:a.id,symbol:p.symbol,side:p.side,price:exit,pnl,t,type:reason};
}
export function protective(a,p,bar,t){
  const adverse=p.side===1?bar.l:bar.h, favorable=p.side===1?bar.h:bar.l;
  if(p.side*(bar.o-p.liquidation)<=0)return close(a,p,bar.o,t,'liquidation');
  if(p.side*(bar.o-p.stop)<=0)return close(a,p,bar.o,t,'stop');
  if(p.side*(bar.o-p.take)>=0)return close(a,p,bar.o,t,'take');
  if(p.side*(adverse-p.stop)<=0)return close(a,p,p.stop,t,'stop');
  if(p.side*(favorable-p.take)>=0)return close(a,p,p.take,t,'take');
  return null;
}
export function order(a,bot,symbol,side,price,t,marks){
  const p=a.positions[symbol], events=[];
  if(p?.side===-side)events.push(close(a,p,price,t,'reverse'));
  const opened=open(a,bot,symbol,side,price,t,marks);
  if(opened)events.push(opened);
  return events;
}
export function standings(accounts,marks){
  return accounts.map((a,i)=>({...BOTS[i],...metrics(a,marks)}))
    .sort((a,b)=>b.equity-a.equity || a.id.localeCompare(b.id));
}

export function backtest(symbols,data,start,end){
  const accounts=BOTS.map(account), marks={}, pending={}, curves=Object.fromEntries(BOTS.map(b=>[b.id,[]]));
  const recent=[],times=[...new Set(symbols.flatMap(s=>data[s].filter(c=>c.t>=start&&c.t<end).map(c=>c.t)))].sort((a,b)=>a-b);
  const stride=Math.max(1,Math.ceil(times.length/140)), byTime={};
  for(const s of symbols)byTime[s]=new Map(data[s].map((c,i)=>[c.t,i]));
  for(const [n,t] of times.entries()){
    const bars={};
    for(const s of symbols){
      const i=byTime[s].get(t);
      if(i!==undefined){bars[s]=data[s][i];marks[s]=bars[s].o;}
    }
    function add(e){if(e){recent.unshift(e);if(recent.length>100)recent.pop();}}
    for(const a of accounts)for(const p of Object.values(a.positions)){
      const b=bars[p.symbol];
      if(b)add(protective(a,p,{o:b.o,h:b.o,l:b.o},t));
    }
    for(const s of symbols){
      const b=bars[s], signal=pending[s];
      if(b&&signal?.at===t)signal.sides.forEach((side,i)=>{if(side)order(accounts[i],BOTS[i],s,side,b.o,t,marks).forEach(add);});
      if(b)delete pending[s];
    }
    for(const a of accounts)for(const p of Object.values(a.positions)){
      if(bars[p.symbol])add(protective(a,p,bars[p.symbol],t+STEP-1));
    }
    for(const s of symbols){
      if(!bars[s])continue;
      const i=byTime[s].get(t);
      marks[s]=bars[s].c;
      pending[s]={at:t+STEP,sides:signals(data[s].slice(Math.max(0,i-LOOKBACK+1),i+1))};
    }
    if(n===times.length-1)for(const a of accounts)for(const p of Object.values(a.positions))add(close(a,p,marks[p.symbol],t+STEP-1,'backtest_end'));
    for(const a of accounts){
      updateRisk(a,marks);
      if(n%stride===0||n===times.length-1)curves[a.id].push([t+STEP-1,metrics(a,marks).equity]);
    }
  }
  return {rows:standings(accounts,marks),curves,recent,start,end,bars:times.length,symbols};
}
