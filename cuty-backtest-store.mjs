import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BACKTEST_VERSION, BAR_COUNT, SYMBOL, WARMUP_BARS, loadBars, loadHigherHistory, newBacktest, runBacktest } from './cuty-backtest.mjs';
import { STEP } from './engine.mjs';

export const backtestDir=resolve(process.env.RAILWAY_VOLUME_MOUNT_PATH||process.env.ARENA_DATA_DIR||'./data','cuty-backtests');
export const latestEnd=()=>Math.floor(Date.now()/(2*STEP))*2*STEP;
// Pin the completed 399-review run. Never silently compare against a different V2 run.
export const REFERENCE_END=Date.parse('2026-12-15T23:20:00+07:00');
export const backtestFile=(end,mode='latest')=>resolve(backtestDir,
  `btc-3d-v${BACKTEST_VERSION}-${mode==='reference'?'reference-':''}${end}.json`);

export function latestSavedEnd(){
  try{
    return readdirSync(backtestDir).reduce((latest,name)=>{
      const match=/^btc-3d-(?:v[23]-)?(\d+)\.json$/.exec(name);
      return match?Math.max(latest,Number(match[1])):latest;
    },0);
  }catch(error){
    if(error.code==='ENOENT')return 0;
    throw error;
  }
}

function readFile(file){
  try{return JSON.parse(readFileSync(file,'utf8'));}
  catch(error){if(error.code==='ENOENT')return null;throw error;}
}
const readV2=end=>readFile(resolve(backtestDir,`btc-3d-v2-${end}.json`));
export function readReference(){
  const run=readV2(REFERENCE_END);
  if(run?.version!==2||run.end!==REFERENCE_END||run.symbol!==SYMBOL||!run.result||
     run.decisions?.length!==399||run.bars?.length!==BAR_COUNT||!run.higher?.[SYMBOL]||
     run.decisions.some((d,i)=>d.at!==run.end-(399-i)*2*STEP))return null;
  return run;
}
export function readBacktest(end,mode='latest'){
  const run=readFile(backtestFile(end,mode));
  if(run||mode==='reference')return run;
  return readV2(end)??readFile(resolve(backtestDir,`btc-3d-${end}.json`));
}
export function recentMode(end){
  try{
    const latest=statSync(backtestFile(end),{throwIfNoEntry:false});
    const replay=statSync(backtestFile(REFERENCE_END,'reference'),{throwIfNoEntry:false});
    return replay&&(!latest||replay.mtimeMs>latest.mtimeMs)?'reference':'latest';
  }catch(error){if(error.code==='ENOENT')return 'latest';throw error;}
}

function lockRun(file){
  const lock=file+'.lock';
  try{writeFileSync(lock,String(process.pid),{flag:'wx'});}
  catch(error){
    if(error.code!=='EEXIST')throw error;
    // A worker saves before each network request. Recover locks left by a stopped deployment.
    if(Date.now()-statSync(lock).mtimeMs<5*60000)throw new Error('Lượt backtest này đang chạy.');
    unlinkSync(lock);
    writeFileSync(lock,String(process.pid),{flag:'wx'});
  }
  return lock;
}

export async function runSavedBacktest(end,{cfg,jev,signal,mode='latest',onSave=()=>{},fetchImpl,ask,review}){
  if(!['latest','reference'].includes(mode)||(mode==='reference'&&end!==REFERENCE_END))throw new Error('Kỳ backtest không hợp lệ.');
  if(!cfg.key||!jev.key)throw new Error('Cần OPENAI_API_KEY và JEV_API_KEY');
  const file=backtestFile(end,mode);
  mkdirSync(backtestDir,{recursive:true});
  const lock=lockRun(file);
  try{
    let run=readFile(file);
    if(!run){
      const baseline=mode==='reference'?readReference():null;
      if(mode==='reference'&&!baseline)throw new Error('Không tìm thấy báo cáo gốc 399 lượt.');
      const start=end-BAR_COUNT*STEP;
      const [warmup,bars,higher]=await Promise.all([
        loadBars(start,fetchImpl,undefined,signal),
        baseline?.bars??loadBars(end,fetchImpl,undefined,signal),
        baseline?.higher??loadHigherHistory(start,end,{signal,fetchImpl}),
      ]);
      signal?.throwIfAborted();
      run=newBacktest(bars,cfg.model,higher,warmup,{mode,tradeStart:baseline?.decisions[0].at??start});
      run.jevModel=jev.model;
    }
    if(run.version!==BACKTEST_VERSION||run.end!==end||run.mode!==mode||run.model!==cfg.model||
       run.jevModel!==jev.model||run.bars.length!==BAR_COUNT||run.warmup.length!==WARMUP_BARS){
      throw new Error('Tệp lưu không khớp phiên bản, thời gian hoặc model.');
    }
    const save=state=>{
      const tmp=file+'.tmp';
      writeFileSync(lock,String(process.pid));
      writeFileSync(tmp,JSON.stringify(state));
      renameSync(tmp,file);
      onSave(state);
    };
    save(run);
    return await runBacktest(run,{cfg,jev,save,signal,ask,review});
  }finally{unlinkSync(lock);}
}
