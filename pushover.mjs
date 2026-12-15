import { CU_TY_ID } from './autonomous.mjs';

const endpoint = 'https://api.pushover.net/1/messages.json';
const actions = new Map([
  ['open', 'Mở vị thế'],
  ['ai_add', 'Tăng vị thế'],
  ['ai_close', 'Đóng vị thế'],
  ['ai_reduce', 'Đóng một phần'],
  ['stop', 'Dừng lỗ'],
  ['take', 'Chốt lời'],
  ['liquidation', 'Thanh lý'],
  ['season_end', 'Tất toán cuối mùa'],
]);
const formatPrice = new Intl.NumberFormat('vi-VN', {maximumSignificantDigits: 9});
const formatPnl = new Intl.NumberFormat('vi-VN', {
  minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero',
});

export function createPushover(env=process.env, fetchImpl=fetch){
  const token=env.PUSHOVER_APP_TOKEN?.trim();
  const user=env.PUSHOVER_USER_KEY?.trim();
  let sending=false;

  function notice(event){
    const action=actions.get(event.type);
    if(!token||!user||event.id!==CU_TY_ID||!action)return null;
    const side=event.side===1?'Long':'Short';
    const sound=event.side===1?'pnl':'cash';
    const lines=[action, 'Giá khớp '+formatPrice.format(event.price)+' USDT'];
    if(Number.isFinite(event.margin))lines.push('Ký quỹ '+formatPrice.format(event.margin)+' USDT · '+event.leverage+'×');
    if(Number.isFinite(event.pnl))lines.push('PnL sau phí '+formatPnl.format(event.pnl)+' USDT');
    return {title:'Cu Tý 1993 · '+event.symbol+' '+side,message:lines.join('\n'),sound,timestamp:Math.floor(event.t/1000),attempts:0,nextAt:0};
  }

  async function flush(queue,changed){
    const item=queue[0];
    if(!token||!user||sending||!item||item.nextAt>Date.now())return;
    sending=true;
    let failure='Không kết nối được';
    let retry=true;
    try{
      const {title,message,timestamp,sound}=item;
      const body=new URLSearchParams({token,user,title,message,timestamp});
      if(sound)body.set('sound',sound);
      const response=await fetchImpl(endpoint,{
        method:'POST',
        redirect:'error',
        body,
        signal:AbortSignal.timeout(8000),
      });
      if(response.ok&&(await response.json()).status===1){
        queue.shift();
        changed();
        return;
      }
      failure='HTTP '+response.status;
      retry=response.status>=500;
    }catch{
      // Lỗi mạng, timeout hoặc phản hồi hỏng có thể tạm thời.
    }finally{
      sending=false;
    }
    item.attempts++;
    if(retry&&item.attempts<4){
      item.nextAt=Date.now()+60000*2**(item.attempts-1);
    }else{
      queue.shift();
      console.warn('Không gửi được thông báo Pushover cho Cu Tý 1993 · '+failure);
    }
    changed();
  }

  return {notice,flush};
}
