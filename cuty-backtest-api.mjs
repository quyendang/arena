import { createHash, timingSafeEqual } from 'node:crypto';
import { STEP } from './engine.mjs';
import { BAR_COUNT, REVIEW_COUNT } from './cuty-backtest.mjs';
import { latestEnd, latestSavedEnd, readBacktest, runSavedBacktest } from './cuty-backtest-store.mjs';

const pageSize=20;
const hash=value=>createHash('sha256').update(value).digest();

export function createBacktestApi({cfg,jev,token=process.env.CUTY_BACKTEST_ADMIN_TOKEN}){
  const auth=token?hash('Bearer '+token):null;
  let job=null, cached=null;
  const enabled=Boolean(auth&&cfg.key&&jev.key);
  const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});

  function current(){
    if(job?.running)return {end:job.end,run:job.run};
    if(cached&&Date.now()-cached.at<3000)return cached;
    const end=Math.max(job?.end??0,latestSavedEnd());
    cached={end,run:end?readBacktest(end):null,at:Date.now()};
    return cached;
  }

  function status(page){
    const {end,run}=current();
    const count=run?.decisions.length??0;
    const pages=Math.max(1,Math.ceil(count/pageSize));
    const number=Math.max(1,Math.min(page,pages));
    const last=count-(number-1)*pageSize;
    const reviews=run?.decisions.slice(Math.max(0,last-pageSize),last).reverse()??[];
    return {enabled,status:job?.running?'running':run?.result?'completed':end?'paused':'idle',
      message:job?.end===end?job.message:null,end:end||null,start:end?end-BAR_COUNT*STEP:null,
      count,total:REVIEW_COUNT,page:number,pages,usage:run?.usage??null,result:run?.result??null,reviews};
  }

  return function handle(request,query){
    if(request.method==='GET'){
      const page=Number(query.get('page'));
      return json(status(Number.isSafeInteger(page)?page:1));
    }
    if(request.method!=='POST')return json({error:'Phương thức không hợp lệ'},405);
    if(!auth||!timingSafeEqual(hash(request.headers.get('authorization')??''),auth)){
      return json({error:'Mã quản trị backtest không hợp lệ.'},401);
    }
    if(!enabled)return json({error:'Máy chủ chưa cấu hình đủ khóa OpenAI và Jev.'},503);
    if(job?.running)return json(status(1),202);
    const previous=current(), end=previous.end&&!previous.run?.result?previous.end:latestEnd();
    if(previous.end===end&&previous.run?.result)return json(status(1));
    job={end,run:previous.end===end?previous.run:null,running:true,message:null};
    void runSavedBacktest(end,{cfg,jev,onSave:run=>{job.run=run;}})
      .catch(error=>{
        console.error('Cu Tý backtest:',error.message);
        job.message='Lượt chạy tạm dừng. Bấm Tiếp tục để thử lại từ mốc đã lưu.';
      }).finally(()=>{job.running=false;cached=null;});
    return json(status(1),202);
  };
}
