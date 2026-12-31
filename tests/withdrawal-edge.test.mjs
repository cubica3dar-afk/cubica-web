import test from 'node:test';import assert from 'node:assert/strict';import {createHandler,token,digest} from '../supabase/functions/withdrawal/worker.js';import {createHandler as mailHandler,mailTemplate} from '../supabase/functions/withdrawal-emails/worker.js';
const values={WITHDRAWAL_TOKEN_SECRET:'synthetic-signing-'.repeat(4),WITHDRAWAL_RATE_SECRET:'synthetic-rate-'.repeat(4),WITHDRAWAL_WORKER_SECRET:'synthetic-worker-'.repeat(4),SUPABASE_URL:'https://qa.invalid',SUPABASE_SERVICE_ROLE_KEY:'SYNTHETIC',WITHDRAWAL_FROM:'QA <qa@example.invalid>',WITHDRAWAL_REPLY_TO:'contact@example.invalid',WITHDRAWAL_INTERNAL_TO:'internal@example.invalid',RESEND_API_KEY:'SYNTHETIC',WITHDRAWAL_SITE_URL:'https://qa.invalid'};const env=n=>values[n];
const id='11111111-1111-4111-8111-111111111111',access='a'.repeat(64),body={action:'receive',id,access,email:'person@example.invalid',order:'',description:''};
const req=b=>new Request('https://qa.invalid',{method:'POST',headers:{origin:'https://cubica3d.ar','x-forwarded-for':'192.0.2.1'},body:JSON.stringify(b)});
test('guest receive never calls checkout, maintenance, Auth or email; only hashes reach RPC',async()=>{const calls=[];const h=createHandler({env,rpcClient:()=>({rpc:async(n,a)=>{calls.push([n,a]);return {data:{code:'ARR-QA'}};}})});const r=await h(req(body));assert.equal(r.status,200);assert.equal(calls.length,1);assert.equal(calls[0][0],'withdrawal_receive');assert.notEqual(calls[0][1].p_access_hash,access);assert.equal(calls[0][1].p_verify_hash,await digest(await token(values.WITHDRAWAL_TOKEN_SECRET,'verify:'+id)));assert.equal(JSON.stringify(calls).includes('192.0.2.1'),false);});
test('recovery does not resubmit; no account or CAPTCHA required even unavailable',async()=>{const calls=[];const h=createHandler({env,rpcClient:()=>({rpc:async(n)=>{calls.push(n);return {data:null};}})});assert.equal((await h(req({action:'lookup',id,access}))).status,200);assert.deepEqual(calls,['withdrawal_lookup']);});
test('lost RPC response returns uncertain and no automatic retries',async()=>{let n=0;const h=createHandler({env,rpcClient:()=>({rpc:async()=>{n++;return {error:true};}})});assert.equal((await h(req(body))).status,503);assert.equal(n,1);});
test('foreign origin, unknown fields, oversized body and honeypot blocked',async()=>{const h=createHandler({env,rpcClient:()=>{throw Error('must not call');}});assert.equal((await h(new Request('https://qa.invalid',{method:'POST',headers:{origin:'https://evil.invalid'},body:'{}'}))).status,403);assert.equal((await h(req({...body,bank:'forbidden'}))).status,400);assert.equal((await h(req({...body,description:'x'.repeat(9000)}))).status,413);assert.equal((await h(req({...body,website:'bot'}))).status,429);});
test('verification handles invalid or expired token without user/order disclosure',async()=>{const h=createHandler({env,rpcClient:()=>({rpc:async()=>({error:true})})});const r=await h(req({action:'verify',id,verification:access}));assert.equal(r.status,400);assert.deepEqual(await r.json(),{error:'invalid_or_expired'});});
test('token stable per identity and secret; separate requests cannot verify each other',async()=>{assert.equal(await token(values.WITHDRAWAL_TOKEN_SECRET,id),await token(values.WITHDRAWAL_TOKEN_SECRET,id));assert.notEqual(await token(values.WITHDRAWAL_TOKEN_SECRET,id),await token(values.WITHDRAWAL_TOKEN_SECRET,id+'2'));});
const job={id:'mail-qa',lease:'lease-qa',request_id:id,email:'person@example.invalid',code:'ARR-SYNTHETIC',received_at:'2026-12-01T10:00:00Z',kind:'receipt'};
test('frozen email template contains no token, order, private address or bank',()=>{const p=mailTemplate(job,{from:values.WITHDRAWAL_FROM,replyTo:values.WITHDRAWAL_REPLY_TO,internalTo:values.WITHDRAWAL_INTERNAL_TO});assert.match(p.text,/__WITHDRAWAL_VERIFY_LINK__/);assert.equal(p.to[0],job.email);assert.equal(mailTemplate({...job,kind:'internal'},{internalTo:'internal@example.invalid'}).to[0],'internal@example.invalid');});
test('worker secret mandatory and missing commercial mail config never claims jobs',async()=>{let called=false;const h=mailHandler({env:()=>'',rpcClient:()=>{called=true;}});assert.equal((await h(new Request('https://qa.invalid',{method:'POST'}))).status,401);assert.equal(called,false);});
test('provider outage preserves queue retry; token hydrated only for outbound email; stable key',async()=>{const calls=[],outbound=[];const h=mailHandler({env,rpcClient:()=>({rpc:async(n,a)=>{calls.push([n,a]);return {data:n==='withdrawal_mail_pending_status'?[]:n==='withdrawal_mail_claim'?[job]:n==='withdrawal_mail_prepare'?a.p_payload:null};}}),fetchImpl:async(u,o)=>{outbound.push([u,o]);throw Error('offline');}});const r=await h(new Request('https://qa.invalid',{method:'POST',headers:{authorization:'Bearer '+values.WITHDRAWAL_WORKER_SECRET}}));assert.equal(r.status,200);assert.equal(outbound[0][1].headers['Idempotency-Key'],'withdrawal/mail-qa');assert.match(JSON.parse(outbound[0][1].body).text,/#id=.*&verify=[a-f0-9]{64}/);assert.equal(calls.at(-1)[1].p_provider,null);assert.equal(JSON.stringify(calls).includes('&verify='),false);});
test('accepted provider message does not claim delivered; read-only provider polling records bounce',async()=>{const calls=[];const h=mailHandler({env,rpcClient:()=>({rpc:async(n,a)=>{calls.push([n,a]);return {data:n==='withdrawal_mail_pending_status'?[{id:'mail-qa',provider_id:'provider-qa'}]:n==='withdrawal_mail_claim'?[]:null};}}),fetchImpl:async()=>Response.json({id:'provider-qa',last_event:'bounced'})});await h(new Request('https://qa.invalid',{method:'POST',headers:{authorization:'Bearer '+values.WITHDRAWAL_WORKER_SECRET}}));assert.equal(calls.find(x=>x[0]==='withdrawal_mail_status')[1].p_status,'bounced');});

test('tracking stays minimal after someone else verifies the mailbox', async () => {
 const data = {code:'ARR-SYNTHETIC',received_at:'2026-12-10T00:00:00Z',state:'closed',identity_verified:true,resolution:'internal test',order_id:'synthetic-order'};
 const h = createHandler({env, rpcClient:()=>({rpc:async()=>({data})})});
 for (const action of ['receive','lookup','verify']) {
   const r=await h(req({...body,action,verification:access}));
   const {receipt}=await r.json();
   const expected={code:data.code,received_at:data.received_at,state:data.state};
   if(action==='verify') expected.identity_verified=true;
   assert.deepEqual(receipt,expected);
 }
});

async function observe(fetchImpl) {
 const calls=[];
 const rpcClient=()=>({rpc:async(n,a)=>{
  calls.push([n,a]);
  return {data:n==='withdrawal_mail_pending_status'?[{id:'mail',provider_id:'provider-id'}]:[]};
 }});
 const handle=mailHandler({env,rpcClient,fetchImpl});
 const result=await handle(new Request('https://qa.invalid',{method:'POST',headers:{authorization:'Bearer '+values.WITHDRAWAL_WORKER_SECRET}}));
 assert.equal(result.status,200);
 assert.deepEqual(calls.map(([n])=>n),['withdrawal_mail_pending_status','withdrawal_mail_status','withdrawal_mail_claim']);
 return calls[1][1];
}
test('polling forwards only the documented transport observation for the exact provider message',async()=>{
 for(const event of ['queued','scheduled','sent','delivery_delayed','opened','clicked','delivered','complained','bounced','failed','suppressed','canceled']){
  const payload=await observe(async(url,options)=>{
   assert.equal(url,'https://api.resend.com/emails/provider-id');
   assert.equal(options.method??'GET','GET');
   return Response.json({id:'provider-id',last_event:event,created_at:'2026-01-01',text:'Synthetic private text'});
  });
  assert.deepEqual(payload,{p_id:'mail',p_provider:'provider-id',p_status:event});
 }
});
test('unavailable or ambiguous GET never resends and never invents delivery or rejection',async()=>{
 for(const failure of [
  async()=>{throw Error('offline');},async()=>new Response('',{status:403}),
  async()=>new Response('',{status:429}),async()=>new Response('',{status:503}),
  async()=>new Response('{'),async()=>Response.json({id:'provider-id',last_event:'unknown'}),
  async()=>Response.json({id:'other-message',last_event:'delivered'}),async()=>Response.json({})
 ]){
  assert.deepEqual(await observe(failure),{p_id:'mail',p_provider:'provider-id',p_status:'lookup_unavailable'});
 }
});
test('resolution text cannot interpolate a verification token',async()=>{
 const out=[];
 const j={...job,kind:'resolution',public_text:'Response __WITHDRAWAL_VERIFY_LINK__'};
 const rpcClient=()=>({rpc:async(n,a)=>({data:n==='withdrawal_mail_claim'?[j]:n==='withdrawal_mail_prepare'?a.p_payload:[]})});
 const handler=mailHandler({env,rpcClient,fetchImpl:async(u,o)=>{out.push(JSON.parse(o.body));return Response.json({id:'synthetic-mail'});}});
 await handler(new Request('https://qa.invalid',{method:'POST',headers:{authorization:'Bearer '+values.WITHDRAWAL_WORKER_SECRET}}));
 assert.equal(out.length,1);assert.equal(out[0].text.includes('verify='),false);
});

test('external intake receipts request an assisted reply and never send a web verification token',()=>{
 const config={from:values.WITHDRAWAL_FROM,replyTo:values.WITHDRAWAL_REPLY_TO,internalTo:values.WITHDRAWAL_INTERNAL_TO};
 for(const origin_channel of ['email','other_authorized']){
  const receipt=mailTemplate({...job,origin_channel},config);
  assert.deepEqual(receipt.to,[job.email]);
  assert.match(receipt.text,/respondé desde esta casilla/);
  assert.doesNotMatch(receipt.text,/__WITHDRAWAL_VERIFY_LINK__|verify=/);
 }
});

test('lost database acknowledgement after provider acceptance never records a conflicting failure',async()=>{
 const finishes=[];
 const rpcClient=()=>({rpc:async(n,a)=>{
  if(n==='withdrawal_mail_finish'){finishes.push(a);return {error:true};}
  return {data:n==='withdrawal_mail_claim'?[job]:n==='withdrawal_mail_prepare'?a.p_payload:[]};
 }});
 const handler=mailHandler({env,rpcClient,fetchImpl:async()=>Response.json({id:'same-provider-id'})});
 const result=await handler(new Request('https://qa.invalid',{method:'POST',headers:{authorization:'Bearer '+values.WITHDRAWAL_WORKER_SECRET}}));
 assert.equal(result.status,503);
 assert.deepEqual(finishes,[{p_id:job.id,p_lease:job.lease,p_provider:'same-provider-id',p_error:null}]);
});
test('permanent rejection calls for review; ambiguous sends retain their original identity',async()=>{
 for(const [reply,expected] of [
  [()=>Response.json({name:'invalid_api_key'},{status:403}),'provider_rejected'],
  [()=>Response.json({name:'invalid_idempotent_request'},{status:409}),'provider_conflict'],
  [()=>Response.json({},{status:408}),'provider_or_transport_unconfirmed'],
  [()=>Response.json({name:'concurrent_idempotent_requests'},{status:409}),'provider_or_transport_unconfirmed'],
  [()=>Response.json({},{status:429}),'provider_or_transport_unconfirmed'],
  [()=>Response.json({},{status:500}),'provider_or_transport_unconfirmed'],
  [()=>Response.json({}),'provider_or_transport_unconfirmed']
 ]){
  const finishes=[],sends=[];
  const rpcClient=()=>({rpc:async(n,a)=>{
   if(n==='withdrawal_mail_finish')finishes.push(a);
   return {data:n==='withdrawal_mail_claim'?[job]:n==='withdrawal_mail_prepare'?a.p_payload:[]};
  }});
  const handler=mailHandler({env,rpcClient,fetchImpl:async(url,options)=>{
   sends.push({key:options.headers['Idempotency-Key'],body:JSON.parse(options.body)});
   return reply();
  }});
  await handler(new Request('https://qa.invalid',{method:'POST',headers:{authorization:'Bearer '+values.WITHDRAWAL_WORKER_SECRET}}));
  assert.equal(sends.length,1);
  assert.equal(sends[0].key,'withdrawal/'+job.id);
  assert.deepEqual(Object.keys(sends[0].body).sort(),['from','reply_to','subject','text','to']);
  assert.deepEqual(finishes,[{p_id:job.id,p_lease:job.lease,p_provider:null,p_error:expected}]);
 }
});
