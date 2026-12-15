import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BAR_COUNT, loadBars, newBacktest, runBacktest } from './cuty-backtest.mjs';
import { STEP } from './engine.mjs';

export const backtestDir=resolve(process.env.RAILWAY_VOLUME_MOUNT_PATH||process.env.ARENA_DATA_DIR||'./data','cuty-backtests');
export const latestEnd=()=>Math.floor(Date.now()/(2*STEP))*2*STEP;
export const backtestFile=end=>resolve(backtestDir,`btc-3d-${end}.json`);

export function latestSavedEnd(){
  try{
    return readdirSync(backtestDir).reduce((latest,name)=>{
      const match=/^btc-3d-(\d+)\.json$/.exec(name);
      return match?Math.max(latest,Number(match[1])):latest;
    },0);
  }catch(error){
    if(error.code==='ENOENT')return 0;
    throw error;
  }
}

export function readBacktest(end){
  try{return JSON.parse(readFileSync(backtestFile(end),'utf8'));}
  catch(error){if(error.code==='ENOENT')return null;throw error;}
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

export async function runSavedBacktest(end,{cfg,jev,onSave=()=>{}}){
  if(!cfg.key||!jev.key)throw new Error('Cần OPENAI_API_KEY và JEV_API_KEY');
  const file=backtestFile(end);
  mkdirSync(backtestDir,{recursive:true});
  const lock=lockRun(file);
  try{
    const run=readBacktest(end)??newBacktest(await loadBars(end),cfg.model);
    if(run.version!==1||run.end!==end||run.model!==cfg.model||run.bars.length!==BAR_COUNT){
      throw new Error('Tệp lưu không khớp phiên bản, thời gian hoặc model.');
    }
    onSave(run);
    const save=state=>{
      const tmp=file+'.tmp';
      writeFileSync(lock,String(process.pid));
      writeFileSync(tmp,JSON.stringify(state));
      renameSync(tmp,file);
      onSave(state);
    };
    return await runBacktest(run,{cfg,jev,save});
  }finally{unlinkSync(lock);}
}
