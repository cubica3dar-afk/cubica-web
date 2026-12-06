// Disposable PostgreSQL cluster. No environment URL, Supabase connection or production data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import net from 'node:net';
import pg from 'pg';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const bin=path.join(root,'outputs/pg17-qa/pgsql/bin');
if(!fs.existsSync(path.join(bin,'initdb.exe')))throw Error('Requires the reviewed local portable PostgreSQL 17 distribution; never uses a remote fallback.');
const run=fs.mkdtempSync(path.join(root,'outputs/pg17-qa/checkout-')),dataDir=path.join(run,'data'),password=randomBytes(32).toString('hex');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const fn=(file,name)=>{const sql=read('supabase/migrations/'+file),start=sql.search(new RegExp('create (?:or replace )?function '+name.replaceAll('.','\\.')+'\\('));assert.ok(start>=0,name);return sql.slice(start,sql.indexOf('$$;',sql.indexOf('as $$',start))+3);};
const processLocal=(name,args)=>{const fd=fs.openSync(path.join(run,name+'.log'),'a');try{return execFileSync(path.join(bin,name+'.exe'),args,{windowsHide:true,timeout:60000,stdio:['ignore',fd,fd]});}finally{fs.closeSync(fd);}};
const portServer=net.createServer();await new Promise(r=>portServer.listen(0,'127.0.0.1',r));const port=portServer.address().port;await new Promise(r=>portServer.close(r));
const clients=[];let started=false,passed=0;
const connect=async()=>{const c=new pg.Client({host:'127.0.0.1',port,user:'checkout_qa',password,database:'postgres'});clients.push(c);await c.connect();return c;};
const user=randomUUID(),other=randomUUID(),adminId=randomUUID();
const auth=async(c,uid='',admin=false,aal='aal2')=>c.query("select set_config('qa.uid',$1,false),set_config('qa.admin',$2,false),set_config('qa.aal',$3,false)",[uid,String(admin),aal]);
const scalar=async(c,sql,args=[])=>(await c.query(sql,args)).rows[0].v;
const test=async(label,work)=>{await work();passed++;console.log('PASS '+label);};
try{
 const pw=path.join(run,'password');fs.writeFileSync(pw,password);processLocal('initdb',['-D',dataDir,'-U','checkout_qa','--pwfile='+pw,'--auth=scram-sha-256','--encoding=UTF8','--locale=C']);fs.unlinkSync(pw);
 processLocal('pg_ctl',['-D',dataDir,'-l',path.join(run,'server.log'),'-o',`-h 127.0.0.1 -p ${port}`,'-w','start']);started=true;
 const db=await connect();const server=(await db.query("select version(),current_setting('data_directory') directory,host(inet_server_addr()) address")).rows[0];assert.match(server.version,/PostgreSQL 17\./);assert.equal(path.resolve(server.directory).toLowerCase(),dataDir.toLowerCase());assert.equal(server.address,'127.0.0.1');console.log(server.version);
 await db.query(`create schema private;create schema extensions;create schema auth;
 create role anon nologin;create role authenticated nologin;create role service_role nologin;
 create extension pgcrypto with schema extensions;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('qa.uid',true),'')::uuid$$;
 create function private.admin_mfa_enforcement_enabled() returns boolean language sql as $$select true$$;
 create function private.is_admin() returns boolean language sql stable as $$select coalesce(current_setting('qa.admin',true)='true' and current_setting('qa.aal',true)='aal2',false)$$;
 create table public.products(id text primary key,name text,price numeric,stock integer,active boolean default true,published boolean default true,color_mode text);
 create table public.product_colors(product_id text,name text);
 create sequence qa_order_number;
 create table public.orders(id uuid primary key default gen_random_uuid(),order_number text default 'QA-'||nextval('qa_order_number'),client_order_id text,user_id uuid,customer_name text,customer_email text,phone text,payment text,notes text,total numeric,status text,username text,origin text not null default 'store',commercial_status text default 'store_checkout');
 create table public.order_items(id bigint generated always as identity primary key,order_id uuid,product_id text,name text,color text,qty int,unit_price numeric);
 create table public.inventory_movements(order_id uuid,order_number text,product_id text,order_item_id bigint,name text,unit text,reason text,quantity_before numeric,quantity_after numeric,required numeric,deficit numeric,actor_id uuid);
 create table private.delivery_quotes(id uuid primary key);
 `);
 const logistics=read('supabase/migrations/20261012065637_delivery_addresses_quotes_and_logistics.sql');await db.query(logistics.slice(logistics.indexOf('create table private.order_deliveries'),logistics.indexOf('alter table private.order_deliveries')));
 await db.query(fn('20261012065637_delivery_addresses_quotes_and_logistics.sql','private.valid_delivery_address'));
 await db.query(fn('20261016173000_product_publication_and_catalog_admin.sql','private.delivery_items'));
 await db.query(fn('20261016173000_product_publication_and_catalog_admin.sql','public.create_public_order'));
 await db.query(fn('20261014010000_prepare_order_abuse_protection.sql','private.existing_delivery_order'));
 // Only the renamed historical implementation is a stub: no test calls it.
 await db.query("create function private.create_delivery_order(text,text,text,text,text,text,jsonb,jsonb) returns jsonb language sql as $$select null::jsonb$$");
 await db.query("insert into public.products(id,name,price,stock) values('under','QA under',19999,50),('limit','QA limit',20000,50),('over','QA over',20001,50),('cheap','QA cheap',1000,50)");
 const historical=await scalar(db,"insert into public.orders(total,status,payment) values(100,'Entregado','Efectivo') returning id v");
 await db.query(read('supabase/migrations/20261124145228_checkout_commercial_launch.sql'));
 // Portable Windows PostgreSQL has no safeupdate DLL. This statement trigger is an
 // explicit test double of its rejection rule; real PostgreSQL executes the RPC/rollback.
 await db.query(`create function private.qa_safeupdate_guard() returns trigger language plpgsql as $$
 begin
 if pg_get_functiondef('public.admin_save_checkout_settings(integer,jsonb,text,boolean,boolean,text)'::regprocedure)
 ~ 'update private.checkout_settings set[^;]*version=version\\+1;' then
 raise exception 'UPDATE requires a WHERE clause' using errcode='21000'; end if;
 return null; end; $$;
 create trigger qa_safeupdate before update on private.checkout_settings for each statement execute function private.qa_safeupdate_guard();`);
 await auth(db,adminId,true);
 const configBefore=await scalar(db,'select to_jsonb(s) v from private.checkout_settings s');
 const aclBefore=await scalar(db,"select proacl::text v from pg_proc where oid='public.admin_save_checkout_settings(integer,jsonb,text,boolean,boolean,text)'::regprocedure");
 await test('original RPC reproduces safeupdate rejection with explicit guard double; no data or audit changes',async()=>{
 await assert.rejects(db.query("select public.admin_save_checkout_settings(1,$1,'QA',false,false)",[{}]),e=>e.code==='21000'&&e.message==='UPDATE requires a WHERE clause');
 assert.deepEqual(await scalar(db,'select to_jsonb(s) v from private.checkout_settings s'),configBefore);
 assert.equal(await scalar(db,'select count(*)::int v from private.checkout_configuration_audit'),0);
 });
 const patch=read('supabase/migrations/20261206230853_checkout_settings_safeupdate.sql');
 await test('incremental migration changes no configuration and preserves ACL; rollback restores old function',async()=>{
 await db.query(patch.replace(/commit;\s*$/,'rollback;'));
 await assert.rejects(db.query("select public.admin_save_checkout_settings(1,$1,'QA',false,false)",[{}]),e=>e.code==='21000');
 await db.query(patch);
 assert.deepEqual(await scalar(db,'select to_jsonb(s) v from private.checkout_settings s'),configBefore);
 assert.equal(await scalar(db,"select proacl::text v from pg_proc where oid='public.admin_save_checkout_settings(integer,jsonb,text,boolean,boolean,text)'::regprocedure"),aclBefore);
 });
 await test('missing singleton rejects without writes or audit',async()=>{
 await db.query('begin');await db.query('delete from private.checkout_settings where singleton=true');
 await assert.rejects(db.query("select public.admin_save_checkout_settings(1,$1,'QA',false,false)",[{}]),e=>e.code==='40001');await db.query('rollback');
 });
 await auth(db);
 await db.query('grant usage on schema private to anon,authenticated');
 const opts=()=>scalar(db,'select public.get_checkout_options() v');
 let sv=1;const setting=async(uber=false)=>{const r=await scalar(db,"select public.admin_save_checkout_settings($1,$2,'QA contact',true,$3) v",[sv,{cbu:'0000000000000000000000',holder:'QA SYNTHETIC',bank:'QA BANK'},uber]);sv=r.settings.version;return r;};
 const point=randomUUID();
 const request=(mode='pickup',product='cheap')=>{const id=randomUUID();return [id,'QA Customer','qa@example.invalid','1112345678','Transferencia','',[{product_id:product,qty:1,color:''}],{mode,request_id:id,quote_token:'a'.repeat(64),...(mode==='pickup'?{pickup_id:point}:{address:{recipient:'QA Customer',phone:'1112345678',street:'Synthetic',number:'123',neighborhood:'Synthetic',city:'CABA',province:'Ciudad Autónoma de Buenos Aires',postal_code:'1405'}})}];};
 const create=(c,p)=>scalar(c,'select private.create_delivery_order($1,$2,$3,$4,$5,$6,$7,$8) v',p.map((v,i)=>i>=6?JSON.stringify(v):v));
 const receipt=(c,id,t='a'.repeat(64))=>scalar(c,'select public.get_checkout_receipt($1,$2) v',[id,t]);
 const action=(id,v,a,d={})=>scalar(db,'select public.admin_checkout_order_action($1,$2,$3,$4) v',[id,v,a,d]);
 await test('new settings are closed; historical orders are untouched',async()=>{assert.equal((await opts()).ready,false);assert.equal((await opts()).uber_enabled,false);await assert.rejects(create(db,request()),/order_checkout_not_configured/);assert.equal(await scalar(db,'select count(*)::int v from private.order_commercial'),0);assert.equal(await scalar(db,'select payment v from public.orders where id=$1',[historical]),'Efectivo');});
 await test('AAL1 and ordinary customers cannot configure payments or pickup points',async()=>{await auth(db,adminId,true,'aal1');await assert.rejects(setting(),/AAL2/);await auth(db,user);await assert.rejects(scalar(db,'select public.admin_checkout_settings() v'),/AAL2/);await auth(db,adminId,true);await setting();await scalar(db,'select public.admin_save_pickup_point($1,0,$2) v',[point,{name:'QA Public point',private_instructions:'SECRET QA PRIVATE LOCATION',enabled:true}]);});
 await test('public options expose only enabled point allowlist, never private location',async()=>{assert.ok(!JSON.stringify(await opts()).includes('SECRET'));await scalar(db,'select public.admin_save_pickup_point($1,0,$2) v',[randomUUID(),{name:'QA Disabled',enabled:false}]);assert.equal((await opts()).pickup_points.length,1);});
 await auth(db);
 await test('backend rejects cash, arbitrary pickup, carriers and disabled Uber without orders or stock changes',async()=>{const count=await scalar(db,'select count(*)::int v from public.orders');for(const p of [request(),request('shipping'),request('uber')]){if(p[7].mode==='pickup')p[7].pickup_id=randomUUID();await assert.rejects(create(db,p));}const cash=request();cash[4]='Efectivo';await assert.rejects(create(db,cash),/transfer_required/);assert.equal(await scalar(db,'select count(*)::int v from public.orders'),count);assert.equal(await scalar(db,"select stock v from public.products where id='cheap'"),50);});
 const p=request();let saved;
 await test('pickup creation, server price, pending full payment and idempotency preserve stock',async()=>{p[6][0].price=1;saved=await create(db,p);assert.equal(saved.total,1000);assert.equal(saved.delivery_total,0);const replay=await create(db,p);assert.equal(saved.order_id,replay.order_id);assert.equal(replay.idempotent_replay,true);assert.equal(await scalar(db,"select stock v from public.products where id='cheap'"),49);const r=await receipt(db,saved.order_id);assert.equal(r.commercial.products_credited,0);assert.equal(r.commercial.deposit_percent,null);assert.equal(r.pickup_instructions,null);assert.ok(!JSON.stringify(r).includes('SECRET'));});
 await test('receipts require secret guest capability or exact registered ownership',async()=>{await assert.rejects(receipt(db,saved.order_id,'b'.repeat(64)),/no disponible/);await auth(db,user);const own=await create(db,request());await receipt(db,own.order_id,null);await auth(db,other);await assert.rejects(receipt(db,own.order_id),/no disponible/);await auth(db);await assert.rejects(receipt(db,own.order_id),/no disponible/);const recovered=await scalar(db,'select public.reconcile_checkout($1,$2) v',[p[0],p[7].quote_token]);assert.equal(recovered.order_id,saved.order_id);});
 await test('customer transfer notice never credits money; stale version rejected',async()=>{const r=await scalar(db,"select public.checkout_customer_action($1,$2,'report_transfer',1) v",[saved.order_id,p[7].quote_token]);assert.equal(r.commercial.products_credited,0);assert.equal(r.commercial.transfer_reported,true);await assert.rejects(action(saved.order_id,2,'credit_products',{amount:1000}),/AAL2/);await assert.rejects(scalar(db,"select public.checkout_customer_action($1,$2,'report_transfer',1) v",[saved.order_id,p[7].quote_token]),/modificado/);});
 await auth(db,adminId,true);
 await test('private pickup instructions require confirmed order and explicit release',async()=>{await assert.rejects(action(saved.order_id,2,'release_pickup'),/Confirmá/);await db.query("update public.orders set status='Confirmado' where id=$1",[saved.order_id]);await action(saved.order_id,2,'release_pickup');await auth(db);assert.equal((await receipt(db,saved.order_id)).pickup_instructions,'SECRET QA PRIVATE LOCATION');await auth(db,adminId,true);});
 await setting(true);await auth(db);
 let uber;
 await test('Uber <=20000 accepted as request, >20000 and outside CABA rejected by server',async()=>{for(const product of ['under','limit']){const r=await create(db,request('uber',product));assert.equal(r.delivery_total,null);const rec=await receipt(db,r.order_id);assert.equal(rec.commercial.uber_status,'pending_review');assert.equal(rec.commercial.uber_quote,null);uber=r;}await assert.rejects(create(db,request('uber','over')),/ineligible/);const outside=request('uber');outside[7].address.province='Buenos Aires';await assert.rejects(create(db,outside),/address_required/);const missing=request('uber');delete missing[7].address.neighborhood;await assert.rejects(create(db,missing),/address_required/);});
 await auth(db,adminId,true);
 await test('manual approval, ready-only quote, separate payments, consent and repricing gate dispatch',async()=>{const id=uber.order_id;let v=1;const act=async(a,d={})=>{const r=await action(id,v,a,d);v=r.commercial.version;return r;};await assert.rejects(act('approve_uber'),/Verificá/);await act('approve_uber',{caba_verified:true,compatible:true});await assert.rejects(act('quote_uber',{amount:2000}),/listo/);await db.query("update public.orders set status='Preparado' where id=$1",[id]);await act('quote_uber',{amount:2000});await assert.rejects(act('dispatch_uber'),/Falta/);await act('record_uber_acceptance',{agreement:'Synthetic consent'});await act('credit_uber',{amount:2000});await assert.rejects(act('dispatch_uber'),/Falta/);await act('credit_products',{amount:20000});await act('quote_uber',{amount:2100});await assert.rejects(act('dispatch_uber'),/Falta/);await act('record_uber_acceptance',{agreement:'Synthetic updated consent'});await act('credit_uber',{amount:100});await assert.rejects(act('quote_uber',{amount:1000}),/no reducir/);await assert.rejects(db.query("update private.order_deliveries set logistics_status='dispatched' where order_id=$1",[id]),/requiere/);const r=await act('dispatch_uber');assert.equal(r.commercial.uber_status,'dispatched');assert.equal(r.commercial.products_credited,20000);});
 await test('Uber rejection can switch SAME order to enabled pickup with explicit agreement',async()=>{await auth(db);const r=await create(db,request('uber'));await auth(db,adminId,true);await action(r.order_id,1,'reject_uber');await assert.rejects(action(r.order_id,2,'switch_pickup',{pickup_id:point}),/acuerdo/);const next=await action(r.order_id,2,'switch_pickup',{pickup_id:point,agreement:'Customer agrees to pickup'});assert.equal(next.order_id,r.order_id);assert.equal(next.delivery_mode,'pickup');assert.equal(next.commercial.uber_status,'not_requested');});
 await test('budget deposit is explicit; partial credit retains balance; store never gets deposit',async()=>{const id=await scalar(db,"insert into public.orders(total,status,origin) values(10000,'Pendiente','budget') returning id v");await assert.rejects(action(id,0,'budget_agreement',{}),/Acuerdo/);const r=await action(id,0,'budget_agreement',{agreement:'QA agreed 50 percent',deposit_percent:50});assert.equal(r.commercial.deposit_percent,50);const paid=await action(id,r.commercial.version,'credit_products',{amount:5000});assert.equal(paid.commercial.products_total-paid.commercial.products_credited,5000);await assert.rejects(action(saved.order_id,3,'budget_agreement',{agreement:'Should reject',deposit_percent:50}),/Acuerdo/);});
 await test('real independent sessions: concurrent payment blocked then stale version rejected',async()=>{const a=await connect(),b=await connect();await auth(a,adminId,true);await auth(b,adminId,true);const pidA=await scalar(a,'select pg_backend_pid() v'),pidB=await scalar(b,'select pg_backend_pid() v');assert.notEqual(pidA,pidB);await a.query('begin');await a.query("select public.admin_checkout_order_action($1,3,'credit_products','{\"amount\":100}')",[saved.order_id]);let settled=false;const competing=b.query("select public.admin_checkout_order_action($1,3,'credit_products','{\"amount\":200}')",[saved.order_id]).then(()=>({ok:true}),e=>({error:e})).finally(()=>settled=true);let blocked=false;for(let i=0;i<100&&!blocked;i++){blocked=await scalar(db,'select $1=any(pg_blocking_pids($2)) v',[pidA,pidB]);if(!blocked)await new Promise(r=>setTimeout(r,20));}assert.equal(blocked,true);assert.equal(settled,false);await a.query('commit');const result=await competing;assert.equal(result.error?.code,'40001');assert.equal((await receipt(db,saved.order_id)).commercial.products_credited,100);});
 await test('anonymous role has only approved RPC access, no private tables or administrative writes',async()=>{await db.query('set role anon');await opts();await assert.rejects(db.query('select * from private.checkout_settings'),/permission denied/);await assert.rejects(db.query('select public.admin_checkout_settings()'),/permission denied/);await db.query('reset role');});
 await test('disabled point and stale settings version are rejected after an earlier selection',async()=>{await auth(db,adminId,true);await scalar(db,'select public.admin_save_pickup_point($1,1,$2) v',[point,{name:'QA Public point',enabled:false}]);await auth(db);await assert.rejects(create(db,request()),/pickup_unavailable/);await auth(db,adminId,true);await assert.rejects(scalar(db,"select public.admin_save_checkout_settings(1,'{}','',false,false) v"),/modificada/);await scalar(db,'select public.admin_save_pickup_point($1,2,$2) v',[point,{name:'QA Public point',enabled:true}]);});
 await test('real independent concurrent creation with same identity reserves stock once',async()=>{const a=await connect(),b=await connect();await auth(a);await auth(b);const args=request(),before=await scalar(db,"select stock v from public.products where id='cheap'"),pidA=await scalar(a,'select pg_backend_pid() v'),pidB=await scalar(b,'select pg_backend_pid() v');await a.query('begin');const first=await create(a,args);const second=create(b,args);let blocked=false;for(let i=0;i<100&&!blocked;i++){blocked=await scalar(db,'select $1=any(pg_blocking_pids($2)) v',[pidA,pidB]);if(!blocked)await new Promise(r=>setTimeout(r,20));}assert.equal(blocked,true);await a.query('commit');assert.equal((await second).order_id,first.order_id);assert.equal(await scalar(db,"select stock v from public.products where id='cheap'"),before-1);});
 await test('existing cash shipping request can replay unchanged without a new commercial contract',async()=>{await auth(db);const args=request('shipping');args[4]='Efectivo';const d=args[7];await db.query("update public.orders set customer_name=$2,customer_email=$3,phone=$4,payment=$5,notes=$6 where id=$1",[historical,...args.slice(1,6)]);await db.query("insert into private.order_deliveries(order_id,request_id,request_hash,token_hash,mode,address,snapshot,charged_ars,logistics_status) values($1,$2,md5(jsonb_build_object('customer',$3::text,'email',$4::text,'phone',$5::text,'payment',$6::text,'notes',$7::text,'items',$8::jsonb,'delivery',$9::jsonb)::text),extensions.digest($10,'sha256'),'shipping','{}','{}',500,'delivered')",[historical,args[0],...args.slice(1,6),JSON.stringify(args[6]),JSON.stringify(d),d.quote_token]);const r=await create(db,args);assert.equal(r.order_id,historical);assert.equal(r.idempotent_replay,true);assert.equal(await scalar(db,'select count(*)::int v from private.order_commercial where order_id=$1',[historical]),0);});
 await test('general status and old logistics cannot bypass pending Uber approval',async()=>{await auth(db);const r=await create(db,request('uber'));await auth(db,adminId,true);await assert.rejects(db.query("update public.orders set status='Entregado' where id=$1",[r.order_id]),/requiere aprobación/);await assert.rejects(db.query("update private.order_deliveries set logistics_status='picked_up' where order_id=$1",[r.order_id]),/inválido/);});
 await test('financial balance is independent of delivery state; cancellation rejects payment notices',async()=>{await auth(db);const r=await create(db,request());assert.equal((await scalar(db,'select private.customer_delivery($1) v',[r.order_id])).commercial_checkout,true);await db.query("update public.orders set status='Entregado' where id=$1",[r.order_id]);await auth(db,adminId,true);const paid=await action(r.order_id,1,'credit_products',{amount:1000});assert.equal(paid.commercial.products_credited,1000);assert.equal(paid.order_status,'Entregado');await assert.rejects(action(r.order_id,2,'release_pickup'),/no disponible/);await auth(db);const cancelled=await create(db,request());await db.query("update public.orders set status='Cancelado' where id=$1",[cancelled.order_id]);await assert.rejects(scalar(db,"select public.checkout_customer_action($1,$2,'report_transfer',1) v",[cancelled.order_id,'a'.repeat(64)]),/cerrado/);});
 // Security correction: actual PostgreSQL locks, synthetic identities and no external services.
 const bankA={bank:'SYNTHETIC BANK A',holder:'SYNTHETIC HOLDER A',cbu:'0'.repeat(22),alias:'synthetic.a'};
 const bankB={bank:'SYNTHETIC BANK B',holder:'SYNTHETIC HOLDER B',cbu:'1'.repeat(22),alias:'synthetic.b'};
 const config=async(c,bank,instructions='SYNTHETIC transfer instructions')=>{
  const version=await scalar(c,'select version v from private.checkout_settings');
  return scalar(c,'select public.admin_save_checkout_settings($1,$2,$3,true,true,$4) v',[version,bank,'SYNTHETIC contact '+bank.alias,instructions]);
 };
 const history=(c,args=[null,null,null,25])=>scalar(c,'select public.admin_checkout_configuration_history($1,$2,$3,$4) v',args);
 let orderA,requestA,snapshotA;
 await test('bank A snapshot is server-owned; change to B preserves old receipt, recovery and replay',async()=>{
  await auth(db,adminId,true);const a=await config(db,bankA);await auth(db);
  requestA=request();requestA[7].payment_instructions={bank:bankB};orderA=await create(db,requestA);snapshotA=(await receipt(db,orderA.order_id)).options;
  assert.deepEqual(snapshotA.bank,bankA);assert.equal(snapshotA.version,a.settings.version);assert.equal(snapshotA.transfer_instructions,'SYNTHETIC transfer instructions');
  await auth(db,adminId,true);const b=await config(db,bankB,'SYNTHETIC instructions B');await auth(db);
  assert.deepEqual((await receipt(db,orderA.order_id)).options,snapshotA);
  assert.deepEqual((await scalar(db,'select public.reconcile_checkout($1,$2) v',[requestA[0],requestA[7].quote_token])).options,snapshotA);
  assert.equal((await create(db,requestA)).order_id,orderA.order_id);
  const second=await create(db,request());const snap=(await receipt(db,second.order_id)).options;
  assert.deepEqual(snap.bank,bankB);assert.equal(snap.version,b.settings.version);assert.equal(snap.transfer_instructions,'SYNTHETIC instructions B');
 });
 await test('audit records exact old/new values, actor, time, versions, kind and operation',async()=>{
  await auth(db,adminId,true);const rows=(await history(db,['settings','update',null,25])).items;
  assert.deepEqual(rows[0].previous_values.bank,bankA);assert.deepEqual(rows[0].new_values.bank,bankB);assert.equal(rows[0].actor,adminId);assert.ok(Date.parse(rows[0].created_at));assert.equal(rows[0].new_version,rows[0].previous_version+1);assert.equal(rows[0].entity_id,'singleton');
  const id=randomUUID();await scalar(db,'select public.admin_save_pickup_point($1,0,$2) v',[id,{name:'SYNTHETIC AUDIT',enabled:false,private_instructions:'SYNTHETIC PRIVATE'}]);
  await scalar(db,'select public.admin_save_pickup_point($1,1,$2) v',[id,{name:'SYNTHETIC AUDIT',enabled:true,private_instructions:'SYNTHETIC PRIVATE UPDATED'}]);
  const points=(await history(db,['pickup_point',null,null,25])).items;assert.equal(points[0].previous_values.enabled,false);assert.equal(points[0].new_values.enabled,true);assert.equal(points[0].entity_id,id);assert.equal(points[1].action,'create');assert.equal(points[1].previous_values,null);
 });
 await test('stale settings and pickup writes leave both configuration and audit unchanged',async()=>{
  const before=await scalar(db,'select count(*)::int v from private.checkout_configuration_audit');
  await assert.rejects(scalar(db,"select public.admin_save_checkout_settings(1,$1,'',true,false) v",[bankA]),e=>e.code==='40001');
  await assert.rejects(scalar(db,'select public.admin_save_pickup_point($1,0,$2) v',[point,{name:'SYNTHETIC'}]),e=>e.code==='40001');
  assert.equal(await scalar(db,'select count(*)::int v from private.checkout_configuration_audit'),before);
 });
 await test('audit insert failure rolls back settings and pickup in the same transaction',async()=>{
  const before=await scalar(db,'select public.admin_checkout_settings() v'),count=await scalar(db,'select count(*)::int v from private.checkout_configuration_audit');
  await db.query("create function private.qa_fail_audit() returns trigger language plpgsql as $$begin raise exception 'SYNTHETIC audit failure';end$$;create trigger qa_fail before insert on private.checkout_configuration_audit for each row execute function private.qa_fail_audit()");
  await assert.rejects(config(db,bankA),/SYNTHETIC audit failure/);
  await assert.rejects(scalar(db,'select public.admin_save_pickup_point($1,0,$2) v',[randomUUID(),{name:'SYNTHETIC rollback'}]),/SYNTHETIC audit failure/);
  assert.deepEqual(await scalar(db,'select public.admin_checkout_settings() v'),before);assert.equal(await scalar(db,'select count(*)::int v from private.checkout_configuration_audit'),count);
  await db.query('drop trigger qa_fail on private.checkout_configuration_audit;drop function private.qa_fail_audit()');
 });
 await test('history pagination and filters are bounded and do not expose unrelated rows',async()=>{
  const first=await history(db,['pickup_point','create',null,1]);assert.equal(first.items.length,1);assert.equal(first.has_more,true);
  const second=await history(db,['pickup_point','create',first.next_before,1]);assert.notEqual(first.items[0].id,second.items[0].id);assert.equal(second.items[0].kind,'pickup_point');assert.equal(second.items[0].action,'create');
  await assert.rejects(history(db,[null,null,null,51]),/Filtro/);await assert.rejects(history(db,['unknown',null,null,25]),/Filtro/);
 });
 await test('AAL1, ordinary customers and anon cannot read history or configure bank data',async()=>{
  await db.query('set role authenticated');
  for(const [id,isAdmin,aal] of [[adminId,true,'aal1'],[user,false,'aal2']]){await auth(db,id,isAdmin,aal);await assert.rejects(history(db),e=>e.code==='42501');await assert.rejects(scalar(db,"select public.admin_save_checkout_settings(1,$1,'',true,false) v",[bankA]),e=>e.code==='42501');}
  await db.query('reset role');await db.query('set role anon');await auth(db);await assert.rejects(history(db),e=>e.code==='42501');await db.query('reset role');await auth(db,adminId,true);
 });
 await test('no client role including admin AAL2 can select/insert/update/delete audit or snapshots directly',async()=>{
  for(const role of ['anon','authenticated']){await db.query('set role '+role);await auth(db,adminId,true);
   for(const sql of ['select * from private.checkout_configuration_audit',"insert into private.checkout_configuration_audit(actor,kind,entity_id,action,previous_version,new_version,new_values) values(gen_random_uuid(),'settings','x','update',1,2,'{}')",'update private.checkout_configuration_audit set actor=gen_random_uuid()','delete from private.checkout_configuration_audit','select * from private.order_commercial',"update private.order_commercial set payment_instructions='{}'"]){await assert.rejects(db.query(sql),e=>e.code==='42501');}await db.query('reset role');}
  await assert.rejects(db.query("update private.order_commercial set payment_instructions='{}' where order_id=$1",[orderA.order_id]),/inmutables/);
 });
 await test('other customer cannot read or mutate a receipt even when providing its guest token',async()=>{
  await auth(db,user);const own=await create(db,request());await db.query('set role authenticated');await auth(db,other);
  await assert.rejects(receipt(db,own.order_id),e=>e.code==='42501');await assert.rejects(scalar(db,"select public.checkout_customer_action($1,$2,'report_transfer',1) v",[own.order_id,'a'.repeat(64)]),e=>e.code==='42501');
  await auth(db,adminId,true,'aal1');await assert.rejects(receipt(db,own.order_id),e=>e.code==='42501');await auth(db,adminId,true);await receipt(db,own.order_id);await db.query('reset role');
 });
 await test('historical budget agreement has null bank snapshot, never current bank; old orders untouched',async()=>{
  await auth(db,adminId,true);const id=await scalar(db,"insert into public.orders(total,status,origin) values(1000,'Pendiente','budget') returning id v");
  const r=await action(id,0,'budget_agreement',{agreement:'SYNTHETIC historical agreement'});assert.equal(r.options,null);assert.equal(await scalar(db,'select count(*)::int v from private.order_commercial where order_id=$1',[historical]),0);
 });
 // Capture PIDs before issuing the blocking command: that connection cannot answer another query while blocked.
 const observe=async(pa,pb)=>{let blocked=false;for(let i=0;i<100&&!blocked;i++){blocked=await scalar(db,'select $1=any(pg_blocking_pids($2)) v',[pa,pb]);if(!blocked)await new Promise(r=>setTimeout(r,20));}assert.equal(blocked,true);};
 await test('real concurrent order first: bank change waits for creation commit and old snapshot survives',async()=>{
  await auth(db,adminId,true);await config(db,bankA);const a=await connect(),b=await connect();await auth(a);await auth(b,adminId,true);
  const pa=await scalar(a,'select pg_backend_pid() v'),pb=await scalar(b,'select pg_backend_pid() v');assert.notEqual(pa,pb);
  await a.query('begin');const order=await create(a,request());const pending=config(b,bankB);await observe(pa,pb);await a.query('commit');await pending;
  assert.deepEqual((await receipt(db,order.order_id)).options.bank,bankA);
 });
 await test('real concurrent bank first: new order waits and snapshots committed new configuration',async()=>{
  const a=await connect(),b=await connect();await auth(a,adminId,true);await auth(b);
  const pa=await scalar(a,'select pg_backend_pid() v'),pb=await scalar(b,'select pg_backend_pid() v');assert.notEqual(pa,pb);
  await a.query('begin');const cfg=await config(a,bankA);const pending=create(b,request());await observe(pa,pb);await a.query('commit');const order=await pending;
  const snapshot=(await receipt(db,order.order_id)).options;assert.deepEqual(snapshot.bank,bankA);assert.equal(snapshot.version,cfg.settings.version);
 });
 await test('real rollback of concurrent bank edit: waiting order receives previous committed bank, no audit retained',async()=>{
  const a=await connect(),b=await connect();await auth(a,adminId,true);await auth(b);const count=await scalar(db,'select count(*)::int v from private.checkout_configuration_audit');
  const pa=await scalar(a,'select pg_backend_pid() v'),pb=await scalar(b,'select pg_backend_pid() v');await a.query('begin');await config(a,bankB);
  const pending=create(b,request());await observe(pa,pb);await a.query('rollback');const order=await pending;
  assert.deepEqual((await receipt(db,order.order_id)).options.bank,bankA);assert.equal(await scalar(db,'select count(*)::int v from private.checkout_configuration_audit'),count);
 });
 await test('two independent settings edits serialize; stale loser cannot overwrite bank or audit',async()=>{
 const a=await connect(),b=await connect();await auth(a,adminId,true);await auth(b,adminId,true);
 const v=await scalar(db,'select version v from private.checkout_settings where singleton');
 const count=await scalar(db,'select count(*)::int v from private.checkout_configuration_audit');
 const pidA=await scalar(a,'select pg_backend_pid() v'),pidB=await scalar(b,'select pg_backend_pid() v');assert.notEqual(pidA,pidB);
 await a.query('begin');await a.query("select public.admin_save_checkout_settings($1,$2,'QA winner',true,false)",[v,bankA]);
 const pending=b.query("select public.admin_save_checkout_settings($1,$2,'QA loser',true,false)",[v,bankB]).then(()=>({ok:true}),e=>({code:e.code}));
 await observe(pidA,pidB);await a.query('commit');assert.equal((await pending).code,'40001');
 const saved=await scalar(db,'select to_jsonb(s) v from private.checkout_settings s');assert.equal(saved.version,v+1);assert.deepEqual(saved.bank,bankA);
 assert.equal(await scalar(db,'select count(*)::int v from private.checkout_configuration_audit'),count+1);
 });
 fs.writeFileSync(path.join(run,'result.json'),JSON.stringify({passed,server,limitations:'Synthetic auth claims and minimal compatibility schema; real PostgreSQL functions and two independent connections. No PostgREST, Supabase or live Turnstile.'},null,2));console.log(`PASS ${passed} PostgreSQL checks. Evidence: ${run}`);
}finally{for(const c of clients)try{await c.end();}catch{}if(started)processLocal('pg_ctl',['-D',dataDir,'-m','fast','-w','stop']);}
