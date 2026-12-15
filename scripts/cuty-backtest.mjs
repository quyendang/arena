import { parseArgs } from 'node:util';
import { config } from '../autonomous.mjs';
import { jevConfig } from '../jev.mjs';
import { STEP } from '../engine.mjs';
import { BAR_COUNT } from '../cuty-backtest.mjs';
import { backtestFile, latestEnd, readReference, runSavedBacktest } from '../cuty-backtest-store.mjs';
import { summarize } from '../cuty-report.mjs';

const {values}=parseArgs({options:{end:{type:'string'},run:{type:'boolean'},reference:{type:'boolean'}}});
const mode=values.reference?'reference':'latest';
if(values.reference&&values.end!==undefined)throw new Error('Chọn --reference hoặc --end.');
const reference=values.reference?readReference():null;
if(values.reference&&!reference)throw new Error('Không tìm thấy báo cáo gốc 399 lượt.');
const latest=latestEnd();
const end=reference?.end??(values.end===undefined?latest:Date.parse(values.end));
if((values.end!==undefined&&!/(Z|[+-]\d{2}:\d{2})$/i.test(values.end))||
   !Number.isFinite(end)||end>latest||end%(2*STEP)!==0){
  throw new Error('--end phải có múi giờ và khớp mốc 10 phút đã qua, ví dụ 2026-12-15T22:20:00+07:00');
}
const start=reference?.decisions[0].at??end-BAR_COUNT*STEP;
const max=(end-start)/STEP;
console.log('BTCUSDT V3 · '+new Date(start).toISOString()+' đến '+new Date(end).toISOString());
console.log('AI tự hẹn · tối đa '+max+' lượt đánh giá, '+max*2+' lần gọi OpenAI và '+max+' lần gọi Jev nếu không phải thử lại.');
console.log('Tệp kết quả và lưu tiến độ',backtestFile(end,mode));
if(!values.run){
  console.log('Đây là bản xem trước. Thêm --run để chạy API.');
}else{
  let reported=-1;
  const run=await runSavedBacktest(end,{cfg:config(),jev:jevConfig(),mode,onSave:state=>{
    const progress=Math.floor(100*(state.simulatedAt-start)/(end-start));
    if(reported<0||progress>=reported+5||progress===100){
      reported=progress;
      console.log(progress+'% · '+state.decisions.length+' lượt đánh giá đã lưu.');
    }
  }});
  console.log(JSON.stringify({result:run.result,usage:run.usage,stats:summarize(run),
    reference:reference?{result:reference.result,stats:summarize(reference)}:undefined},null,2));
}
