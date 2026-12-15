'use strict';
const $=id=>document.getElementById(id);
const TZ={timeZone:'Asia/Ho_Chi_Minh'};
const nf=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:2});
const nf0=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:0});
const shortDate=new Intl.DateTimeFormat('vi-VN',{...TZ,day:'2-digit',month:'2-digit'});
const fullDate=new Intl.DateTimeFormat('vi-VN',{...TZ,day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
const timeOnly=new Intl.DateTimeFormat('vi-VN',{...TZ,hour:'2-digit',minute:'2-digit'});
const T={mono:'"JetBrains Mono",ui-monospace,monospace',grid:'#e8e2d3',text:'#8e8878',up:'#00a37a',down:'#e5412f',ink:'#16140f',card:'#fffdf8'};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const ok=Number.isFinite;
const cash=n=>ok(n)?nf.format(n):'—';
const int=n=>ok(n)?nf0.format(n):'—';
const signed=n=>{if(!ok(n))return '—';const r=Math.round(n*100)/100;return (r>0?'+':r<0?'−':'')+nf.format(Math.abs(r));};
const pct=n=>ok(n)?signed(n)+'%':'—';
const cls=n=>{const r=Math.round(n*100)/100;return r>0?'pos':r<0?'neg':'';};
const price=n=>ok(n)?new Intl.NumberFormat('vi-VN',{maximumFractionDigits:n>=100?2:n>=1?4:n>=.01?6:8,minimumFractionDigits:n>=100?2:0}).format(n):'—';
const base=s=>String(s||'').replace(/USDT$/,'');
const ago=t=>{const m=Math.max(0,Math.round((Date.now()-t)/60000));return m<1?'vừa xong':m<60?m+' phút trước':m<1440?Math.floor(m/60)+' giờ trước':Math.floor(m/1440)+' ngày trước';};
const eventName={ai_close:'AI đóng',ai_reduce:'AI giảm vị thế',ai_add:'AI tăng vị thế',ai_modify:'AI dời SL/TP',open:'mở',reverse:'đảo chiều',stop:'dừng lỗ',take:'chốt lời',liquidation:'thanh lý',season_end:'tất toán',backtest_end:'kết thúc backtest'};
const jevLabel=pnl=>pnl>0?'Chốt lời sớm · Jev':'Cắt lỗ sớm · Jev';
const jevTag=b=>b.jev?'<span class="jev-tag">JEV</span>':'';
const reasonName={reverse:'Đảo chiều',stop:'Dừng lỗ',take:'Chốt lời',liquidation:'Thanh lý',season_end:'Tất toán mùa',backtest_end:'Kết thúc'};
const DAY=86400000;

let snapshot=null,lastFail=false,view='arena',range='season',activity='events',pair='',interval='15m';
let chart=null,chartKey='',chartReq=0,hover=null,candleHit=null,testResult=null,focusLine=null;
const hidden={live:new Set(),test:new Set()};

// màu chữ trên avatar: đen cho nền sáng, trắng cho nền tối
function fg(hex){const n=parseInt(String(hex).slice(1),16);return ((n>>16)*299+((n>>8&255)*587)+((n&255)*114))/1000>150?'#16140f':'#fff';}
const avatar=b=>'<span class="av" style="--c:'+esc(b.color)+';--fg:'+fg(b.color)+'">'+esc(b.name[0])+'</span>';
const crazy=b=>b.crazy?'<span class="crazy-tag">CRAZY</span>':'';
const side=(s,lev)=>'<span class="pill '+(s>0?'long':'short')+'">'+(s>0?'Long':'Short')+(lev?' '+lev+'×':'')+'</span>';
const bot=id=>snapshot?.rows.find(r=>r.id===id);

async function get(path){
  const r=await fetch(path,{signal:AbortSignal.timeout(85000)});
  const d=await r.json();
  if(!r.ok)throw new Error(d.error||'Không tải được dữ liệu');
  return d;
}

/* ---------- điều hướng ---------- */
function setView(v){
  if(!['arena','backtest','rules'].includes(v))v='arena';
  view=v;
  if(view==='backtest')void updateCuTyBacktest();
  for(const el of document.querySelectorAll('.view'))el.hidden=el.id!==v;
  for(const el of document.querySelectorAll('[data-view]'))el.setAttribute('aria-current',el.dataset.view===v?'page':'false');
  requestAnimationFrame(drawAll);
}
function press(group,el){for(const b of group.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b===el));}

/* ---------- trạng thái + hero ---------- */
function status(){
  const el=$('connection'),on=!lastFail&&snapshot?.online;
  el.classList.toggle('online',Boolean(on));
  el.lastElementChild.textContent=lastFail?'Mất kết nối':on?'Binance trực tuyến':snapshot?.error?'Đang chờ dữ liệu':'Đang kết nối';
  el.title=lastFail?'Không kết nối được với đấu trường':snapshot?.error||'Dữ liệu Binance Futures';
}
function renderCuTy(){
  const j=snapshot.cuTy;if(!j)return;
  $('cuty-budget').textContent=j.used+'/'+j.budget+' lượt OpenAI hôm nay';
  const state={analyzing:'Đang phân tích',budget_exhausted:'Hết ngân sách hôm nay',waiting:'Đang chờ dữ liệu'};
  $('cuty-status').textContent=!j.configured?'Cần thêm OPENAI_API_KEY trên Railway.':!j.criticConfigured?'Cần JEV_API_KEY.':!j.enabled?'Bot đang tắt.':(state[j.status]||cutyReviewResults[j.status]||j.status)+' · '+j.model;
  $('cuty-plan').textContent=[j.nextAt&&j.enabled&&j.status!=='budget_exhausted'?'Đánh giá tiếp lúc '+fullDate.format(j.nextAt):null,
    j.watch?'Theo dõi '+j.watch.symbol+' tại '+price(j.watch.price):null,
    j.joinedAt?'Tham gia từ '+fullDate.format(j.joinedAt):null,j.lesson?'Bài học gần nhất · '+j.lesson:null].filter(Boolean).join(' · ');
  renderScenarios('cuty-scenarios',j.scenarios);
  $('cuty-log').innerHTML=j.log.length?j.log.map(x=>{
    const d=x.decision;
    return '<div class="cuty-note"><b>'+esc([decisionLabel(d),d?.symbol,d?.strategy].filter(Boolean).join(' · '))+'</b> · '+fullDate.format(x.at)+
      '<p>'+esc(d?.reason||x.reason||'')+'</p>'+decisionNotes(x)+'<small>'+esc([cutyReviewResults[x.status],criticLabel(x.critic),reviewSchedule(x),d&&cutyFailure(x)].filter(Boolean).join(' · '))+'</small></div>';
  }).join(''):'<p class="blank">Chưa có quyết định AI.</p>';
}
function renderHero(){
  const {positions,season,rules}=snapshot, rows=snapshot.rows, active=rows.some(r=>r.count||r.positions);
  const leader=rows[0], last=rows.at(-1);
  if(season)$('season-label').textContent='Mùa '+String(season.number).padStart(2,'0');
  $('season-meta').textContent=rows.length+' bot · '+snapshot.markets.length+' cặp USDT perpetual · '+int(rules.capital)+' USDT mỗi bot';
  if(active){
    document.documentElement.style.setProperty('--leader',leader.color);
    $('headline').innerHTML='<em>'+esc(leader.name)+'</em> đang dẫn đầu với <span class="roi '+cls(leader.roi)+'">'+pct(leader.roi)+'</span>';
  }else $('headline').innerHTML=rows.length+' bot đã vào vạch, <em>chờ lệnh đầu tiên</em>';
  const equity=rows.reduce((s,r)=>s+r.equity,0),margin=rows.reduce((s,r)=>s+r.margin,0),long=positions.filter(p=>p.side>0).length;
  const cap=rules.capital*rows.length, maxMargin=rules.margin*rows.length;
  $('facts').innerHTML='<span>Tổng vốn <b class="mono">'+int(equity)+'</b> USDT <span class="'+cls(equity-cap)+'">('+pct((equity/cap-1)*100)+')</span></span>'+
    '<span><b>'+positions.length+'</b> vị thế mở · '+long+' Long / '+(positions.length-long)+' Short</span>'+
    '<span>Ký quỹ <b class="mono">'+int(margin)+'</b> / '+int(maxMargin)+'</span>'+
    (active?'<span>Cuối bảng: '+esc(last.name)+' <b class="mono '+cls(last.roi)+'">'+pct(last.roi)+'</b></span>':'');
  renderClock();
}
function renderClock(){
  const s=snapshot?.season;
  if(!s)return;
  const now=Date.now(),days=Math.max(1,Math.round((s.end-s.start)/DAY)),day=Math.min(days,Math.floor((now-s.start)/DAY)+1);
  const left=Math.max(0,s.end-now),m=Math.floor(left/60000);
  $('day').innerHTML='Ngày '+day+'<small> / '+days+'</small>';
  $('left').innerHTML='Còn <b>'+Math.floor(m/1440)+' ngày '+Math.floor(m%1440/60)+' giờ '+(m%60)+' phút</b><br>Tất toán '+fullDate.format(s.end);
  const key=s.start+':'+day;
  if($('cal').dataset.key!==key){
    $('cal').dataset.key=key;
    $('cal').innerHTML=Array.from({length:days},(_,i)=>'<i class="'+(i+1<day?'done':i+1===day?'today':'')+'"></i>').join('');
    $('cal-foot').innerHTML='<span>'+shortDate.format(s.start)+'</span><span>'+shortDate.format(s.start+(s.end-s.start)/2)+'</span><span>'+shortDate.format(s.end-1)+'</span>';
  }
}

/* ---------- đường đua ---------- */
function valueAt(curve,t){let v=curve?.[0]?.[1];for(const [x,y] of curve||[]){if(x>t)break;v=y;}return v;}
function renderRace(){
  const {curves,season}=snapshot, rows=snapshot.rows, now=Date.now(), active=rows.some(r=>r.count||r.positions);
  const dayAgo=now-DAY, oldEnough=season&&dayAgo>season.start;
  const data=rows.map(r=>{
    const before=snapshot.dayAgo?.[r.id]||valueAt(curves[r.id],dayAgo)||r.equity;
    return {...r,value:range==='season'?r.roi:(r.equity/before-1)*100,then:before};
  });
  if(range==='day')data.sort((a,b)=>b.value-a.value);
  const thenRank=[...data].sort((a,b)=>b.then-a.then).map(r=>r.id);
  const max=Math.max(5,Math.ceil(Math.max(...data.map(r=>Math.abs(r.value)))/5)*5);
  $('scale').innerHTML='<span>−'+max+'%</span><span>0</span><span>+'+max+'%</span>';
  const lanes=$('lanes'), existing=new Map([...lanes.children].map(el=>[el.dataset.bot,el]));
  const rank=new Map(data.map((b,i)=>[b.id,i]));
  const display=[...data].sort((a,b)=>Number(Boolean(b.autonomous))-Number(Boolean(a.autonomous)));
  display.forEach(b=>{
    const i=rank.get(b.id);
    const x=50+b.value/max*50, move=oldEnough&&range==='season'&&active?thenRank.indexOf(b.id)-i:0;
    let el=existing.get(b.id);
    if(!el){
      el=document.createElement('button');el.dataset.bot=b.id;el.className='lane'+(b.crazy?' crazy':'');el.style.setProperty('--c',b.color);
      el.innerHTML='<span class="rk"></span><span class="who">'+avatar(b)+'<span><b>'+esc(b.name)+crazy(b)+'</b><small>'+esc(b.strategy)+' · '+(b.autonomous?'1–10×':b.leverage+'×')+'</small></span></span><span class="track"><span class="zero"></span><span class="bar"></span><span class="car" style="left:50%"></span></span><span class="roi"></span><svg viewBox="0 0 92 30" aria-hidden="true"><path fill="none" stroke-width="2"/></svg><span class="wr"></span>';
    }
    lanes.appendChild(el);
    el.querySelector('.rk').innerHTML=(active?i+1:'·')+(move?'<span class="mv '+(move>0?'pos':'neg')+'">'+(move>0?'▲':'▼')+Math.abs(move)+'</span>':'');
    const bar=el.querySelector('.bar');bar.style.left=Math.min(50,x)+'%';bar.style.width=Math.abs(x-50)+'%';
    requestAnimationFrame(()=>{el.querySelector('.car').style.left=x+'%';});
    el.querySelector('.roi').className='roi '+cls(b.value);
    el.querySelector('.roi').innerHTML=pct(b.value)+'<small>'+int(b.equity)+'</small>';
    const pts=(curves[b.id]||[]).slice(-80).map(p=>p[1]);
    const path=el.querySelector('path');path.setAttribute('stroke',b.color);path.setAttribute('d',spark(pts.length>1?pts:[b.equity,b.equity],92,30));
    el.querySelector('.wr').textContent=b.count?Math.round(100*b.wins/b.count)+'%':'—';
    el.setAttribute('aria-label',b.name+', hạng '+(i+1)+', ROI '+pct(b.value));
  });
}
function spark(v,w,h){const lo=Math.min(...v),hi=Math.max(...v),n=v.length;return v.map((y,i)=>(i?'L':'M')+(w*i/(n-1)).toFixed(1)+' '+(h-2-(h-4)*(y-lo)/((hi-lo)||1)).toFixed(1)).join('');}

/* ---------- thị trường ---------- */
function renderMarkets(){
  const markets=snapshot.markets, key=markets.map(m=>m.symbol).join(',');
  const tick=m=>'<button class="tick" data-symbol="'+esc(m.symbol)+'"><b>'+esc(base(m.symbol))+'</b><span>'+price(m.last||m.mark)+'</span><span class="'+cls(m.change)+'">'+pct(m.change)+'</span></button>';
  const tape=markets.map(tick).join('');
  $('tape').innerHTML=tape?tape+tape:'<span class="tick">Chưa nhận được dữ liệu thị trường</span>';
  $('tape').classList.toggle('run',Boolean(tape));
  $('pairs').innerHTML=markets.map(m=>'<button data-symbol="'+esc(m.symbol)+'" aria-pressed="'+(m.symbol===pair)+'"><b>'+esc(base(m.symbol))+'</b><span class="'+cls(m.change)+'">'+pct(m.change)+'</span></button>').join('');
  if($('backtest-pair').dataset.key!==key){
    $('backtest-pair').dataset.key=key;
    const keep=$('backtest-pair').value;
    $('backtest-pair').innerHTML='<option value="all">Tất cả '+markets.length+' cặp trong mùa</option>'+markets.map(m=>'<option value="'+esc(m.symbol)+'">'+esc(m.symbol)+'</option>').join('');
    if(markets.some(m=>m.symbol===keep))$('backtest-pair').value=keep;
  }
  $('backtest-pair').disabled=!markets.length;
  if(!$('run-backtest').dataset.running)$('run-backtest').disabled=!markets.length;
  if(markets.length&&!markets.some(m=>m.symbol===pair))choosePair((markets.find(m=>m.symbol==='BTCUSDT')||markets[0]).symbol);
  renderQuote();
}
function renderQuote(){
  const m=snapshot?.markets.find(x=>x.symbol===pair), last=chartKey===pair+':'+interval?chart?.rows.at(-1):null;
  $('q-name').textContent=pair?base(pair)+' / USDT':'—';
  $('q-px').textContent=price(last?.c??m?.last??m?.mark);
  $('q-chg').textContent=ok(m?.change)?pct(m.change)+' 24h':'';
  $('q-chg').className='chg mono '+cls(m?.change);
}
function choosePair(symbol){
  if(symbol===pair)return;
  pair=symbol;
  for(const b of $('pairs').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.symbol===pair));
  renderQuote();updateChart(true);
}
async function updateChart(force=false){
  if(!pair||(!force&&view!=='arena'))return;
  const key=pair+':'+interval,req=++chartReq;
  if(key!==chartKey){chart=null;hover=null;$('cover').textContent='Đang tải nến Binance…';$('cover').hidden=false;}
  try{
    const r=await get('/api/chart?symbol='+encodeURIComponent(pair)+'&interval='+interval);
    if(req!==chartReq)return;
    chart=r;chartKey=key;$('cover').hidden=true;
    $('chart-source').textContent=r.stale?'Binance · dữ liệu nến cũ':'Binance Futures · OHLCV · '+interval;
    renderQuote();drawCandles();
  }catch(e){
    if(req!==chartReq)return;
    if(chart)$('chart-source').textContent='Chưa cập nhật được nến';
    else{$('cover').textContent=e.message;$('cover').hidden=false;}
  }
}

/* ---------- nhật ký ---------- */
function renderFeed(){
  const pos=activity==='positions', list=pos?snapshot.positions:snapshot.events;
  const html=list.map(e=>{
    const b=bot(e.id);if(!b)return '';
    if(pos)return '<button class="ev" data-bot="'+esc(b.id)+'">'+avatar(b)+'<div><p><b>'+esc(b.name)+'</b> · <b>'+esc(base(e.symbol))+'</b> '+side(e.side,e.leverage)+'</p><small>vào '+price(e.entry)+' · ký quỹ '+int(e.margin)+' USDT</small></div><span class="amt '+cls(e.pnl)+'">'+signed(e.pnl)+'</span></button>';
    const verb=e.type==='liquidation'?'bị <span class="pill liq">thanh lý</span>':e.type==='jev_exit'?'<span class="pill jev">'+jevLabel(e.pnl)+'</span>':esc(eventName[e.type]||e.type);
    return '<button class="ev" data-bot="'+esc(b.id)+'">'+avatar(b)+'<div><p><b>'+esc(b.name)+'</b> '+verb+' <b>'+esc(base(e.symbol))+'</b> '+side(e.side)+'</p><small>'+timeOnly.format(e.t)+' · '+ago(e.t)+' · giá '+price(e.price)+'</small></div><span class="amt '+(e.type==='open'?'':cls(e.pnl))+'">'+(e.type==='open'?'—':signed(e.pnl))+'</span></button>';
  }).join('');
  $('feed').innerHTML=html||'<p class="blank">'+(pos?'Chưa có vị thế đang mở.':'Chưa có giao dịch trong mùa.')+'</p>';
}

/* ---------- luật chơi ---------- */
function renderRules(){
  const key=snapshot.rows.map(r=>r.id).sort().join()+snapshot.archives.length;
  if($('strategy-list').dataset.key===key)return;
  $('strategy-list').dataset.key=key;
  const own=snapshot.rows.filter(b=>!b.autonomous),crazyCount=own.filter(b=>b.crazy).length;
  $('strategy-title').textContent=own.length+' chiến lược';
  $('strategy-sub').textContent=(own.length-crazyCount)+' bot đòn bẩy vừa phải và '+crazyCount+' bot Crazy đòn bẩy cao.';
  $('strategy-list').innerHTML=own.toSorted((a,b)=>a.crazy-b.crazy||a.name.localeCompare(b.name)).map(b=>'<button class="strategy" data-bot="'+esc(b.id)+'">'+avatar(b)+'<div><h3>'+esc(b.name)+crazy(b)+'</h3><small>'+esc(b.strategy)+' · '+b.leverage+'× · SL '+cash(b.stop*100)+'% · TP '+cash(b.take*100)+'%</small><p>'+esc(b.description)+'</p></div></button>').join('');
  $('archives').innerHTML=snapshot.archives.length?snapshot.archives.map(s=>'<button class="archive" data-season="'+s.number+'"><span><b>Mùa '+s.number+'</b> · '+shortDate.format(s.start)+' – '+shortDate.format(s.end)+'</span><span>Vô địch '+esc(s.winner.name)+' <b class="mono '+cls(s.winner.roi)+'">'+pct(s.winner.roi)+'</b></span></button>').join(''):'<p class="blank">Chưa có mùa nào tất toán.</p>';
}

/* ---------- canvas ---------- */
function canvas(el){
  const w=el.clientWidth,h=el.clientHeight,d=Math.min(2,devicePixelRatio||1);
  if(!w||!h)return null;
  if(el.width!==Math.round(w*d)||el.height!==Math.round(h*d)){el.width=Math.round(w*d);el.height=Math.round(h*d);}
  const ctx=el.getContext('2d');ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);ctx.font='11px '+T.mono;ctx.textBaseline='middle';
  return {ctx,w,h};
}
function hline(ctx,x1,x2,y,color,dash){ctx.strokeStyle=color;ctx.setLineDash(dash||[]);ctx.beginPath();ctx.moveTo(x1,Math.round(y)+.5);ctx.lineTo(x2,Math.round(y)+.5);ctx.stroke();ctx.setLineDash([]);}
function drawRsi(ctx,rows,x,L,R,top,bottom){
  const y=value=>bottom-value/100*(bottom-top), color='#7754a8';
  ctx.fillStyle='#7754a812';
  ctx.fillRect(L,y(70),R-L,y(30)-y(70));
  ctx.font='12px '+T.mono;
  for(const level of [70,50,30]){
    hline(ctx,L,R,y(level),T.grid,[3,4]);
    ctx.fillStyle='#625b51';ctx.fillText(level,R+8,y(level));
  }
  const selected=rows[hover??rows.length-1]?.rsi;
  ctx.fillStyle=color;ctx.font='600 12px '+T.mono;
  ctx.fillText('RSI 14 · '+(ok(selected)?cash(selected):'Chưa đủ dữ liệu'),L,top-10);
  ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=1.6;
  let connected=false;
  rows.forEach((b,i)=>{
    if(!ok(b.rsi)){connected=false;return;}
    if(connected)ctx.lineTo(x(i),y(b.rsi));
    else ctx.moveTo(x(i),y(b.rsi));
    connected=true;
  });
  ctx.stroke();
  if(ok(selected)){
    ctx.beginPath();ctx.arc(x(hover??rows.length-1),y(selected),2.75,0,Math.PI*2);ctx.fill();
  }
}
function drawCandles(){
  const el=$('candles'),c=canvas(el);if(!c)return;
  const {ctx,w,h}=c, rows=chart?.rows.slice(-(w>700?110:w>420?80:50))||[];
  candleHit=null;$('tip').hidden=true;
  const latestRsi=rows.at(-1)?.rsi;
  el.setAttribute('aria-label','Biểu đồ nến, khối lượng và RSI 14'+(ok(latestRsi)?'. RSI hiện tại '+cash(latestRsi):''));
  if(!rows.length)return;
  const L=4,R=w-78,top=12,n=rows.length,step=(R-L)/n,bw=Math.max(2,step*.62);
  if(hover>=n)hover=null;
  const rsiTop=h-110,rsiBottom=h-23,volumeBottom=rsiTop-34,volH=60,bottom=volumeBottom-volH-4;
  const x=i=>L+step*(i+.5);
  const lo=Math.min(...rows.map(b=>b.l)),hi=Math.max(...rows.map(b=>b.h)),pad=(hi-lo)*.06||hi*.002;
  const y=v=>top+(hi+pad-v)/(hi-lo+2*pad)*(bottom-top);
  for(let i=0;i<=4;i++){const v=hi+pad-(hi-lo+2*pad)*i/4,yy=y(v);hline(ctx,L,R,yy,T.grid,[2,4]);ctx.fillStyle=T.text;ctx.fillText(price(v),R+8,yy);}
  ctx.textAlign='center';
  const ticks=Math.min(n,R-L<320?3:5);
  for(let i=0;i<ticks;i++){
    const j=Math.floor(n*(i+.5)/ticks),r=rows[j];
    ctx.fillStyle=T.text;ctx.fillText(interval==='5m'||interval==='15m'?timeOnly.format(r.t):shortDate.format(r.t),x(j),h-9);
  }
  ctx.textAlign='left';
  const vmax=Math.max(...rows.map(b=>b.v))||1;
  rows.forEach((b,i)=>{
    const xx=x(i),col=b.c>=b.o?T.up:T.down;
    ctx.globalAlpha=hover!=null&&hover!==i?.5:1;ctx.strokeStyle=ctx.fillStyle=col;ctx.lineWidth=1;
    ctx.beginPath();ctx.moveTo(Math.round(xx)+.5,y(b.h));ctx.lineTo(Math.round(xx)+.5,y(b.l));ctx.stroke();
    ctx.fillRect(xx-bw/2,y(Math.max(b.o,b.c)),bw,Math.max(1,Math.abs(y(b.o)-y(b.c))));
    ctx.globalAlpha*=.32;const vh=b.v/vmax*volH;ctx.fillRect(xx-bw/2,volumeBottom-vh,bw,vh);ctx.globalAlpha=1;
  });
  const last=rows.at(-1),ly=y(last.c);
  hline(ctx,L,R,ly,T.ink,[3,3]);
  ctx.fillStyle=T.ink;ctx.fillRect(R+2,ly-10,w-R-2,20);ctx.fillStyle='#7dffcb';ctx.font='600 11px '+T.mono;ctx.fillText(price(last.c),R+8,ly);
  hline(ctx,L,R,volumeBottom+10,T.grid);
  drawRsi(ctx,rows,x,L,R,rsiTop,rsiBottom);
  if(hover!=null&&rows[hover]){
    const b=rows[hover],xx=x(hover);ctx.strokeStyle=T.ink;ctx.lineWidth=1;ctx.globalAlpha=.35;ctx.beginPath();ctx.moveTo(xx,0);ctx.lineTo(xx,volumeBottom);ctx.moveTo(xx,rsiTop);ctx.lineTo(xx,rsiBottom);ctx.stroke();ctx.globalAlpha=1;
    $('tip').hidden=false;
    $('tip').innerHTML=shortDate.format(b.t)+' '+timeOnly.format(b.t)+' · O '+price(b.o)+' · H '+price(b.h)+' · L '+price(b.l)+' · C <span style="color:'+(b.c>=b.o?'#7dffcb':'#ff9f93')+'">'+price(b.c)+'</span>';
  }else $('tip').hidden=true;
  candleHit=px=>Math.max(0,Math.min(n-1,Math.floor((px-L)/step)));
}
function drawEquity(id,rows,curves,target,opts={}){
  const c=canvas($(id));if(!c)return;
  const {ctx,w,h}=c,L=4,R=w-(opts.compact?8:70),top=14,bottom=h-(opts.compact?8:26);
  const list=rows.filter(b=>!hidden[target]?.has(b.id)&&curves[b.id]?.length);
  const pts=list.flatMap(b=>curves[b.id]);
  if(!pts.length){ctx.fillStyle=T.text;ctx.fillText('Chưa có dữ liệu đường vốn',L+6,top+12);return;}
  const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
  const x0=Math.min(...xs),x1=Math.max(x0+1,...xs);
  const cap=snapshot?.rules.capital||1000;
  let y0=Math.min(cap*.995,...ys),y1=Math.max(cap*1.005,...ys);const sp=y1-y0;y0-=sp*.06;y1+=sp*.06;
  const X=t=>L+(t-x0)/(x1-x0)*(R-L),Y=v=>bottom-(v-y0)/(y1-y0)*(bottom-top);
  if(!opts.compact){
    for(let i=0;i<=4;i++){const v=y0+(y1-y0)*i/4;hline(ctx,L,R,Y(v),T.grid,[2,4]);ctx.fillStyle=T.text;ctx.fillText(int(v),R+8,Y(v));}
    ctx.textAlign='center';for(let i=0;i<5;i++){const t=x0+(x1-x0)*(i+.5)/5;ctx.fillStyle=T.text;ctx.fillText(x1-x0<2*DAY?timeOnly.format(t):shortDate.format(t),X(t),h-8);}ctx.textAlign='left';
  }
  hline(ctx,L,R,Y(cap),T.ink,[4,4]);
  const draw=b=>{
    const p=curves[b.id],f=opts.focus||focusLine;
    ctx.globalAlpha=f&&f!==b.id?.14:1;ctx.strokeStyle=b.color;ctx.lineWidth=f===b.id||opts.fill?2.6:1.8;ctx.lineJoin='round';
    ctx.beginPath();p.forEach(([t,v],i)=>i?ctx.lineTo(X(t),Y(v)):ctx.moveTo(X(t),Y(v)));ctx.stroke();
    if(opts.fill&&p.length>1){ctx.lineTo(X(p.at(-1)[0]),bottom);ctx.lineTo(X(p[0][0]),bottom);ctx.closePath();const g=ctx.createLinearGradient(0,top,0,bottom);g.addColorStop(0,b.color+'44');g.addColorStop(1,b.color+'00');ctx.fillStyle=g;ctx.fill();}
    ctx.fillStyle=b.color;ctx.beginPath();ctx.arc(X(p.at(-1)[0]),Y(p.at(-1)[1]),3.5,0,7);ctx.fill();
  };
  list.forEach(draw);ctx.globalAlpha=1;
}
function legend(id,rows,target){
  const el=$(id),key=rows.map(b=>b.id).join();
  if(el.dataset.key===key)return;
  el.dataset.key=key;
  el.innerHTML=rows.map(b=>'<button data-line="'+esc(b.id)+'" data-target="'+target+'" aria-pressed="'+!hidden[target].has(b.id)+'" style="--c:'+esc(b.color)+'"><i></i>'+esc(b.name)+'</button>').join('');
}
function drawAll(){
  if(view==='arena'){drawCandles();if(snapshot){const rows=snapshot.rows;legend('equity-legend',rows,'live');drawEquity('equity',rows,snapshot.curves,'live');}}
  else if(view==='backtest'&&testResult)drawEquity('backtest-equity',testResult.rows,testResult.curves,'test');
  if($('drawer').open&&$('dr-eq'))drawerChart();
}

/* ---------- ngăn chi tiết ---------- */
let drawerBot=null,drawerTab='overview',drawerData=null;
function openDrawer(html){$('drawer-body').innerHTML=html;if(!$('drawer').open)$('drawer').showModal();}
const drawerHead=(b,sub)=>'<div class="dr-top">'+avatar(b)+'<div><h2 id="drawer-title">'+esc(b.name)+'</h2><span class="sub">'+sub+'</span></div><button class="x" data-close aria-label="Đóng">×</button></div>';
function drawerChart(){const b=bot(drawerBot);if(b)drawEquity('dr-eq',[b],snapshot.curves,'none',{compact:true,fill:true,focus:b.id});}
async function showBot(id,tab='overview'){
  const b=bot(id);if(!b)return;
  if(drawerBot!==id)drawerData=null;
  drawerBot=id;drawerTab=tab;renderDrawer();
  try{
    const d=await get('/api/bot?id='+encodeURIComponent(id));
    if(drawerBot!==id||!$('drawer').open)return;
    drawerData=d;renderDrawer();
  }catch(e){if(drawerBot===id&&!drawerData)drawerData={error:e.message};renderDrawer();}
}
function renderDrawer(){
  const b=bot(drawerBot);if(!b)return;
  const rank=snapshot.rows.indexOf(b)+1,d=drawerData,pos=d?.positions,hist=d?.history;
  const tabs=[['overview','Tổng quan',''],['positions','Vị thế',pos?pos.length:b.positions],['history','Lịch sử lệnh',hist?hist.length:'']];
  let body='';
  if(drawerTab==='overview'){
    body='<p class="desc">'+esc(b.description)+'</p><p class="params">'+(b.autonomous?'Đòn bẩy 1–10× · SL/TP và ký quỹ do AI quyết định':'Đòn bẩy '+b.leverage+'× · Dừng lỗ '+cash(b.stop*100)+'% · Chốt lời '+cash(b.take*100)+'% · Ký quỹ mục tiêu '+int(b.targetMargin)+' USDT')+'</p>'+
      '<div class="kv"><div><label>Giá trị</label><strong>'+int(b.equity)+'</strong></div><div><label>ROI mùa</label><strong class="'+cls(b.roi)+'">'+pct(b.roi)+'</strong></div>'+
      '<div><label>Tỉ lệ thắng</label><strong>'+(b.count?Math.round(100*b.wins/b.count)+'%':'—')+'</strong></div><div><label>Drawdown tối đa</label><strong class="'+(b.drawdown?'neg':'')+'">'+cash(b.drawdown)+'%</strong></div>'+
      '<div><label>Lệnh đã đóng</label><strong>'+b.count+'</strong></div><div><label>Ký quỹ đang dùng</label><strong>'+int(b.margin)+'</strong></div></div>'+
      '<div class="chart"><canvas id="dr-eq" role="img" aria-label="Đường vốn '+esc(b.name)+'"></canvas></div>';
  }else if(!d)body='<p class="blank">Đang tải…</p>';
  else if(d.error)body='<p class="blank">'+esc(d.error)+'</p>';
  else if(drawerTab==='positions')body=pos.length?'<div class="table-scroll"><table class="trades"><thead><tr><th>Cặp</th><th>Giá vào → mark</th><th class="r">Ký quỹ</th><th class="r">PnL</th></tr></thead><tbody>'+pos.map(p=>'<tr><td><b>'+esc(base(p.symbol))+'</b><br>'+side(p.side,p.leverage)+'</td><td class="mono">'+price(p.entry)+' → '+price(p.mark)+'<small>SL '+price(p.stop)+' · TP '+price(p.take)+' · thanh lý '+price(p.liquidation)+'</small><small>mở '+ago(p.t)+'</small></td><td class="r mono">'+int(p.margin)+'</td><td class="r mono '+cls(p.pnl)+'"><b>'+signed(p.pnl)+'</b><small>'+pct(100*p.pnl/p.margin)+'</small></td></tr>').join('')+'</tbody></table></div>':'<p class="blank">'+esc(b.name)+' đang đứng ngoài thị trường.</p>';
  else{
    const wins=hist.filter(h=>h.pnl>0).length,net=hist.reduce((s,h)=>s+h.pnl,0);
    body=hist.length?'<div class="dr-sum"><span>Thắng <b>'+wins+'/'+hist.length+'</b></span><span>Tổng PnL <b class="'+cls(net)+'">'+signed(net)+' USDT</b></span></div><div class="table-scroll"><table class="trades"><thead><tr><th>Đóng lúc</th><th>Cặp</th><th>Vào → Ra</th><th>Lý do</th><th class="r">PnL</th></tr></thead><tbody>'+hist.map(x=>'<tr><td class="mono">'+timeOnly.format(x.t)+'<small>'+shortDate.format(x.t)+'</small></td><td><b>'+esc(base(x.symbol))+'</b><br>'+side(x.side,x.leverage)+'</td><td class="mono">'+price(x.entry)+'<small>→ '+price(x.exit)+'</small></td><td><span class="tag '+esc(x.type)+'">'+esc(x.type==='jev_exit'?jevLabel(x.pnl):reasonName[x.type]||x.type)+'</span></td><td class="r mono '+cls(x.pnl)+'"><b>'+signed(x.pnl)+'</b></td></tr>').join('')+'</tbody></table></div>':'<p class="blank">Chưa có lệnh nào được đóng.</p>';
  }
  openDrawer(drawerHead(b,'Hạng '+rank+' · '+esc(b.strategy)+(b.crazy?' · CRAZY':''))+'<div class="dr-tabs" role="tablist">'+tabs.map(([k,l,n])=>'<button role="tab" data-tab="'+k+'" aria-selected="'+(k===drawerTab)+'">'+l+(n!==''?'<b>'+n+'</b>':'')+'</button>').join('')+'</div>'+body);
  if(drawerTab==='overview')requestAnimationFrame(drawerChart);
}
function resultRows(rows){
  return rows.map((b,i)=>'<tr><td>'+(i+1)+'</td><td><span class="botcell">'+avatar(b)+esc(b.name)+crazy(b)+jevTag(b)+'</span></td><td class="r mono">'+cash(b.equity)+'</td><td class="r mono '+cls(b.roi)+'"><b>'+pct(b.roi)+'</b></td><td class="r mono">'+b.count+'</td><td class="r mono">'+(b.count?cash(100*b.wins/b.count)+'%':'—')+'</td><td class="r mono">'+cash(b.drawdown)+'%</td><td class="r mono">'+b.liquidations+'</td></tr>').join('');
}
async function showSeason(number){
  drawerBot=null;
  const head=t=>'<div class="dr-top"><div><h2 id="drawer-title">Mùa '+number+'</h2><span class="sub">'+t+'</span></div><button class="x" data-close aria-label="Đóng">×</button></div>';
  openDrawer(head('Đang tải…'));
  try{
    const s=await get('/api/season?number='+number);
    openDrawer(head(fullDate.format(s.start)+' – '+fullDate.format(s.settled))+'<div class="table-scroll" style="margin-top:20px"><table class="results"><thead><tr><th>#</th><th>Bot</th><th class="r">Giá trị</th><th class="r">ROI</th><th class="r">Lệnh</th><th class="r">Thắng</th><th class="r">DD</th><th class="r">Thanh lý</th></tr></thead><tbody>'+resultRows(s.rows)+'</tbody></table></div>');
  }catch(e){openDrawer(head(esc(e.message)));}
}

/* ---------- vòng cập nhật ---------- */
async function update(){
  try{
    snapshot=await get('/api/arena');lastFail=false;status();
    renderHero();renderRace();renderCuTy();renderMarkets();renderFeed();renderRules();
    drawAll();
    if($('drawer').open&&drawerBot&&drawerTab==='overview')renderDrawer();
  }catch{lastFail=true;status();}
}

/* ---------- backtest Cu Tý ---------- */
const cutyReviewActions={HOLD:'Giữ nguyên',OPEN:'Đề xuất mở',CLOSE:'Đóng vị thế',REDUCE:'Giảm vị thế',ADD:'Tăng vị thế',MODIFY:'Sửa SL/TP',INSPECT:'Xem thêm nến'};
const cutyReviewResults={hold:'Giữ nguyên',executed:'Đã khớp mô phỏng',protected:'SL/TP hoặc thanh lý',rejected:'Không thực thi',stale:'Dữ liệu đã đổi',error:'Lỗi đánh giá'};
const cutyRunStatus={idle:'Chưa có lượt chạy',running:'Đang chạy',stopping:'Đang dừng',paused:'Tạm dừng',completed:'Đã hoàn tất'};
const cutyScenarioEvents={created:'Tạo',updated:'Cập nhật',triggered:'Kích hoạt',cancelled:'Hủy',expired:'Hết hạn',opened:'Mở vị thế'};
const cutySide=s=>s===1?'Long':s===-1?'Short':'';
const rate=n=>ok(n)?cash(n)+'%':'—';
const usdt=n=>ok(n)?signed(n)+' USDT':'—';
function decisionLabel(d){
  return d?[cutyReviewActions[d.action]||d.action,cutySide(d.side)].filter(Boolean).join(' '):'Lỗi đánh giá';
}
function criticLabel(c){
  if(!c)return '';
  const verdict={APPROVE:c.approved?'Jev duyệt':'Jev dưới ngưỡng 80%',REJECT:'Jev từ chối',ERROR:'Jev lỗi'};
  return (verdict[c.choice]||'Jev')+(ok(c.confidence)?' · Xác suất phê duyệt '+rate(c.confidence*100):'');
}
function cutyFailure(x){
  if(!x.reason)return '';
  const reason={
    'entry bounds or Jev veto':'Đề xuất mở vượt giới hạn hoặc chưa được duyệt',
    'add bounds or Jev veto':'Đề xuất tăng vị thế vượt giới hạn hoặc chưa được duyệt',
    'risk cap':'Vượt hạn mức rủi ro','insufficient margin':'Không đủ ký quỹ',
    'invalid protection':'SL hoặc TP không hợp lệ','no position':'Chưa có vị thế',
    'invalid reduction':'Khối lượng giảm không hợp lệ','invalid action/symbol':'Hành động hoặc cặp không hợp lệ',
    'Jev veto on protection change':'Jev không duyệt thay đổi SL/TP','nonpositive equity':'Đã hết vốn'
  };
  if(x.critic&&!x.critic.approved&&['entry bounds or Jev veto','add bounds or Jev veto'].includes(x.reason))return '';
  return Object.hasOwn(reason,x.reason)?reason[x.reason]:x.reason;
}
function reviewSchedule(x){
  return [x.wake==='scheduled'?'Đúng lịch':x.wake,x.nextAt?'Hẹn '+fullDate.format(x.nextAt):null].filter(Boolean).join(' · ');
}
function decisionNotes({decision:d,scenarioEvents=[]}){
  if(!d)return '';
  const events=scenarioEvents.map(e=>[cutyScenarioEvents[e.type]||e.type,e.symbol,cutySide(e.side)].join(' '));
  const changes=(d.scenarios||[]).filter(s=>s.evidence).map(s=>s.symbol+' '+cutySide(s.side)+' · '+s.evidence);
  const size=['OPEN','ADD'].includes(d.action)?cash(d.margin)+' USDT × '+int(d.leverage)+' · SL '+price(d.stop)+' · TP '+price(d.take):null;
  return [d.holdReason,size,d.sizingReason,d.invalidation?'Điều kiện hủy · '+d.invalidation:null,
    ...events,...changes,d.watchPrice>0?'Theo dõi tại '+price(d.watchPrice):null].filter(Boolean)
    .map(line=>'<small>'+esc(line)+'</small>').join('');
}
function renderScenarios(id,scenarios){
  const node=$(id);
  node.hidden=!scenarios?.length;
  if(node.hidden)return;
  const html='<h3>Kịch bản đang theo dõi ('+scenarios.length+')</h3><div class="cuty-scenario-list">'+scenarios.map(s=>{
    const zone=s.low===s.high?price(s.low):price(s.low)+' – '+price(s.high);
    return '<div><p><b>'+esc(s.symbol+' '+cutySide(s.side))+'</b> · '+esc(s.strategy)+' · <span class="mono">'+zone+'</span></p>'+
      '<p>'+esc(s.thesis)+'</p><p><b>Kích hoạt</b> · '+esc(s.trigger)+'</p><p><b>Hủy</b> · '+esc(s.invalidation)+'</p>'+
      '<p>'+(s.triggeredAt?'Kích hoạt lúc '+fullDate.format(s.triggeredAt)+' · ':'')+
      (s.watchPrice>0?'Mốc theo dõi '+price(s.watchPrice)+' · ':'')+'Hết hạn lúc '+fullDate.format(s.expiresAt)+'</p></div>';
  }).join('')+'</div>';
  if(node.innerHTML!==html)node.innerHTML=html;
}
function shadowNote(shadow){
  if(!shadow)return '';
  if(shadow.pending)return '<small>Giả định mở lệnh · Đang theo dõi</small>';
  return '<small>Giả định mở tại '+price(shadow.entry)+' · '+esc(reasonName[shadow.type]||shadow.type)+' lúc '+fullDate.format(shadow.t)+
    ' tại '+price(shadow.exit)+' · <b class="'+cls(shadow.pnl)+'">'+usdt(shadow.pnl)+'</b></small>';
}
function renderCuTyReview(x){
  const d=x.decision;
  const schedule=reviewSchedule(x),critic=criticLabel(x.critic),failure=cutyFailure(x);
  const outcome=x.status==='hold'?'Không gửi Jev':cutyReviewResults[x.status]||x.status;
  return '<tr><td>'+fullDate.format(x.at)+(schedule?'<small>'+esc(schedule)+'</small>':'')+'</td>'+
    '<td><b>'+esc(decisionLabel(d))+'</b>'+(d?.strategy?'<small>'+esc(d.strategy)+'</small>':'')+'</td>'+
    '<td>'+esc(d?.reason||'—')+decisionNotes(x)+'</td>'+
    '<td><b>'+esc(outcome)+'</b>'+(critic?'<small>'+esc(critic)+'</small>':'')+
    (failure?'<small>'+esc(failure)+'</small>':'')+shadowNote(x.shadow)+'</td></tr>';
}
function renderCuTyStats({stats:s,result,reference,mode,legacy}){
  const stats=$('cuty-backtest-result'),detail=$('cuty-breakdown'),compare=$('cuty-comparison');
  const lines=[];
  if(result)lines.push(['Kết quả',['ROI '+pct(result.roi),'Sụt giảm tối đa '+rate(result.drawdown),
    int(s?.closed??result.count)+' vị thế đã đóng',s?'Thắng '+rate(s.winRate):null,s?'PnL trung bình '+usdt(s.avgPnl):null]]);
  if(s){
    lines.push(['Đề xuất mở',[int(s.proposals)+' đề xuất ('+int(s.long)+' Long, '+int(s.short)+' Short)',rate(s.proposalRate)+' số lượt đánh giá',cash(s.proposalsPerDay)+' đề xuất/ngày']],
      ['Jev xét lệnh mở',[int(s.approvals)+' duyệt',int(s.rejections)+' từ chối',int(s.belowThreshold)+' dưới ngưỡng 80%',int(s.errors)+' lỗi',int(s.opens)+' vị thế đã mở']]);
    if(!legacy&&s.scenarios){
      const c=s.scenarios;
      lines.push(['Kịch bản',[int(c.created)+' mới',int(c.triggered)+' kích hoạt',int(c.cancelled)+' hủy',int(c.expired)+' hết hạn']]);
    }
    if(!legacy&&s.shadow){
      const h=s.shadow;
      lines.push(['Nếu Jev duyệt',[int(h.total)+' lệnh giả định',int(h.wins)+' thắng',int(h.losses)+' thua',int(h.flat)+' hòa',int(h.pending)+' đang chờ','PnL sau phí '+usdt(h.pnl)]]);
    }
  }
  stats.hidden=!lines.length;
  stats.innerHTML=lines.map(([title,values])=>'<div><b>'+title+'</b><span>'+values.filter(Boolean).join(' · ')+'</span></div>').join('')+
    (!legacy&&s?.shadow?.total?'<p class="cuty-note">Các lệnh Jev không duyệt được mô phỏng riêng với SL/TP ban đầu. PnL giả định không tính vào ROI.</p>':'');
  detail.hidden=!s||legacy;
  if(!detail.hidden){
    detail.querySelector('summary').textContent='Lý do giữ nguyên ('+int(s.holds)+' lượt) và chiến thuật';
    $('cuty-breakdown-list').innerHTML=[['Lý do giữ nguyên',s.holdReasons],['Chiến thuật',s.strategies]].map(([title,counts])=>{
      const rows=Object.entries(counts||{}).sort((a,b)=>b[1]-a[1]);
      return '<div><b>'+title+'</b>'+(rows.length?rows.map(([name,count])=>'<p>'+esc(name)+' · '+int(count)+'</p>').join(''):'<p>Chưa ghi nhận</p>')+'</div>';
    }).join('');
  }
  compare.hidden=mode!=='reference'||!reference?.stats;
  if(compare.hidden)return;
  const old=reference.stats;
  const metrics=[['Lượt đánh giá','reviews',int],['Giữ nguyên','holds',int],['Đề xuất mở','proposals',int],['Đề xuất / lượt đánh giá','proposalRate',rate],
    ['Đề xuất / ngày','proposalsPerDay',cash],['Jev duyệt','approvals',int],['Vị thế đã mở','opens',int],['ROI','roi',pct]];
  compare.innerHTML='<h3>So sánh cùng kỳ</h3>'+(s&&!result?'<p class="cuty-note">V3 đang hiển thị kết quả một phần. V2 đã chạy hết kỳ.</p>':'')+'<table><thead><tr><th scope="col">Chỉ số</th><th scope="col">V2 đã lưu</th><th scope="col">V3</th></tr></thead><tbody>'+
    metrics.map(([label,key,fmt])=>'<tr><th scope="row">'+label+'</th><td>'+fmt(key==='roi'?reference.result?.roi:old[key])+'</td>'+
      '<td>'+fmt(key==='roi'?result?.roi:s?.[key])+'</td></tr>').join('')+'</tbody></table>';
}
let cutyPage=1,cutyRequest=0,cutySubmitting=false,cutyPollFailed=false,cutyStopToken='',cutyMode='',cutyRun=null;
function renderCuTyBacktest(data){
  cutyRun=data;
  cutyPage=data.page;
  const form=$('cuty-backtest-form'),button=$('run-cuty-backtest'),stop=$('stop-cuty-backtest');
  const active=['running','stopping'].includes(data.status),replay=data.mode==='reference';
  if(!active)cutyStopToken='';
  const modes=$('cuty-modes'),period=$('cuty-reference-period');
  modes.hidden=!data.reference;
  for(const tab of modes.querySelectorAll('button')){
    tab.setAttribute('aria-pressed',String(tab.dataset.mode===(data.mode||'latest')));
    tab.disabled=active;
  }
  period.hidden=!replay||!data.reference;
  if(!period.hidden)period.textContent='Kỳ tham chiếu từ '+fullDate.format(data.reference.start)+' đến '+fullDate.format(data.reference.end)+'. Chỉ chạy V3, dùng kết quả V2 đã lưu để so sánh.';
  form.hidden=!data.enabled||(replay&&data.status==='completed');
  $('cuty-backtest-unavailable').hidden=data.enabled;
  button.hidden=active;
  button.disabled=cutySubmitting||active;
  button.textContent=data.status==='paused'&&!data.legacy?'Tiếp tục backtest':replay?'Chạy lại kỳ dữ liệu cũ':'Chạy backtest Cu Tý';
  stop.hidden=!active;
  stop.disabled=cutySubmitting||data.status==='stopping';
  const summary=[cutyRunStatus[data.status],data.legacy?'Báo cáo cũ V'+(data.version||1):null,
    data.end&&ok(data.progress)?rate(data.progress):null,int(data.count)+' lượt đánh giá',data.message].filter(Boolean).join(' · ');
  const status=$('cuty-backtest-status');
  if(status.textContent!==summary)status.textContent=summary;
  const progress=$('cuty-backtest-progress');
  progress.hidden=!data.end||!ok(data.progress);
  progress.value=data.progress||0;
  const meta=$('cuty-backtest-meta');
  meta.hidden=!data.end;
  meta.textContent=data.end?[fullDate.format(data.start)+' – '+fullDate.format(data.end),
    data.simulatedAt&&!data.result?'Đã mô phỏng tới '+fullDate.format(data.simulatedAt):null,
    data.nextAt&&!data.result?'Hẹn đánh giá lúc '+fullDate.format(data.nextAt):null].filter(Boolean).join(' · '):'';
  const usage=$('cuty-backtest-usage'),u=data.usage;
  usage.hidden=!u;
  if(u)usage.textContent=int(u.openai)+' lượt OpenAI · '+int(u.jev)+' lượt Jev · '+int(u.input)+' token vào · '+int(u.output)+' token ra';
  renderCuTyStats(data);
  renderScenarios('cuty-backtest-scenarios',data.scenarios);
  $('cuty-backtest-log').hidden=!data.count;
  const rows=$('cuty-backtest-rows'),html=data.reviews.map(renderCuTyReview).join('');
  if(rows.innerHTML!==html)rows.innerHTML=html;
  $('cuty-log-page').textContent=data.page+'/'+data.pages;
  $('cuty-log-newer').disabled=data.page===1;
  $('cuty-log-older').disabled=data.page===data.pages;
}
function cutyBacktestError(message){
  const el=$('cuty-backtest-error');
  if(el.textContent!==message)el.textContent=message;
  el.hidden=!message;
}
async function updateCuTyBacktest(page=cutyPage,mode=cutyMode){
  if(view!=='backtest'||cutySubmitting)return;
  const req=++cutyRequest;
  const switching=mode!==cutyMode;
  const query=new URLSearchParams({page});
  if(mode)query.set('mode',mode);
  if(switching){
    cutyMode=mode;
    cutyPage=1;
    cutyBacktestError('');
    $('cuty-backtest-form').hidden=true;
  }
  try{
    const data=await get('/api/cuty/backtest?'+query);
    if(req!==cutyRequest)return;
    renderCuTyBacktest(data);
    if(cutyPollFailed){cutyPollFailed=false;cutyBacktestError('');}
  }catch{
    if(req===cutyRequest){
      cutyPollFailed=true;
      cutyBacktestError('Chưa tải được nhật ký đánh giá. Hệ thống sẽ tự thử lại.');
    }
  }
}
$('cuty-modes').addEventListener('click',ev=>{
  const mode=ev.target.closest('button')?.dataset.mode;
  if(mode)void updateCuTyBacktest(1,mode);
});
$('cuty-log-newer').addEventListener('click',()=>void updateCuTyBacktest(cutyPage-1));
$('cuty-log-older').addEventListener('click',()=>void updateCuTyBacktest(cutyPage+1));
async function sendCuTyBacktest(action){
  if(cutySubmitting)return;
  const input=$('cuty-backtest-token'),token=input.value||(action==='stop'?cutyStopToken:'');
  if(!token){
    cutyBacktestError('Nhập mã quản trị để '+(action==='stop'?'dừng':'chạy')+' backtest.');
    input.focus();
    return;
  }
  cutySubmitting=true;++cutyRequest;
  const button=$(action==='stop'?'stop-cuty-backtest':'run-cuty-backtest');
  button.disabled=true;
  cutyPollFailed=false;
  cutyBacktestError('');
  try{
    const query=new URLSearchParams({action,mode:cutyRun.mode||'latest'});
    if(action!=='start')query.set('end',cutyRun.end);
    const response=await fetch('/api/cuty/backtest?'+query,{method:'POST',headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)});
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'Chưa thực hiện được thao tác backtest.');
    input.value='';
    if(data.status==='running')cutyStopToken=token;
    cutyMode=data.mode||'latest';
    cutySubmitting=false;
    renderCuTyBacktest(data);
  }catch(error){button.disabled=false;cutyBacktestError(error.message);}
  finally{
    cutySubmitting=false;
    void updateCuTyBacktest();
  }
}
$('cuty-backtest-form').addEventListener('submit',ev=>{
  ev.preventDefault();
  if(!ev.currentTarget.hidden&&!$('run-cuty-backtest').hidden)
    void sendCuTyBacktest(cutyRun.status==='paused'&&!cutyRun.legacy?'resume':'start');
});
$('stop-cuty-backtest').addEventListener('click',()=>void sendCuTyBacktest('stop'));

/* ---------- sự kiện ---------- */
$('backtest-form').addEventListener('submit',async ev=>{
  ev.preventDefault();
  const btn=$('run-backtest');btn.disabled=true;btn.dataset.running='1';btn.textContent='Đang chạy…';
  $('backtest-status').textContent='Đang tải nến lịch sử và mô phỏng 20 bot gốc, có thể mất vài chục giây.';
  try{
    testResult=await get('/api/backtest?'+new URLSearchParams(new FormData(ev.currentTarget)));
    $('backtest-results').hidden=false;
    $('backtest-status').textContent='Hoàn tất lúc '+timeOnly.format(Date.now())+'.';
    $('backtest-meta').textContent=fullDate.format(testResult.start)+' – '+fullDate.format(testResult.end)+' · '+testResult.symbols.length+' cặp';
    const missing=Object.entries(testResult.coverage).filter(([,n])=>n<testResult.expected);
    $('coverage').textContent=missing.length?'Thiếu nến: '+missing.map(([s,n])=>s+' '+int(n)+'/'+int(testResult.expected)).join(' · '):int(testResult.bars)+' mốc nến 5 phút';
    $('backtest-rows').innerHTML=resultRows(testResult.rows);
    $('backtest-legend').dataset.key='';legend('backtest-legend',testResult.rows,'test');drawAll();
  }catch(e){$('backtest-status').textContent=e.message;}
  finally{btn.textContent='Chạy backtest';delete btn.dataset.running;btn.disabled=!snapshot?.markets.length;}
});
document.addEventListener('click',ev=>{
  const el=ev.target.closest('button');
  const row=ev.target.closest('tr[data-bot]');
  if(row&&!el){showBot(row.dataset.bot);return;}
  if(!el){if(ev.target===$('drawer'))$('drawer').close();return;}
  const d=el.dataset;
  if('close' in d)$('drawer').close();
  if(d.view){location.hash=d.view;}
  if(d.symbol){if(view!=='arena')location.hash='arena';choosePair(d.symbol);}
  if(d.range){range=d.range;for(const b of document.querySelectorAll('[data-range]'))b.setAttribute('aria-pressed',String(b.dataset.range===range));renderRace();}
  if(d.interval&&d.interval!==interval){interval=d.interval;press(el.parentElement,el);updateChart(true);}
  if(d.activity){activity=d.activity;press(el.parentElement,el);if(snapshot)renderFeed();}
  if(d.bot)showBot(d.bot);
  if(d.tab){drawerTab=d.tab;renderDrawer();}
  if(d.season)showSeason(d.season);
  if(d.line){const set=hidden[d.target],show=set.has(d.line);show?set.delete(d.line):set.add(d.line);el.setAttribute('aria-pressed',String(show));drawAll();}
});
document.addEventListener('pointerover',ev=>{const el=ev.target.closest?.('#equity-legend [data-line]');const id=el?el.dataset.line:null;if(id!==focusLine){focusLine=id;if(snapshot)drawEquity('equity',snapshot.rows,snapshot.curves,'live');}});
$('drawer').addEventListener('close',()=>{drawerBot=null;});
$('candles').addEventListener('pointermove',ev=>{if(!candleHit)return;const i=candleHit(ev.offsetX);if(i!==hover){hover=i;drawCandles();}});
$('candles').addEventListener('pointerleave',()=>{hover=null;drawCandles();});
addEventListener('hashchange',()=>{setView(location.hash.slice(1));if(view==='arena')updateChart(true);});
const ro=new ResizeObserver(()=>drawAll());
for(const id of ['candles','equity','backtest-equity'])ro.observe($(id));
document.fonts?.ready.then(drawAll);
setView(location.hash.slice(1));update();
setInterval(update,4500);
setInterval(updateCuTyBacktest,4000);
setInterval(renderClock,30000);
setInterval(updateChart,6000);
