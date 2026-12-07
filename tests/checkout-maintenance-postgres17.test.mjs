// Actual historical checkout migrations, not a production dump. No hosted URL accepted.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import net from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
const predecessorRef='91b951e783bd371058efd0aa201473ac1c5dacbd';
const oldSource=execFileSync('git',['show',predecessorRef+':supabase/functions/create-order/worker.js'],{encoding:'utf8',windowsHide:true});
const {createHandler:oldHandler}=await import('data:text/javascript;base64,'+Buffer.from(oldSource).toString('base64'));
import pg from 'pg';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),bin=path.join(root,'outputs/pg17-qa/pgsql/bin');
const run=fs.mkdtempSync(path.join(root,'outputs/pg17-qa/maintenance-')),dataDir=path.join(run,'data'),password=randomBytes(32).toString('hex');
const read=f=>fs.readFileSync(path.join(root,f),'utf8'),migration='20261128203033_checkout_maintenance_gate.sql';
const exe=(name,args)=>{const fd=fs.openSync(path.join(run,name+'.log'),'a');try{execFileSync(path.join(bin,name+'.exe'),args,{windowsHide:true,timeout:60000,stdio:['ignore',fd,fd]});}finally{fs.closeSync(fd);}};
const listener=net.createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));
const connections=[];
let started=false,db,globalDb;const report={baseline:[],checks:[],platformMocks:['Auth claim reader','Storage tables','inert Vault and Cron; HTTP always rejected'],skipped:['20261012003405_cubica_order_email_scheduler_extensions.sql','20261012003936_cubica_order_email_activate_cron.sql']};
const commercialRef='merged-working-tree';
const gitFile=f=>read(f);
const admin=randomUUID(),customer=randomUUID(),other=randomUUID();
const scalar=async(sql,args=[])=>(await db.query(sql,args)).rows[0].v;
const auth=async(role,uid=null,aal='aal1',db=globalDb)=>{await db.query('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[uid||'',JSON.stringify({sub:uid,role,aal,email:'synthetic@example.invalid'})]);if(role!=='owner')await db.query('set role '+({anon:'anon',authenticated:'authenticated',service_role:'service_role'}[role]||'invalid'));};
const check=async(name,fn)=>{await fn();report.checks.push(name);console.log('PASS '+name);};
try{
 const pw=path.join(run,'password');fs.writeFileSync(pw,password);exe('initdb',['-D',dataDir,'-U','upgrade_qa','--pwfile='+pw,'--auth=scram-sha-256','--encoding=UTF8','--locale=C']);fs.unlinkSync(pw);exe('pg_ctl',['-D',dataDir,'-l',path.join(run,'server.log'),'-o',`-h 127.0.0.1 -p ${port}`,'-w','start']);started=true;
 db=new pg.Client({host:'127.0.0.1',port,user:'upgrade_qa',password,database:'postgres'});await db.connect();globalDb=db;
 report.server=(await db.query("select version(),host(inet_server_addr()) address,current_setting('data_directory') directory")).rows[0];assert.equal(report.server.address,'127.0.0.1');assert.equal(path.resolve(report.server.directory).toLowerCase(),dataDir.toLowerCase());assert.match(report.server.version,/PostgreSQL 17\./);
 await db.query(`create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;
 create schema auth;create schema extensions;create schema storage;create schema vault;create schema cron;create schema net;
 create extension pgcrypto with schema extensions;
 create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',email_confirmed_at timestamptz,is_anonymous boolean default false,deleted_at timestamptz,banned_until timestamptz);
 create table auth.mfa_factors(id uuid primary key,user_id uuid,factor_type text,status text);
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 create function auth.uid() returns uuid language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),auth.jwt()->>'sub')::uuid$$;
 create function auth.role() returns text language sql stable as $$select coalesce(auth.jwt()->>'role','anon')$$;
 grant usage on schema auth to anon,authenticated,service_role;grant execute on all functions in schema auth to anon,authenticated,service_role;
 create function public.rls_auto_enable() returns event_trigger language plpgsql as $$begin return;end$$;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key,bucket_id text,name text,owner uuid,metadata jsonb);alter table storage.objects enable row level security;
 create table vault.secrets(id uuid primary key default gen_random_uuid(),name text unique,secret text,description text);
 create view vault.decrypted_secrets as select id,name,secret decrypted_secret from vault.secrets;
 create function vault.create_secret(new_secret text,new_name text,new_description text) returns uuid language sql as $$insert into vault.secrets(name,secret,description) values(new_name,new_secret,new_description) returning id$$;
 create table cron.job(jobid bigint generated always as identity primary key,jobname text unique,schedule text,command text);
 create function cron.schedule(job_name text,schedule text,command text) returns bigint language sql as $$insert into cron.job(jobname,schedule,command) values(job_name,schedule,command) returning jobid$$;
 create function net.http_post(url text,body jsonb default '{}',params jsonb default '{}',headers jsonb default '{}',timeout_milliseconds integer default 1000) returns bigint language plpgsql as $$begin raise exception 'EXTERNAL_NETWORK_FORBIDDEN_IN_QA';end$$;
 `);
 await db.query(read('supabase_schema_current_v1.sql'));report.baseline.push('supabase_schema_current_v1.sql');
 // Consolidated documentation omits this historical constraint, explicitly dropped
 // by the first lifecycle migration. Restore its required empty-schema predecessor.
 await db.query("alter table public.orders add constraint orders_status_check check(status in ('Pendiente','Confirmado','Preparado','Entregado','Cancelado'))");
 report.platformMocks.push('orders_status_check predecessor omitted by consolidated schema documentation');
 // Dependency graph through budget conversion; Stage C is unrelated and not replayed.
 const predecessors=fs.readdirSync(path.join(root,'supabase/migrations')).filter(f=>f.endsWith('.sql')&&f<'20261017200000'&&!report.skipped.includes(f)).sort();
 for(const f of predecessors){console.log('BASE '+f);await db.query(read('supabase/migrations/'+f));report.baseline.push(f);}
 await db.query("insert into auth.users(id,email) values($1,'admin-qa@example.invalid'),($2,'buyer-qa@example.invalid'),($3,'other-qa@example.invalid')",[admin,customer,other]);await db.query("update public.profiles set role='admin' where id=$1",[admin]);
 await db.query("insert into public.products(id,name,price,stock,published) values('qa-upgrade','Synthetic upgrade product',10000,20,true)");
 // Production order protection is installed separately; reproduce those exact grants.
 await db.query(read('supabase/activation/order_protection_enforcement.sql'));
 const args=()=>{const id=randomUUID();return[id,'QA Buyer','buyer-qa@example.invalid','1112345678','Efectivo','Synthetic maintenance',[{product_id:'qa-upgrade',qty:1,color:''}],{mode:'pickup',request_id:id,quote_token:randomBytes(32).toString('hex')}];};
 const rpcArgs=p=>[...p.slice(0,6),JSON.stringify(p[6]),JSON.stringify(p[7]),null,JSON.stringify([{key:'guest:'+randomBytes(32).toString('hex'),limit:8,window_seconds:3600},{key:'ip:'+randomBytes(32).toString('hex'),limit:40,window_seconds:3600}])];
 const create=async(client,p)=>(await client.query('select public.create_verified_delivery_order($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) v',rpcArgs(p))).rows[0].v;
 const connect=async(role,uid=null,aal='aal1')=>{const c=new pg.Client({host:'127.0.0.1',port,user:'upgrade_qa',password,database:'postgres',statement_timeout:15000});await c.connect();connections.push(c);await auth(role,uid,aal,c);return c;};
 const c1=await connect('service_role'),c2=await connect('authenticated',admin,'aal2'),c3=await connect('service_role');
 const pid=async c=>(await c.query('select pg_backend_pid() pid')).rows[0].pid;
 const pids=await Promise.all([c1,c2,c3].map(pid));assert.equal(new Set(pids).size,3);report.connectionPids=pids;
 const waitBlocked=async(index,blocker)=>{const deadline=Date.now()+6000;while(Date.now()<deadline){const r=(await db.query('select wait_event_type,pg_blocking_pids(pid) blockers from pg_stat_activity where pid=$1',[pids[index]])).rows[0];if(r?.wait_event_type==='Lock'&&r.blockers.includes(pids[blocker])){report.checks.push(`observed real lock: connection ${index+1} blocked by ${blocker+1}`);return;}await delay(20);}throw Error('Expected independent PostgreSQL lock not observed');};
 const state=async()=>(await c2.query('select public.admin_checkout_maintenance_status() v')).rows[0].v;
 const set=async(closed,version,confirm=false,client=c2)=>(await client.query('select public.admin_set_checkout_maintenance($1,$2,$3,$4) v',[closed,version,'Synthetic local QA',confirm])).rows[0].v;
 const close=async()=>set(true,(await state()).version);
 const reopen=async()=>set(false,(await state()).version,true);
 const observe=p=>p.then(value=>({value}),error=>({error}));
 const snapshot=async()=>{await auth('owner');return scalar(`select jsonb_build_object(
   'orders',(select jsonb_agg(to_jsonb(o) order by id) from public.orders o),
   'items',(select jsonb_agg(to_jsonb(i) order by id) from public.order_items i),
   'delivery',(select jsonb_agg(to_jsonb(d) order by order_id) from private.order_deliveries d),
   'stock',(select jsonb_agg(to_jsonb(p) order by id) from public.products p),
   'inventory',(select jsonb_agg(to_jsonb(i) order by id) from public.inventory_movements i),
   'outbox',(select jsonb_agg(to_jsonb(q) order by order_id,kind) from public.order_email_outbox q),
   'limits',(select jsonb_agg(to_jsonb(l) order by scope_hash) from private.order_rate_limits l)) v`);};
 const firstArgs=args(),first=await create(c1,firstArgs),before=await snapshot();
 const sql=read('supabase/migrations/'+migration);report.migration={file:migration,sha256:createHash('sha256').update(sql).digest('hex')};
 await check('migration refuses missing AAL2 enforcement atomically',async()=>{
   await db.query('create or replace function private.admin_mfa_enforcement_enabled() returns boolean language sql stable as $$select false$$');
   await assert.rejects(db.query(sql),/requires_aal2/);await db.query('rollback');assert.equal(await scalar("select to_regclass('private.checkout_maintenance') v"),null);
   await db.query(read('supabase/migrations/20261013153000_admin_mfa_enforcement_on.sql'));
 });
 await check('migration refuses legacy public creation grants atomically',async()=>{
   await db.query('grant execute on function public.create_public_order(text,text,text,text,text,text,jsonb) to anon');
   await assert.rejects(db.query(sql),/requires_order_protection/);await db.query('rollback');assert.equal(await scalar("select to_regclass('private.checkout_maintenance') v"),null);
   await db.query(read('supabase/activation/order_protection_enforcement.sql'));
 });
 await check('install keeps existing orders, stock, outbox and rate limits unchanged',async()=>{await db.query(sql);assert.deepEqual(await snapshot(),before);assert.equal((await state()).closed,false);});
 await check('private RLS and least-privilege grants',async()=>{
   for(const table of ['checkout_maintenance','checkout_maintenance_audit']){assert.equal(await scalar('select relrowsecurity v from pg_class where oid=$1::regclass',['private.'+table]),true);for(const role of ['anon','authenticated','service_role'])assert.equal(await scalar("select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE') v",[role,'private.'+table]),false);}
   for(const role of ['anon','service_role'])for(const sig of ['public.admin_checkout_maintenance_status()','public.admin_set_checkout_maintenance(boolean,bigint,text,boolean)'])assert.equal(await scalar("select has_function_privilege($1,$2,'EXECUTE') v",[role,sig]),false);
   assert.equal(await scalar("select tgenabled v from pg_trigger where tgrelid='public.orders'::regclass and tgname='aa_checkout_maintenance'"),'A');
 });
 await check('close waits for actual creation commit; simultaneous duplicate recovers once',async()=>{
   const p=args();await c1.query('begin');const created=await create(c1,p);
   const closing=observe(close());await waitBlocked(1,0);
   const duplicate=observe(create(c3,p));await waitBlocked(2,0);
   await c1.query('commit');const closed=await closing,replayed=await duplicate;
   assert.ifError(closed.error);assert.equal(closed.value.closed,true);assert.ifError(replayed.error);assert.equal(replayed.value.order_id,created.order_id);assert.equal(replayed.value.idempotent_replay,true);
   assert.equal(await scalar('select count(*)::int v from public.orders where id=$1',[created.order_id]),1);
 });
 const newSource=gitFile('supabase/functions/create-order/worker.js'),{createHandler:newHandler}=await import('data:text/javascript;base64,'+Buffer.from(newSource).toString('base64'));
 const edge=make=>make({env:n=>({SUPABASE_URL:'https://qa.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic',SUPABASE_ANON_KEY:'synthetic-public',TURNSTILE_SECRET_KEY:'synthetic-not-a-real-secret',ORDER_RATE_LIMIT_SALT:'synthetic-salt'})[n],fetchImpl:async url=>{assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');return Response.json({success:true,hostname:'cubica3d.ar',action:'create_order',challenge_ts:new Date().toISOString()});},createClient:()=>({getUser:async()=>({error:true}),rpc:async(name,a)=>{
   const names=['p_client_order_id','p_customer_name','p_customer_email','p_phone','p_payment','p_notes','p_items','p_delivery','p_user_id'];
   if(name==='create_verified_delivery_order')names.push('p_rate_limits');
   if(name==='consume_turnstile_token')names.splice(0,names.length,'p_token_hash','p_request_id','p_purpose');
   assert.ok(['create_verified_delivery_order','lookup_verified_delivery_order','consume_turnstile_token'].includes(name));
   try{const r=await c1.query('select public.'+name+'('+names.map((_,i)=>'$'+(i+1)).join(',')+') v',names.map(k=>typeof a[k]==='object'&&a[k]!==null?JSON.stringify(a[k]):a[k]));return {data:r.rows[0].v,error:null};}catch(e){return {data:null,error:{code:e.message,retryAfter:0}};}
 }})});
 const send=(handler,p)=>handler(new Request('https://qa.invalid/functions/v1/create-order',{method:'POST',headers:{origin:'https://cubica3d.ar',apikey:'synthetic-public',authorization:'Bearer synthetic-public'},body:JSON.stringify({client_order_id:p[0],customer_name:p[1],customer_email:p[2],phone:p[3],payment:p[4],notes:p[5],items:p[6],delivery:p[7],turnstile_token:randomUUID()})}));
 await check('old and new Edge return maintenance rejection against the predecessor SQL',async()=>{
   for(const make of [oldHandler,newHandler]){const before=await snapshot(),r=await send(edge(make),args());assert.equal(r.status,503);assert.equal((await r.json()).error,'order_checkout_maintenance');assert.deepEqual(await snapshot(),before);}
 });
 await check('new request after close rejects without stock/order/rate/outbox changes',async()=>{const s=await snapshot();await assert.rejects(create(c1,args()),/order_checkout_maintenance/);assert.deepEqual(await snapshot(),s);});
 await check('alternate direct INSERT and legacy function cannot bypass the gate',async()=>{
   const s=await snapshot();await assert.rejects(db.query("insert into public.orders(customer_name,customer_email,payment,total,status) values('QA Direct','direct@example.invalid','Efectivo',100,'Pendiente')"),/order_checkout_maintenance/);
   const p=args();await assert.rejects(db.query('select private.create_delivery_order($1,$2,$3,$4,$5,$6,$7,$8)',rpcArgs(p).slice(0,8)),/order_checkout_maintenance/);assert.deepEqual(await snapshot(),s);
 });
 await check('existing idempotent recovery stays available without mutations; mismatched capability rejected',async()=>{
   const s=await snapshot();assert.equal((await create(c1,firstArgs)).order_id,first.order_id);
   const changed=structuredClone(firstArgs);changed[7].quote_token='f'.repeat(64);await assert.rejects(create(c1,changed),/order_not_available/);assert.deepEqual(await snapshot(),s);
 });
 await check('AAL2 administrative reads and updates of existing orders remain available',async()=>{
   const r=await c2.query('select public.admin_order_delivery($1) v',[first.order_id]);assert.ok(r.rows[0].v);
   const updated=await c2.query("update public.orders set notes='QA administrative update while closed' where id=$1 returning id",[first.order_id]);assert.equal(updated.rowCount,1);
   assert.ok((await c2.query('select public.get_admin_orders() v')).rows[0].v.length);
   const version=await scalar('select lifecycle_version v from public.orders where id=$1',[first.order_id]);
   await c2.query("select public.change_order_status($1,'Confirmado',$2)",[first.order_id,version]);
   assert.equal(await scalar('select status v from public.orders where id=$1',[first.order_id]),'Confirmado');
 });
 await check('AAL1 admin and AAL2 non-admin cannot read gate or reopen; no state changes',async()=>{
   const s=await state();for(const [uid,aal]of[[admin,'aal1'],[customer,'aal2']]){await auth('authenticated',uid,aal,c3);await assert.rejects(c3.query('select public.admin_checkout_maintenance_status()'),/AAL2/);await assert.rejects(set(false,s.version,true,c3),/AAL2/);}assert.deepEqual(await state(),s);await auth('service_role',null,'aal1',c3);
 });
 await check('explicit confirmation and current version required to reopen',async()=>{
   const s=await state();await assert.rejects(set(false,s.version),/reopen_confirmation/);await assert.rejects(set(false,s.version-1,true),/version_conflict/);assert.deepEqual(await state(),s);
   const opened=await reopen();assert.equal(opened.closed,false);assert.equal(opened.version,s.version+1);await create(c1,args());
 });
 await check('request concurrent with uncommitted close waits then rejects',async()=>{
   const s=await snapshot();await c2.query('begin');await close();const pending=observe(create(c1,args()));await waitBlocked(0,1);
   await c2.query('commit');const result=await pending;assert.match(result.error?.message||'',/order_checkout_maintenance/);assert.deepEqual(await snapshot(),s);
 });
 await check('lost close response is reconciled by status; stale reopen cannot undo a later close',async()=>{
   const stale=(await state()).version;await reopen();await close();await assert.rejects(set(false,stale,true),/version_conflict/);assert.equal((await state()).closed,true);
 });
 await check('rollback of a closing transaction does not falsely close checkout',async()=>{
   await reopen();const initial=await state();await c2.query('begin');await close();const pending=observe(create(c1,args()));await waitBlocked(0,1);await c2.query('rollback');const r=await pending;assert.ifError(r.error);assert.equal((await state()).version,initial.version);
 });
 await check('timeout of close leaves gate open until a later explicit successful close',async()=>{
   await c1.query('begin');await create(c1,args());await c2.query("set lock_timeout='250ms'");await assert.rejects(close(),/lock timeout/);await c2.query("set lock_timeout='0'");assert.equal((await state()).closed,false);await c1.query('rollback');await close();
 });
 await check('repeatable-read stale snapshot cannot admit an order after closure',async()=>{
   await reopen();await c1.query('begin isolation level repeatable read');await c1.query('select pg_current_snapshot()');await close();
   await assert.rejects(create(c1,args()),e=>e.code==='40001');await c1.query('rollback');assert.equal((await state()).closed,true);
 });
 await check('two independent administrative transitions use optimistic version control',async()=>{
   await auth('authenticated',admin,'aal2',c3);const version=(await state()).version;await c2.query('begin');await set(false,version,true);
   const stale=observe(set(false,version,true,c3));await waitBlocked(2,1);await c2.query('commit');assert.match((await stale).error?.message||'',/version_conflict/);
   await close();await auth('service_role',null,'aal1',c3);
 });
 await check('missing gate row fails closed and duplicate migration never reopens it',async()=>{
   await db.query('begin');await db.query('delete from private.checkout_maintenance');await assert.rejects(db.query("insert into public.orders(customer_name,customer_email,payment,total,status) values('QA Missing','missing@example.invalid','Efectivo',100,'Pendiente')"),/order_checkout_maintenance/);await db.query('rollback');assert.equal((await state()).closed,true);
   await assert.rejects(db.query(sql),/already exists/);await db.query('rollback');assert.equal((await state()).closed,true);
 });
 const commercial=gitFile('supabase/migrations/20261124145228_checkout_commercial_launch.sql');
 await check('PR7 migration preserves closed gate and all existing commercial rows',async()=>{const s=await snapshot();await db.query(commercial);assert.deepEqual(await snapshot(),s);assert.equal((await state()).closed,true);assert.equal((await scalar('select public.get_checkout_options() v')).uber_enabled,false);});
 const point=randomUUID();await c2.query('select public.admin_save_checkout_settings(1,$1,$2,true,true)',[{cbu:'0'.repeat(22),holder:'SYNTHETIC QA',bank:'QA BANK'},'Synthetic contact']);await c2.query('select public.admin_save_pickup_point($1,0,$2)',[point,{name:'Synthetic pickup',enabled:true,private_instructions:'SYNTHETIC PRIVATE LOCATION'}]);
 const modernArgs=()=>{const p=args();p[4]='Transferencia';p[7].pickup_id=point;return p;};
 await check('PR7 new creation blocked; prelaunch exact cash replay remains available',async()=>{const s=await snapshot();await assert.rejects(create(c1,modernArgs()),/order_checkout_maintenance/);assert.equal((await create(c1,firstArgs)).order_id,first.order_id);assert.deepEqual(await snapshot(),s);});
 let modern,modernInput;
 await check('PR7 creates after explicit reopening, then receipt/replay available while closed',async()=>{
   await reopen();modernInput=modernArgs();modern=await create(c1,modernInput);await close();const s=await snapshot();assert.equal((await create(c1,modernInput)).order_id,modern.order_id);
   await auth('anon');const receipt=await scalar('select public.get_checkout_receipt($1,$2) v',[modern.order_id,modernInput[7].quote_token]);assert.equal(receipt.commercial.products_credited,0);assert.equal(receipt.pickup_instructions,null);assert.deepEqual(await snapshot(),s);
 });
 await check('actual old and new Edge handlers recover existing orders against real PostgreSQL',async()=>{for(const [make,p]of[[oldHandler,firstArgs],[newHandler,modernInput]]){const r=await send(edge(make),p);assert.equal(r.status,200);assert.equal((await r.json()).idempotent_replay,true);}});
 await check('actual new Edge returns maintenance 503 with PostgreSQL rejection, never a false success',async()=>{const s=await snapshot(),r=await send(edge(newHandler),modernArgs());assert.equal(r.status,503);assert.equal((await r.json()).error,'order_checkout_maintenance');assert.deepEqual(await snapshot(),s);});
 await check('all transitions audited and stored state remains closed',async()=>{assert.equal((await state()).closed,true);assert.equal(await scalar('select count(*)::int v from private.checkout_maintenance_audit'),(await state()).version-1);});
 await check('public availability exposes only boolean to anon and customer, no private table grant',async()=>{
 const availabilitySql=fs.readFileSync(path.join(root,'supabase/migrations/20261207034016_checkout_public_availability.sql'),'utf8');
 const transaction=availabilitySql.replace(/commit;\s*$/i,'');
 await db.query("create table public.qa_migration_history(version text primary key check(version='20261207034016'))");
 await db.query(transaction);
 await assert.rejects(db.query("insert into public.qa_migration_history values ('invalid')"));await db.query('rollback');
 assert.equal(await scalar("select to_regprocedure('public.get_checkout_availability()')::text v"),null);
 await db.query(transaction);await db.query("insert into public.qa_migration_history values ('20261207034016')");await db.query('commit');
 assert.equal(await scalar('select count(*)::int v from public.qa_migration_history'),1);

 for(const role of ['anon','authenticated']){await db.query('set role '+role);assert.equal(await scalar('select public.get_checkout_availability() v'),false);await assert.rejects(db.query('select * from private.checkout_maintenance'),/permission denied/);await db.query('reset role');}
 await reopen();assert.equal(await scalar('select public.get_checkout_availability() v'),true);await close();assert.equal(await scalar('select public.get_checkout_availability() v'),false);
 await db.query('begin');await db.query('delete from private.checkout_maintenance');assert.equal(await scalar('select public.get_checkout_availability() v'),false);await db.query('rollback');
 });
 report.commercialRef=commercialRef;report.limitations=['Auth claims and PostgREST adapter simulated; no real Supabase/Turnstile traffic','No production data or externally hosted services','Legacy dependency graph excludes unrelated Stage C and network Cron extensions'];
 fs.writeFileSync(path.join(run,'result.json'),JSON.stringify(report,null,2));console.log('MAINTENANCE PASS '+report.checks.length+' checks; '+report.baseline.length+' predecessor files. '+run);
}finally{for(const c of connections)try{await c.query('rollback');await c.end();}catch{}if(db)await db.end();if(started)exe('pg_ctl',['-D',dataDir,'-m','fast','-w','stop']);}
