import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {execFileSync} from 'node:child_process';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const source=fs.readFileSync(path.join(root,'tests/checkout-migration-upgrade.test.mjs'),'utf8');
const runner=path.join(root,'outputs/refunds-upgrade-runner.mjs');
const extra=String.raw`
 await auth('owner');
 const refundSql=read('supabase/migrations/20261208013610_checkout_administrative_refunds.sql');
 const receiptDefinition=await scalar("select pg_get_functiondef('public.get_checkout_receipt(uuid,text)'::regprocedure) v");
 await db.query('create schema supabase_migrations;create table supabase_migrations.schema_migrations(version text primary key,statements text[],name text)');
 await db.query("insert into supabase_migrations.schema_migrations values('QA-existing','{}','synthetic fixture')");
 const beforeRefund=await historical();
 await check('migration and history conflict roll back all DDL/functions/data in the same transaction',async()=>{
  await db.query('begin');await db.query(refundSql);
  await assert.rejects(db.query("insert into supabase_migrations.schema_migrations values('QA-existing','{}','conflict')"),e=>e.code==='23505');
  await db.query('rollback');
  assert.equal(await scalar("select to_regclass('private.checkout_financial_movements') v"),null);
  assert.equal(await scalar("select pg_get_functiondef('public.get_checkout_receipt(uuid,text)'::regprocedure) v"),receiptDefinition);
  assert.deepEqual(await historical(),beforeRefund);
  assert.equal(await scalar('select count(*)::int v from supabase_migrations.schema_migrations'),1);
 });
 await check('refund migration and exact history entry commit together without changing historical rows',async()=>{
  await db.query('begin');await db.query(refundSql);
  await db.query("insert into supabase_migrations.schema_migrations values('20261208013610',$1,'checkout_administrative_refunds')",[[refundSql]]);
  await db.query('commit');assert.deepEqual(await historical(),beforeRefund);
  assert.equal(await scalar("select count(*)::int v from supabase_migrations.schema_migrations where version='20261208013610'"),1);
  for(const table of ['checkout_financial_movements','checkout_financial_resolutions']){
   assert.equal(await scalar('select relrowsecurity v from pg_class where oid=$1::regclass',['private.'+table]),true);
   for(const role of ['anon','authenticated','service_role'])assert.equal(await scalar("select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE') v",[role,'private.'+table]),false);
  }
 });
 const contract=await scalar('select order_id v from private.order_commercial limit 1'),requestId=randomUUID();
 const recordSql="select public.admin_record_checkout_financial_movement($1,1,$2,'received',50,'Synthetic evidence',$3,'2026-12-01T12:00:00Z',true) v";
 const args=[contract,requestId,{bank:'QA BANK',account:'QA ACCOUNT',date:'2026-12-01',transaction:randomUUID()}];
 await check('actual historical MFA/profile policies deny customers, AAL1 and anon for all financial entrypoints',async()=>{
  for(const [role,uid,aal] of [['authenticated',admin,'aal1'],['authenticated',other,'aal2'],['anon',null,'aal1']]){
   await auth(role,uid,aal);
   await assert.rejects(scalar(recordSql,args),e=>e.code==='42501');
   await assert.rejects(scalar('select public.admin_checkout_financial_attempt($1,$2) v',[contract,requestId]),e=>e.code==='42501');
   await assert.rejects(scalar('select public.admin_resolve_checkout_financial_attempt($1,$2,true) v',[contract,requestId]),e=>e.code==='42501');
  }
 });
 await check('authenticated admin AAL2 can record/reconcile with full installed RLS; old store API denied and historical order unchanged',async()=>{
  await auth('authenticated',admin,'aal2');const r=await scalar(recordSql,args);assert.equal(r.financial.received,50);assert.equal(r.financial.assigned_price,50);
  assert.equal((await scalar('select public.admin_checkout_financial_attempt($1,$2) v',[contract,requestId])).status,'recorded');
  await assert.rejects(scalar("select public.admin_checkout_order_action($1,2,'credit_products','{\"amount\":50}') v",[contract]),e=>e.code==='0A000');
  await auth('anon');const publicReceipt=await scalar('select public.get_checkout_receipt($1,$2) v',[contract,'b'.repeat(64)]);assert.equal(publicReceipt.financial.received,50);assert.equal('reason' in publicReceipt.financial.movements[0],false);
  await auth('owner');assert.equal(await scalar('select count(*)::int v from private.order_commercial where order_id=$1',[old.order_id]),0);
  assert.equal(await scalar('select payment v from public.orders where id=$1',[old.order_id]),'Efectivo');
 });
 fs.writeFileSync(path.join(run,'result.json'),JSON.stringify(report,null,2));console.log('REFUND UPGRADE PASS '+report.checks.length+' checks '+run);
}finally{if(db)await db.end();if(started)exe('pg_ctl',['-D',dataDir,'-m','fast','-w','stop']);}
`;
fs.writeFileSync(runner,source.slice(0,source.indexOf(' // Diagnostic only:'))+extra);
try{execFileSync(process.execPath,[runner],{cwd:root,stdio:'inherit',windowsHide:true});}finally{fs.unlinkSync(runner);}
