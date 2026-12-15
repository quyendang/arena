import { createHash, timingSafeEqual } from 'node:crypto';
import { STEP } from './engine.mjs';
import { BACKTEST_VERSION, BAR_COUNT } from './cuty-backtest.mjs';
import { latestEnd, latestSavedEnd, readBacktest, readReference, recentMode, REFERENCE_END, runSavedBacktest } from './cuty-backtest-store.mjs';
import { summarize } from './cuty-report.mjs';

const pageSize=20;
const hash=value=>createHash('sha256').update(value).digest();

function referenceSummary(){
  const run=readReference();
  return run?{start:run.decisions[0].at,end:run.end,stats:summarize(run),result:run.result}:null;
}

export function createBacktestApi({cfg,jev,token=process.env.CUTY_BACKTEST_ADMIN_TOKEN,runJob=runSavedBacktest}){
  const auth=token?hash('Bearer '+token):null;
  const enabled=Boolean(auth&&cfg.key&&jev.key);
  const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  const cache=new Map();
  let job=null, reference;
  function current(mode){
    if(job?.running)return job;
    mode??=job?.mode??recentMode(latestSavedEnd());
    const cached=cache.get(mode);
    if(cached&&Date.now()-cached.at<3000)return cached;
    const end=mode==='reference'?REFERENCE_END:latestSavedEnd();
    const run=end?readBacktest(end,mode):null;
    // A cancelled initial data fetch may not have written a checkpoint yet.
    if(job?.mode===mode&&!job.run&&job.end>=end)return job;
    const state={mode,end:run?end:null,run,at:Date.now(),message:job?.mode===mode&&job.end===end?job.message:null};
    cache.set(mode,state);
    return state;
  }

  function status(page,requestedMode){
    const {mode,end,run,message}=current(requestedMode);
    const count=run?.decisions.length??0;
    const pages=Math.max(1,Math.ceil(count/pageSize));
    const number=Math.max(1,Math.min(page,pages));
    const last=count-(number-1)*pageSize;
    const reviews=run?.decisions.slice(Math.max(0,last-pageSize),last).reverse()??[];
    const legacy=Boolean(run&&run.version!==BACKTEST_VERSION);
    const start=run?.tradeStart??(end?(mode==='reference'?reference.start:end-BAR_COUNT*STEP):null);
    const simulatedAt=run?.simulatedAt??(run?.result?end:run?.decisions.at(-1)?.at??start);
    const progress=end?Math.max(0,Math.min(100,100*(simulatedAt-start)/(end-start))):0;
    return {enabled,legacy,mode,reference,version:run?.version??(legacy?1:BACKTEST_VERSION),
      status:job?.running?(job.controller.signal.aborted?'stopping':'running'):run?.result?'completed':end?'paused':'idle',
      message:message??null,end,start,simulatedAt,progress,nextAt:run?.result?null:run?.memory?.nextAt||null,
      scenarios:run?.memory?.scenarios?.filter(s=>s.expiresAt>simulatedAt)??[],stats:run?summarize(run):null,
      count,total:legacy?399:run?.result?count:null,page:number,pages,usage:run?.usage??null,result:run?.result??null,reviews};
  }

  return function handle(request,query){
    const mode=query.get('mode');
    if(mode!==null&&!['latest','reference'].includes(mode))return json({error:'Kỳ backtest không hợp lệ.'},400);
    if(reference===undefined)reference=referenceSummary();
    if(mode==='reference'&&!reference)return json({error:'Không tìm thấy báo cáo gốc 399 lượt.'},404);
    if(request.method==='GET'){
      const page=Number(query.get('page'));
      return json(status(Number.isSafeInteger(page)?page:1,mode));
    }
    if(request.method!=='POST')return json({error:'Phương thức không hợp lệ'},405);
    if(!auth||!timingSafeEqual(hash(request.headers.get('authorization')??''),auth)){
      return json({error:'Mã quản trị backtest không hợp lệ.'},401);
    }
    const action=query.get('action')??'start';
    const selected=mode??'latest';
    const changed=()=>json({error:'Lượt đang chạy đã đổi. Vui lòng tải lại trạng thái.'},409);
    if(action==='stop'){
      if(job?.running&&(job.mode!==selected||job.end!==Number(query.get('end'))))return changed();
      if(job?.running)job.controller.abort();
      return json(status(1,selected),job?.running?202:200);
    }
    if(!['start','resume'].includes(action))return json({error:'Thao tác backtest không hợp lệ.'},400);
    if(!enabled)return json({error:'Máy chủ chưa cấu hình đủ khóa OpenAI và Jev.'},503);
    if(job?.running)return json(status(1),202);
    const previous=current(selected);
    const paused=previous.end&&(!previous.run||previous.run.version===BACKTEST_VERSION&&!previous.run.result);
    if(action==='resume'&&(!paused||previous.end!==Number(query.get('end'))))return changed();
    const end=paused?previous.end:selected==='reference'?REFERENCE_END:latestEnd();
    const sameRun=previous.end===end&&previous.run?.version===BACKTEST_VERSION;
    if(sameRun&&previous.run.result)return json(status(1,selected));
    const controller=new AbortController();
    job={mode:selected,end,run:sameRun?previous.run:null,running:true,message:null,controller};
    void runJob(end,{cfg,jev,mode:selected,signal:controller.signal,onSave:run=>{job.run=run;}})
      .catch(error=>{
        if(controller.signal.aborted)job.message='Đã dừng. Có thể tiếp tục từ lượt đã lưu.';
        else{
          console.error('Cu Tý backtest:',error.message);
          job.message='Lượt chạy tạm dừng. Bấm Tiếp tục để thử lại từ mốc đã lưu.';
        }
      }).finally(()=>{job.running=false;cache.delete(selected);});
    return json(status(1,selected),202);
  };
}
