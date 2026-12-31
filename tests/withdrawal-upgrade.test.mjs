import fs from 'node:fs';import {execFileSync} from 'node:child_process';
let source=fs.readFileSync('tests/checkout-refunds-upgrade.test.mjs','utf8').replace('outputs/refunds-upgrade-runner.mjs','outputs/withdrawal-upgrade-runner.mjs');
const addition=String.raw`
 await check('withdrawal migration rollback and history registration are atomic on existing refunds schema',async()=>{
  const sql=read('supabase/migrations/20261212180728_public_withdrawal.sql');const prior=await historical();
  await db.query('begin');await db.query(sql);await assert.rejects(db.query("insert into supabase_migrations.schema_migrations values('QA-existing','{}','conflict')"),e=>e.code==='23505');await db.query('rollback');
  assert.equal(await scalar("select to_regclass('private.withdrawal_requests') v"),null);assert.deepEqual(await historical(),prior);
  await db.query('begin');await db.query(sql);await db.query("insert into supabase_migrations.schema_migrations values('20261212180728',$1,'public_withdrawal')",[[sql]]);await db.query('commit');assert.deepEqual(await historical(),prior);
 });
 await check('withdrawal admin RPCs use real historical MFA policies, denying AAL1/customer/anon',async()=>{
  for(const [role,uid,aal] of [['authenticated',admin,'aal1'],['authenticated',other,'aal2'],['anon',null,'aal1']]){
   await auth(role,uid,aal);await assert.rejects(scalar('select public.admin_withdrawals() v'),e=>e.code==='42501');
  }
  await auth('authenticated',admin,'aal2');assert.deepEqual((await scalar('select public.admin_withdrawals() v')).items,[]);await auth('owner');
 });
`;
source=source.replace(" const contract=await scalar",addition+" const contract=await scalar");const runner='outputs/withdrawal-upgrade-driver.mjs';fs.writeFileSync(runner,source);try{execFileSync(process.execPath,[runner],{stdio:'inherit',windowsHide:true});}finally{fs.unlinkSync(runner);}
