import {createRpcClient,sendWithResend} from '../order-emails/worker.js';
import {token,digest} from '../withdrawal/worker.js';
export function mailTemplate(job,{from,replyTo,internalTo}){
 const recipient=['internal','alert'].includes(job.kind)?internalTo:job.email;
 const externalReceipt=job.kind==='receipt' && ['email','other_authorized'].includes(job.origin_channel);
 const text=`Cúbica 3D\nSolicitud ${job.code}\nRecibida: ${job.received_at}\n`+(externalReceipt?'Tu solicitud fue incorporada con su fecha original. Para verificar el correo, respondé desde esta casilla indicando el código.':job.kind==='receipt'?'Tu solicitud ya fue recibida. La verificación no cambia esa fecha.\nVerificá tu correo: __WITHDRAWAL_VERIFY_LINK__\nEl enlace es de un solo uso y vence a los siete días. Si vence o falla, contactá al canal de respuesta indicando el código.':['internal','alert'].includes(job.kind)?'Solicitud pendiente de atención. Consultar Solicitudes de arrepentimiento con MFA. Atender y comunicar dentro de 24 horas.':job.public_text);
 return {from,to:[recipient],reply_to:replyTo,subject:`Cúbica · ${job.code} · ${job.kind==='resolution'?'Respuesta':'Solicitud recibida'}`,text};
}
// GET returns a snapshot (last_event), not a timeline or the time of delivery.
// Never persist provider bodies: they may contain addresses and verification links.
const providerEvents = new Set(['sent', 'scheduled', 'queued', 'delivery_delayed', 'delivered',
 'opened', 'clicked', 'complained', 'bounced', 'failed', 'suppressed', 'canceled']);
async function readEvent(fetchImpl, providerId, apiKey) {
 try {
  const result = await fetchImpl('https://api.resend.com/emails/' + encodeURIComponent(providerId), {
   headers: { Authorization: 'Bearer ' + apiKey }, signal: AbortSignal.timeout(10000)
  });
  if (!result.ok) return 'lookup_unavailable';
  const data = await result.json();
  if (data?.id !== providerId || !providerEvents.has(data.last_event)) return 'lookup_unavailable';
  return data.last_event;
 } catch {
  return 'lookup_unavailable';
 }
}
export function createHandler({env,fetchImpl=fetch,rpcClient=createRpcClient}){return async req=>{
 const response=(status,body)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
 if(req.method!=='POST')return response(405,{error:'method'});
 const secret=env('WITHDRAWAL_WORKER_SECRET');if(!secret||secret.length<32||await digest(req.headers.get('authorization')||'')!==await digest('Bearer '+secret))return response(401,{error:'unauthorized'});
 const config={from:env('WITHDRAWAL_FROM'),replyTo:env('WITHDRAWAL_REPLY_TO'),internalTo:env('WITHDRAWAL_INTERNAL_TO')},api=env('RESEND_API_KEY'),signing=env('WITHDRAWAL_TOKEN_SECRET'),site=env('WITHDRAWAL_SITE_URL');
 if(!Object.values(config).every(Boolean)||!api||!signing||signing.length<32||!/^https:\/\/[^/]+$/.test(site||''))return response(503,{error:'configuration_required'});
 const client=rpcClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{},fetchImpl);
 const rpc=async(n,a={})=>{const r=await client.rpc(n,a);if(r.error)throw Error('rpc');return r.data;};let accepted=0;
 try{
 for(const m of await rpc('withdrawal_mail_pending_status')) {
  const observation = await readEvent(fetchImpl,m.provider_id,api);
  await rpc('withdrawal_mail_status',{p_id:m.id,p_provider:m.provider_id,p_status:observation});
 }
 const jobs=await rpc('withdrawal_mail_claim');for(const j of jobs){
   const identity={p_id:j.id,p_lease:j.lease};
   // Persist a frozen envelope WITHOUT the token. Hydrate only in worker memory.
    const payload=await rpc('withdrawal_mail_prepare',{...identity,p_payload:mailTemplate(j,config)});
    const wire={...payload};
    if(j.kind==='receipt' && (!j.origin_channel || j.origin_channel==='web')) {
      const verificationUrl=site+'/arrepentimiento.html#id='+j.request_id+'&verify='+await token(signing,'verify:'+j.request_id);
      wire.text=payload.text.replace('__WITHDRAWAL_VERIFY_LINK__',verificationUrl);
    }
    let provider;
    try {
     provider=await sendWithResend(wire,'withdrawal/'+j.id,api,fetchImpl);
    } catch (error) {
     let failure='provider_or_transport_unconfirmed';
     if(error.retryable===false && error.code!=='resend_http_408'){
      // A conflicting envelope can mean the original send already succeeded.
      failure=error.code==='resend_http_409' ? 'provider_conflict' : 'provider_rejected';
     }
     await rpc('withdrawal_mail_finish',{...identity,p_provider:null,p_error:failure});
     continue;
    }
    // The finish itself can commit and lose its response. Do not issue a conflicting finish.
    await rpc('withdrawal_mail_finish',{...identity,p_provider:provider,p_error:null});
    accepted++;
  }return response(200,{accepted});
 }catch{return response(503,{error:'worker_unconfirmed'});}
};}
