export const RULES = Object.freeze({capital:1000, margin:400, perPosition:100, leverage:10, maxPositions:4, fee:0.0005, slippage:0.0002, maintenance:0.005});
export const STEP = 300000;
export const LOOKBACK = 864; // 72 giờ nến 5m: đủ cho EMA200 5m, nến 15m/1H và ngày hôm trước
// id, tên, chiến lược, mô tả, đòn bẩy, ký quỹ mục tiêu, stop, take, màu, crazy
const BASE_BOTS = [
  ['atlas','Atlas','EMA Crossover','Theo xu hướng khi EMA 9 cắt EMA 26.',3,65,0.016,0.032,'#8b5cf6',false],
  ['bastion','Bastion','Donchian Breakout','Theo cú phá đỉnh hoặc đáy của 20 nến trước.',4,70,0.018,0.035,'#00a37a',false],
  ['ranger','Ranger','EMA Trend Pullback','Khi ADX > 25 và giá nằm cùng phía EMA 50/200, chờ giá hồi về EMA 50 rồi lấy lại EMA 21.',3,90,0.025,0.05,'#1f6bff',false],
  ['kumo','Kumo','Ichimoku TK Cross','Tenkan cắt Kijun khi giá đã ở ngoài mây Ichimoku và ADX > 25.',3,90,0.025,0.05,'#ff3d81',false],
  ['ember','Ember','Heikin-Ashi Trend','Vào lệnh khi nến Heikin-Ashi đổi màu sau 3 nến ngược, cùng hướng EMA 200 và ADX > 25.',3,90,0.025,0.05,'#ff6a2b',false],
  ['summit','Summit','1H EMA 9/21 Cross','Gộp nến 5m thành nến 1 giờ, giao dịch khi EMA 9 cắt EMA 21 lúc đóng nến giờ.',3,90,0.03,0.06,'#7ac70c',false],
  ['meridian','Meridian','MACD + EMA 200','MACD cắt đường tín hiệu dưới 0 khi giá trên EMA 200 (và ngược lại), chỉ khi ADX > 25.',3,90,0.025,0.05,'#00b3c7',false],
  ['blackout','Blackout','Volatility Squeeze','Theo cú bung biên khi Bollinger nén vào Keltner rồi mở rộng với lực giá.',9,95,0.013,0.035,'#16140f',true],
  ['thrust','Thrust','Volume Thrust','Theo nến thân dài hơn 1,5× ATR với khối lượng gấp 2,5× trung bình, cùng xu hướng và ADX > 25.',8,100,0.025,0.05,'#ffb800',true],
  ['nomad','Nomad','Turtle 55 Breakout','Phá đỉnh hoặc đáy 55 nến (quy tắc Turtle) cùng hướng EMA 50/200, chỉ khi ADX > 25.',6,100,0.025,0.06,'#c2185b',true],
  // 10 bot khung 15 phút, tên tiếng Việt
  ['manhho','Mãnh Hổ','BOS + Retest','Xu hướng 1H tăng (EMA 20 > EMA 50): chờ giá phá đỉnh swing gần nhất trên nến 15m, quay lại retest vùng vừa phá rồi đóng nến xanh.',4,90,0.015,0.03,'#8d5524',false],
  ['caogia','Cáo Già','Liquidity Grab','Chờ giá quét đỉnh/đáy ngày hôm trước hoặc biên phiên Á lần đầu trong ngày, rồi đóng nến 15m quay lại với râu dài hơn nửa thân nến.',4,90,0.012,0.024,'#3f3cbb',false],
  ['qualac','Quả Lắc','VWAP ±2σ Reversion','Thị trường không xu hướng (ADX 15m < 25): đánh về VWAP ngày khi giá vượt dải ±2 độ lệch chuẩn rồi đóng nến quay vào trong.',3,90,0.012,0.012,'#b91c1c',false],
  ['nguocdong','Ngược Dòng','RSI Divergence','Phân kỳ RSI 14 trên 15m (giá tạo đáy thấp hơn, RSI tạo đáy cao hơn từ vùng dưới 35), vào khi nến đóng vượt đỉnh nến trước.',3,90,0.015,0.03,'#166534',false],
  ['vatroi','Vá Trời','Fair Value Gap','Theo xu hướng 1H và EMA 50 15m: chờ giá quay lại lấp khoảng trống FVG lần đầu rồi đóng nến xác nhận.',4,90,0.015,0.03,'#0d9488',false],
  ['doigio','Đổi Gió','Change of Character','Cấu trúc 15m đang giảm (đỉnh thấp dần, đáy thấp dần): vào ngược khi nến đóng phá đỉnh swing gần nhất kèm khối lượng cao.',3,90,0.015,0.03,'#38bdf8',false],
  ['trongtam','Trọng Tâm','Volume Profile','Hồ sơ khối lượng 24 giờ: khi giá thoát khỏi vùng giá trị 70% rồi đóng nến quay lại, đánh về điểm POC. Chỉ chạy khi ADX 15m < 25.',3,90,0.012,0.015,'#86198f',false],
  ['giaoca','Giao Ca','London / New York ORB','Lấy biên 30 phút đầu phiên London (08:00) và New York (09:30), vào lệnh ở lần phá biên đầu tiên trong 3 giờ sau đó.',4,90,0.012,0.024,'#475569',false],
  ['dongtien','Dòng Tiền','Cumulative Delta Divergence','Ước lượng delta từ khối lượng taker mua: giá tạo đáy mới nhưng delta tích lũy không, vào khi nến đóng vượt đỉnh nến trước.',3,90,0.015,0.03,'#fb7185',false],
  ['phathanh','Phá Thành','Breakout + Retest','Theo xu hướng 1H: phá biên 12 giờ kèm khối lượng ≥ 1,5× trung bình, chờ retest biên vừa phá rồi đóng nến xác nhận.',4,90,0.015,0.035,'#c08a00',false]
].map(([id,name,strategy,description,leverage,margin,stop,take,color,crazy])=>({id,name,strategy,description,leverage,targetMargin:margin,stop,take,color,crazy}));

// Bảng "Bot Jev": mỗi bot gốc có một bản sao cùng logic vào lệnh và quản lý vốn, Jev chỉ quyết định thoát sớm
const norm=v=>String(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/gi,'d').toLowerCase().replace(/[^a-z0-9]/g,'');
export const JEV_SOURCES=BASE_BOTS.map(b=>b.name);
export const JEV_MISSING=JEV_SOURCES.filter(n=>!BASE_BOTS.some(b=>norm(b.id)===norm(n)||norm(b.name)===norm(n)));
export const BOTS=[...BASE_BOTS,...JEV_SOURCES.map(n=>BASE_BOTS.find(b=>norm(b.id)===norm(n)||norm(b.name)===norm(n))).filter(Boolean)
  .map(b=>({...b,id:'jev_'+b.id,name:b.name+' · Jev',source:b.id,jev:true}))];

export const AUTONOMOUS_BOT=Object.freeze({id:'cuty1993',name:'Cu Tý 1993',strategy:'Autonomous AI Trader',description:'OpenAI tự phân tích, Jev phản biện; không có chiến lược cố định.',autonomous:true,color:'#7754a8',leverage:10,targetMargin:100,stop:0,take:0,crazy:false});
export const LIVE_BOTS=[...BOTS,AUTONOMOUS_BOT];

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

const M15=900000,H1=3600000,DAY=86400000;
// Gộp nến 5m thành khung lớn hơn, chỉ giữ nến đã đủ
export function resample(a,ms){
  const out=[];
  for(const c of a){
    const t=Math.floor(c.t/ms)*ms,last=out.at(-1);
    if(last?.t===t){last.h=Math.max(last.h,c.h);last.l=Math.min(last.l,c.l);last.c=c.c;last.v+=c.v;last.tb+=c.tb||0;last.n++;}
    else out.push({t,o:c.o,h:c.h,l:c.l,c:c.c,v:c.v,tb:c.tb||0,n:1});
  }
  return out.filter(b=>b.n===ms/STEP);
}
function rsiSeries(c,n=14){
  const out=Array(c.length).fill(50);let up=0,down=0;
  for(let i=1;i<c.length;i++){
    const d=c[i]-c[i-1];
    if(i<=n){up+=Math.max(d,0)/n;down+=Math.max(-d,0)/n;}else{up=(up*(n-1)+Math.max(d,0))/n;down=(down*(n-1)+Math.max(-d,0))/n;}
    if(i>=n)out[i]=down===0?100:100-100/(1+up/down);
  }
  return out;
}
// Đáy swing: thấp hơn k nến mỗi bên. Trả chỉ số trong mảng gốc.
function swingLows(b,k,from=0){
  const out=[];
  for(let i=Math.max(k,from);i<b.length-k;i++){let ok=true;for(let j=i-k;j<=i+k&&ok;j++)if(j!==i&&b[j].l<=b[i].l)ok=false;if(ok)out.push(i);}
  return out;
}
const swingHighs=(b,k,from)=>swingLows(b.map(x=>({l:-x.h})),k,from);
const zoneFormat={};
function sessionOpen(t,zone,hour,minute){
  const f=zoneFormat[zone]??=new Intl.DateTimeFormat('en-US',{timeZone:zone,hourCycle:'h23',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric'});
  const p=Object.fromEntries(f.formatToParts(t).map(x=>[x.type,+x.value]));
  const offset=Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute)-Math.floor(t/60000)*60000;
  return Date.UTC(p.year,p.month-1,p.day,hour,minute)-offset;
}
// Lật giá để dùng cùng một bộ điều kiện Long cho cả Short
const flip=b=>({...b,o:-b.o,h:-b.l,l:-b.h,c:-b.c,tb:b.tb===undefined?undefined:b.v-b.tb});
const held=(m,level,from,tol)=>m.slice(from).every(r=>r.c>=level-tol);

// Setup Long của 10 bot khung 15m tại nến 15m vừa đóng. Short = cùng hàm trên dữ liệu lật.
function longSetups(a){
  const out={manhho:false,caogia:false,qualac:false,nguocdong:false,vatroi:false,doigio:false,trongtam:false,giaoca:false,dongtien:false,phathanh:false};
  const m=resample(a,M15),k=m.length,x=m[k-1],y=m[k-2];
  if(k<120)return out;
  const hc=resample(a,H1).map(b=>b.c),e20=emaSeries(hc,20).at(-1),e50=emaSeries(hc,50).at(-1),bull=hc.at(-1)>e50&&e20>e50;
  const tol=v=>Math.abs(v)*0.003,green=x.c>x.o,calm=adx(m.slice(-120))<25,vol=mean(m.slice(-41,-1).map(b=>b.v));
  const day=Math.floor(x.t/DAY)*DAY;
  // Mãnh Hổ: đỉnh swing gần nhất đã bị phá trong 16 nến, giờ retest
  if(bull){
    const highs=swingHighs(m.slice(0,-1),3,k-80);
    for(let p=highs.length-1;p>=0;p--){
      const L=m[highs[p]].h,b=m.findIndex((r,j)=>j>highs[p]&&r.c>L);
      if(b<0)continue;
      out.manhho=b>=k-16&&b<k-1&&held(m,L,b,tol(L))&&x.l<=L+tol(L)&&x.c>L&&green;
      break;
    }
  }
  // Cáo Già: quét đáy ngày trước hoặc đáy phiên Á lần đầu trong ngày
  {
    const prev=a.filter(b=>b.t>=day-DAY&&b.t<day),levels=prev.length>=250?[Math.min(...prev.map(b=>b.l))]:[];
    if(x.t>=day+7*H1){const asia=a.filter(b=>b.t>=day&&b.t<day+7*H1);if(asia.length)levels.push(Math.min(...asia.map(b=>b.l)));}
    const today=m.filter(b=>b.t>=day&&b.t<x.t),range=x.h-x.l;
    out.caogia=levels.some(L=>x.l<L&&x.c>L&&today.every(b=>b.l>=L)&&range>0&&Math.min(x.o,x.c)-x.l>=range/2);
  }
  // Quả Lắc: VWAP ngày, giá đóng quay vào trong dải -2σ
  {
    const rows=a.filter(b=>b.t>=day);
    if(calm&&rows.length>=24){
      let pv=0,vv=0;for(const b of rows){pv+=(b.h+b.l+b.c)/3*b.v;vv+=b.v;}
      if(vv){const w=pv/vv;let q=0;for(const b of rows)q+=b.v*((b.h+b.l+b.c)/3-w)**2;const lo=w-2*Math.sqrt(q/vv);out.qualac=y.c<lo&&x.c>lo&&green;}
    }
  }
  // Ngược Dòng: phân kỳ RSI ở 2 đáy swing gần nhất
  {
    const r=rsiSeries(m.map(b=>b.c)),lows=swingLows(m.slice(0,-1),2,k-60);
    if(lows.length>=2){const [p1,p2]=lows.slice(-2);out.nguocdong=p2>=k-10&&p2-p1>=5&&m[p2].l<m[p1].l&&r[p2]>r[p1]&&r[p1]<35&&x.c>y.h&&green;}
  }
  // Vá Trời: khoảng trống FVG tăng gần nhất, lần đầu bị lấp
  if(bull&&x.c>emaSeries(m.map(b=>b.c),50).at(-1)){
    for(let j=k-3;j>=k-20;j--){
      const top=m[j].l,bottom=m[j-2].h;
      if(top-bottom>tol(top)/3&&m[j-1].c>m[j-1].o){out.vatroi=m.slice(j+1,k-1).every(b=>b.l>top)&&x.l<=top&&x.c>bottom&&green;break;}
    }
  }
  // Đổi Gió: cấu trúc giảm rồi đóng nến phá đỉnh swing gần nhất
  {
    const hs=swingHighs(m.slice(0,-1),3,k-80),ls=swingLows(m.slice(0,-1),3,k-80);
    if(hs.length>=2&&ls.length>=2){
      const [h1,h2]=hs.slice(-2),[l1,l2]=ls.slice(-2);
      out.doigio=m[h2].h<m[h1].h&&m[l2].l<m[l1].l&&y.c<=m[h2].h&&x.c>m[h2].h&&x.v>vol;
    }
  }
  // Trọng Tâm: hồ sơ khối lượng 24 giờ, giá quay lại vùng giá trị từ phía dưới
  if(calm){
    const rows=a.slice(-291,-3),lo=Math.min(...rows.map(b=>b.l)),hi=Math.max(...rows.map(b=>b.h)),N=48,w=(hi-lo)/N;
    if(w>0){
      const bins=Array(N).fill(0);for(const b of rows)bins[Math.min(N-1,Math.floor(((b.h+b.l+b.c)/3-lo)/w))]+=b.v;
      const total=bins.reduce((s,v)=>s+v,0);let low=bins.indexOf(Math.max(...bins)),high=low,acc=bins[low];
      while(acc<total*0.7&&(low>0||high<N-1)){const d=low>0?bins[low-1]:-1,u=high<N-1?bins[high+1]:-1;if(u>=d){high++;acc+=u;}else{low--;acc+=d;}}
      const val=lo+low*w;out.trongtam=y.c<val&&x.c>val&&green;
    }
  }
  // Giao Ca: phá biên 30 phút đầu phiên London / New York
  for(const [zone,hour,minute] of [['Europe/London',8,0],['America/New_York',9,30]]){
    const open=sessionOpen(x.t,zone,hour,minute),end=open+1800000,now=x.t+M15;
    if(now<=end||now>end+3*H1)continue;
    const range=a.filter(b=>b.t>=open&&b.t<end);
    if(range.length<6)continue;
    const R=Math.max(...range.map(b=>b.h));
    if(x.c>R&&m.filter(b=>b.t>=end&&b.t<x.t).every(b=>b.c<=R))out.giaoca=true;
  }
  // Dòng Tiền: giá tạo đáy thấp hơn nhưng delta tích lũy tạo đáy cao hơn
  if(a.at(-1).tb!==undefined){
    let sum=0;const cvd=m.map(b=>sum+=2*b.tb-b.v),lows=swingLows(m.slice(0,-1),2,k-40);
    if(lows.length>=2){const [p1,p2]=lows.slice(-2);out.dongtien=p2>=k-8&&p2-p1>=4&&m[p2].l<m[p1].l&&cvd[p2]>cvd[p1]&&x.c>y.h&&green;}
  }
  // Phá Thành: phá biên 12 giờ kèm volume, rồi retest
  if(bull){
    const R=Math.max(...m.slice(k-60,k-12).map(b=>b.h));
    for(let b=k-12;b<k-1;b++)if(m[b].c>R){out.phathanh=m[b].v>1.5*vol&&held(m,R,b,tol(R))&&x.l<=R+tol(R)&&x.c>R&&green;break;}
  }
  return out;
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
  // --- 10 bot khung 15m: chỉ xét lúc đóng nến 15 phút ---
  if(n>=600&&(c.t+STEP)%M15===0){
    const up=longSetups(a),down=longSetups(a.map(flip));
    for(const id of Object.keys(up))s[id]=up[id]?1:down[id]?-1:0;
  }
  return BOTS.map(b=>s[b.source??b.id]||0);
}

export function account(bot) {
  return {id:bot.id,cash:RULES.capital,positions:{},count:0,wins:0,liquidations:0,peak:RULES.capital,drawdown:0,history:[],bySymbol:{}};
}
export const unrealized=(p,price)=>p.side*p.qty*(price-p.entry);
export function metrics(a,marks) {
  const positions=Object.values(a.positions);
  const openPnl=positions.reduce((n,p)=>n+unrealized(p,marks[p.symbol]||p.entry),0);
  const equity=a.cash+openPnl;
  return {equity,margin:positions.reduce((n,p)=>n+p.margin,0),positions:positions.length,pnl:equity-RULES.capital,roi:(equity/RULES.capital-1)*100,openPnl,count:a.count,wins:a.wins,liquidations:a.liquidations,drawdown:a.drawdown,jevExits:a.jevExits||0};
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
  if(a.positions[symbol]||m.positions>=RULES.maxPositions||margin<RULES.perPosition/10||Math.min(a.cash,m.equity)-m.margin<margin+fee)return null;
  const entry=execution(price,side);
  const p={pid:a.id+':'+symbol+':'+t,symbol,side,entry,qty:margin*bot.leverage/entry,margin,leverage:bot.leverage,fee,t,stop:entry*(1-side*bot.stop),take:entry*(1+side*bot.take)};
  p.liquidation=liquidation(p);
  a.cash-=fee;
  a.positions[symbol]=p;
  return {id:a.id,symbol,side,price:entry,t,type:'open'};
}
export function closingFill(p,price){
  const exit=execution(price,-p.side),fee=p.qty*exit*RULES.fee;
  const net=Math.max(-p.margin,unrealized(p,exit)-fee);
  return {exit,net,pnl:net-p.fee};
}
export function close(a,p,price,t,reason){
  const {exit,net,pnl}=closingFill(p,price);
  a.cash+=net;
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
// Áp tín hiệu của một bot. Bản sao Jev: sau khi Jev đóng sớm, tín hiệu cùng chiều đó không mở lại
// cho tới khi tín hiệu của bot gốc trên cặp này về 0 hoặc đảo chiều (tức là đã có tín hiệu mới).
export function route(a,bot,symbol,side,price,t,marks){
  const lock=a.jevLock?.[symbol];
  if(lock!==undefined){if(side===lock)return [];delete a.jevLock[symbol];}
  return side?order(a,bot,symbol,side,price,t,marks):[];
}
export function standings(accounts,marks){
  return accounts.map(a=>({...LIVE_BOTS.find(b=>b.id===a.id),...metrics(a,marks)}))
    .sort((a,b)=>b.equity-a.equity || a.id.localeCompare(b.id));
}

export function backtest(symbols,data,start,end,hooks={}){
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
    hooks.atOpen?.({accounts,bars,t}).forEach(add);
    for(const s of symbols){
      const b=bars[s], signal=pending[s];
      if(b&&signal?.at===t)signal.sides.forEach((side,i)=>route(accounts[i],BOTS[i],s,side,b.o,t,marks).forEach(add));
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
    hooks.atClose?.({accounts,t,closed:s=>{const i=byTime[s].get(t);return i===undefined?null:data[s].slice(Math.max(0,i-59),i+1);}});
    if(n===times.length-1)for(const a of accounts)for(const p of Object.values(a.positions))add(close(a,p,marks[p.symbol],t+STEP-1,'backtest_end'));
    for(const a of accounts){
      updateRisk(a,marks);
      if(n%stride===0||n===times.length-1)curves[a.id].push([t+STEP-1,metrics(a,marks).equity]);
    }
  }
  return {rows:standings(accounts,marks),curves,recent,start,end,bars:times.length,symbols,...hooks.result?.()};
}
