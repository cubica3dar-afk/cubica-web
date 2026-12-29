// Real PostgreSQL roles, transactions and locks; all communications and data are synthetic.
export async function testWithdrawalEvidence({db,test,assert,auth,lookup,verify,detail,action,scalar,connect,randomUUID,agedRequest,manage,setProvider,providerUpdate,mailFor}) {
  const at = hoursAgo => new Date(Date.now()-hoursAgo*3600000).toISOString();
  const proof = {evidence:'Synthetic operator evidence for local QA'};
  const sameTime = (actual,expected) => assert.equal(Date.parse(actual),Date.parse(expected));
  const record = async (id,kind,data) => {
    const operation=randomUUID(), version=(await detail(id)).request.version;
    const result=await action(db,id,version,operation,kind,{reason:'Synthetic evidence registration',...data});
    const row=result.history.find(item=>item.operation_id===operation);
    assert.ok(row);
    return row;
  };
  const attentionIncludes = async id => {
    const {request}=await detail(id);
    const page=await scalar(db,'select public.admin_withdrawals($1,$2,0) v',[request.code,'attention']);
    return page.items.some(item=>item.id===id);
  };
  async function closedCase(){
    const id=await agedRequest(72);
    await verify(db,id);
    await manage(id,'manual_communication',{...proof,purpose:'receipt',effective_at:at(69)});
    await manage(id,'resolve',{public_text:'Synthetic resolution communicated to the applicant'});
    await manage(id,'manual_communication',{...proof,purpose:'resolution'});
    await manage(id,'close');
    return id;
  }

  await test('closed case retains independent refund and restitution commitments beyond 24h until both are fulfilled',async()=>{
    const id=await closedCase();
    const refund=await record(id,'record_measures',{evidence:'Documented synthetic refund commitment',material_required:true,effective_at:at(68)});
    const restitution=await record(id,'record_measures',{evidence:'Documented synthetic restitution commitment',material_required:true,effective_at:at(66)});
    await manage(id,'record_measures',{...proof,material_required:false,effective_at:at(65)});
    let {request,followup:f}=await detail(id);
    assert.equal(request.state,'closed');
    assert.equal(f.material_status,'pending');assert.equal(f.material_pending_count,2);
    assert.equal(f.overdue,false);assert.equal(f.deadline_missed,false);
    assert.equal(f.attention_needed,true);assert.equal(await attentionIncludes(id),true);
    const ledger=()=>scalar(db,'select jsonb_agg(to_jsonb(m) order by id) v from private.checkout_financial_movements m');
    const before=await ledger();
    await assert.rejects(manage(id,'record_fulfillment',proof));
    await manage(id,'record_fulfillment',{...proof,measure_id:refund.id,effective_at:at(3)});
    f=(await detail(id)).followup;
    assert.equal(f.material_status,'pending');assert.equal(f.material_pending_count,1);assert.equal(f.fulfilled_at,null);assert.ok(f.last_fulfillment_at);assert.equal(await attentionIncludes(id),true);
    await assert.rejects(manage(id,'record_fulfillment',{...proof,measure_id:refund.id}));
    await manage(id,'record_fulfillment',{...proof,measure_id:restitution.id,effective_at:at(2)});
    f=(await detail(id)).followup;
    assert.equal(f.material_status,'fulfilled');assert.equal(f.material_pending_count,0);assert.equal(f.deadline_missed,false);
    assert.equal(await attentionIncludes(id),false);assert.deepEqual(await ledger(),before);
  });

  await test('explicit no-material-action decision is distinguished from unassessed and fulfilled',async()=>{
    const id=await closedCase();
    assert.equal((await detail(id)).followup.material_status,'unassessed');
    await manage(id,'record_measures',{...proof,material_required:false,effective_at:at(66)});
    const f=(await detail(id)).followup;
    assert.equal(f.material_status,'not_required');assert.equal(f.material_pending_count,0);
    assert.equal(f.fulfilled_at,null);assert.equal(await attentionIncludes(id),false);
    await assert.rejects(manage(id,'record_fulfillment',proof));
  });

  await test('timely code communication and measures registered days later preserve true dates and immutable recording times',async()=>{
    const id=await agedRequest(96);
    const codeTime=at(94), measuresTime=at(91), fulfillmentTime=at(2);
    const code=await record(id,'manual_communication',{...proof,purpose:'receipt',effective_at:codeTime});
    const measures=await record(id,'record_measures',{...proof,material_required:true,effective_at:measuresTime});
    const fulfilled=await record(id,'record_fulfillment',{...proof,measure_id:measures.id,effective_at:fulfillmentTime});
    for(const [row,when] of [[code,codeTime],[measures,measuresTime],[fulfilled,fulfillmentTime]]){
      sameTime(row.effective_at,when);assert.ok(Date.parse(row.at)-Date.parse(when)>3600000);
      await assert.rejects(db.query('update private.withdrawal_history set at=effective_at where id=$1',[row.id]),e=>e.code==='42501');
    }
    const f=(await detail(id)).followup;
    sameTime(f.alternative_code_at,codeTime);sameTime(f.measures_at,measuresTime);sameTime(f.fulfilled_at,fulfillmentTime);
    assert.equal(f.deadline_missed,false);assert.equal(f.overdue,false);assert.equal(f.attention_needed,false);
  });

  await test('future, nonfinite and pre-receipt dates and fulfillment before commitment do not advance history',async()=>{
    const id=await agedRequest(72);
    const measure=await record(id,'record_measures',{...proof,material_required:true,effective_at:at(60)});
    const before=await detail(id);
    for(const [kind,data] of [
      ['manual_communication',{purpose:'receipt',effective_at:at(-24)}],
      ['record_measures',{material_required:false,effective_at:'infinity'}],
      ['record_measures',{material_required:true,effective_at:at(100)}],
      ['record_fulfillment',{measure_id:measure.id,effective_at:at(-24)}],
      ['record_fulfillment',{measure_id:measure.id,effective_at:at(65)}],
      ['correct_evidence',{evidence_id:measure.id,effective_at:at(-24)}]
    ]) await assert.rejects(manage(id,kind,{...proof,...data}));
    const after=await detail(id);
    assert.equal(after.request.version,before.request.version);assert.deepEqual(after.history,before.history);
  });

  await test('audited date correction updates deadline evidence and preserves private append-only originals',async()=>{
    const id=await agedRequest(96);
    const original=await record(id,'manual_communication',{...proof,purpose:'receipt',effective_at:at(24)});
    await manage(id,'record_measures',{...proof,material_required:false,effective_at:at(90)});
    assert.equal((await detail(id)).followup.deadline_missed,true);
    const correctedTime=at(80);
    const correction=await record(id,'correct_evidence',{
      evidence_id:original.id,evidence:'Synthetic corrected entry from original contact',effective_at:correctedTime
    });
    assert.equal(correction.corrects_evidence_id,original.id);sameTime(correction.effective_at,correctedTime);
    const current=await detail(id);
    assert.deepEqual(current.history.find(h=>h.id===original.id),original);
    sameTime(current.followup.alternative_code_at,correctedTime);assert.equal(current.followup.deadline_missed,false);
    await assert.rejects(db.query('delete from private.withdrawal_history where id=$1',[correction.id]),e=>e.code==='42501');
    assert.deepEqual(Object.keys(await lookup(db,id)).sort(),['code','received_at','state']);
  });

  await test('case and AAL2 controls reject unrelated evidence; concurrent operators serialize and an exact replay is idempotent',async()=>{
    const id=await agedRequest(72),other=await agedRequest(72);
    const m=await record(id,'record_measures',{...proof,material_required:true,effective_at:at(60)});
    await assert.rejects(manage(other,'correct_evidence',{...proof,evidence_id:m.id,effective_at:at(59)}));
    await assert.rejects(manage(other,'record_fulfillment',{...proof,measure_id:m.id,effective_at:at(2)}));
    const data={reason:'Synthetic completed transfer',...proof,measure_id:m.id,effective_at:at(2)};
    const version=(await detail(id)).request.version,op=randomUUID();
    for(const [role,aal,isAdmin] of [['anon','aal1',false],['authenticated','aal1',true],['authenticated','aal2',false]]){
      await auth(db,role,aal,isAdmin);await assert.rejects(action(db,id,version,op,'record_fulfillment',data),e=>e.code==='42501');
    }
    await auth(db);
    const a=await connect(),b=await connect();
    await auth(a,'authenticated');await auth(b,'authenticated');
    const bPid=await scalar(b,'select pg_backend_pid() v');
    let contender,blocked=false;
    await a.query('begin');
    try {
      await action(a,id,version,op,'record_fulfillment',data);
      contender=action(b,id,version,randomUUID(),'correct_evidence',{...proof,reason:'Racing operator',evidence_id:m.id,effective_at:at(59)})
        .then(()=>null,error=>error.code);
      for(let i=0;i<100&&!blocked;i++){
        blocked=await scalar(db,'select cardinality(pg_blocking_pids($1))>0 v',[bPid]);
        if(!blocked)await new Promise(resolve=>setTimeout(resolve,10));
      }
      await a.query('commit');
    } catch(error){await a.query('rollback');throw error;}
    assert.equal(await contender,'40001');assert.ok(blocked,'PostgreSQL observed lock wait on independent connection');
    const replay=await action(db,id,version,op,'record_fulfillment',data);
    assert.equal(replay.request.version,version+1);assert.equal(replay.history.filter(h=>h.action==='record_fulfillment').length,1);
    assert.equal(replay.followup.material_pending_count,0);
    await assert.rejects(action(db,id,version,op,'record_fulfillment',{...data,reason:'changed after ambiguous response'}));
  });
  await test('linked PR14 obligation and coordinated restitution remain visible after closure even if another measure needs nothing further',async()=>{
    const id=await closedCase();
    const order=randomUUID(),authorized=randomUUID();
    await db.query("insert into public.orders values($1,'followup@example.invalid','Entregado',1000,0)",[order]);
    await db.query("insert into private.order_commercial(order_id,products_total,products_credited) values($1,1000,1000)",[order]);
    await db.query("insert into private.checkout_financial_movements(id,order_id,amount,kind) values($1,$2,200,'authorized')",[authorized,order]);
    await manage(id,'link_order',{order_id:order});
    await manage(id,'link_movement',{movement_id:authorized});
    const physical=await record(id,'return',{return_status:'coordinated',effective_at:at(65)});
    sameTime((await detail(id)).followup.measures_at,physical.effective_at);
    await manage(id,'record_measures',{...proof,material_required:false,effective_at:at(60)});
    let f=(await detail(id)).followup;
    assert.equal(f.refund_pending,true);assert.equal(f.return_pending,true);assert.equal(f.material_status,'pending');
    assert.equal(f.overdue,false);assert.equal(f.deadline_missed,false);assert.equal(await attentionIncludes(id),true);
    // Use synthetic ledger fixtures only; call the actual PR14 projection for the balance.
    const financialDue=async()=>Number(await scalar(db,"select private.checkout_financial_summary($1,false)->>'refund_due' v",[order]));
    assert.equal(await financialDue(),200);
    await db.query("insert into private.checkout_financial_movements(id,order_id,amount,kind) values($1,$2,80,'refunded')",[randomUUID(),order]);
    assert.equal(await financialDue(),120);assert.equal((await detail(id)).followup.refund_pending,true);
    const arrived=await record(id,'return',{return_status:'received_for_inspection',effective_at:at(50)});
    await assert.rejects(manage(id,'correct_evidence',{...proof,evidence_id:physical.id,effective_at:at(48)}));
    await manage(id,'correct_evidence',{...proof,evidence_id:arrived.id,effective_at:at(49)});
    f=(await detail(id)).followup;assert.equal(f.return_pending,false);assert.equal(f.refund_pending,true);
    assert.equal(await attentionIncludes(id),true);
    await db.query("insert into private.checkout_financial_movements(id,order_id,amount,kind) values($1,$2,120,'refunded')",[randomUUID(),order]);
    assert.equal(await financialDue(),0);assert.equal((await detail(id)).followup.refund_pending,false);
    assert.equal(await attentionIncludes(id),false);
    assert.equal(await scalar(db,'select stock v from public.orders where id=$1',[order]),0);
  });

  // Only the fixture seeds synthetic movements. Read the real PR14 projection after each change.
  async function storeOrder(status='Entregado',credited=1000) {
    const order=randomUUID();
    await db.query("insert into public.orders values($1,'followup@example.invalid',$2,1000,0)",[order,status]);
    await db.query("insert into private.order_commercial(order_id,products_total,products_credited) values($1,1000,$2)",[order,credited]);
    return order;
  }

  async function attachClosedCase(order) {
    const id=await closedCase();
    await manage(id,'record_measures',{...proof,material_required:false,effective_at:at(60)});
    await manage(id,'link_order',{order_id:order});
    return id;
  }

  async function movement(order,kind,amount,reverses=null) {
    const id=randomUUID();
    await db.query('insert into private.checkout_financial_movements(id,order_id,kind,amount,reverses) values($1,$2,$3,$4,$5)',
      [id,order,kind,amount,reverses]);
    return id;
  }

  async function checkBalance(id,due,casePending=false) {
    const {request,followup}=await detail(id);
    const balance=await scalar(db,"select private.checkout_financial_summary($1,false)->>'refund_due' v",[request.order_id]);
    assert.equal(Number(balance),due);
    assert.equal(request.state,'closed');
    assert.equal(await attentionIncludes(id),due>0,'attention must reflect the current order balance');
    assert.equal(followup.order_refund_pending,due>0);
    assert.equal(followup.refund_pending,casePending);
    assert.equal(followup.material_pending_count,casePending?1:0);
    assert.equal(followup.material_status,casePending?'pending':'not_required');
    assert.equal(followup.deadline_missed,false);
    assert.deepEqual(Object.keys(await lookup(db,id)).sort(),['code','received_at','state']);
  }

  await test('excess without authorization stays visible through partial and total refunds',async()=>{
    const order=await storeOrder();
    await movement(order,'received',200);
    const id=await attachClosedCase(order);
    await checkBalance(id,200);
    await movement(order,'refunded',80);
    await checkBalance(id,120);
    await movement(order,'refunded',120);
    await checkBalance(id,0);
  });

  await test('late transfer on a canceled order re-enters attention without changing a closed case',async()=>{
    const order=await storeOrder('Cancelado',0);
    const id=await attachClosedCase(order);
    const before=await detail(id);
    await checkBalance(id,0);
    await movement(order,'received',500);
    await checkBalance(id,500);
    await movement(order,'refunded',500);
    await checkBalance(id,0);
    const after=await detail(id);
    assert.deepEqual(after.history,before.history);
    assert.deepEqual(after.request,before.request);
    assert.equal(await scalar(db,'select stock v from public.orders where id=$1',[order]),0);
  });

  await test('compensated authorization cannot hide a new unlinked obligation or inherit its ownership',async()=>{
    const order=await storeOrder();
    const id=await attachClosedCase(order);
    const first=await movement(order,'authorized',200);
    await manage(id,'link_movement',{movement_id:first});
    await checkBalance(id,200,true);
    await movement(order,'compensation',200,first);
    await checkBalance(id,0);
    const second=await movement(order,'authorized',300);
    await checkBalance(id,300);
    await manage(id,'link_movement',{movement_id:second});
    await checkBalance(id,300,true);
    await movement(order,'refunded',100);
    await checkBalance(id,200,true);
    await movement(order,'refunded',200);
    await checkBalance(id,0);
  });

  await test('two cases share a global warning without assigning the same refund to both',async()=>{
    const order=await storeOrder();
    const first=await attachClosedCase(order), second=await attachClosedCase(order);
    const authorization=await movement(order,'authorized',150);
    await manage(first,'link_movement',{movement_id:authorization});
    await checkBalance(first,150,true);
    await checkBalance(second,150);
    const other=await movement(order,'authorized',100);
    await manage(second,'link_movement',{movement_id:other});
    await movement(order,'refunded',150);
    // PR14 has no allocation of the outgoing transfer to a specific authorization.
    await checkBalance(first,100);
    await checkBalance(second,100);
    await movement(order,'refunded',100);
    await checkBalance(first,0);
    await checkBalance(second,0);
  });

  await test('only an AAL2 administrator can read the order warning and unrelated cases stay clear',async()=>{
    const order=await storeOrder();
    await movement(order,'received',200);
    const id=await attachClosedCase(order),other=await attachClosedCase(await storeOrder());
    for(const [role,aal,isAdmin] of [['anon','aal1',false],['authenticated','aal1',true],['authenticated','aal2',false]]){
      await auth(db,role,aal,isAdmin);
      await assert.rejects(detail(id),e=>e.code==='42501');
      await assert.rejects(scalar(db,"select public.admin_withdrawals('','attention',0) v"),e=>e.code==='42501');
    }
    await auth(db,'authenticated','aal2',true);
    assert.equal((await detail(id)).followup.order_refund_pending,true);
    assert.equal(await attentionIncludes(other),false);
    await auth(db);
    const otherKey=await scalar(db,'select access_hash v from private.withdrawal_requests where id=$1',[other]);
    await auth(db,'service_role');
    assert.equal(await lookup(db,id,otherKey),null);
    assert.deepEqual(Object.keys(await lookup(db,id)).sort(),['code','received_at','state']);
    await auth(db);
  });

  await test('an order excess can remain after a linked authorization has been covered',async()=>{
    const order=await storeOrder(), id=await attachClosedCase(order);
    const authId=await movement(order,'authorized',200);
    await manage(id,'link_movement',{movement_id:authId});
    await movement(order,'received',50);
    await movement(order,'refunded',200);
    await checkBalance(id,50);
    await movement(order,'refunded',50);
    await checkBalance(id,0);
  });

  await test('successive corrections retain the current material classification and cannot contradict an existing fulfillment',async()=>{
    const id=await agedRequest(72);
    const measure=await record(id,'record_measures',{...proof,material_required:true,effective_at:at(60)});
    await manage(id,'correct_evidence',{...proof,evidence_id:measure.id,effective_at:at(59),material_required:false});
    await manage(id,'correct_evidence',{...proof,evidence_id:measure.id,effective_at:at(58)});
    let current=await detail(id);
    assert.equal(current.current_evidence.find(row=>row.id===measure.id).material_required,false);
    assert.equal(current.followup.material_pending_count,0);assert.equal(current.followup.material_status,'not_required');
    await manage(id,'correct_evidence',{...proof,evidence_id:measure.id,effective_at:at(57),material_required:true});
    await manage(id,'record_fulfillment',{...proof,measure_id:measure.id,effective_at:at(50)});
    current=await detail(id);
    for(const correction of [{effective_at:at(48)},{effective_at:at(58),material_required:false}]){
      await assert.rejects(manage(id,'correct_evidence',{...proof,evidence_id:measure.id,...correction}));
    }
    assert.deepEqual((await detail(id)).history,current.history);
  });

  await test('provider observations distinguish engagement, delivery, later complaint and lookup failure without inferring reading',async()=>{
    const id=await agedRequest(1), msg=await setProvider(id,'receipt');
    for (const event of ['opened','clicked']){
      await providerUpdate(msg,event);const row=await mailFor(id,'receipt');
      assert.equal(row.status,'accepted');assert.equal(row.tracking_issue,'delivery_not_observed');
      assert.equal(row.delivery_observed_at,null);assert.notEqual(row.provider_event,event);
    }
    await providerUpdate(msg,'delivered');
    const observation=(await mailFor(id,'receipt')).delivery_observed_at;
    assert.ok(observation);
    await providerUpdate(msg,'lookup_unavailable');
    let row=await mailFor(id,'receipt');
    assert.equal(row.status,'delivered');assert.equal(row.tracking_issue,'lookup_unavailable');
    assert.deepEqual(row.delivery_observed_at,observation);assert.equal((await detail(id)).followup.provider_attention,true);
    await providerUpdate(msg,'complained');await providerUpdate(msg,'delivered');
    row=await mailFor(id,'receipt');
    assert.equal(row.tracking_issue,null);assert.equal(row.status,'delivered');assert.equal(row.provider_event,'complained');
    assert.deepEqual(row.delivery_observed_at,observation);assert.equal((await detail(id)).followup.provider_attention,true);
  });

  await test('negative provider outcomes remain terminal under stale poll responses and preserve prior delivery evidence',async()=>{
    for(const event of ['failed','suppressed','canceled','bounced']){
      const id=await agedRequest(1),msg=await setProvider(id,'receipt');
      if(event==='bounced') await providerUpdate(msg,'delivered');
      const first=(await mailFor(id,'receipt')).delivery_observed_at;
      await providerUpdate(msg,event);await providerUpdate(msg,'delivered');
      const row=await mailFor(id,'receipt');
      assert.equal(row.status,event);assert.deepEqual(row.delivery_observed_at,first);
      const f=(await detail(id)).followup;
      assert.equal(f.failed_code,true);assert.equal(f.delivery_failure,true);assert.equal(f.attention_needed,true);
    }
  });
}
