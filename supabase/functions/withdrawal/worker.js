import {createRpcClient} from '../order-emails/worker.js';
export const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
export const digest=async s=>hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
export async function token(secret,value){const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return hex(await crypto.subtle.sign('HMAC',k,new TextEncoder().encode(value)));}
export function createHandler({env,fetchImpl=fetch,rpcClient=createRpcClient}){
 return async req=>{
  const origin=req.headers.get('origin'),origins=(env('WITHDRAWAL_ORIGINS')||'https://cubica3d.ar').split(',');
  const headers={'Content-Type':'application/json','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Vary':'Origin',...(origins.includes(origin)?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'content-type','Access-Control-Allow-Methods':'POST, OPTIONS'}:{})};
  const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
  if(origin&&!origins.includes(origin))return reply(403,{error:'origin_denied'});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(req.method!=='POST')return reply(405,{error:'method'});
  try{
   const secret=env('WITHDRAWAL_TOKEN_SECRET'),ipSecret=env('WITHDRAWAL_RATE_SECRET');if(!secret||secret.length<32||!ipSecret||ipSecret.length<32)return reply(503,{error:'unavailable'});
   // Stream limit also covers chunked bodies. No payload/credential logging.
   let text='',size=0;const decoder=new TextDecoder();for await(const part of req.body||[]){size+=part.length;if(size>8192)return reply(413,{error:'too_large'});text+=decoder.decode(part,{stream:true});}
   text+=decoder.decode();const b=JSON.parse(text);if(!b||Array.isArray(b)||Object.keys(b).some(k=>!['action','id','access','verification','email','order','description','website'].includes(k)))return reply(400,{error:'invalid'});
   if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(b.id||''))return reply(400,{error:'invalid'});
   b.id=b.id.toLowerCase();
   let name,args;
   if(b.action==='verify'){
    if(!/^[a-f0-9]{64}$/.test(b.verification||''))return reply(400,{error:'invalid_or_expired'});
    name='withdrawal_verify';args={p_id:b.id,p_verify_hash:await digest(b.verification)};
   }else{
    if(!/^[a-f0-9]{64}$/.test(b.access||''))return reply(400,{error:'invalid'});
    if(b.action==='lookup'){name='withdrawal_lookup';args={p_id:b.id,p_access_hash:await digest(b.access)};}
    else if(b.action==='receive'){
     if(b.website)return reply(429,{error:'rate_limited'});
     if(typeof b.email!=='string'||b.email.length>180||!/^\S+@[^\s@]+\.[^\s@]+$/.test(b.email)||typeof b.order!=='string'||b.order.length>100||typeof b.description!=='string'||b.description.length>1000)return reply(400,{error:'invalid'});
     const ip=req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();if(!ip)return reply(503,{error:'unavailable'});
     name='withdrawal_receive';args={p_id:b.id,p_access_hash:await digest(b.access),p_verify_hash:await digest(await token(secret,'verify:'+b.id)),p_email:b.email.trim().toLowerCase(),p_order_hint:b.order,p_description:b.description,p_origin_key:await token(ipSecret,ip),p_email_key:await token(ipSecret,b.email.trim().toLowerCase())};
    }else return reply(400,{error:'invalid'});
   }
   const client=rpcClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{},fetchImpl);
   const {data,error}=await client.rpc(name,args);
   // The shared client deliberately omits DB details: all uncertain receives remain recoverable.
   if(error)return reply(b.action==='verify'?400:503,{error:b.action==='verify'?'invalid_or_expired':'unconfirmed'});
   if (!data) return reply(200, {receipt:null});
   const receipt = {code:data.code, received_at:data.received_at, state:data.state};
   if (b.action === 'verify') receipt.identity_verified = data.identity_verified === true;
   return reply(200, {receipt});
  }catch{return reply(503,{error:'unconfirmed'});}
 };
}
