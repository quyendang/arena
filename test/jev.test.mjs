// Chạy: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOTS, JEV_MISSING, RULES, STEP, account, backtest, closingFill, open, protective, route } from '../engine.mjs';
import { applyDecision, askJev, buildRequest, candidates, jevConfig, markSent, parseAnswer, replayHooks } from '../jev.mjs';
import { LET_RUN_VERSION, letRunReport } from '../jev-let-run.mjs';

const cfg=jevConfig({});
// Nến 5m giả lập có xu hướng đổi chiều theo từng chặng, cố định seed để lặp lại được
function market(seed,days,start,base){
  let x=seed;const rnd=()=>((x=x*16807%2147483647)/2147483647);
  const out=[];let p=base,drift=0;
  for(let i=0;i<days*288;i++){
    if(i%400===0)drift=(rnd()-0.5)*0.0016;
    const o=p,c=o*(1+drift+(rnd()-0.5)*0.004),h=Math.max(o,c)*(1+rnd()*0.002),l=Math.min(o,c)*(1-rnd()*0.002),v=100+rnd()*100*(1+5*Math.abs(c-o)/o*100);
    out.push({t:start+i*STEP,o,h,l,c,v,tb:v*(0.3+rnd()*0.4)});p=c;
  }
  return out;
}
const START=Date.UTC(2026,9,1),END=START+12*86400000;
const DATA={AAAUSDT:market(7,12,START,100),BBBUSDT:market(11,12,START,2.5)};
const SYMBOLS=Object.keys(DATA),FROM=START+4*86400000; // 4 ngày đầu làm lịch sử khởi động
const run=records=>backtest(SYMBOLS,DATA,FROM,END,replayHooks(BOTS,records,cfg));
const row=(r,id)=>r.rows.find(x=>x.id===id);
const strip=x=>({equity:x.equity,count:x.count,wins:x.wins,drawdown:x.drawdown,liquidations:x.liquidations});
const exitAll=()=>({parsed:{choice:'EXIT_EARLY',pExit:0.99,pHold:0.01}});

test('mỗi bot gốc có đúng một bản sao Jev', ()=>{
  assert.deepEqual(JEV_MISSING,[]);
  const clones=BOTS.filter(b=>b.jev),own=BOTS.filter(b=>!b.jev);
  assert.equal(own.length,20);
  assert.deepEqual(clones.map(b=>b.source),own.map(b=>b.id));
  for(const c of clones){
    const src=BOTS.find(b=>b.id===c.source);
    for(const k of ['leverage','targetMargin','stop','take','strategy'])assert.equal(c[k],src[k],c.id+'.'+k);
    assert.notEqual(c.id,src.id);
  }
});

test('không có phản hồi Jev: bản sao giao dịch giống hệt bot gốc (cùng logic vào lệnh, sizing, SL/TP)', ()=>{
  const r=run([]);
  assert.equal(r.jev.evaluated,false);
  assert.match(r.jev.note,/chưa đánh giá được tác động của Jev/);
  let traded=0;
  for(const c of BOTS.filter(b=>b.jev)){
    assert.deepEqual(strip(row(r,c.id)),strip(row(r,c.source)),c.id);
    traded+=row(r,c.source).count;
  }
  assert.ok(traded>0,'dữ liệu giả lập phải tạo được lệnh để phép thử có ý nghĩa');
});

test('Jev đóng sớm chỉ ảnh hưởng bản sao, bot gốc giữ nguyên kết quả', ()=>{
  const plain=run([]),withJev=run(exitAll);
  for(const b of BOTS.filter(b=>!b.jev))assert.deepEqual(strip(row(withJev,b.id)),strip(row(plain,b.id)),b.id);
  assert.ok(withJev.jev.exits>0,'phải có ít nhất một lần thoát sớm');
  assert.ok(BOTS.filter(b=>b.jev).some(b=>row(withJev,b.id).jevExits>0));
  const ids=new Set(BOTS.filter(b=>b.jev).map(b=>b.id));
  assert.ok(withJev.recent.filter(e=>e.type==='jev_exit').every(e=>ids.has(e.id)));
});

test('ngân sách 0 lượt/ngày: không đánh giá vị thế nào', ()=>{
  const r=backtest(SYMBOLS,DATA,FROM,END,replayHooks(BOTS,exitAll,{...cfg,dailyBudget:0}));
  assert.equal(r.jev.reviews,0);
});

// --- Vị thế đơn lẻ ---
const clone=BOTS.find(b=>b.id==='jev_ranger');
function setup(){
  const a=account(clone),t0=Date.UTC(2026,10,1);
  open(a,clone,'AAAUSDT',1,100,t0,{AAAUSDT:100});
  return {a,p:a.positions.AAAUSDT,t0};
}
const item=(p,bar,sentAt)=>({symbol:p.symbol,pid:p.pid,bar,sentAt});

test('SL/TP vẫn xử lý khi Jev lỗi, timeout hoặc trả kết quả không hợp lệ', async ()=>{
  const {a,p,t0}=setup();
  await assert.rejects(askJev([{p,bot:clone,bars:market(3,1,t0,100),closedAt:t0+3600000,list:['x'],sl:0,tp:0}],{...cfg,key:'k'},async()=>{throw new Error('timeout');}));
  assert.equal(parseAnswer({type:'choice',choice:'MAYBE'}),null);
  const ctx={now:t0+600000,fresh:true,bar:t0};
  assert.equal(applyDecision(a,item(p,t0,ctx.now-1000),null,{...ctx,price:100.5},cfg).status,'invalid');
  assert.ok(a.positions.AAAUSDT,'phản hồi hỏng thì giữ vị thế');
  // giá chạm SL: SL đóng trước, Jev không được dùng
  const res=applyDecision(a,item(p,t0,ctx.now-1000),{choice:'EXIT_EARLY',pExit:0.99,pHold:0.01},{...ctx,price:p.stop*0.99},cfg);
  assert.equal(res.status,'protected');assert.equal(res.event.type,'stop');
  assert.equal(a.jevExits||0,0);
  // không có Jev: luật gốc vẫn đóng ở TP
  const s2=setup();
  assert.equal(protective(s2.a,s2.p,{o:100,h:s2.p.take*1.001,l:100},s2.t0+STEP).type,'take');
});

test('phản hồi đến muộn không đóng nhầm vị thế', ()=>{
  const {a,p,t0}=setup(),exit={choice:'EXIT_EARLY',pExit:0.9,pHold:0.1},price=100.2;
  const sent=item(p,t0,t0);
  // vị thế đã bị đóng và mở lại (ID mới)
  delete a.positions.AAAUSDT;open(a,clone,'AAAUSDT',1,100,t0+STEP,{AAAUSDT:100});
  assert.equal(applyDecision(a,sent,exit,{price,now:t0+STEP+1000,fresh:true,bar:t0},cfg).status,'stale_position');
  assert.ok(a.positions.AAAUSDT);
  const q=a.positions.AAAUSDT,fresh=item(q,t0+STEP,t0+STEP);
  assert.equal(applyDecision(a,fresh,exit,{price,now:t0+STEP+1000,fresh:true,bar:t0+2*STEP},cfg).status,'stale_data','đã có nến mới');
  assert.equal(applyDecision(a,fresh,exit,{price,now:t0+STEP+cfg.maxAgeMs+1,fresh:true,bar:t0+STEP},cfg).status,'stale_data','quá hạn');
  assert.equal(applyDecision(a,fresh,exit,{price,now:t0+STEP+1000,fresh:false,bar:t0+STEP},cfg).status,'stale_data','giá mark cũ');
  assert.equal(applyDecision(a,fresh,{...exit,pExit:0.79},{price,now:t0+STEP+1000,fresh:true,bar:t0+STEP},cfg).status,'hold','dưới ngưỡng 0,80');
  const done=applyDecision(a,fresh,{...exit,pExit:0.80},{price,now:t0+STEP+1000,fresh:true,bar:t0+STEP},cfg);
  assert.equal(done.status,'exit');assert.equal(done.event.type,'jev_exit');assert.equal(a.jevExits,1);
});

test('tín hiệu đã dùng không mở lại vị thế sau khi Jev đóng sớm', ()=>{
  const {a,p,t0}=setup();
  applyDecision(a,item(p,t0,t0),{choice:'EXIT_EARLY',pExit:0.9,pHold:0.1},{price:100.2,now:t0+1000,fresh:true,bar:t0},cfg);
  assert.equal(route(a,clone,'AAAUSDT',1,100,t0+STEP,{}).length,0);
  assert.equal(a.positions.AAAUSDT,undefined);
  assert.equal(route(a,clone,'AAAUSDT',0,100,t0+2*STEP,{}).length,0);      // tín hiệu về 0: mở khóa
  assert.equal(route(a,clone,'AAAUSDT',1,100,t0+3*STEP,{})[0].type,'open'); // tín hiệu mới
});

test('nhịp gọi: giữ ≥ 10 phút, thay đổi đáng kể, 1 lần/15 phút, không lặp nến, ưu tiên gần SL/TP, gom một request', async ()=>{
  const {a,p,t0}=setup(),accounts=BOTS.map(b=>b===clone?a:account(b));
  const flat=market(5,1,t0-80*STEP,100).slice(0,80).map((b,i)=>({...b,t:t0-80*STEP+i*STEP,o:100,c:100,h:100.05,l:99.95}));
  const at=(price,k)=>{const bars=flat.slice(k);bars.push({t:t0+k*STEP,o:100,h:Math.max(100,price),l:Math.min(100,price),c:price,v:150});return bars;};
  const pick=(bars,rem=60)=>candidates(accounts,BOTS,()=>bars,cfg,rem);
  const half=p.entry-(p.entry-p.stop)*0.6;
  assert.equal(pick(at(half,0)).length,0,'chưa đủ 10 phút');
  let list=pick(at(half,2));
  assert.equal(list.length,1);assert.match(list[0].list[0],/quãng đường tới SL/);
  markSent(list[0]);
  assert.equal(pick(at(half,2)).length,0,'cùng nến');
  assert.equal(pick(at(half,3)).length,0,'trong 15 phút');
  assert.equal(pick(at(half,6)).length,0,'không có thay đổi mới');
  assert.equal(pick(at(p.entry-(p.entry-p.stop)*0.8,6)).length,1,'đi sâu hơn về SL');
  assert.equal(pick(at(half,6),0).length,0,'hết ngân sách');
  const small=p.entry+(p.take-p.entry)*0.1;
  assert.equal(pick(at(small,6)).length,0,'thay đổi nhỏ thì không gọi');
  // gom 2 vị thế vào một request, kết quả riêng từng vị thế
  const body=buildRequest([{...list[0],closedAt:t0+3*STEP},{...list[0],closedAt:t0+3*STEP}],cfg);
  assert.deepEqual(Object.keys(body.questions),['p0','p1']);
  assert.ok(!JSON.stringify(body).includes('secret-key'));
  let sent;
  const answers=await askJev([list[0],list[0]],{...cfg,key:'secret-key'},async(url,init)=>{sent=init;return {ok:true,json:async()=>({answers:{
    p0:{type:'choice',choice:'EXIT_EARLY',probabilities:{HOLD:0.2,EXIT_EARLY:0.8}},p1:{type:'choice',choice:'HOLD',probabilities:{HOLD:0.7,EXIT_EARLY:0.3}}}})};});
  assert.equal(sent.headers.authorization,'Bearer secret-key');assert.ok(!sent.body.includes('secret-key'));
  assert.equal(answers[0].choice,'EXIT_EARLY');assert.equal(answers[1].choice,'HOLD');
  assert.equal(RULES.capital,1000);
});

test('LET_RUN chỉ ghi ý định của bot thí điểm và dùng nến đã đóng',async()=>{
  const {a,p,t0}=setup(), research=jevConfig({JEV_LET_RUN_SHADOW:'1'});
  const price=p.entry+(p.take-p.entry)*0.8;
  const bars=market(5,3,t0-858*STEP,price).slice(0,864)
    .map(b=>({...b,o:price,h:price+0.1,l:price-0.1,c:price}));
  const [review]=candidates([a],[clone],()=>bars,research,1);
  assert.ok(review.letRun);
  const request=buildRequest([review],research);
  assert.ok(request.questions.p0.criteria.LET_RUN);
  assert.ok(request.state.positions.p0.profit_extension.trend_1h);
  assert.ok(!buildRequest(candidates([a],[clone],()=>bars,cfg,1),cfg).questions.p0.criteria.LET_RUN);
  const [decision]=await askJev([review],research,async()=>({ok:true,json:async()=>({answers:{
    p0:{type:'choice',choice:'LET_RUN',probabilities:{HOLD:0.1,EXIT_EARLY:0.1,LET_RUN:0.8}},
  }})}));
  const sent={...item(p,review.bar,review.closedAt),letRun:true};
  const context={now:review.closedAt+1000,fresh:true,bar:review.bar,price};
  assert.equal(applyDecision(a,sent,{...decision,pLetRun:0.79},context,research).status,'hold');
  assert.equal(applyDecision(a,sent,decision,context,research).status,'let_run_shadow');
  assert.equal(applyDecision(a,sent,decision,{...context,price:p.take},research).status,'stale_price');
  assert.equal(a.positions.AAAUSDT,p,'phản hồi LET_RUN không tự đóng, kể cả khi giá đến TP');
  assert.equal(applyDecision(a,sent,decision,{...context,bar:review.bar+STEP},research).status,'stale_data');
  markSent(review);
  assert.equal(candidates([a],[clone],()=>[...bars,...bars.slice(-4).map(b=>({...b,t:b.t+4*STEP}))],research,1).length,0);
  assert.equal(protective(a,p,{o:p.take,h:p.take,l:p.take},context.now).type,'take');
});

test('replay gồng lãi dùng cùng mốc TP cho Long và Short, trailing đi một chiều',()=>{
  const {a,p,t0}=setup();
  for(const side of [1,-1]){
    const symbol=p.symbol,at=t0+20*STEP+1000,flip=value=>100+side*(value-100);
    const cand=(i,o,high,low,c)=>({t:t0+i*STEP,o:flip(o),h:side>0?high:flip(low),l:side>0?low:flip(high),c:flip(c),v:100});
    const bars=Array.from({length:20},(_,i)=>cand(i,105,106,104,105));
    bars.push(cand(20,109,111,109,110),cand(21,110,115,109,114),cand(22,109,116,108,115));
    const position={...p,side,t:t0,entry:100,take:flip(110)};
    const anchor={version:LET_RUN_VERSION,kind:'let_run_take',bot:a.id,symbol,at,price:position.take,position};
    const review={version:LET_RUN_VERSION,bot:a.id,symbol,side,pid:p.pid,bar:t0+18*STEP,
      at:t0+19*STEP+1000,expiresAt:t0+20*STEP,status:'let_run_shadow',parsed:{choice:'LET_RUN',pLetRun:0.8}};
    const report=(records,end=t0+23*STEP,history=bars)=>letRunReport({[symbol]:history},t0,end,records).total;
    const total=report([review,anchor,anchor]);
    assert.equal(total.compared,1,'mỗi vị thế chỉ vào mẫu một lần');
    assert.equal(total.results.fixed.pnl,closingFill(position,flip(110)).pnl);
    assert.equal(total.results.trailing.pnl,closingFill(position,flip(109)).pnl,'gap khớp ở giá mở nến');
    assert.deepEqual(total.results.jev,total.results.trailing);
    assert.ok(total.results.trailing.giveback>0&&total.results.trailing.extraMinutes>0);
    for(const invalid of [{...review,pid:'another'},{...review,at:at+1,expiresAt:at+2000},{...review,version:1}]){
      const result=report([invalid,anchor]);
      assert.equal(result.missing,1);
      assert.equal(result.compared,0);
      assert.equal(result.baselineSamples,1);
    }
    const hold=report([{...review,status:'hold',parsed:{choice:'HOLD'}},anchor]);
    assert.deepEqual(hold.results.jev,hold.results.fixed);
    assert.equal(report([review,anchor],t0+22*STEP).windowEnd,1);
    assert.equal(report([review,anchor],undefined,bars.filter(b=>b.t!==t0+21*STEP)).missingPrices,1);
    const ambiguous=bars.map((b,i)=>i===20?cand(20,109,111,105,110):b);
    assert.equal(report([review,anchor],undefined,ambiguous).ambiguous,1);
  }
});
