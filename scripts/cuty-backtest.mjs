import { parseArgs } from 'node:util';
import { config } from '../autonomous.mjs';
import { jevConfig } from '../jev.mjs';
import { STEP } from '../engine.mjs';
import { BAR_COUNT, REVIEW_COUNT } from '../cuty-backtest.mjs';
import { backtestFile, latestEnd, runSavedBacktest } from '../cuty-backtest-store.mjs';

const {values}=parseArgs({options:{end:{type:'string'},run:{type:'boolean'}}});
const interval=2*STEP;
const latest=latestEnd();
const end=values.end===undefined?latest:Date.parse(values.end);
if((values.end!==undefined&&!/(Z|[+-]\d{2}:\d{2})$/i.test(values.end))||
   !Number.isFinite(end)||end>latest||end%interval!==0){
  throw new Error('--end phải có múi giờ và khớp mốc 10 phút đã qua, ví dụ 2026-12-15T22:20:00+07:00');
}
const start=end-BAR_COUNT*STEP;
const file=backtestFile(end);
console.log('BTCUSDT · '+new Date(start).toISOString()+' đến '+new Date(end).toISOString());
console.log(REVIEW_COUNT+' lượt đánh giá · tối đa '+REVIEW_COUNT*2+' gọi OpenAI và '+REVIEW_COUNT+' gọi Jev cho một lượt chạy mới.');
console.log('Tệp kết quả và lưu tiến độ '+file);
if(!values.run){
  console.log('Đây là bản xem trước. Thêm --run để chạy API.');
}else{
  let reported=-1;
  const run=await runSavedBacktest(end,{cfg:config(),jev:jevConfig(),onSave:state=>{
    const count=state.decisions.length;
    if(reported<0||(count>reported&&count%20===0)){
      reported=count;
      console.log(count+'/'+REVIEW_COUNT+' lượt đánh giá đã lưu.');
    }
  }});
  console.log(JSON.stringify({result:run.result,usage:run.usage},null,2));
}
