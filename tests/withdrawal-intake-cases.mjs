// Run inside the PostgreSQL 17 fixture. No remote endpoints or mail transport.
export async function testExternalIntake({db,test,assert,auth,receive,verify,detail,action,scalar,connect,randomUUID,admin}) {
 const original=new Date(Date.now()-36*3600000).toISOString();
 const defaults={p_operation:randomUUID(),p_received_at:original,p_channel:'email',p_source_ref:'mail-synthetic-001',
  p_email:'external-fixture@example.invalid',p_order_hint:'',p_evidence:'Received message with original metadata',
  p_reason:'Record original receipt',p_existing_code:'',p_independent:false,p_version:null,p_channel_detail:''};
 const intake=(changes={},c=db)=>scalar(c,'select public.admin_withdrawal_intake($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) v',
   Object.values({...defaults,...changes}));
 const attempt=(op,voidIt=false,c=db)=>scalar(c,'select public.admin_withdrawal_intake_attempt($1,$2) v',[op,voidIt]);
 const countMail=id=>scalar(db,'select count(*)::integer v from private.withdrawal_mail where request_id=$1',[id]);
 let external;
 await test('external intake: permissions, contact, evidence, original timestamp and channel validation',async()=>{
  for(const [role,aal,isAdmin] of [['anon','aal1',false],['authenticated','aal1',true],['authenticated','aal2',false]]) {
   await auth(db,role,aal,isAdmin);await assert.rejects(intake(),e=>e.code==='42501');
   await assert.rejects(attempt(defaults.p_operation,true),e=>e.code==='42501');
  }
  await auth(db);
  for(const changes of [{p_channel:'unapproved'},{p_channel:'other_authorized',p_channel_detail:''},{p_received_at:'infinity'},
   {p_received_at:new Date(Date.now()+86400000).toISOString()},{p_email:'invalid'},{p_reason:''},{p_evidence:''},{p_source_ref:''}])
   await assert.rejects(intake(changes),e=>e.code==='22023');
  await auth(db,'authenticated','aal2');external=await intake();await auth(db);
  assert.equal(external.request.origin_channel,'email');assert.equal(external.request.recorded_by,admin);
  assert.equal(Date.parse(external.request.received_at),Date.parse(original));
  assert.ok(Date.parse(external.request.recorded_at)>Date.parse(original));assert.ok(external.request.code);
  assert.ok(external.history.some(e=>e.actor===admin&&e.details.evidence===defaults.p_evidence&&e.details.reason===defaults.p_reason));
  assert.equal(external.request.verified_at,null);assert.equal(await countMail(external.request.id),2);
 });
 await test('lost receipt, second operator UUID and voided intake all preserve single external record',async()=>{
  assert.equal((await intake()).request.id,external.request.id);assert.equal((await attempt(defaults.p_operation)).request_id,external.request.id);
  await assert.rejects(intake({p_evidence:'Changed after uncertain response'}),/operation_conflict/);
  await assert.rejects(intake({p_operation:randomUUID(),p_independent:true}),/external_reference_already_recorded/);
  const delayed=randomUUID();assert.equal((await attempt(delayed)).status,'unknown');assert.equal((await attempt(delayed,true)).status,'voided');
  await assert.rejects(intake({p_operation:delayed}),/operation_voided/);assert.equal(await countMail(external.request.id),2);
 });
 await test('two simultaneous external intake operations require independent-case confirmation',async()=>{
  const [a,b]=await Promise.all([connect(),connect()]);await auth(a);await auth(b);const email='race-single@example.invalid';
  const first={p_operation:randomUUID(),p_email:email,p_source_ref:'first external message'};
  const other={p_operation:randomUUID(),p_email:email,p_source_ref:'second external message'};
  await a.query('begin');await intake(first,a);let finished=false;const loser=intake(other,b).then(()=>null,e=>e.message).finally(()=>{finished=true;});
  await new Promise(r=>setTimeout(r,80));assert.equal(finished,false);await a.query('commit');
  assert.match(await loser,/duplicate_review_required/);
  const independent=await intake({...other,p_independent:true,p_channel:'other_authorized',p_channel_detail:'authorized customer desk'});
  assert.equal(independent.request.origin_channel,'other_authorized');
 });
 await test('different contact addresses cannot bypass a concurrent review of the same normalized order hint',async()=>{
  const [a,b]=await Promise.all([connect(),connect()]);
  await auth(a);await auth(b);
  const first={p_operation:randomUUID(),p_email:'hint-first@example.invalid',p_source_ref:'hint-first',p_order_hint:' case-42 '};
  const other={p_operation:randomUUID(),p_email:'hint-second@example.invalid',p_source_ref:'hint-second',p_order_hint:'CASE-42'};
  await a.query('begin');
  let contender,finished=false,wasWaiting;
  try {
   await intake(first,a);
   contender=intake(other,b).then(()=>null,e=>e.message).finally(()=>{finished=true;});
   await new Promise(resolve=>setTimeout(resolve,80));
   wasWaiting=!finished;
   await a.query('commit');
  } catch(error){await a.query('rollback');throw error;}
  assert.match(await contender,/duplicate_review_required/);
  assert.ok(wasWaiting);
 });
 await test('external evidence attaches to web case without changing web time, identity, or queuing a second receipt',async()=>{
  const web=randomUUID(),email='also-web@example.invalid';const webReceipt=await receive(db,web,email);
  const args={p_operation:randomUUID(),p_email:email,p_source_ref:'original-mail-for-web',p_existing_code:webReceipt.code,p_version:1};
  await assert.rejects(intake({...args,p_existing_code:'',p_version:null}),/duplicate_review_required/);
  await assert.rejects(intake({...args,p_email:'unrelated@example.invalid'}),/case_or_contact_mismatch/);
  await assert.rejects(intake({...args,p_version:0}),e=>e.code==='40001');
  const after=await intake(args);assert.equal(after.request.received_at,webReceipt.received_at);
  assert.equal(after.request.origin_channel,'web');assert.equal(after.request.version,2);assert.equal(await countMail(web),2);
  const effective=await scalar(db,'select private.withdrawal_first_received(r) v from private.withdrawal_requests r where id=$1',[web]);
  assert.equal(effective.getTime(),Date.parse(original));
  await assert.rejects(db.query("update private.withdrawal_requests set received_at=clock_timestamp() where id=$1",[web]),e=>e.code==='42501');
 });
 await test('web following external intake can relate two verified cases without sharing credentials, obligations or codes',async()=>{
  const web=randomUUID();await receive(db,web,defaults.p_email);const data={reason:'Both contacts refer to same item',canonical_code:external.request.code,evidence:'Matching authenticated replies confirmed the same transaction'};
  await assert.rejects(action(db,web,1,randomUUID(),'relate_duplicate',data),/duplicate_evidence/);
  await verify(db,web);await action(db,external.request.id,1,randomUUID(),'verify_assisted',{reason:'Reply received',email_confirmed:true,evidence:'Verified reply from the original contact inbox'});
  const related=await action(db,web,2,randomUUID(),'relate_duplicate',data);
  assert.equal(related.request.canonical_request_id,external.request.id);assert.notEqual(related.request.code,external.request.code);
  await assert.rejects(action(db,external.request.id,2,randomUUID(),'relate_duplicate',{...data,canonical_code:related.request.code}),/duplicate_evidence/);
  const separated=await action(db,web,3,randomUUID(),'unlink_duplicate',data);assert.equal(separated.request.canonical_request_id,null);
  assert.ok(separated.history.some(e=>e.action==='relate_duplicate'));
 });
 await test('auditable correction unlinks wrong movement before unlinking order and allows relinking without touching ledger',async()=>{
  const email='order-correction@example.invalid',web=randomUUID(),second=randomUUID();await receive(db,web,email);await receive(db,second,email);await verify(db,web);await verify(db,second);
  const first=randomUUID(),right=randomUUID(),movement=randomUUID();
  await db.query("insert into public.orders values ($1,$3,'Entregado',1000,1),($2,$3,'Entregado',1000,1)",[first,right,email]);
  await db.query('insert into private.checkout_financial_movements values ($1,$2,500)',[movement,first]);
  const contents=()=>scalar(db,'select to_jsonb(m) v from private.checkout_financial_movements m where id=$1',[movement]);
  const before=await contents(),orig={reason:'Synthetic initial association',order_id:first},item={reason:'Synthetic movement association',movement_id:movement};
  await action(db,web,2,undefined,'link_order',orig);await action(db,web,3,undefined,'link_movement',item);
  await assert.rejects(action(db,web,4,undefined,'unlink_order',orig),/unlink_movements_first/);
  await assert.rejects(action(db,web,4,undefined,'unlink_movement',{...item,movement_id:randomUUID()}),/wrong_current_link/);
  const op=randomUUID();const unlinked=await action(db,web,4,op,'unlink_movement',item);assert.deepEqual(unlinked.financial_links,[]);
  assert.equal((await action(db,web,4,op,'unlink_movement',item)).request.version,5);
  await action(db,web,5,undefined,'unlink_order',orig);const corrected=await action(db,web,6,undefined,'link_order',{...orig,order_id:right});
  assert.equal(corrected.request.order_id,right);assert.ok(corrected.history.some(e=>e.action==='unlink_order'&&e.details.order_id===first));
  await action(db,second,2,undefined,'link_order',orig);const newLink=await action(db,second,3,undefined,'link_movement',item);
  assert.deepEqual(newLink.financial_links,[movement]);assert.deepEqual(await contents(),before);
  assert.equal(await scalar(db,'select count(*)::int v from private.withdrawal_financial_links where movement_id=$1',[movement]),3);
 });
}
