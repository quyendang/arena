// Cấu hình TypeSafe dùng để phản biện các đề xuất của Cu Tý 1993.
const num=(v,d)=>{const n=Number(v);return Number.isFinite(n)&&v!==''&&v!==undefined?n:d;};
export function jevConfig(env=process.env){
  return {
    key:env.JEV_API_KEY||'',
    url:env.JEV_API_URL||'https://api.typesafe.ai/v1/systemone',
    model:env.JEV_MODEL||'jev-latest',
    timeoutMs:num(env.JEV_TIMEOUT_MS,8000),
  };
}
export const dayKey=t=>new Date(t+7*3600000).toISOString().slice(0,10); // ngày theo giờ Việt Nam
