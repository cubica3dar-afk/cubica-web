import { testWithdrawalEvidence } from './withdrawal-evidence-cases.mjs';
import { testExternalIntake } from './withdrawal-intake-cases.mjs';
import fs from 'node:fs';import assert from 'node:assert/strict';import path from 'node:path';import net from 'node:net';import {randomBytes,randomUUID,createHash} from 'node:crypto';import {execFileSync} from 'node:child_process';import pg from 'pg';
const root=process.cwd(),bin=path.join(root,'outputs/pg17-qa/pgsql/bin'),run=fs.mkdtempSync(path.join(root,'outputs/pg17-qa/withdrawal-')),data=path.join(run,'data'),password=randomBytes(32).toString('hex');
const listener=net.createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));
const exe=(name,args)=>{const fd=fs.openSync(path.join(run,'commands.log'),'a');try{return execFileSync(path.join(bin,name+'.exe'),args,{windowsHide:true,stdio:['ignore',fd,fd],timeout:60000});}finally{fs.closeSync(fd);}};let started=false,clients=[],count=0;
const connect=async()=>{const c=new pg.Client({host:'127.0.0.1',port,user:'qa',password,database:'postgres'});await c.connect();clients.push(c);return c;};
const scalar=async(c,q,a=[])=>(await c.query(q,a)).rows[0]?.v;
const test=async(n,f)=>{await f();count++;console.log('PASS '+n);};const hash=s=>createHash('sha256').update(s).digest('hex'),admin=randomUUID();
try{
 const pw=path.join(run,'password');fs.writeFileSync(pw,password);exe('initdb',['-D',data,'-U','qa','--pwfile='+pw,'--auth=scram-sha-256','--encoding=UTF8','--locale=C']);fs.unlinkSync(pw);exe('pg_ctl',['-D',data,'-l',path.join(run,'log'),'-o',`-h 127.0.0.1 -p ${port}`,'-w','start']);started=true;const db=await connect();assert.equal(await scalar(db,'select host(inet_server_addr()) v'),'127.0.0.1');
 await db.query(`create schema private;create schema auth;create schema extensions;create extension pgcrypto with schema extensions;create role anon;create role authenticated;create role service_role;grant usage on schema auth to authenticated;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('qa.uid',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('aal',current_setting('qa.aal',true))$$;
 create function private.is_admin() returns boolean language sql stable as $$select current_setting('qa.admin',true)='true'$$;
 create table public.orders(id uuid primary key,customer_email text,status text,total numeric,stock integer,origin text default 'store');
 create table private.checkout_financial_movements(id uuid primary key,order_id uuid references public.orders,amount numeric,
   kind text default 'received', reverses uuid, replaces uuid, recorded_at timestamptz default clock_timestamp(), occurred_at timestamptz default clock_timestamp());
 create table private.order_commercial(order_id uuid primary key references public.orders,products_total numeric,products_credited numeric,uber_credited numeric default 0,uber_quote numeric);
 `);
 const refunds=fs.readFileSync('supabase/migrations/20261208013610_checkout_administrative_refunds.sql','utf8');for(const n of ['financial_admin','immutable_financial_movement','checkout_financial_summary']){const start=refunds.indexOf('create function private.'+n+'(');await db.query(refunds.slice(start,refunds.indexOf('$$;',start)+3));}
 await db.query(fs.readFileSync('supabase/migrations/20261212180728_public_withdrawal.sql','utf8'));
 const auth=async(c,role='qa',aal='aal2',isAdmin=true)=>{await c.query('reset role');await c.query("select set_config('qa.uid',$1,false),set_config('qa.aal',$2,false),set_config('qa.admin',$3,false)",[admin,aal,String(isAdmin)]);if(role!=='qa')await c.query('set role '+role);};await auth(db);
 const receive=async(c,id=randomUUID(),email='synthetic@example.invalid',ip=randomUUID())=>scalar(c,'select public.withdrawal_receive($1,$2,$3,$4,$5,$6,$7,$8) v',[id,hash('access:'+id),hash('verify:'+id),email,'','',hash(ip),hash(email+ip)]);
 const lookup=(c,id,secret=hash('access:'+id))=>scalar(c,'select public.withdrawal_lookup($1,$2) v',[id,secret]);
 const verify=(c,id,secret=hash('verify:'+id))=>scalar(c,'select public.withdrawal_verify($1,$2) v',[id,secret]);
 const detail=id=>scalar(db,'select public.admin_withdrawal_detail($1) v',[id]);const action=(c,id,v,op=randomUUID(),act='processing',d={reason:'Synthetic review'})=>scalar(c,'select public.admin_withdrawal_action($1,$2,$3,$4,$5) v',[id,v,op,act,d]);
 const id=randomUUID();let initial;
 await test('anonymous account-free receipt via service gateway; no order number or reason',async()=>{await auth(db,'service_role');initial=await receive(db,id);assert.match(initial.code,/^ARR-[A-F0-9]{20}$/);assert.equal(initial.state,'received');assert.equal('identity_verified' in initial,false);await auth(db);assert.equal(await scalar(db,'select count(*)::int v from public.orders'),0);});
 await test('replay same identity preserves original date, code, queue and audit',async()=>{const r=await receive(db,id);assert.deepEqual(r,initial);assert.equal(await scalar(db,'select count(*)::int v from private.withdrawal_mail'),2);assert.equal(await scalar(db,'select count(*)::int v from private.withdrawal_history'),1);});
 await test('identity reuse with different email rejected atomically',async()=>{await assert.rejects(receive(db,id,'other@example.invalid'),e=>e.code==='22023');});
 await test('public status has no email, order, financial, internal or token data',async()=>{assert.deepEqual(Object.keys(await lookup(db,id)).sort(),['code','received_at','state'].sort());assert.equal(await lookup(db,id,hash('wrong')),null);assert.equal(await lookup(db,randomUUID()),null);});
 for(const role of ['anon','authenticated','service_role'])await test(role+' cannot read private tables',async()=>{await auth(db,role);for(const t of ['withdrawal_requests','withdrawal_history','withdrawal_mail','withdrawal_financial_links','withdrawal_resolutions'])await assert.rejects(db.query('select * from private.'+t),e=>e.code==='42501');await auth(db);});
 for(const [role,aal,isAdmin]of [['anon','aal1',false],['authenticated','aal1',true],['authenticated','aal2',false]])await test(`admin denied ${role}/${aal}/${isAdmin}`,async()=>{await auth(db,role,aal,isAdmin);await assert.rejects(scalar(db,'select public.admin_withdrawals() v'),e=>e.code==='42501');await assert.rejects(action(db,id,1),e=>e.code==='42501');await auth(db);});
 await test('admin AAL2 can read; version conflict changes nothing',async()=>{await auth(db,'authenticated');assert.equal((await detail(id)).request.version,1);await assert.rejects(action(db,id,0),e=>e.code==='40001');await auth(db);});
 await test('invalid, expired and reused verification tokens rejected',async()=>{await assert.rejects(verify(db,id,hash('bad')));const expired=randomUUID();await receive(db,expired);await db.query("update private.withdrawal_requests set verify_until=clock_timestamp()-interval '1 second' where id=$1",[expired]);await assert.rejects(verify(db,expired));const r=await verify(db,id);assert.equal(r.identity_verified,true);assert.equal(r.received_at,initial.received_at);await assert.rejects(verify(db,id));});
 await test('same UUID concurrent receives serialize into one request',async()=>{const x=randomUUID(),a=await connect(),b=await connect();await auth(a);await auth(b);await a.query('begin');const first=await receive(a,x);let done=false;const second=receive(b,x).then(x=>{done=true;return x;});await new Promise(r=>setTimeout(r,100));assert.equal(done,false);await a.query('commit');assert.deepEqual(await second,first);assert.equal(await scalar(db,'select count(*)::int v from private.withdrawal_requests where id=$1',[x]),1);});
 const op=randomUUID();await test('lost administrative response replay exact op only',async()=>{const r=await action(db,id,2,op);assert.equal(r.request.version,3);assert.equal((await action(db,id,2,op)).request.version,3);await assert.rejects(action(db,id,3,op,'processing',{reason:'Changed'}));});
 await test('void unresolved UUID prevents delayed request after reload',async()=>{const op=randomUUID();assert.equal(await scalar(db,'select public.admin_withdrawal_resolve_attempt($1,$2,true) v',[id,op]),'voided');await assert.rejects(action(db,id,3,op));assert.equal((await detail(id)).request.version,3);});
 await test('concurrent stale admin versions reject loser',async()=>{const x=randomUUID();await receive(db,x);const a=await connect(),b=await connect();await auth(a);await auth(b);await a.query('begin');await action(a,x,1);const loser=action(b,x,1).then(()=>null,e=>e.code);await a.query('commit');assert.equal(await loser,'40001');});
 const order=randomUUID(),movement=randomUUID();await db.query("insert into public.orders values($1,'different@example.invalid','Entregado',12000,0)",[order]);await db.query('insert into private.checkout_financial_movements values($1,$2,12000)',[movement,order]);
 await test('different email requires documented independent ownership evidence',async()=>{await assert.rejects(action(db,id,3,undefined,'link_order',{reason:'Synthetic review',order_id:order}),/identity/);const r=await action(db,id,3,undefined,'link_order',{reason:'Synthetic review',order_id:order,identity_evidence:'Synthetic independent proof validated under test'});assert.equal(r.request.order_id,order);});
 await test('linking existing movement does not create debt, refund, stock or cancel delivered order',async()=>{const before=await scalar(db,'select to_jsonb(o) v from public.orders o where id=$1',[order]);await action(db,id,4,undefined,'link_movement',{reason:'Synthetic link',movement_id:movement});await assert.rejects(action(db,id,5,undefined,'link_movement',{reason:'Duplicate link',movement_id:movement}),e=>e.code==='23505');assert.deepEqual(await scalar(db,'select to_jsonb(o) v from public.orders o where id=$1',[order]),before);assert.equal(await scalar(db,'select count(*)::int v from private.checkout_financial_movements'),1);});
 await test('physical return records inspection only without restocking',async()=>{await action(db,id,5,undefined,'return',{reason:'Synthetic inspection',return_status:'received_for_inspection'});assert.equal(await scalar(db,'select stock v from public.orders where id=$1',[order]),0);});
 await test('resolution creates one frozen message; close requires communication',async()=>{await action(db,id,6,undefined,'resolve',{reason:'Synthetic decision',public_text:'Synthetic response. Contact us to coordinate.'});await assert.rejects(action(db,id,7,undefined,'close'),/communication/);await action(db,id,7,undefined,'manual_communication',{reason:'Synthetic call completed',purpose:'resolution',evidence:'Synthetic proof of actual manual communication'});await action(db,id,8,undefined,'close');});
 await test('audit is append-only even owner',async()=>{await assert.rejects(db.query('delete from private.withdrawal_history where request_id=$1',[id]),e=>e.code==='42501');});
 await test('provider outage leaves receipt and queue; payload freezes; lease ownership checked',async()=>{const jobs=await scalar(db,'select public.withdrawal_mail_claim() v'),j=jobs[0];assert.ok(j);const payload={text:'Synthetic __WITHDRAWAL_VERIFY_LINK__'};assert.deepEqual(await scalar(db,'select public.withdrawal_mail_prepare($1,$2,$3) v',[j.id,j.lease,payload]),payload);assert.deepEqual(await scalar(db,'select public.withdrawal_mail_prepare($1,$2,$3) v',[j.id,j.lease,{text:'changed'}]),payload);await assert.rejects(db.query('select public.withdrawal_mail_finish($1,$2,null,null)',[j.id,randomUUID()]));await db.query('select public.withdrawal_mail_finish($1,$2,null,$3)',[j.id,j.lease,'network']);assert.ok(await lookup(db,id));});
 await test('20 hour provider idempotency window exhausted goes manual; 18h alerts enqueued once',async()=>{
   const old=await agedRequest(19);
   await db.query("update private.withdrawal_mail set status='pending',next_at=clock_timestamp()-interval '1 day',first_attempt=clock_timestamp()-interval '21 hours' where request_id=$1 and kind='receipt'",[old]);
   await scalar(db,'select public.withdrawal_mail_claim() v');
   assert.equal(await scalar(db,"select status v from private.withdrawal_mail where request_id=$1 and kind='receipt'",[old]),'manual');
   // The worker cannot prove rejection after exhausting the idempotency window.
   await scalar(db,'select public.withdrawal_mail_claim() v');
   await scalar(db,'select public.withdrawal_mail_claim() v');
   const rows=await db.query("select revision from private.withdrawal_mail where request_id=$1 and kind='alert' order by revision",[old]);
   assert.deepEqual(rows.rows.map(row=>row.revision),[1]);
   const {followup}=await detail(old);assert.equal(followup.send_unconfirmed,true);assert.equal(followup.failed_code,false);
 });
 await test('provider accepted differs from delivered and bounce audit',async()=>{const m=(await db.query("select id,lease from private.withdrawal_mail where status='leased' limit 1")).rows[0];await db.query('select public.withdrawal_mail_finish($1,$2,$3,null)',[m.id,m.lease,'synthetic-provider']);await db.query("select public.withdrawal_mail_status($1,'synthetic-provider','bounced')",[m.id]);assert.equal(await scalar(db,'select status v from private.withdrawal_mail where id=$1',[m.id]),'bounced');});
 await test('rate limits stop mail abuse with no partial receipt',async()=>{const ip=randomUUID();for(let i=0;i<3;i++)await receive(db,randomUUID(),'rate@example.invalid',ip);await assert.rejects(receive(db,randomUUID(),'rate@example.invalid',ip),/rate_limited/);});

 await test('expired verification can be assisted by documented received email, never without explicit attestation',async()=>{const x=randomUUID();await receive(db,x);const original=await lookup(db,x);await db.query("update private.withdrawal_requests set verify_until=clock_timestamp()-interval '1 day' where id=$1",[x]);await assert.rejects(action(db,x,1,undefined,'verify_assisted',{reason:'Synthetic review',evidence:'Synthetic received email proof'}),/received_email/);const r=await action(db,x,1,undefined,'verify_assisted',{reason:'Expired link, assisted email',email_confirmed:true,evidence:'Synthetic reply received from the supplied mailbox'});assert.ok(r.request.verified_at);assert.equal((await lookup(db,x)).received_at,original.received_at);await assert.rejects(verify(db,x));});
 await test('unknown admin fields and excessive payload fail before audit or version change',async()=>{const x=randomUUID();await receive(db,x);await assert.rejects(action(db,x,1,undefined,'processing',{reason:'Synthetic',secret:'forbidden'}),/invalid_action/);assert.equal((await detail(x)).request.version,1);});
 await test('failed audit rolls back request, state and outbox together',async()=>{const x=randomUUID();await receive(db,x);await verify(db,x);await db.query("create function private.qa_fail_audit() returns trigger language plpgsql as $$begin raise exception 'synthetic_audit_failure';end$$;create trigger qa_fail_audit before insert on private.withdrawal_history for each row execute function private.qa_fail_audit()");const before=await detail(x);await assert.rejects(action(db,x,2,undefined,'resolve',{reason:'Synthetic review',public_text:'Synthetic response'}),/synthetic_audit_failure/);assert.deepEqual(await detail(x),before);await db.query('drop trigger qa_fail_audit on private.withdrawal_history;drop function private.qa_fail_audit()');});
 await test('reconciliation waits for independent in-flight admin action instead of allowing new identity',async()=>{const x=randomUUID(),op=randomUUID();await receive(db,x);const a=await connect(),b=await connect();await auth(a);await auth(b);await a.query('begin');await action(a,x,1,op);let done=false;const result=scalar(b,'select public.admin_withdrawal_resolve_attempt($1,$2,true) v',[x,op]).then(v=>{done=true;return v;});await new Promise(r=>setTimeout(r,100));assert.equal(done,false);await a.query('commit');assert.equal(await result,'recorded');assert.equal((await detail(x)).request.version,2);});
 await test('provider status polling schedules batches fairly without resending messages',async()=>{await db.query("update private.withdrawal_mail set status='accepted',next_at=clock_timestamp()-interval '1 minute' where status in ('pending','leased','manual')");const first=await scalar(db,'select public.withdrawal_mail_pending_status() v');const second=await scalar(db,'select public.withdrawal_mail_pending_status() v');assert.ok(first.length>0);assert.equal(second.some(x=>first.some(y=>x.id===y.id)),false);});

 await test('pseudonymous antispam buckets expire without deleting requests or audit',async()=>{await db.query("insert into private.withdrawal_limits values('synthetic-old',clock_timestamp()-interval '3 days',1)");const before=await scalar(db,'select count(*)::int v from private.withdrawal_requests');await receive(db,randomUUID());assert.equal(await scalar(db,"select count(*)::int v from private.withdrawal_limits where key='synthetic-old'"),0);assert.equal(await scalar(db,'select count(*)::int v from private.withdrawal_requests'),before+1);});

 // Insert clock-controlled synthetic fixtures; never edit the date of a web receipt.
 async function agedRequest(hours) {
   const id = randomUUID();
   await db.query(`
     insert into private.withdrawal_requests
       (id,received_at,email,access_hash,payload_hash,verify_hash)
     values ($1,clock_timestamp()-$2::integer*interval '1 hour',$3,$4,$5,$6)`,
     [id,hours,'followup@example.invalid',hash('access:'+id),hash('payload:'+id),hash('verify:'+id)]);
   await db.query("insert into private.withdrawal_mail(request_id,kind) values($1,'receipt')",[id]);
   return id;
 }
 async function manage(id, kind, fields={}) {
   const { request }=await detail(id);
   return action(db,id,request.version,randomUUID(),kind,{reason:'Synthetic administrative action',...fields});
 }
 const mailFor=async(id,kind)=>(await db.query('select * from private.withdrawal_mail where request_id=$1 and kind=$2',[id,kind])).rows[0];
 const setProvider=async(id,kind)=>{
   const provider='synthetic-'+randomUUID();
   // Simulate the worker's successful submission after an acquired lease.
   const lease=randomUUID();
   const msg=(await db.query("update private.withdrawal_mail set status='leased',lease=$3 where request_id=$1 and kind=$2 returning id",[id,kind,lease])).rows[0];
   await db.query('select public.withdrawal_mail_finish($1,$2,$3,null)',[msg.id,lease,provider]);
   return {id:msg.id,provider};
 };
 const providerUpdate=(m,status)=>db.query('select public.withdrawal_mail_status($1,$2,$3)',[m.id,m.provider,status]);
 const alertRows=async(id)=>(await db.query("select revision from private.withdrawal_mail where request_id=$1 and kind='alert' order by revision",[id])).rows.map(row=>row.revision);
 const proof={evidence:'Synthetic action actually performed'};
 const protectedCase=await agedRequest(25);
 let resolutionMessage;
 await test('initiator never gains private order or verified-mail details after victim verification or resolution',async()=>{
   assert.deepEqual(Object.keys(await lookup(db,protectedCase)).sort(),['code','received_at','state']);
   assert.equal((await verify(db,protectedCase)).identity_verified,true);
   const privateText='Private synthetic coordination, payable amount and address';
   await manage(protectedCase,'resolve',{public_text:privateText});
   const visible=await lookup(db,protectedCase);
   assert.deepEqual(Object.keys(visible).sort(),['code','received_at','state']);
   assert.equal(JSON.stringify(visible).includes(privateText),false);
   assert.equal((await mailFor(protectedCase,'resolution')).public_text,privateText);
 });
 await test('resolved and accepted without delivery stays actionable and cannot close',async()=>{
   resolutionMessage=await setProvider(protectedCase,'resolution');
   const {followup}=await detail(protectedCase);
   assert.equal(followup.code_communication,'pending');
   assert.equal(followup.resolution_communication,'accepted');
   assert.equal(followup.measures_at,null);
   assert.equal(followup.fulfilled_at,null);
   assert.equal(followup.overdue,true);
   assert.equal(followup.attention_needed,true);
   await assert.rejects(manage(protectedCase,'close'),/communication_required/);
   await scalar(db,'select public.withdrawal_mail_claim() v');
   assert.deepEqual(await alertRows(protectedCase),[1]);
 });
 await test('documented resolution delivery allows workflow closure but outstanding code communication and measures remain overdue',async()=>{
   await providerUpdate(resolutionMessage,'delivered');
   const {request,followup}=await manage(protectedCase,'close');
   assert.equal(request.state,'closed');
   assert.equal(followup.resolution_communication,'delivered');
   assert.equal(followup.fulfilled_at,null);
   assert.equal(followup.overdue,true);
   assert.equal(followup.deadline_missed,true);
   const page=await scalar(db,'select public.admin_withdrawals($1,$2,0) v',[request.code,'closed']);
   assert.equal(page.items.length,1);
   assert.deepEqual(page.items[0].followup,followup);
   assert.equal(page.items[0].communication_alert,true);
 });
 await test('late bounce after observed delivery and closure stays visible and queues a distinct alert once',async()=>{
   await db.query("update private.withdrawal_mail set next_at=clock_timestamp()-interval '1 hour' where id=$1",[resolutionMessage.id]);
   const due=await scalar(db,'select public.withdrawal_mail_pending_status() v');
   assert.ok(due.some(m=>m.id===resolutionMessage.id));
   await providerUpdate(resolutionMessage,'bounced');
   await providerUpdate(resolutionMessage,'delivered'); // old poll response cannot undo the bounce
   await providerUpdate(resolutionMessage,'bounced');
   await scalar(db,'select public.withdrawal_mail_claim() v');
   await scalar(db,'select public.withdrawal_mail_claim() v');
   assert.deepEqual(await alertRows(protectedCase),[1,3]);
   const {request,history,followup}=await detail(protectedCase);
   assert.equal(request.state,'closed');
   assert.equal(followup.resolution_communication,'bounced');
   assert.equal(followup.delivery_failure,true);
   assert.equal(history.filter(h=>h.action==='provider_bounced').length,1);
 });
 await test('alternative communications independently cover receipt and resolution; late completion preserves evidence of missed deadlines',async()=>{
   await assert.rejects(manage(protectedCase,'manual_communication',proof),/purpose_and_evidence/);
   await manage(protectedCase,'manual_communication',{...proof,purpose:'receipt'});
   let {followup}=await detail(protectedCase);
   assert.equal(followup.code_communication,'alternative');
   assert.equal(followup.resolution_communication,'bounced');
   assert.equal(followup.overdue,true);
   assert.equal(followup.alternative_resolution_at,null);
   await assert.rejects(manage(protectedCase,'record_fulfillment',proof),/measures_required/);
   await assert.rejects(manage(protectedCase,'record_measures',{evidence:'short'}),/material_evidence_required/);
   await manage(protectedCase,'record_measures',proof);
   followup=(await detail(protectedCase)).followup;
   assert.equal(followup.fulfilled_at,null);
   assert.ok(followup.measures_at);
   assert.equal(followup.overdue,false);
   assert.equal(followup.attention_needed,true); // resolution bounced
   await manage(protectedCase,'manual_communication',{...proof,purpose:'resolution'});
   ({ followup }=await manage(protectedCase,'record_fulfillment',proof));
   assert.ok(followup.fulfilled_at);
   assert.ok(followup.alternative_resolution_at);
   assert.equal(followup.attention_needed,false);
   assert.equal(followup.deadline_missed,true);
   assert.equal(followup.delivery_failure,true);
 });
 await test('unconfirmed transport after processing is visible independently of confirmed delivery failures',async()=>{
   const fresh=await agedRequest(1);
   await manage(fresh,'processing');
   const lease=randomUUID();
   const msg=(await db.query("update private.withdrawal_mail set status='leased',lease=$2 where request_id=$1 and kind='receipt' returning id",[fresh,lease])).rows[0];
   await db.query('select public.withdrawal_mail_finish($1,$2,null,$3)',[msg.id,lease,'transport_unconfirmed']);
   const {followup}=await detail(fresh);
   assert.equal(followup.code_communication,'pending');
   assert.equal(followup.send_unconfirmed,true);
   assert.equal(followup.delivery_failure,false);
   assert.equal(followup.attention_needed,true);
   assert.equal(followup.overdue,false);
 });
 await test('receipt email failure produces an immediate independent alert before 18h and does not count as code delivery',async()=>{
   const fresh=await agedRequest(1);
   const message=await setProvider(fresh,'receipt');
   await providerUpdate(message,'bounced');
   const {followup}=await detail(fresh);
   assert.equal(followup.code_communication,'bounced');
   assert.equal(followup.failed_code,true);
   assert.equal(followup.overdue,false);
   assert.equal(followup.attention_needed,true);
   await scalar(db,'select public.withdrawal_mail_claim() v');
   assert.deepEqual(await alertRows(fresh),[2]);
 });
 await testWithdrawalEvidence({db,test,assert,auth,lookup,verify,detail,action,scalar,connect,randomUUID,agedRequest,manage,setProvider,providerUpdate,mailFor});
 await testExternalIntake({db,test,assert,auth,receive,verify,detail,action,scalar,connect,randomUUID,admin});
 console.log('WITHDRAWAL POSTGRES PASS '+count+' '+run);fs.writeFileSync(path.join(run,'result.json'),JSON.stringify({passed:count,synthetic:true,independentConnections:true}));
}finally{await Promise.all(clients.map(c=>c.end()));if(started)exe('pg_ctl',['-D',data,'-m','fast','-w','stop']);}
