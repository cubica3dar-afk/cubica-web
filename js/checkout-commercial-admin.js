/* Explicit administrative actions; every mutation is version checked by PostgreSQL. */
(function(){
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const allowed=()=>session?.role==='admin'&&window.cubicaAdminMfaAccessAllowed?.()===true;
  const rpc=async(name,args={})=>{if(!allowed())throw Error('Sesión administrativa AAL2 requerida.');const {data,error}=await window.cubicaSupabase.rpc(name,args);if(error)throw error;return data;};
  const input=(name,label,v='',type='text')=>`<label>${esc(label)}<input name="${name}" type="${type}" value="${esc(v)}" maxlength="300" ${type==='number'?'min="0.01" step="0.01"':''}></label>`;
  const read=(f,k)=>f.querySelector(`[name="${k}"]`)?.value.trim()||'';
  const check=(f,k)=>f.querySelector(`[name="${k}"]`)?.checked===true;
  const button=(action,label)=>`<button type="button" class="btn secondary" data-action="${action}">${label}</button>`;
  let revision=0;
  async function settings(){
    let target=document.getElementById('delivery-admin-content');if(!target||!allowed())return;
    const generation=++revision;
    target.innerHTML='<section data-maintenance class="commercial-panel card"></section><div data-commercial-config></div>';
    maintenanceEditor(target.querySelector('[data-maintenance]'),generation);
    target=target.querySelector('[data-commercial-config]');
    try{const data=await rpc('admin_checkout_settings');if(generation!==revision||!allowed())return;
      const s=data.settings,b=s.bank||{};
      target.innerHTML=`<h2>Compras: transferencia y entregas</h2><p>Los transportistas permanecen deshabilitados para pedidos nuevos. Su configuración histórica se conserva.</p><form data-bank><h3>Datos bancarios</h3><p>Al aprobar, estos datos se mostrarán a clientes. Verificá su titularidad y exactitud antes de habilitar compras.</p><div class="commercial-grid">${input('cbu','CBU (22 dígitos)',b.cbu)}${input('holder','Titular',b.holder)}${input('bank','Banco',b.bank)}${input('alias','Alias (opcional)',b.alias)}${input('contact','Canal de contacto público',s.contact)}</div><label>Instrucciones de transferencia<textarea name="transfer_instructions" maxlength="1500">${esc(s.transfer_instructions)}</textarea></label><p>Los cambios se auditan y solo se aplican a pedidos nuevos. Los pedidos existentes conservan sus instrucciones originales.</p><label><input type="checkbox" name="approved" ${s.approved?'checked':''}> Datos bancarios revisados y aprobados para publicación</label><label><input type="checkbox" name="uber_enabled" ${s.uber_enabled?'checked':''}> Habilitar solicitudes Uber sujetas a revisión manual (solo después de la QA)</label><button type="submit" class="btn primary">Guardar configuración de compra</button><p role="status" data-status></p></form><h3>Puntos de retiro</h3><div data-points></div><button type="button" class="btn secondary" data-new>Crear punto deshabilitado</button><section data-history class="commercial-panel"><h3>Historial privado de configuración</h3><p>Solo administradores con MFA. Incluye datos bancarios e instrucciones privadas. Consulta sin edición ni eliminación.</p><div class="commercial-grid"><label>Configuración<select data-kind><option value="">Todas</option><option value="settings">Banco, contacto y entregas</option><option value="pickup_point">Puntos de retiro</option></select></label><label>Modificación<select data-history-action><option value="">Todas</option><option value="create">Creación</option><option value="update">Actualización</option></select></label></div><button type="button" class="btn secondary" data-load-history>Consultar historial</button><div data-history-rows></div><div class="commercial-actions"><button type="button" class="btn ghost" data-history-prev disabled>Anterior</button><button type="button" class="btn ghost" data-history-next disabled>Siguiente</button></div><p role="status" data-history-status></p></section>`;
      const form=target.querySelector('[data-bank]');
      form.onsubmit=event=>{event.preventDefault();if(!confirm('¿Guardar esta configuración? Los datos aprobados y las modalidades habilitadas serán visibles para compradores.'))return;mutate(form,()=>rpc('admin_save_checkout_settings',{p_expected_version:s.version,p_bank:Object.fromEntries(['cbu','holder','bank','alias'].map(k=>[k,read(form,k)])),p_contact:read(form,'contact'),p_transfer_instructions:read(form,'transfer_instructions'),p_approved:check(form,'approved'),p_uber_enabled:check(form,'uber_enabled')}),settings);};
      const points=target.querySelector('[data-points]');
      for(const p of data.points||[])pointEditor(points,p);
      target.querySelector('[data-new]').onclick=()=>pointEditor(points,{id:crypto.randomUUID(),version:0});
      historyEditor(target.querySelector('[data-history]'),generation);
    }catch(error){if(allowed()&&generation===revision)target.textContent=error.message||'No se pudo cargar la configuración. No se modificó nada.';}
  }

  function maintenanceEditor(host,generation){
    const owner=session?.supabaseUserId;let state=null,busy=false;
    const current=()=>allowed()&&generation===revision&&owner===session?.supabaseUserId;
    host.innerHTML='<h2>Disponibilidad comercial</h2><p data-state role="status">Consultando…</p><label>Motivo del cambio<textarea name="maintenance_reason" maxlength="500"></textarea></label><div class="commercial-actions"><button type="button" class="btn primary" data-close disabled>Cerrar compras</button><button type="button" class="btn secondary" data-open disabled>Abrir compras para todo el público</button><button type="button" class="btn ghost" data-read>Actualizar estado</button></div><p data-result role="status"></p><p data-last></p><p>Los cambios quedan auditados. Esta vista muestra el último cambio; no existe una consulta de historial completo habilitada para el panel.</p>';
    const status=host.querySelector('[data-state]'),result=host.querySelector('[data-result]');
    const paint=()=>{if(!current())return;status.textContent=state?('Compras '+(state.closed?'cerradas':'abiertas')+' · versión '+state.version):'Estado desconocido. Consultá antes de realizar cambios.';host.querySelector('[data-close]').disabled=busy||!state||state.closed;host.querySelector('[data-open]').disabled=busy||!state||!state.closed;host.querySelector('[data-read]').disabled=busy;host.querySelector('[data-last]').textContent=state?'Último motivo: '+(state.reason||'Sin motivo registrado')+' · Fecha: '+(state.changed_at||'No disponible'):'';};
    const load=async()=>{const data=await rpc('admin_checkout_maintenance_status');if(!current())return; if(typeof data?.closed!=='boolean'||!Number.isSafeInteger(Number(data.version))||Number(data.version)<1)throw Error('Estado inválido');state=data;};
    const refresh=async()=>{if(!current()||busy)return;busy=true;paint();try{await load();if(current())result.textContent='Estado actualizado.';}catch{state=null;if(current())result.textContent='No se pudo verificar el estado. No se envió ningún cambio.';}finally{busy=false;paint();}};
    const change=async closed=>{if(!current()||busy||!state)return;const reason=read(host,'maintenance_reason');if(reason.length<1||reason.length>500){result.textContent='Ingresá un motivo de entre 1 y 500 caracteres.';return;}if(!closed&&!confirm('Abrir compras habilita pedidos para TODO EL PÚBLICO, no solo tu cuenta de prueba. ¿Confirmás la reapertura?'))return;
      busy=true;const expected=Number(state.version);paint();result.textContent=closed?'Cerrando y esperando las operaciones admitidas…':'Solicitando apertura…';
      try{await rpc('admin_set_checkout_maintenance',{p_closed:closed,p_expected_version:expected,p_reason:reason,p_confirm_reopen:!closed});if(!current())return;await load();if(current())result.textContent='Operación respondida. Verificá el estado actual mostrado; otra sesión puede haberlo cambiado.';}
      catch{if(!current())return;state=null;try{await load();if(current())result.textContent='Respuesta no confirmada o conflicto. Estado releído; no se repitió la operación. Revisá antes de actuar.';}catch{if(current())result.textContent='No se pudo confirmar el resultado ni releer el estado. No supongas que las compras están cerradas. Actualizá el estado; no repitas a ciegas.';}}
      finally{busy=false;paint();}
    };
    host.querySelector('[data-close]').onclick=()=>change(true);host.querySelector('[data-open]').onclick=()=>change(false);host.querySelector('[data-read]').onclick=refresh;refresh();
  }
  function historyEditor(host,generation){
    let cursors=[null],page=0,next=null,loading=false;
    const rows=host.querySelector('[data-history-rows]'),status=host.querySelector('[data-history-status]');
    const prev=host.querySelector('[data-history-prev]'),forward=host.querySelector('[data-history-next]');
    const current=()=>allowed()&&revision===generation;
    const load=async(reset=false)=>{
      if(!current()||loading)return;
      if(reset){cursors=[null];page=0;}
      loading=true;status.textContent='Consultando historial privado…';
      for(const node of host.querySelectorAll('select,button'))node.disabled=true;
      try{
        const data=await rpc('admin_checkout_configuration_history',{p_kind:host.querySelector('[data-kind]').value||null,p_action:host.querySelector('[data-history-action]').value||null,p_before:cursors[page],p_limit:25});
        if(!current())return;
        rows.innerHTML=(data.items||[]).map(item=>`<article class="card"><h4>${esc(item.kind==='settings'?'Banco, contacto y entregas':'Punto de retiro')} · ${esc(item.action==='create'?'Creación':'Actualización')}</h4><p>Fecha: ${esc(new Date(item.created_at).toLocaleString('es-AR',{timeZone:'America/Argentina/Buenos_Aires'}))} (Buenos Aires)<br>Administrador: ${esc(item.actor)}<br>Registro: ${esc(item.entity_id)}<br>Versión: ${esc(item.previous_version)} → ${esc(item.new_version)}</p><details><summary>Valores anteriores y nuevos</summary><p>Anterior</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify(item.previous_values,null,2))}</pre><p>Nuevo</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify(item.new_values,null,2))}</pre></details></article>`).join('');
        next=data.has_more?data.next_before:null;status.textContent=`Página ${page+1}. ${(data.items||[]).length} modificaciones.`;
      }catch{if(current()){rows.textContent='';next=null;status.textContent='No se pudo consultar el historial. Volvé a consultar; no se modificó la configuración.';}}
      finally{loading=false;if(current()){for(const node of host.querySelectorAll('select,button'))node.disabled=false;prev.disabled=page===0;forward.disabled=next==null;}}
    };
    const reset=()=>load(true);
    host.querySelector('[data-load-history]').onclick=reset;
    // History navigation never rebuilds the editable settings forms.
    host.querySelector('[data-kind]').onchange=reset;host.querySelector('[data-history-action]').onchange=reset;
    prev.onclick=()=>{if(!loading&&page>0){page--;return load();}};
    forward.onclick=()=>{if(!loading&&next!=null){cursors[++page]=next;return load();}};
  }
  async function mutate(form,fn,refresh){
    if(form.dataset.busy==='true'||!allowed())return;form.dataset.busy='true';
    for(const b of form.querySelectorAll('button'))b.disabled=true;
    try{await fn();if(allowed())await refresh();}
    catch(error){const msg=form.querySelector('[data-status]');if(msg)msg.textContent=(error.code==='40001'?'La versión cambió.':error.message||'Respuesta no confirmada.')+' Recargá y verificá el estado antes de volver a guardar.';}
    finally{form.dataset.busy='false';for(const b of form.querySelectorAll('button'))b.disabled=false;}
  }
  function pointEditor(host,p){
    const form=document.createElement('form');form.className='commercial-panel card';
    form.innerHTML=`<h4>${esc(p.name||'Nuevo punto')}</h4>${input('name','Nombre público',p.name)}${['description','public_instructions','private_instructions'].map(k=>`<label>${{description:'Descripción pública',public_instructions:'Instrucciones públicas',private_instructions:'Ubicación / instrucciones privadas (solo se liberan expresamente al comprador)'}[k]}<textarea name="${k}" maxlength="${k==='description'?1000:1500}">${esc(p[k])}</textarea></label>`).join('')}<label><input type="checkbox" name="enabled" ${p.enabled?'checked':''}> Habilitado para retiro gratuito</label><button class="btn secondary" type="submit">Guardar punto</button><p role="status" data-status></p>`;
    host.appendChild(form);form.onsubmit=e=>{e.preventDefault();if(!confirm('¿Guardar el punto? Solo su información pública se mostrará si está habilitado.'))return;mutate(form,()=>rpc('admin_save_pickup_point',{p_id:p.id,p_expected_version:p.version,p_data:{...Object.fromEntries(['name','description','public_instructions','private_instructions'].map(k=>[k,read(form,k)])),enabled:check(form,'enabled')}}),settings);};
  }
  const delivery=window.cubicaDelivery,legacyOrder=delivery?.renderAdminOrder,legacyCustomer=delivery?.customerHtml;
  async function order(orderId,target){
    const owner=session?.supabaseUserId;if(!allowed()||!target)return;
    const stamp=crypto.randomUUID();target.dataset.commercialStamp=stamp;
    const current=()=>allowed()&&session?.supabaseUserId===owner&&target.isConnected!==false&&target.dataset.commercialStamp===stamp;
    try{const r=await rpc('get_checkout_receipt',{p_order_id:orderId,p_token:null});if(!current())return;
      if(!r){await legacyOrder?.(orderId,target);if(!current())return;const orderRecord=typeof orders!=='undefined'?orders.find(o=>o.id===orderId):null;if(orderRecord?.origin==='budget')budgetEditor(target,orderId,0);return;}
      const c=r.commercial,closed=r.order_status==='Cancelado',delivered=r.order_status==='Entregado',cfg=await rpc('admin_checkout_settings');if(!current())return;
      target.innerHTML=`<section class="commercial-panel">${window.cubicaCommercial.receiptHtml(r)}${r.admin_address?`<h4>Destino privado a verificar manualmente</h4><p>${Object.entries(r.admin_address).map(([k,v])=>`${esc(k)}: ${esc(v)}`).join('<br>')}</p>`:''}<p>Versión comercial: ${c.version}. Los pagos no modifican el estado de producción.</p><div data-controls>${closed?'<p>Pedido cancelado. Solo se admite la conciliación financiera documentada.</p>':`<div class="commercial-grid">${input('amount','Importe de esta operación ($)','','number')}${input('agreement','Acuerdo / evidencia de conformidad')}</div><div class="commercial-actions">${r.financial&&r.origin==='store'?'':button('credit_products','Acreditar transferencia de productos')}${c.pickup_id&&!delivered?button('release_pickup','Comunicar ubicación privada al comprador'):''}</div>${r.delivery_mode==='uber'&&!delivered?`<label><input type="checkbox" name="caba_verified"> Verifiqué manualmente que el destino está dentro de CABA</label><label><input type="checkbox" name="compatible"> Verifiqué que el producto cumple las condiciones vigentes del servicio</label><div class="commercial-actions">${button('approve_uber','Aprobar solicitud Uber')}${button('reject_uber','Rechazar solicitud Uber')}${button('quote_uber','Registrar cotización (pedido preparado)')}${button('record_uber_acceptance','Registrar conformidad del cliente')}${r.financial?'':button('credit_uber','Acreditar transferencia del traslado')}${button('dispatch_uber','Confirmar solicitud del traslado')}</div><label>Punto alternativo habilitado<select name="pickup_id"><option value="">Seleccionar</option>${(cfg.points||[]).filter(p=>p.enabled).map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>${button('switch_pickup','Coordinar retiro en este mismo pedido')}`:''}`}</div><p role="status" data-status></p><button type="button" class="btn ghost" data-reload>Volver a leer estado</button></section>`;
      const panel=target.firstElementChild;panel.querySelector('[data-reload]').onclick=()=>order(orderId,target);
      for(const b of panel.querySelectorAll('[data-action]'))b.onclick=()=>{
        if(!current())return;
        const action=b.dataset.action;
        if(!confirm(`${b.textContent}. ¿Confirmás esta operación?${action==='release_pickup'?' La ubicación privada quedará disponible para el titular del comprobante.':''}${action==='dispatch_uber'?' Registrá esta acción al solicitar el traslado manualmente; el sitio no contrata Uber.':''}`))return;
        mutate(panel,()=>rpc('admin_checkout_order_action',{p_order_id:orderId,p_expected_version:c.version,p_action:action,p_data:{amount:read(panel,'amount')||null,agreement:read(panel,'agreement'),pickup_id:read(panel,'pickup_id')||null,caba_verified:check(panel,'caba_verified'),compatible:check(panel,'compatible')}}),()=>order(orderId,target));
      };
      if(r.financial&&r.origin==='store')financialEditor(target,r,current,()=>order(orderId,target));
      if(r.origin==='budget'&&!closed&&!delivered)budgetEditor(target,orderId,c.version,c);
    }catch(error){if(current())target.textContent=error.message||'No se pudo leer el estado comercial. No se modificó el pedido.';}
  }
  // Persist only UUID markers. Private payloads stay in memory and are cleared on session boundaries.
  const financialPending=new Map(),financialDisposers=new Set();let financialOwner=null;
  window.addEventListener('cubica:auth-ready',()=>{for(const dispose of financialDisposers)dispose();if(!allowed()||financialOwner!==session?.supabaseUserId){financialPending.clear();financialOwner=null;}});
  function financialEditor(target,r,externalCurrent,refresh){
    if(!externalCurrent()||!allowed())return;
    const owner=session?.supabaseUserId,generation=revision,id=r.order_id;
    const current=()=>externalCurrent()&&allowed()&&session?.supabaseUserId===owner&&revision===generation;
    if(financialOwner!==owner){financialPending.clear();financialOwner=owner;}
    const key='cubica_financial_attempt_v2:'+owner+':'+id;
    const marker=()=>{const v=localStorage.getItem(key);if(v&&!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v))throw Error('Identidad local inválida');return v;};
    const form=document.createElement('form');form.className='commercial-panel card';
    const movements=r.financial.movements||[],reversed=new Set(movements.filter(m=>m.reverses).map(m=>m.reverses));
    const refText=m=>m.bank_reference?['bank','account','date','transaction'].map(k=>m.bank_reference[k]).join(' · '):'No corresponde';
    const option=m=>'<option value="'+esc(m.id)+'">'+esc(m.kind)+' · '+esc(m.amount)+' · '+esc(m.occurred_at)+'</option>';
    form.innerHTML='<h3>Conciliación y reintegros</h3><p>Solo registra hechos: no envía dinero ni cambia el pedido o el stock. No vuelvas a registrar pagos históricos ya acreditados.</p><label>Operación<select name="financial_kind"><option value="refunded">Registrar reintegro bancario realizado</option><option value="authorized">Reconocer importe adicional a devolver (todavía no pagado)</option><option value="received">Registrar transferencia recibida y verificada</option><option value="compensation">Compensar un registro administrativo erróneo</option></select></label><div class="commercial-grid">'+input('financial_amount','Importe ($)','','number')+input('financial_bank','Banco de la cuenta receptora')+input('financial_account','Identificador estable de cuenta (sin CBU completo)')+input('financial_bank_date','Fecha bancaria','','date')+input('financial_reference','Identificador original de la operación bancaria')+'</div><p>Usá siempre el mismo banco e identificador de cuenta. Conservá los signos del identificador bancario; no agregues sufijos para evitar duplicados.</p><label>Motivo obligatorio<textarea name="financial_reason" maxlength="1000"></textarea></label><label>Fecha y hora del hecho<input name="financial_date" type="datetime-local" required></label><label>Registro erróneo a compensar<select name="financial_reverses"><option value="">Solo para compensaciones</option>'+movements.filter(m=>m.kind!=='compensation'&&!reversed.has(m.id)).map(option).join('')+'</select></label><label>Corregir importe bancario (compensación y reemplazo atómicos si está vigente)<select name="financial_replaces"><option value="">Nueva operación bancaria</option>'+movements.filter(m=>['received','refunded'].includes(m.kind)&&!movements.some(n=>n.replaces===m.id)).map(option).join('')+'</select></label><label><input name="financial_confirmed" type="checkbox"> Confirmo que el reintegro o cobro fue efectivamente realizado; si es una decisión pendiente o una corrección, confirmo su evidencia. Esta acción NO mueve dinero.</label><button type="submit" class="btn primary" data-financial-save>Registrar movimiento</button><button type="button" class="btn secondary" data-financial-read>Consultar resultado (sin escritura)</button><button type="button" class="btn ghost" data-financial-release>Resolver intento pendiente en el servidor</button><p role="status" data-status></p><details><summary>Historial financiero privado</summary>'+movements.map(m=>'<p>'+esc(m.kind==='compensation'?'Corrección contable (sin transferencia)':m.kind)+' · '+esc(m.amount)+' · '+esc(m.occurred_at)+(reversed.has(m.id)?' · Compensado: sin efecto en saldos':'')+(m.replaces?' · Reemplazo vinculado de '+esc(m.replaces):'')+'<br>Motivo: '+esc(m.reason)+'<br>Referencia: '+esc(refText(m))+'<br>Administrador: '+esc(m.actor)+' · Registro: '+esc(m.recorded_at)+'</p>').join('')+'</details>';
    target.appendChild(form);let busy=false;
    const message=text=>{if(current())form.querySelector('[data-status]').textContent=text;};
    const pending=()=>{try{return marker();}catch{message('No se puede verificar la identidad persistida. No se admiten nuevos registros.');return 'blocked';}};
    const paint=()=>{if(!current())return;const requestId=pending(),payload=financialPending.get(id);
      for(const n of form.querySelectorAll('input,textarea,select'))n.disabled=busy||!!requestId;
      form.querySelector('[data-financial-save]').disabled=busy||requestId==='blocked'||(!!requestId&&payload?.p_request_id!==requestId)||!navigator.locks?.request;
      form.querySelector('[data-financial-save]').textContent=requestId?'Reintentar exactamente el mismo registro':'Registrar movimiento';
      form.querySelector('[data-financial-read]').disabled=busy;
      form.querySelector('[data-financial-release]').disabled=busy||!requestId||requestId==='blocked';
    };
    const settled=async(requestId,status)=>{
      if(!current()||!['recorded','voided'].includes(status))return false;
      if(marker()===requestId)localStorage.removeItem(key);
      if(financialPending.get(id)?.p_request_id===requestId)financialPending.delete(id);
      dispose();await refresh();return true;
    };
    const reconcile=async()=>{
      const requestId=marker();if(!requestId){message('No hay una identidad pendiente en este navegador. Revisá el historial antes de registrar otro hecho.');return false;}
      const result=await rpc('admin_checkout_financial_attempt',{p_order_id:id,p_request_id:requestId});
      if(!current())return false;
      if(await settled(requestId,result?.status))return true;
      message('Resultado todavía desconocido: una solicitud demorada puede completarse. Conservamos su identidad. Consultá nuevamente o resolvé el intento en el servidor; no registres otro.');
      return false;
    };
    const exclusive=async work=>{
      if(!current()||busy)return;busy=true;paint();
      try{
        if(!navigator.locks?.request)throw Error('Se requiere un navegador con coordinación entre pestañas para registrar o resolver movimientos.');
        await navigator.locks.request(key,async()=>{if(current())await work();});
      }catch(error){message(error.message||'No se pudo confirmar. Se conserva la identidad pendiente.');}
      finally{busy=false;paint();}
    };
    form.querySelector('[data-financial-read]').onclick=async()=>{
      if(!current()||busy)return;busy=true;paint();try{await reconcile();}catch{message('No se pudo consultar. Conservamos la identidad; no registres otra operación.');}finally{busy=false;paint();}
    };
    form.querySelector('[data-financial-release]').onclick=()=>exclusive(async()=>{
      const requestId=marker();if(!requestId)return;
      if(!confirm('¿Resolver este intento en el servidor? Se esperará cualquier registro en curso. Si ya se registró se recuperará; si no, su identidad quedará impedida de registrar después. NO anula una transferencia ni un movimiento existente.'))return;
      const result=await rpc('admin_resolve_checkout_financial_attempt',{p_order_id:id,p_request_id:requestId,p_confirmed:true});
      if(!await settled(requestId,result?.status))message('Resultado no confirmado. Conservamos la identidad para consultar nuevamente.');
    });
    form.querySelector('[name="financial_replaces"]').onchange=()=>{
      const m=movements.find(x=>x.id===read(form,'financial_replaces'));if(!m?.bank_reference)return;
      form.querySelector('[name="financial_kind"]').value=m.kind;
      for(const [field,k]of [['financial_bank','bank'],['financial_account','account'],['financial_bank_date','date'],['financial_reference','transaction']])form.querySelector('[name="'+field+'"]').value=m.bank_reference[k];
    };
    form.onsubmit=e=>{e.preventDefault();return exclusive(async()=>{
      let requestId=marker(),payload=financialPending.get(id);
      if(requestId&&payload?.p_request_id!==requestId){message('Intento recuperado sin datos privados en memoria. Consultá o resolvé su identidad antes de preparar otro.');return;}
      if(!requestId){
        const kind=read(form,'financial_kind'),amount=read(form,'financial_amount'),reason=read(form,'financial_reason'),date=read(form,'financial_date');
        const reference={bank:read(form,'financial_bank'),account:read(form,'financial_account'),date:read(form,'financial_bank_date'),transaction:read(form,'financial_reference')};
        if(!/^\d+(\.\d{1,2})?$/.test(amount)||Number(amount)<=0||Number(amount)>100000000||reason.length<3||!date||!Number.isFinite(Date.parse(date))||!check(form,'financial_confirmed')||(['received','refunded'].includes(kind)&&Object.values(reference).some(v=>!v||v.length>120))){message('Completá importe válido, motivo, fecha, referencia estructurada cuando corresponda y confirmación.');return;}
        const reverse=read(form,'financial_reverses');if(kind==='compensation'&&!reverse){message('Seleccioná el registro erróneo; la compensación debe ser por su importe completo.');return;}
        payload={p_order_id:id,p_expected_version:r.commercial.version,p_request_id:crypto.randomUUID(),p_kind:kind,p_amount:amount,p_reason:reason,p_bank_reference:['received','refunded'].includes(kind)?reference:null,p_occurred_at:new Date(date).toISOString(),p_confirmed:true,p_reverses:kind==='compensation'?reverse:null,p_replaces:['received','refunded'].includes(kind)?read(form,'financial_replaces')||null:null,p_atomic:['received','refunded'].includes(kind)&&!!read(form,'financial_replaces')&&!reversed.has(read(form,'financial_replaces'))};
      }
      if(!confirm(payload.p_atomic?'¿Corregir el importe del registro original? Su compensación y reemplazo se confirmarán juntos, conservando la referencia bancaria. No se mueve dinero ni se anulan reintegros reales.':payload.p_kind==='refunded'?'¿Confirmás que YA efectuaste este reintegro bancario? El sistema solo lo registra.':payload.p_kind==='compensation'?'¿Confirmás que el registro original era erróneo? Se agregará una compensación, sin borrar el original ni mover dinero.':'¿Confirmás este hecho financiero y su evidencia? No se ejecuta ninguna transferencia.'))return;
      if(!requestId){localStorage.setItem(key,payload.p_request_id);if(marker()!==payload.p_request_id)throw Error('No se pudo conservar la identidad. No se envió el registro.');financialPending.set(id,payload);}
      paint();message('Registrando…');
      try{
        const result=await rpc('admin_record_checkout_financial_movement',payload);if(!current())return;
        if(result?.financial?.movements?.some(m=>m.id===payload.p_request_id))await settled(payload.p_request_id,'recorded');
        else await reconcile();
      }catch{if(!current())return;try{await reconcile();}catch{message('Resultado desconocido. Conservamos la identidad incluso al recargar. Consultá antes de actuar.');}}
    });};
    const onStorage=event=>{if(!current()){dispose();return;}if(event.key===key)paint();};
    const dispose=()=>{window.removeEventListener?.('storage',onStorage);financialDisposers.delete(dispose);};
    financialDisposers.add(dispose);window.addEventListener('storage',onStorage);
    if(pending())message('Identidad pendiente recuperada. Consultá el resultado antes de preparar un nuevo movimiento.');
    paint();
  }


  function budgetEditor(target,id,version,c={}){
    const form=document.createElement('form');form.className='commercial-panel';form.innerHTML=`<h3>Acuerdo de presupuesto</h3><p>Conservá las condiciones del presupuesto convertido. La seña nunca se aplica automáticamente.</p>${input('agreement','Acuerdo explícito con el cliente',c.agreement)}<label><input type="checkbox" name="deposit" ${c.deposit_percent===50?'checked':''}> Se acordó expresamente una seña del 50%</label><button type="submit" class="btn secondary">Registrar acuerdo</button><p role="status" data-status></p>`;target.appendChild(form);
    form.onsubmit=e=>{e.preventDefault();if(!confirm('¿Registrar el acuerdo manual de este presupuesto? No acredita ningún pago.'))return;mutate(form,()=>rpc('admin_checkout_order_action',{p_order_id:id,p_expected_version:version,p_action:'budget_agreement',p_data:{agreement:read(form,'agreement'),deposit_percent:check(form,'deposit')?50:null}}),()=>order(id,target));};
  }
  if(delivery){delivery.loadAdmin=settings;delivery.renderAdminOrder=order;delivery.customerHtml=d=>d?.mode==='uber'?'<p>Solicitud Uber: consultá el comprobante para conocer la aprobación, la cotización vigente y los pagos del traslado. Coordinación manual con Cúbica.</p>':legacyCustomer?.(d)||'';}
  window.addEventListener('cubica:auth-ready',()=>{revision++;if(!allowed())for(const id of ['delivery-admin-content','order-delivery-panel']){const node=document.getElementById(id);if(node)node.textContent='';}});
  window.cubicaCommercialAdmin={settings,order,financialEditor};
})();
