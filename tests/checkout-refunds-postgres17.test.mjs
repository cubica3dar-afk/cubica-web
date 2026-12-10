// Extends the reviewed disposable PostgreSQL harness; never accepts remote URLs.
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {execFileSync} from 'node:child_process';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const extra=String.raw`
 await db.query("create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('aal',current_setting('qa.aal',true))$$");
 await auth(db,adminId,true);
 const migration=read('supabase/migrations/20261208013610_checkout_administrative_refunds.sql');
 const beforeRows=await scalar(db,'select jsonb_agg(to_jsonb(c) order by order_id) v from private.order_commercial c');
 const beforeDefinition=await scalar(db,"select pg_get_functiondef('public.get_checkout_receipt(uuid,text)'::regprocedure) v");
 await test('refund migration and rollback preserve existing contracts and data',async()=>{await db.query('begin');await db.query(migration);assert.deepEqual(await scalar(db,'select jsonb_agg(to_jsonb(c) order by order_id) v from private.order_commercial c'),beforeRows);await db.query('rollback');assert.equal(await scalar(db,"select pg_get_functiondef('public.get_checkout_receipt(uuid,text)'::regprocedure) v"),beforeDefinition);await db.query('begin');await db.query(migration);await db.query('commit');});
 const freshRefund=async(status='Cancelado')=>{await auth(db);const p=request();p[7].quote_token=randomBytes(32).toString('hex');const r=await create(db,p);await auth(db,adminId,true);await db.query('alter table public.orders disable trigger financial_delivery_guard');try{await db.query('update public.orders set status=$2 where id=$1',[r.order_id,status]);}finally{await db.query('alter table public.orders enable trigger financial_delivery_guard');}return {...r,token:p[7].quote_token,requestId:p[0]};};
 const bankRef=(id=randomUUID(),bank='QA BANK',account='QA ACCOUNT')=>({bank,account,date:'2026-12-01',transaction:id});
 const legacyCredit=async(x,amount,uber=0)=>{await db.query('alter table private.order_commercial disable trigger financial_legacy_credits_guard');try{await db.query('update private.order_commercial set products_credited=$2,uber_credited=$3 where order_id=$1',[x.order_id,amount,uber]);}finally{await db.query('alter table private.order_commercial enable trigger financial_legacy_credits_guard');}}; // Synthetic historical fixture only.
 const params=async(r,kind,amount,over={})=>({p_order_id:r.order_id,p_expected_version:(await receipt(db,r.order_id,r.token)).commercial.version,p_request_id:randomUUID(),p_kind:kind,p_amount:amount,p_reason:'Synthetic evidence only',p_bank_reference:['received','refunded'].includes(kind)?bankRef():null,p_occurred_at:'2026-12-01T12:00:00.000Z',p_confirmed:true,p_reverses:null,p_replaces:null,p_atomic:false,...over});
 const movement=(c,p)=>scalar(c,'select public.admin_record_checkout_financial_movement($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) v',Object.values(p));
 const runMovement=async(r,kind,amount,over={})=>movement(db,await params(r,kind,amount,over));
 const r=await freshRefund();
 await test('unpaid cancellation cannot refund; reported transfer is not money',async()=>{assert.equal((await receipt(db,r.order_id)).financial.refund_due,0);await assert.rejects(runMovement(r,'refunded',1),/supera/);});
 await test('late partial and excess receipts on cancelled order preserve status/stock and original bank snapshot',async()=>{const stock=await scalar(db,"select stock v from public.products where id='cheap'");const snapshot=(await receipt(db,r.order_id)).options;await runMovement(r,'received',400);let rec=await runMovement(r,'received',800);assert.equal(rec.financial.received,1200);assert.equal(rec.financial.overpayment,200);assert.equal(rec.financial.refund_due,1200);assert.equal(rec.commercial.products_credited,0);assert.equal(rec.financial.commercial_due,0);assert.equal(rec.order_status,'Cancelado');assert.deepEqual(rec.options,snapshot);assert.equal(await scalar(db,"select stock v from public.products where id='cheap'"),stock);});
 await test('partial refunds and full settlement preserve gross receipts',async()=>{await runMovement(r,'refunded',200);const rec=await runMovement(r,'refunded',1000);assert.equal(rec.financial.refunded,1200);assert.equal(rec.financial.received,1200);assert.equal(rec.financial.retained,0);assert.equal(rec.financial.refund_due,0);await assert.rejects(runMovement(r,'refunded',0.01),/supera/);});
 await test('invalid amounts, dates, confirmation and reason fail atomically',async()=>{const count=await scalar(db,'select count(*)::int v from private.checkout_financial_movements');for(const patch of [{p_amount:0},{p_amount:-1},{p_amount:1.001},{p_amount:'NaN'},{p_amount:'Infinity'},{p_confirmed:false},{p_reason:' '},{p_occurred_at:'infinity'},{p_occurred_at:'2999-01-01'},{p_bank_reference:''}])await assert.rejects(runMovement(r,'received',1,patch));assert.equal(await scalar(db,'select count(*)::int v from private.checkout_financial_movements'),count);});
 await test('delivered overpayment plus justified product refund are additive, never beyond received funds',async()=>{const x=await freshRefund('Entregado');await runMovement(x,'received',1200);const approved=await runMovement(x,'authorized',100);assert.equal(approved.financial.refund_due,300);await runMovement(x,'refunded',300);await assert.rejects(runMovement(x,'authorized',1001),/superan/);});
 await test('audit failure rolls back receipt credit, ledger and version atomically',async()=>{const x=await freshRefund();const before=await receipt(db,x.order_id);await db.query("create function private.qa_financial_audit_failure() returns trigger language plpgsql as $$begin if new.action like 'financial_%' then raise exception 'QA_AUDIT_FAILURE';end if;return new;end$$;create trigger qa_financial_fail before insert on private.checkout_audit for each row execute function private.qa_financial_audit_failure()");try{await assert.rejects(runMovement(x,'received',100),/QA_AUDIT_FAILURE/);assert.deepEqual(await receipt(db,x.order_id),before);}finally{await db.query('drop trigger qa_financial_fail on private.checkout_audit;drop function private.qa_financial_audit_failure()');}});
 const delivered=await freshRefund('Entregado');
 await test('delivered order requires justified decision and retains delivery history',async()=>{await runMovement(delivered,'received',1000);await assert.rejects(runMovement(delivered,'refunded',100),/supera/);await runMovement(delivered,'authorized',250);const rec=await runMovement(delivered,'refunded',100);assert.equal(rec.financial.refund_due,150);assert.equal(rec.order_status,'Entregado');});
 await test('lost response replay ignores stale version only for exact identical payload',async()=>{const p=await params(delivered,'refunded',50);const a=await movement(db,p);const b=await movement(db,p);assert.equal(a.financial.refunded,b.financial.refunded);await assert.rejects(movement(db,{...p,p_amount:51}),e=>e.code==='22023');await assert.rejects(movement(db,{...p,p_request_id:randomUUID()}),e=>e.code==='40001');const ref=await params(delivered,'refunded',50,{p_bank_reference:p.p_bank_reference});await assert.rejects(movement(db,ref),e=>e.code==='23505');});
 await test('compensations append history and cannot exceed funds or reverse twice',async()=>{const rec=await receipt(db,delivered.order_id);const original=rec.financial.movements.find(m=>m.kind==='refunded');const corrected=await runMovement(delivered,'compensation',original.amount,{p_reverses:original.id});assert.equal(corrected.financial.refunded,50);assert.ok(corrected.financial.movements.some(m=>m.id===original.id));await assert.rejects(runMovement(delivered,'compensation',original.amount,{p_reverses:original.id}),/Compensación/);const received=rec.financial.movements.find(m=>m.kind==='received');await assert.rejects(runMovement(delivered,'compensation',received.amount,{p_reverses:received.id}),/Compensación/);});
 await test('AAL1/customer/anonymous cannot mutate or read private ledger',async()=>{const p=await params(delivered,'refunded',1);for(const [uid,admin,aal] of [[adminId,true,'aal1'],[user,false,'aal2'],['',false,'aal1']]){await auth(db,uid,admin,aal);await assert.rejects(movement(db,p),e=>e.code==='42501');}await auth(db,adminId,true);await db.query('set role authenticated');await assert.rejects(db.query('select * from private.checkout_financial_movements'),e=>e.code==='42501');await db.query('reset role');await assert.rejects(db.query('delete from private.checkout_financial_movements where order_id=$1',[delivered.order_id]),e=>e.code==='42501');await assert.rejects(db.query("update private.checkout_financial_movements set reason='changed' where order_id=$1",[delivered.order_id]),e=>e.code==='42501');});
 await test('customer receipt and reconciliation hide banking references, actors, reasons and cancelled pickup location',async()=>{await db.query("update private.order_commercial set release_pickup=true,pickup_private='SYNTHETIC PRIVATE QA LOCATION' where order_id=$1",[r.order_id]);await auth(db);const rec=await receipt(db,r.order_id,r.token);assert.equal(rec.pickup_instructions,null);assert.ok(rec.financial.movements.every(m=>!('bank_reference'in m)&&!('actor'in m)&&!('reason'in m)));const recovered=await scalar(db,'select public.reconcile_checkout($1,$2) v',[r.requestId,r.token]);assert.equal(recovered.pickup_instructions,null);await assert.rejects(receipt(db,r.order_id,'0'.repeat(64)),e=>e.code==='42501');await auth(db,adminId,true);assert.ok((await receipt(db,r.order_id)).pickup_instructions);});
 await test('two independent refunds block; stale loser cannot duplicate refund or audit',async()=>{const a=await connect(),b=await connect();await auth(a,adminId,true);await auth(b,adminId,true);const pa=await params(delivered,'refunded',50),pb={...pa,p_request_id:randomUUID(),p_bank_reference:bankRef()};await a.query('begin');await movement(a,pa);const pidA=await scalar(a,'select pg_backend_pid() v'),pidB=await scalar(b,'select pg_backend_pid() v');const waiting=movement(b,pb).then(()=>({ok:true}),e=>({code:e.code}));await observe(pidA,pidB);await a.query('commit');assert.equal((await waiting).code,'40001');});
 await test('concurrent identical retry returns one recorded movement',async()=>{const a=await connect(),b=await connect();await auth(a,adminId,true);await auth(b,adminId,true);const p=await params(delivered,'refunded',50);await a.query('begin');await movement(a,p);const pa=await scalar(a,'select pg_backend_pid() v'),pb=await scalar(b,'select pg_backend_pid() v');const waiting=movement(b,p);await observe(pa,pb);await a.query('commit');await waiting;assert.equal(await scalar(db,'select count(*)::int v from private.checkout_financial_movements where id=$1',[p.p_request_id]),1);});
 await test('review: legacy credit and new receipt count allocated money exactly once',async()=>{const x=await freshRefund('Confirmado');await legacyCredit(x,500);const z=await runMovement(x,'received',700);assert.equal(z.financial.received,1200);assert.equal(z.commercial.products_credited,1000);assert.equal(z.financial.overpayment,200);});
 await test('compensation reallocates remaining funds: historical 500 + 500 + 200 - 500 = 700 assigned, 300 due',async()=>{const x=await freshRefund('Confirmado');await legacyCredit(x,500);const first=await runMovement(x,'received',500);const id=first.financial.movements.find(m=>m.kind==='received').id;await runMovement(x,'received',200);const z=await runMovement(x,'compensation',500,{p_reverses:id});assert.equal(z.financial.received,700);assert.equal(z.commercial.products_credited,700);assert.equal(z.financial.assigned_price,700);assert.equal(z.financial.commercial_due,300);assert.equal(z.financial.refund_due,0);assert.equal(await scalar(db,'select products_credited v from private.order_commercial where order_id=$1',[x.order_id]),'500.00');});
 await test('review: reference uniqueness crosses orders and normalizes case/outer spaces',async()=>{const a=await freshRefund(),b=await freshRefund();const reference='QA REVIEW '+randomUUID();await runMovement(a,'received',10,{p_bank_reference:bankRef(reference)});await assert.rejects(runMovement(b,'received',10,{p_bank_reference:bankRef('  '+reference.toLowerCase()+'  ')}),e=>e.code==='23505');});
 await test('canonical reference rejects repeated interior whitespace across orders',async()=>{const a=await freshRefund(),b=await freshRefund();const reference='QA SPACE '+randomUUID();await runMovement(a,'received',10,{p_bank_reference:bankRef(reference)});await assert.rejects(runMovement(b,'received',10,{p_bank_reference:bankRef(reference.replace('QA SPACE','QA  SPACE'))}),e=>e.code==='23505');});

 await test('old credit API is blocked for store even before first ledger entry; budgets keep old credits',async()=>{
  const x=await freshRefund('Confirmado');const before=await receipt(db,x.order_id);
  for(const a of ['credit_products','credit_uber'])await assert.rejects(action(x.order_id,before.commercial.version,a,{amount:10}),e=>e.code==='0A000');
  assert.deepEqual(await receipt(db,x.order_id),before);
  await assert.rejects(db.query('update private.order_commercial set products_credited=10 where order_id=$1',[x.order_id]),e=>e.code==='0A000');
  await db.query("update public.orders set origin='budget' where id=$1",[x.order_id]);
  const z=await action(x.order_id,before.commercial.version,'credit_products',{amount:100});assert.equal(z.commercial.products_credited,100);assert.equal(z.financial,null);
  await assert.rejects(runMovement(x,'received',100),/presupuestos/);
 });
 await test('successive compensation reassigns remaining excess without rewriting historical credits',async()=>{
  const x=await freshRefund('Confirmado');await legacyCredit(x,500);
  const p=await params(x,'received',500);await movement(db,p);const q=await params(x,'received',200);await movement(db,q);
  await runMovement(x,'compensation',500,{p_reverses:p.p_request_id});
  let z=await runMovement(x,'received',400);assert.equal(z.financial.received,1100);assert.equal(z.financial.assigned_price,1000);assert.equal(z.financial.refund_due,100);
  z=await runMovement(x,'compensation',200,{p_reverses:q.p_request_id});assert.equal(z.financial.received,900);assert.equal(z.financial.assigned_price,900);assert.equal(z.financial.commercial_due,100);
  assert.equal(await scalar(db,'select products_credited v from private.order_commercial where order_id=$1',[x.order_id]),'500.00');
 });
 await test('interleaved receipts/refunds retain obligations without creating customer debt',async()=>{
  const x=await freshRefund('Entregado');await runMovement(x,'received',1200);await runMovement(x,'refunded',100);await runMovement(x,'received',100);
  let z=await runMovement(x,'authorized',200);assert.equal(z.financial.obligation,500);assert.equal(z.financial.refund_due,400);assert.equal(z.financial.assigned_price,800);assert.equal(z.financial.commercial_due,0);
  z=await runMovement(x,'refunded',400);assert.equal(z.financial.received,1300);assert.equal(z.financial.retained,800);assert.equal(z.financial.refund_due,0);assert.equal(z.financial.commercial_due,0);assert.equal(z.order_status,'Entregado');assert.equal(z.commercial.products_credited,1000);
  const decision=z.financial.movements.find(m=>m.kind==='authorized');
  await assert.rejects(runMovement(x,'compensation',200,{p_reverses:decision.id}),/incompatible/);
 });
 await test('partial paid cancellation owes all retained money; compensation of refund restores pending obligation, not bank transfer',async()=>{
  const x=await freshRefund('Confirmado');await runMovement(x,'received',400);
  await db.query("update public.orders set status='Cancelado' where id=$1",[x.order_id]);
  const p=await params(x,'refunded',150);await movement(db,p);
  let z=await runMovement(x,'compensation',150,{p_reverses:p.p_request_id});assert.equal(z.financial.refund_due,400);assert.equal(z.financial.commercial_due,0);assert.equal(z.financial.refunded,0);
  assert.equal(z.financial.movements.find(m=>m.id===p.p_request_id).effective,false);
 });
 await test('bank namespace permits same identifiers at different banks/accounts; punctuation remains significant',async()=>{
  const x=await freshRefund();const id=randomUUID();
  await runMovement(x,'received',10,{p_bank_reference:bankRef(id,'Bank A')});
  await runMovement(x,'received',10,{p_bank_reference:bankRef(id,'Bank B')});
  await runMovement(x,'received',10,{p_bank_reference:bankRef(id,'Bank A','other account')});
  await runMovement(x,'received',10,{p_bank_reference:bankRef('AB-'+id)});
  await runMovement(x,'received',10,{p_bank_reference:bankRef('AB'+id)});
  await assert.rejects(runMovement(x,'received',10,{p_bank_reference:{...bankRef(),secret:'extra'}}));
  await assert.rejects(runMovement(x,'received',10,{p_bank_reference:{...bankRef(),date:'2026-02-30'}}));
 });
 await test('linked replacement reuses original canonical reference only after compensation, same order and kind',async()=>{
  const x=await freshRefund(),y=await freshRefund();const p=await params(x,'received',100);await movement(db,p);
  await assert.rejects(runMovement(x,'received',90,{p_replaces:p.p_request_id,p_bank_reference:p.p_bank_reference}),/Reemplazo/);
  await runMovement(x,'compensation',100,{p_reverses:p.p_request_id});
  await assert.rejects(runMovement(y,'received',90,{p_replaces:p.p_request_id,p_bank_reference:p.p_bank_reference}),/Reemplazo/);
  await assert.rejects(runMovement(x,'received',90,{p_replaces:p.p_request_id,p_bank_reference:bankRef()}),/Reemplazo/);
  const q=await params(x,'received',90,{p_replaces:p.p_request_id,p_bank_reference:p.p_bank_reference});await movement(db,q);
  await assert.rejects(runMovement(x,'received',90,{p_replaces:p.p_request_id,p_bank_reference:p.p_bank_reference}),/Reemplazo/);
  await runMovement(x,'compensation',90,{p_reverses:q.p_request_id});
  const z=await runMovement(x,'received',80,{p_replaces:q.p_request_id,p_bank_reference:q.p_bank_reference});
  assert.equal(z.financial.received,80);assert.equal(z.financial.movements.filter(m=>m.kind==='received').length,3);
  await assert.rejects(runMovement(y,'received',80,{p_bank_reference:p.p_bank_reference}),e=>e.code==='23505');
 });
 const attempt=(c,x,id)=>scalar(c,'select public.admin_checkout_financial_attempt($1,$2) v',[x.order_id,id]);
 const resolveAttempt=(c,x,id)=>scalar(c,'select public.admin_resolve_checkout_financial_attempt($1,$2,true) v',[x.order_id,id]);
 await test('absent read stays unknown; explicit resolution blocks a request which starts later',async()=>{
  const x=await freshRefund(),p=await params(x,'received',25);assert.equal((await attempt(db,x,p.p_request_id)).status,'unknown');
  assert.equal((await resolveAttempt(db,x,p.p_request_id)).status,'voided');await assert.rejects(movement(db,p),e=>e.code==='22023');
  assert.equal((await resolveAttempt(db,x,p.p_request_id)).status,'voided');assert.equal((await receipt(db,x.order_id)).financial.received,0);
 });
 await test('independent delayed write: unknown read cannot settle; resolver waits and recovers committed write',async()=>{
  const x=await freshRefund(),p=await params(x,'received',33),a=await connect(),b=await connect();
  await auth(a,adminId,true);await auth(b,adminId,true);await a.query('begin');await movement(a,p);
  assert.equal((await attempt(db,x,p.p_request_id)).status,'unknown');
  const pa=await scalar(a,'select pg_backend_pid() v'),pb=await scalar(b,'select pg_backend_pid() v');const waiting=resolveAttempt(b,x,p.p_request_id);await observe(pa,pb);
  await a.query('commit');assert.equal((await waiting).status,'recorded');assert.equal((await receipt(db,x.order_id)).financial.received,33);
 });
 await test('independent delayed write rollback: resolver establishes durable void then retry is rejected',async()=>{
  const x=await freshRefund(),p=await params(x,'received',22),a=await connect(),b=await connect();
  await auth(a,adminId,true);await auth(b,adminId,true);await a.query('begin');await movement(a,p);
  const pa=await scalar(a,'select pg_backend_pid() v'),pb=await scalar(b,'select pg_backend_pid() v');const waiting=resolveAttempt(b,x,p.p_request_id);await observe(pa,pb);
  await a.query('rollback');assert.equal((await waiting).status,'voided');await assert.rejects(movement(db,p),e=>e.code==='22023');
 });
 await test('resolver first blocks concurrent financial write and leaves no money/audit duplicates',async()=>{
  const x=await freshRefund(),p=await params(x,'received',12),a=await connect(),b=await connect();
  await auth(a,adminId,true);await auth(b,adminId,true);await a.query('begin');await resolveAttempt(a,x,p.p_request_id);
  const pa=await scalar(a,'select pg_backend_pid() v'),pb=await scalar(b,'select pg_backend_pid() v');const waiting=movement(b,p).then(()=>({}),e=>({code:e.code}));await observe(pa,pb);
  await a.query('commit');assert.equal((await waiting).code,'22023');
  assert.equal(await scalar(db,"select count(*)::int v from private.checkout_audit where order_id=$1 and action='financial_attempt_voided'",[x.order_id]),1);
 });
 await test('new read/resolution RPCs and helpers enforce AAL2 and table isolation',async()=>{
  const x=await freshRefund(),id=randomUUID();
  for(const [uid,admin,aal] of [[adminId,true,'aal1'],[user,false,'aal2'],['',false,'aal1']]){
   await auth(db,uid,admin,aal);await assert.rejects(attempt(db,x,id),e=>e.code==='42501');await assert.rejects(resolveAttempt(db,x,id),e=>e.code==='42501');
  }
  await auth(db,adminId,true);await db.query('set role authenticated');
  await assert.rejects(db.query('select * from private.checkout_financial_resolutions'),e=>e.code==='42501');
  await assert.rejects(db.query('select private.checkout_financial_summary($1,true)',[x.order_id]),e=>e.code==='42501');
  await db.query('reset role');
  const otherOrder=await freshRefund();await resolveAttempt(db,x,id);await assert.rejects(attempt(db,otherOrder,id),e=>e.code==='22023');
 });
 await test('read-only compatibility projection and delivery guard use same recomputed commercial due',async()=>{
  const x=await freshRefund('Preparado');await legacyCredit(x,500);await runMovement(x,'received',200);
  await assert.rejects(db.query("update public.orders set status='Entregado' where id=$1",[x.order_id]),/Saldo comercial/);
  await runMovement(x,'received',300);await db.query("update public.orders set status='Entregado' where id=$1",[x.order_id]);
  const z=await receipt(db,x.order_id);assert.equal(z.financial.commercial_due,0);assert.equal(z.commercial.products_credited,1000);
  assert.equal(await scalar(db,'select products_credited v from private.order_commercial where order_id=$1',[x.order_id]),'500.00');
 });
 await test('cancelled reconciliation sees compensated/replacement indicators without internal reference or motive',async()=>{
  const x=await freshRefund(),p=await params(x,'received',100);await movement(db,p);await runMovement(x,'compensation',100,{p_reverses:p.p_request_id});
  await auth(db);const z=await receipt(db,x.order_id,x.token);const m=z.financial.movements.find(m=>m.id===p.p_request_id);
  assert.equal(m.effective,false);for(const k of ['reason','actor','bank_reference','recorded_at','version'])assert.equal(k in m,false);await auth(db,adminId,true);
 });



 await test('historical Uber credit stays earmarked; current dispatch and customer notices use derived funds',async()=>{
  const x=await freshRefund('Preparado');await legacyCredit(x,500,100);
  await db.query("update private.order_commercial set uber_quote=200,uber_status='approved',quote_version=1,accepted_quote_version=1 where order_id=$1",[x.order_id]);
  let z=await receipt(db,x.order_id);assert.equal(z.financial.assigned_price,500);assert.equal(z.financial.assigned_delivery,100);assert.equal(z.financial.commercial_due,600);
  await assert.rejects(action(x.order_id,z.commercial.version,'dispatch_uber'),/Falta aprobación/);
  z=await runMovement(x,'received',500);assert.equal(z.financial.products_due,0);assert.equal(z.financial.delivery_due,100);
  await assert.rejects(action(x.order_id,z.commercial.version,'dispatch_uber'),/Falta aprobación/);
  z=await runMovement(x,'received',100);z=await action(x.order_id,z.commercial.version,'dispatch_uber');assert.equal(z.commercial.uber_status,'dispatched');
  await auth(db);await assert.rejects(scalar(db,"select public.checkout_customer_action($1,$2,'report_transfer',$3) v",[x.order_id,x.token,z.commercial.version]),/Acción no disponible/);
  await auth(db,adminId,true);
 });
 await test('canonical bank reference unique across concurrently written different orders',async()=>{
  const x=await freshRefund(),y=await freshRefund(),a=await connect(),b=await connect();await auth(a,adminId,true);await auth(b,adminId,true);
  const ref=bankRef('QA SPACE '+randomUUID()),p=await params(x,'received',10,{p_bank_reference:ref}),q=await params(y,'received',10,{p_bank_reference:{...ref,transaction:ref.transaction.replace('QA SPACE',' qa  space')+' '}});
  await a.query('begin');await movement(a,p);const pa=await scalar(a,'select pg_backend_pid() v'),pb=await scalar(b,'select pg_backend_pid() v');
  const waiting=movement(b,q).then(()=>({}),e=>({code:e.code}));await observe(pa,pb);await a.query('commit');assert.equal((await waiting).code,'23505');
 });
 await test('concurrent compensation can reverse an entry only once',async()=>{
  const x=await freshRefund(),first=await params(x,'received',80);await movement(db,first);
  const p=await params(x,'compensation',80,{p_reverses:first.p_request_id}),q={...p,p_request_id:randomUUID()},a=await connect(),b=await connect();await auth(a,adminId,true);await auth(b,adminId,true);
  await a.query('begin');await movement(a,p);const pa=await scalar(a,'select pg_backend_pid() v'),pb=await scalar(b,'select pg_backend_pid() v');
  const waiting=movement(b,q).then(()=>({}),e=>({code:e.code}));await observe(pa,pb);await a.query('commit');assert.equal((await waiting).code,'40001');assert.equal((await receipt(db,x.order_id)).financial.received,0);
 });



 await test('canonical reference normalizes Unicode composition and case independently of database locale',async()=>{
  const a=bankRef('operación-'+randomUUID(),'bánco ñ','cuénta');
  const b={...a,bank:'BÁNCO Ñ',account:'CUE\u0301NTA',transaction:a.transaction.toUpperCase()};
  assert.equal(await scalar(db,'select private.canonical_bank_reference($1)=private.canonical_bank_reference($2) v',[a,b]),true);
 });



 await test('reproduction: separate compensation of 1200 after real refund200 is rejected atomically',async()=>{
  const x=await freshRefund('Confirmado'),p=await params(x,'received',1200);await movement(db,p);await runMovement(x,'refunded',200);
  const before=await receipt(db,x.order_id);
  await assert.rejects(runMovement(x,'compensation',1200,{p_reverses:p.p_request_id}),/incompatible/);
  assert.deepEqual(await receipt(db,x.order_id),before);
 });



 const atomicFixture=async()=>{const x=await freshRefund('Confirmado'),p=await params(x,'received',1200);await movement(db,p);await runMovement(x,'refunded',200);return {x,p};};
 const correction=async(x,p,amount,over={})=>params(x,'received',amount,{p_bank_reference:p.p_bank_reference,p_replaces:p.p_request_id,p_atomic:true,...over});
 await test('atomic reception correction after real refund:1300 received,200 refunded,1100 retained,1000 allocated,0 due,100 owed',async()=>{
  const {x,p}=await atomicFixture(),q=await correction(x,p,1300),before=await receipt(db,x.order_id),z=await movement(db,q);
  for(const [k,v]of Object.entries({received:1300,refunded:200,retained:1100,assigned_price:1000,commercial_due:0,refund_due:100}))assert.equal(z.financial[k],v,k);
  assert.equal(z.commercial.version,before.commercial.version+1);assert.equal(z.order_status,before.order_status);
  assert.equal(z.financial.movements.length,before.financial.movements.length+2);
  assert.deepEqual(z.financial.movements.find(m=>m.id===q.p_request_id).bank_reference,privateRef(p.p_bank_reference));
  assert.equal(z.financial.movements.find(m=>m.kind==='refunded').effective,true);
 });
 function privateRef(r){return Object.fromEntries(Object.entries(r).map(([k,v])=>[k,v.toUpperCase()]));}
 await test('atomic correction preserves recognized obligations and rejects invalid final state with complete rollback',async()=>{
  const {x,p}=await atomicFixture();await runMovement(x,'authorized',100);const before=await receipt(db,x.order_id);
  await assert.rejects(movement(db,await correction(x,p,100)),/incompatible/);assert.deepEqual(await receipt(db,x.order_id),before);
  const z=await movement(db,await correction(x,p,1300));assert.equal(z.financial.authorized,100);assert.equal(z.financial.refund_due,200);assert.equal(z.financial.commercial_due,0);
 });
 await test('atomic correction lost response replays whole pair once; changed payload or mode cannot reuse UUID',async()=>{
  const {x,p}=await atomicFixture(),q=await correction(x,p,1300),a=await movement(db,q),b=await movement(db,q);assert.deepEqual(b,a);
  await assert.rejects(movement(db,{...q,p_amount:1400}),e=>e.code==='22023');await assert.rejects(movement(db,{...q,p_atomic:false}),e=>e.code==='22023');
  assert.equal((await attempt(db,x,q.p_request_id)).status,'recorded');assert.equal((await resolveAttempt(db,x,q.p_request_id)).status,'recorded');
 });
 await test('atomic correction cannot change original reference or cross orders; resolved identity cannot write',async()=>{
  const {x,p}=await atomicFixture(),q=await correction(x,p,1300),before=await receipt(db,x.order_id);
  await assert.rejects(movement(db,{...q,p_bank_reference:bankRef()}),/referencia original/);
  const other=await freshRefund();await assert.rejects(movement(db,{...q,p_order_id:other.order_id,p_expected_version:1}),/registro vigente/);
  await resolveAttempt(db,x,q.p_request_id);await assert.rejects(movement(db,q),e=>e.code==='22023');assert.deepEqual(await receipt(db,x.order_id),before);
 });
 await test('failure auditing second movement rolls back compensation/replacement/version and first audit',async()=>{
  const {x,p}=await atomicFixture(),before=await receipt(db,x.order_id),count=await scalar(db,'select count(*)::int v from private.checkout_audit');
  await db.query("create function private.qa_atomic_fail() returns trigger language plpgsql as $$begin if new.action='financial_received' then raise exception 'QA_ATOMIC_AUDIT';end if;return new;end$$;create trigger qa_atomic_failure before insert on private.checkout_audit for each row execute function private.qa_atomic_fail()");
  try{await assert.rejects(movement(db,await correction(x,p,1300)),/QA_ATOMIC_AUDIT/);assert.deepEqual(await receipt(db,x.order_id),before);assert.equal(await scalar(db,'select count(*)::int v from private.checkout_audit'),count);}
  finally{await db.query('drop trigger qa_atomic_failure on private.checkout_audit;drop function private.qa_atomic_fail()');}
 });
 await test('independent concurrent replacements serialize; stale competitor cannot compensate twice',async()=>{
  const {x,p}=await atomicFixture(),q=await correction(x,p,1300),a=await connect(),b=await connect();await auth(a,adminId,true);await auth(b,adminId,true);
  await a.query('begin');await movement(a,q);const pa=await scalar(a,'select pg_backend_pid() v'),pb=await scalar(b,'select pg_backend_pid() v');
  const waiting=movement(b,{...q,p_request_id:randomUUID(),p_amount:1400}).then(()=>({}),e=>({code:e.code}));await observe(pa,pb);await a.query('commit');assert.equal((await waiting).code,'40001');assert.equal((await receipt(db,x.order_id)).financial.received,1300);
 });
 await test('atomic correction denied to AAL1/customers/anonymous before any mutation',async()=>{
  const {x,p}=await atomicFixture(),q=await correction(x,p,1300);
  for(const [uid,admin,aal] of [[adminId,true,'aal1'],[user,false,'aal2'],['',false,'aal1']]){await auth(db,uid,admin,aal);await assert.rejects(movement(db,q),e=>e.code==='42501');}
  await auth(db,adminId,true);assert.equal((await receipt(db,x.order_id)).financial.received,1200);
 });



 await test('atomic refund correction validates final obligation and preserves actual order/stock',async()=>{
  const {x,p}=await atomicFixture(),r=await receipt(db,x.order_id),refund=r.financial.movements.find(m=>m.kind==='refunded'),stock=await scalar(db,"select stock v from public.products where id='cheap'");
  const q=await params(x,'refunded',100,{p_atomic:true,p_replaces:refund.id,p_bank_reference:refund.bank_reference});
  const z=await movement(db,q);assert.equal(z.financial.received,1200);assert.equal(z.financial.refunded,100);assert.equal(z.financial.refund_due,100);assert.equal(z.order_status,r.order_status);assert.equal(await scalar(db,"select stock v from public.products where id='cheap'"),stock);
 });
 await test('concurrent identical atomic retry waits and returns one pair and one version increment',async()=>{
  const {x,p}=await atomicFixture(),q=await correction(x,p,1300),a=await connect(),b=await connect();await auth(a,adminId,true);await auth(b,adminId,true);
  await a.query('begin');const first=await movement(a,q);const pa=await scalar(a,'select pg_backend_pid() v'),pb=await scalar(b,'select pg_backend_pid() v');
  const waiting=movement(b,q);await observe(pa,pb);await a.query('commit');const replay=await waiting;
  assert.deepEqual(replay,first);assert.equal(replay.financial.movements.length,4);assert.equal(replay.commercial.version,q.p_expected_version+1);
 });


`;
let source=fs.readFileSync(path.join(root,'tests/checkout-commercial-postgres17.test.mjs'),'utf8');
source=source.replace(" fs.writeFileSync(path.join(run,'result.json')",()=>extra+"\n fs.writeFileSync(path.join(run,'result.json')");
const generated=path.join(root,'outputs/refunds-postgres-runner.mjs');fs.writeFileSync(generated,source);
try{execFileSync(process.execPath,[generated],{cwd:root,stdio:'inherit',windowsHide:true});}finally{fs.unlinkSync(generated);}
