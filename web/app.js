'use strict';
const $=id=>document.getElementById(id);
const nf=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:2});
const shortDate=new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit'});
const fullDate=new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
const timeOnly=new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit'});
const colors={up:'#57d7ab',down:'#ec798b',grid:'#292c41',text:'#a1a6c1'};
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const cash=n=>Number.isFinite(n)?nf.format(n):'—';
const signed=n=>Number.isFinite(n)?(n>0?'+':'')+cash(n):'—';
const pct=n=>signed(n)+'%';
const cls=n=>n>0?'positive':n<0?'negative':'neutral';
const price=n=>Number.isFinite(n)?new Intl.NumberFormat('vi-VN',{maximumFractionDigits:n>=100?2:n>=1?4:n>=.01?6:8,minimumFractionDigits:n>=100?2:0}).format(n):'—';
const coin=s=>s==='BTCUSDT'?'₿':s==='ETHUSDT'?'Ξ':s?.replace(/USDT$/,'').slice(0,1)||'◈';
const sideLabel=side=>side>0?'Long':'Short';
const eventName={open:'Mở vị thế',reverse:'Đảo chiều',stop:'Dừng lỗ',take:'Chốt lời',liquidation:'Thanh lý',season_end:'Tất toán mùa',backtest_end:'Kết thúc backtest'};
let snapshot=null,selectedPair='',interval='15m',chartData=null,chartKey='',chartRequest=0,focusPoint=null,activity='events',currentView='arena',testResult=null;
let lastArenaFail=false;
const hidden={live:new Set(),test:new Set()};
const avatar=b=>'<span class="avatar" style="--avatar:'+esc(b.color)+'">'+esc(b.name.slice(0,1))+'</span>';
const crazy=b=>b.crazy?'<span class="crazy-tag">CRAZY</span>':'';
async function get(path){
  const response=await fetch(path,{signal:AbortSignal.timeout(85000)});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||'Không tải được dữ liệu');
  return result;
}
function status(){
  const el=$('connection');
  const connected=!lastArenaFail&&snapshot?.online;
  el.classList.toggle('online',Boolean(connected));
  el.lastElementChild.textContent=lastArenaFail?'Mất kết nối':connected?'Binance trực tuyến':snapshot?.error?'Đang chờ dữ liệu':'Đang kết nối';
  el.title=lastArenaFail?'Không kết nối được với đấu trường':snapshot?.error||'Dữ liệu Binance Futures';
}
function bot(id){return snapshot?.rows.find(row=>row.id===id);}
function setView(view){
  if(!['arena','backtest','rules'].includes(view))view='arena';
  currentView=view;
  for(const el of document.querySelectorAll('.view'))el.hidden=el.id!==view;
  for(const el of document.querySelectorAll('.nav-button')){
    const active=el.dataset.view===view;
    el.classList.toggle('selected',active);
    el.setAttribute('aria-current',active?'page':'false');
  }
  requestAnimationFrame(drawAll);
}
function updateClock(){
  const s=snapshot?.season;
  if(!s)return;
  const now=Date.now(), ms=Math.max(0,s.end-now), min=Math.floor(ms/60000);
  $('countdown').textContent=Math.floor(min/1440)+'n '+String(Math.floor(min%1440/60)).padStart(2,'0')+'g '+String(min%60).padStart(2,'0')+'p';
  $('progress').style.width=Math.max(0,Math.min(100,(now-s.start)/(s.end-s.start)*100))+'%';
  $('season-dates').textContent=shortDate.format(s.start)+' – '+shortDate.format(s.end)+' · UTC+7';
  $('season-label').textContent='Mùa '+String(s.number).padStart(2,'0');
}
function renderPairs(){
  const markets=snapshot.markets, key=markets.map(m=>m.symbol).join(',');
  $('tape').innerHTML=markets.length?markets.map(m=>'<button class="ticker" data-symbol="'+esc(m.symbol)+'"><b>'+esc(m.symbol.replace(/USDT$/,''))+'</b><span class="ticker-price">'+price(m.last||m.mark)+'</span><span class="'+cls(m.change)+'">'+(Number.isFinite(m.change)?pct(m.change):'—')+'</span></button>').join(''):'<span class="muted">Chưa nhận được dữ liệu thị trường Binance Futures</span>';
  if($('pair').dataset.key===key)return;
  $('pair').dataset.key=key;
  const options=markets.map(m=>'<option value="'+esc(m.symbol)+'">'+esc(m.symbol)+'</option>').join('');
  $('pair').innerHTML=options||'<option>Đang chờ danh sách cặp</option>';
  const testPair=$('backtest-pair').value;
  $('backtest-pair').innerHTML='<option value="all">Tất cả 10 cặp trong mùa</option>'+options;
  if(markets.some(x=>x.symbol===testPair))$('backtest-pair').value=testPair;
  $('pair').disabled=$('backtest-pair').disabled=!markets.length;
  if(!$('run-backtest').dataset.running)$('run-backtest').disabled=!markets.length;
  if(markets.length){
    const choice=markets.find(m=>m.symbol===selectedPair)||markets.find(m=>m.symbol==='BTCUSDT')||markets[0];
    choosePair(choice.symbol);
  }
}
function renderTop(){
  const {rows,positions}=snapshot, count=positions.length,long=positions.filter(p=>p.side>0).length;
  const hasActivity=rows.some(r=>r.count||r.positions);
  const leader=hasActivity?rows[0]:null;
  $('leader').textContent=leader?.name||'—';
  $('leader-roi').textContent=leader?pct(leader.roi)+' ROI':'Chờ giao dịch đầu tiên';
  $('leader-roi').className=leader?cls(leader.roi):'';
  const equity=rows.reduce((sum,r)=>sum+r.equity,0);
  const margin=rows.reduce((sum,r)=>sum+r.margin,0);
  const capital=snapshot.rules.capital*rows.length, pnl=equity-capital;
  $('total-equity').innerHTML=cash(equity)+' <em>USDT</em>';
  $('total-roi').textContent=hasActivity?signed(pnl)+' USDT mùa này':'10.000 USDT mỗi bot';
  $('total-roi').className=hasActivity?cls(pnl):'';
  $('positions-count').textContent=cash(count);
  $('side-count').textContent=long+' Long · '+(count-long)+' Short';
  $('margin-used').innerHTML=cash(margin)+' <em>USDT</em>';
  $('ranking').innerHTML=rows.map((b,i)=>'<button class="rank-row" data-bot="'+esc(b.id)+'"><span class="rank-index">'+(hasActivity?String(i+1).padStart(2,'0'):'·')+'</span><span class="rank-bot">'+avatar(b)+'<span class="bot-copy"><strong>'+esc(b.name)+'</strong>'+crazy(b)+'<small>'+esc(b.strategy)+'</small></span></span><span class="rank-roi '+cls(b.roi)+'">'+pct(b.roi)+'<small>'+cash(b.equity)+'</small></span></button>').join('');
}
function renderActivity(){
  const positions=activity==='positions', rows=positions?snapshot.positions:snapshot.events;
  $('activity-list').innerHTML=rows.length?rows.map(e=>{
    const b=bot(e.id);
    if(!b)return '';
    const amount=positions||e.type!=='open'?signed(e.pnl)+' USDT':price(e.price);
    const detail=positions?('Ký quỹ '+cash(e.margin)+' · '+e.leverage+'×'):(esc(eventName[e.type]||e.type)+' · '+timeOnly.format(e.t));
    return '<div class="activity-row">'+avatar(b)+'<div><strong>'+esc(b.name)+' · '+esc(e.symbol)+'</strong><small>'+detail+'</small></div><div class="amount '+cls(e.pnl)+'">'+amount+'<small class="'+(e.side>0?'positive':'negative')+'">'+sideLabel(e.side)+'</small></div></div>';
  }).join(''):'<p class="blank">'+(positions?'Chưa có vị thế đang mở.':'Chưa có giao dịch trong mùa.')+'</p>';
}
function renderRules(){
  const byId=snapshot.rows.toSorted((a,b)=>a.crazy-b.crazy||a.name.localeCompare(b.name));
  $('strategy-list').innerHTML=byId.map(b=>'<article class="strategy-card">'+avatar(b)+'<h3>'+esc(b.name)+crazy(b)+'</h3><small>'+esc(b.strategy)+' · '+b.leverage+'×</small><p>'+esc(b.description)+'</p></article>').join('');
  $('archives').innerHTML=snapshot.archives.length?snapshot.archives.map(s=>'<button class="archive-button" data-season="'+s.number+'">Mùa '+s.number+' · '+shortDate.format(s.start)+' – '+shortDate.format(s.end)+' · '+esc(s.winner.name)+' '+pct(s.winner.roi)+'</button>').join(''):'<p class="blank">Chưa có mùa nào tất toán.</p>';
}
function legend(id,rows,target){
  const el=$(id),key=rows.map(b=>b.id).join(',');
  if(el.dataset.key===key)return;
  el.dataset.key=key;
  el.innerHTML=rows.map(b=>'<button data-line="'+esc(b.id)+'" data-target="'+target+'" aria-pressed="'+!hidden[target].has(b.id)+'"><i class="key" style="color:'+esc(b.color)+'"></i>'+esc(b.name)+'</button>').join('');
}
function chartHeader(){
  const m=snapshot?.markets.find(m=>m.symbol===selectedPair);
  const latest=chartKey===selectedPair+':'+interval?chartData?.rows.at(-1):null;
  $('chart-price').textContent=price(latest?.c??m?.last??m?.mark);
  $('chart-change').textContent=Number.isFinite(m?.change)?pct(m.change):'';
  $('chart-change').className=cls(m?.change);
}
function choosePair(symbol){
  if(symbol===selectedPair&&chartKey===symbol+':'+interval)return;
  selectedPair=symbol;
  $('pair').value=symbol;
  $('chart-heading').textContent=symbol.replace(/USDT$/,' / USDT');
  $('coin-icon').textContent=coin(symbol);
  chartHeader();
  updateChart(true);
}
async function updateChart(force=false){
  if(!selectedPair||(!force&&currentView!=='arena'))return;
  const key=selectedPair+':'+interval, req=++chartRequest;
  if(key!==chartKey){
    chartData=null;focusPoint=null;drawCandles();
    $('chart-cover').textContent='Đang tải nến Binance…';
    $('chart-cover').hidden=false;
  }
  try{
    const result=await get('/api/chart?symbol='+selectedPair+'&interval='+interval);
    if(req!==chartRequest)return;
    chartData=result;
    chartKey=key;
    $('chart-cover').hidden=true;
    $('chart-source').textContent=result.stale?'Binance · dữ liệu nến cũ':'Binance Futures · OHLCV';
    chartHeader();
    drawCandles();
  }catch(error){
    if(req!==chartRequest)return;
    if(chartData)$('chart-source').textContent='Chưa cập nhật được nến';
    else {$('chart-cover').textContent=error.message;$('chart-cover').hidden=false;}
  }
}
function setupCanvas(element){
  const w=element.clientWidth,h=element.clientHeight,dpr=Math.min(2,window.devicePixelRatio||1);
  if(!w||!h)return null;
  if(element.width!==Math.round(w*dpr)||element.height!==Math.round(h*dpr)){
    element.width=Math.round(w*dpr);element.height=Math.round(h*dpr);
  }
  const ctx=element.getContext('2d');
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,w,h);
  ctx.font='10px IBM Plex Mono, monospace';
  return {ctx,w,h};
}
function line(ctx,color,x1,y1,x2,y2){
  ctx.strokeStyle=color;ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
}
function drawCandles(){
  const result=setupCanvas($('candles'));
  if(!result)return;
  const {ctx,w,h}=result;
  const left=9,right=w-65,top=16,bottom=h-61,timeY=h-9;
  const maxBars=w>550?100:w>380?75:53;
  const rows=chartData?.rows.slice(-maxBars)||[];
  const n=rows.length,step=(right-left)/Math.max(n,1);
  const low=n?Math.min(...rows.map(b=>b.l)):0,high=n?Math.max(...rows.map(b=>b.h)):1;
  const pad=(high-low)*.07||high*.002;
  const y=value=>top+(high+pad-value)/(high-low+2*pad)*(bottom-top);
  for(let i=0;i<6;i++){
    const p=top+(bottom-top)*i/5;
    line(ctx,colors.grid,left,p,right,p);
    if(n){ctx.fillStyle=colors.text;ctx.fillText(price(high+pad-(high-low+2*pad)*i/5),right+6,p+3);}
  }
  for(let i=0;i<6;i++){
    const x=left+(right-left)*i/6;
    line(ctx,colors.grid,x,top,x,h-25);
    const row=rows[Math.min(n-1,Math.floor(n*i/6))];
    if(row){
      ctx.fillStyle=colors.text;
      ctx.fillText(interval==='5m'?timeOnly.format(row.t):shortDate.format(row.t)+(w>530&&interval==='15m'?' '+timeOnly.format(row.t):''),x+1,timeY);
    }
  }
  const vol=Math.max(1,...rows.map(b=>b.v)),band=h-26;
  rows.forEach((b,i)=>{
    const x=left+(i+.5)*step, color=b.c>=b.o?colors.up:colors.down, width=Math.max(1,step*.68);
    line(ctx,color,x,y(b.h),x,y(b.l));
    ctx.fillStyle=color;ctx.fillRect(x-width/2,Math.min(y(b.o),y(b.c)),width,Math.max(1,Math.abs(y(b.c)-y(b.o))));
    ctx.globalAlpha=.26;ctx.fillRect(x-width/2,band-b.v/vol*24,width,b.v/vol*24);ctx.globalAlpha=1;
  });
  const last=rows.at(-1),tooltip=$('chart-tooltip');
  if(last){
    const priceY=y(last.c);
    ctx.setLineDash([4,4]);line(ctx,'#a291ee',left,priceY,right,priceY);ctx.setLineDash([]);
    ctx.fillStyle='#ab98ff';ctx.fillRect(right,priceY-8,w-right,16);
    ctx.fillStyle='#16122b';ctx.fillText(price(last.c),right+5,priceY+3);
  }
  if(focusPoint&&n&&focusPoint.x>=left&&focusPoint.x<right&&focusPoint.y<h-24){
    const i=Math.min(n-1,Math.floor((focusPoint.x-left)/step)),b=rows[i],x=left+(i+.5)*step;
    ctx.setLineDash([3,4]);line(ctx,'#777990',x,top,x,h-25);line(ctx,'#777990',left,focusPoint.y,right,focusPoint.y);ctx.setLineDash([]);
    tooltip.textContent=shortDate.format(b.t)+' '+timeOnly.format(b.t)+' · O '+price(b.o)+' H '+price(b.h)+' L '+price(b.l)+' C '+price(b.c);
    tooltip.hidden=false;
  }else tooltip.hidden=true;
}
function drawEquity(id,rows,curves,target){
  const result=setupCanvas($(id));
  if(!result)return;
  const {ctx,w,h}=result,left=12,right=w-67,top=15,bottom=h-28;
  const selected=rows.filter(b=>!hidden[target].has(b.id)&&curves[b.id]?.length);
  const points=selected.flatMap(b=>curves[b.id]), xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  const minX=points.length?Math.min(...xs):0,maxX=points.length?Math.max(minX+1,...xs):1;
  const minY=Math.min(9980,...ys),maxY=Math.max(10020,...ys);
  const x=t=>left+(t-minX)/(maxX-minX)*(right-left), y=v=>bottom-(v-minY)/(maxY-minY)*(bottom-top);
  for(let i=0;i<5;i++){
    const value=minY+(maxY-minY)*i/4;
    line(ctx,colors.grid,left,y(value),right,y(value));ctx.fillStyle=colors.text;ctx.fillText(cash(Math.round(value)),right+5,y(value)+3);
  }
  if(!points.length){ctx.fillStyle=colors.text;ctx.fillText('Chưa có dữ liệu đường vốn',left+6,top+15);return;}
  for(let i=0;i<5;i++){
    const t=minX+(maxX-minX)*i/4;
    ctx.fillStyle=colors.text;ctx.fillText(shortDate.format(t),x(t)-2,h-8);
  }
  for(const b of selected){
    const points=curves[b.id];ctx.strokeStyle=b.color;ctx.lineWidth=1.4;ctx.beginPath();
    points.forEach(([t,v],i)=>i?ctx.lineTo(x(t),y(v)):ctx.moveTo(x(t),y(v)));
    ctx.stroke();
    if(points.length===1){ctx.fillStyle=b.color;ctx.beginPath();ctx.arc(x(points[0][0]),y(points[0][1]),2,0,2*Math.PI);ctx.fill();}
  }
}
function drawAll(){
  if(currentView==='arena'){
    drawCandles();
    if(snapshot)drawEquity('equity',snapshot.rows,snapshot.curves,'live');
  }else if(currentView==='backtest'&&testResult)drawEquity('backtest-equity',testResult.rows,testResult.curves,'test');
}
async function updateArena(){
  try{
    snapshot=await get('/api/arena');lastArenaFail=false;status();renderPairs();renderTop();renderActivity();renderRules();updateClock();chartHeader();
    legend('equity-legend',snapshot.rows,'live');drawAll();
  }catch{lastArenaFail=true;status();}
}
function resultRows(rows){
  return rows.map((b,i)=>'<tr><td>'+(i+1)+'</td><td>'+esc(b.name)+crazy(b)+'</td><td>'+cash(b.equity)+'</td><td class="'+cls(b.roi)+'">'+pct(b.roi)+'</td><td>'+b.count+'</td><td>'+(b.count?cash(100*b.wins/b.count)+'%':'—')+'</td><td>'+cash(b.drawdown)+'%</td><td>'+b.liquidations+'</td></tr>').join('');
}
function dialog(title,html){
  $('dialog-title').textContent=title;$('dialog-body').innerHTML=html;
  if(!$('bot-dialog').open)$('bot-dialog').showModal();
}
async function showBot(id){
  const b=bot(id);
  if(!b)return;
  const facts=[['Giá trị tài khoản',cash(b.equity)+' USDT'],['ROI',pct(b.roi)],['Ký quỹ đang dùng',cash(b.margin)+' USDT'],['Vị thế mở',b.positions],['Giao dịch đã đóng',b.count],['Tỉ lệ thắng',b.count?cash(100*b.wins/b.count)+'%':'—'],['Drawdown tối đa',cash(b.drawdown)+'%'],['Thanh lý',b.liquidations]];
  dialog(b.name,'<p class="dialog-copy">'+esc(b.strategy)+crazy(b)+' · '+b.leverage+'×</p><p>'+esc(b.description)+'</p><p class="dialog-copy">Dừng lỗ '+cash(b.stop*100)+'% · Chốt lời '+cash(b.take*100)+'% · Ký quỹ mục tiêu '+cash(b.targetMargin)+' USDT</p><div class="dialog-stats">'+facts.map(([label,val])=>'<div><small>'+label+'</small><strong>'+val+'</strong></div>').join('')+'</div><div id="bot-trades"><p class="blank">Đang tải vị thế và lịch sử lệnh…</p></div>');
  try{
    const d=await get('/api/bot?id='+encodeURIComponent(id));
    if(!$('bot-dialog').open||$('dialog-title').textContent!==b.name)return;
    const table=(head,body,empty)=>body.length?'<div class="table-scroll"><table><thead><tr>'+head.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+body.join('')+'</tbody></table></div>':'<p class="blank">'+empty+'</p>';
    const open=d.positions.map(p=>'<tr><td>'+esc(p.symbol)+'</td><td class="'+(p.side>0?'positive':'negative')+'">'+sideLabel(p.side)+' '+p.leverage+'×</td><td>'+price(p.entry)+'</td><td>'+price(p.mark)+'</td><td>'+price(p.stop)+' / '+price(p.take)+'</td><td class="'+cls(p.pnl)+'">'+signed(p.pnl)+'</td></tr>');
    const done=d.history.map(h=>'<tr><td>'+fullDate.format(h.t)+'</td><td>'+esc(h.symbol)+'</td><td class="'+(h.side>0?'positive':'negative')+'">'+sideLabel(h.side)+' '+h.leverage+'×</td><td>'+price(h.entry)+' → '+price(h.exit)+'</td><td>'+esc(eventName[h.type]||h.type)+'</td><td class="'+cls(h.pnl)+'">'+signed(h.pnl)+'</td></tr>');
    $('bot-trades').innerHTML='<h3 class="dialog-section">Vị thế đang mở · '+d.positions.length+'</h3>'+table(['Cặp','Vị thế','Giá vào','Giá mark','Stop / Take','PnL'],open,'Bot đang đứng ngoài thị trường.')+
      '<h3 class="dialog-section">Lịch sử lệnh · '+d.history.length+'</h3>'+table(['Đóng lúc','Cặp','Vị thế','Vào → Ra','Lý do','PnL'],done,'Chưa có lệnh nào được đóng trong mùa này.');
  }catch(error){if($('bot-trades'))$('bot-trades').innerHTML='<p class="blank">'+esc(error.message)+'</p>';}
}
async function showSeason(number){
  dialog('Mùa '+number,'<p class="blank">Đang tải kết quả…</p>');
  try{
    const s=await get('/api/season?number='+number);
    dialog('Mùa '+s.number,'<p class="dialog-copy">'+fullDate.format(s.start)+' – '+fullDate.format(s.settled)+'</p><div class="table-scroll"><table><thead><tr><th>#</th><th>Bot</th><th>Giá trị cuối</th><th>ROI</th><th>Lệnh</th><th>Tỉ lệ thắng</th><th>Drawdown</th><th>Thanh lý</th></tr></thead><tbody>'+resultRows(s.rows)+'</tbody></table></div>');
  }catch(e){dialog('Mùa '+number,'<p class="blank">'+esc(e.message)+'</p>');}
}
$('backtest-form').addEventListener('submit',async event=>{
  event.preventDefault();
  const button=$('run-backtest');
  button.disabled=true;button.dataset.running='1';button.textContent='Đang chạy…';
  $('backtest-status').textContent='Đang tải nến lịch sử và mô phỏng 10 bot. Có thể mất vài giây.';
  try{
    const q=new URLSearchParams(new FormData(event.currentTarget));
    testResult=await get('/api/backtest?'+q);
    $('backtest-results').hidden=false;
    $('backtest-status').textContent='Backtest đã hoàn tất.';
    $('backtest-meta').textContent=fullDate.format(testResult.start)+' – '+fullDate.format(testResult.end)+' · '+testResult.symbols.length+' cặp';
    const missing=Object.entries(testResult.coverage).filter(([,n])=>n<testResult.expected);
    $('coverage').textContent=missing.length?'Thiếu nến trong khoảng chọn: '+missing.map(([s,n])=>s+' '+cash(n)+'/'+cash(testResult.expected)).join(' · '):cash(testResult.bars)+' mốc nến 5 phút';
    $('backtest-rows').innerHTML=resultRows(testResult.rows);legend('backtest-legend',testResult.rows,'test');drawAll();
  }catch(error){$('backtest-status').textContent=error.message;}
  finally{button.textContent='Chạy backtest ↗';delete button.dataset.running;button.disabled=!snapshot?.markets.length;}
});
document.addEventListener('click',event=>{
  const el=event.target.closest('button');
  if(!el)return;
  const d=el.dataset;
  if(d.view){location.hash=d.view;setView(d.view);if(d.view==='arena')updateChart();}
  if(d.symbol){location.hash='arena';setView('arena');choosePair(d.symbol);}
  if(d.interval&&interval!==d.interval){
    interval=d.interval;
    for(const t of $('timeframes').children)t.classList.toggle('active',t===el);
    updateChart(true);
  }
  if(d.activity&&snapshot){
    activity=d.activity;
    for(const t of el.parentElement.children)t.classList.toggle('active',t===el);
    renderActivity();
  }
  if(d.bot)showBot(d.bot);
  if(d.season)showSeason(d.season);
  if(d.line){
    const tracked=hidden[d.target],show=tracked.has(d.line);
    if(show)tracked.delete(d.line);else tracked.add(d.line);
    el.setAttribute('aria-pressed',String(show));drawAll();
  }
});
$('pair').addEventListener('change',event=>choosePair(event.target.value));
$('candles').addEventListener('pointermove',event=>{focusPoint={x:event.offsetX,y:event.offsetY};drawCandles();});
$('candles').addEventListener('pointerleave',()=>{focusPoint=null;drawCandles();});
window.addEventListener('hashchange',()=>setView(location.hash.slice(1)));
const resize=new ResizeObserver(drawAll);
for(const id of ['candles','equity','backtest-equity'])resize.observe($(id));
setView(location.hash.slice(1));updateArena();
setInterval(updateArena,4500);
setInterval(updateClock,1000);
setInterval(updateChart,6000);
