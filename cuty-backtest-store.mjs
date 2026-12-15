import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BACKTEST_VERSION, BAR_COUNT, loadBars, loadHigherHistory, newBacktest, runBacktest } from './cuty-backtest.mjs';
import { STEP } from './engine.mjs';

export const backtestDir=resolve(process.env.RAILWAY_VOLUME_MOUNT_PATH||process.env.ARENA_DATA_DIR||'./data','cuty-backtests');
export const latestEnd=()=>Math.floor(Date.now()/(2*STEP))*2*STEP;
export const backtestFile=end=>resolve(backtestDir,`btc-3d-v${BACKTEST_VERSION}-${end}.json`);

export function latestSavedEnd(){
  try{
    return readdirSync(backtestDir).reduce((latest,name)=>{
      const match=/^btc-3d-(?:v2-)?(\d+)\.json$/.exec(name);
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
export function readBacktest(end){
  return readFile(backtestFile(end))??readFile(resolve(backtestDir,`btc-3d-${end}.json`));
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

export async function runSavedBacktest(end,{cfg,jev,signal,onSave=()=>{}}){
  if(!cfg.key||!jev.key)throw new Error('Cần OPENAI_API_KEY và JEV_API_KEY');
  const file=backtestFile(end);
  mkdirSync(backtestDir,{recursive:true});
  const lock=lockRun(file);
  try{
    let run=readFile(file);
    if(!run){
      const [bars,higher]=await Promise.all([
        loadBars(end,undefined,undefined,signal),
        loadHigherHistory(end-BAR_COUNT*STEP,end,{signal}),
      ]);
      signal?.throwIfAborted();
      run=newBacktest(bars,cfg.model,higher);
    }
    if(run.version!==BACKTEST_VERSION||run.end!==end||run.model!==cfg.model||run.bars.length!==BAR_COUNT){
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
    return await runBacktest(run,{cfg,jev,save,signal});
  }finally{unlinkSync(lock);}
}
