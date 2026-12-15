export const HIGHER_TIMEFRAMES={h1:{interval:'1h',step:3600000},h4:{interval:'4h',step:14400000}};
export const HIGHER_WINDOW=300;

export function closedHigherBars(bars,now,step){
  const end=Math.floor(now/step)*step;
  const closed=bars.filter(b=>b.t+step<=now).slice(-HIGHER_WINDOW);
  if(closed.at(-1)?.t!==end-step||closed.some((b,i)=>i>0&&b.t-closed[i-1].t!==step))return [];
  return closed;
}

export function createHigherFrameCache(fetchBars){
  const cache=new Map(), pending=new Map();
  async function get(symbol,{interval,step},now){
    const key=symbol+':'+interval, end=Math.floor(now/step)*step;
    const cached=cache.get(key), bars=cached?.bars??[];
    if(bars.at(-1)?.t===end-step||cached?.retryAt>now)return bars;
    if(pending.has(key))return pending.get(key);
    const request=(async()=>{
      const missing=bars.length?Math.min(HIGHER_WINDOW,(end-step-bars.at(-1).t)/step):HIGHER_WINDOW;
      try{
        const fetched=await fetchBars(symbol,interval,{endTime:end-1,limit:missing});
        const combined=closedHigherBars([...bars,...fetched],now,step);
        if(combined.length!==HIGHER_WINDOW)throw new Error('Thiếu nến '+interval);
        cache.set(key,{bars:combined});
        return combined;
      }catch{
        cache.set(key,{bars,retryAt:Date.now()+30000});
        return bars;
      }finally{pending.delete(key);}
    })();
    pending.set(key,request);
    return request;
  }
  return async (symbols,now)=>Object.fromEntries(await Promise.all(symbols.map(async symbol=>{
    const frames=await Promise.all(Object.entries(HIGHER_TIMEFRAMES).map(async ([key,tf])=>[key,await get(symbol,tf,now)]));
    return [symbol,Object.fromEntries(frames)];
  })));
}
