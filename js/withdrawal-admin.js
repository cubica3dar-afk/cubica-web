/* AAL2 and owner generation checks also discard late responses after logout. */
(function(){let generation=0,offset=0,selected=null,operation=null,activeOwner=null;const allowed=()=>session?.role==='admin'&&window.cubicaAdminMfaAccessAllowed?.()===true;
const rpc=async(n,a)=>{if(!allowed())throw Error('Requiere administrador con MFA');const r=await window.cubicaSupabase.rpc(n,a);if(r.error)throw r.error;return r.data;};
const labels={received:'Recibida',processing:'En tramitación',resolved:'Resuelta',closed:'Cerrada',pending:'Pendiente',leased:'En envío',accepted:'Aceptado por proveedor',delivered:'Entrega informada por proveedor',bounced:'Rebote informado',failed:'Falló el envío',suppressed:'Envío suprimido',canceled:'Envío cancelado',manual:'Requiere atención manual',receipt:'Acuse y verificación',internal:'Aviso interno',resolution:'Resolución',alert:'Alerta de plazo',coordinated:'Restitución coordinada',received_for_inspection:'Recibido para inspección',not_recorded:'Sin registrar',attention:'Requieren atención (cualquier estado)',overdue:'Plazo vencido con acciones pendientes'};
const label=v=>labels[v]||v||'Sin registrar',date=v=>v?new Date(v).toLocaleString('es-AR'):'Sin registrar';
const evidenceLabels = {
 manual_communication:'Comunicación alternativa', record_measures:'Medida adoptada',
 record_fulfillment:'Cumplimiento material', return:'Restitución física', correct_evidence:'Corrección de evidencia'
};
function mountEvidenceControls(form, detail) {
 const records = detail.current_evidence || [];
 const pending = new Set(detail.followup?.pending_measure_ids || []);
 function field(tag, name, title) {
  const wrapper = el('label', title), input = el(tag);
  input.name = name; wrapper.append(input); form.append(wrapper);
  return input;
 }
 function choose(select, value, text) {
  const option = el('option', text); option.value = value; select.append(option);
 }
 function visible(input, show, required = true) {
  input.parentElement.hidden = !show; input.disabled = !show; input.required = show && required;
 }
 const target = field('select','evidence_target','Evidencia o compromiso al que se refiere la acción');
 const when = field('input','effective_at','Fecha y hora efectiva del hecho (' + Intl.DateTimeFormat().resolvedOptions().timeZone + ')');
 when.type = 'datetime-local'; when.step = 'any';
 const material = field('select','material_required','¿Queda un compromiso de cumplimiento material?');
 const localTime = timestamp => {
  const instant = new Date(timestamp);
  return new Date(instant.getTime()-instant.getTimezoneOffset()*60000).toISOString().slice(0,-1);
 };
 let action;
 function showMaterial() {
  const correction = action==='correct_evidence';
  const item = records.find(item => item.id===target.value);
  material.replaceChildren();
  choose(material,'',correction ? 'Conservar clasificación vigente' : 'Seleccioná una opción');
  choose(material,'yes','Sí, queda un compromiso pendiente');
  choose(material,'no','Sin acciones materiales adicionales (justificar en la evidencia)');
  visible(material,action==='record_measures' || (correction && item?.action==='record_measures'),!correction);
  if(correction) when.value = item?.effective_at ? localTime(item.effective_at) : '';
 }
 target.onchange = showMaterial;
 return {
  show(value) {
   action=value; when.value=''; target.replaceChildren();
   visible(when,Object.hasOwn(evidenceLabels,action));
   visible(target,['record_fulfillment','correct_evidence'].includes(action));
   choose(target,'','Seleccioná la evidencia');
   for(const item of records) {
    if(action==='record_fulfillment' ? !pending.has(item.id) : !['manual_communication','record_measures','record_fulfillment','return'].includes(item.action)) continue;
    choose(target,item.id,(evidenceLabels[item.action] || item.action)+' · '+date(item.effective_at)+' · '+(item.evidence || item.id));
   }
   showMaterial();
  },
  values(value) {
   const data={};
   if(!when.disabled) {
    const prior = value==='correct_evidence' && records.find(item => item.id===target.value);
    data.effective_at = prior && when.value && new Date(when.value).getTime()===new Date(prior.effective_at).getTime()
     ? prior.effective_at : new Date(when.value).toISOString();
   }
   if(!target.disabled) data[value==='correct_evidence'?'evidence_id':'measure_id']=target.value;
   if(!material.disabled && material.value) data.material_required=material.value==='yes';
   return data;
  }
 };
}
function renderAttention(article, row) {
 const followup = row.followup;
 const warnings = [];
 if (followup?.order_refund_pending) warnings.push('El pedido tiene saldo por devolver. Revisá su asignación en el historial financiero.');
 if (followup?.material_status === 'pending') warnings.push('Cumplimiento material pendiente en este expediente.');
 if (followup?.communication_attention || followup?.provider_attention || row.overdue_attention) {
  warnings.push('Revisá las comunicaciones y medidas.');
 }
 if (!warnings.length && row.communication_alert) warnings.push('Expediente pendiente de revisión.');
 if (!warnings.length) return;
 const alert = el('p', warnings.join(' '));
 alert.className = 'wd-alert';
 article.append(alert);
}
function renderFollowup(host, followup) {
 if (!followup) return;
 const box = el('details');
 box.append(el('summary', 'Comunicaciones, medidas y plazos'));
 const communication = value => ({alternative:'Registrada por canal alternativo',not_due:'Sin resolución que comunicar'})[value] || label(value);
 const entries = [
   ['Código', communication(followup.code_communication)],
   ['Comunicación de resolución', communication(followup.resolution_communication)],
   ['Medidas adoptadas', date(followup.measures_at)],
   ['Cumplimiento material', ({pending:'Hay compromisos pendientes',not_required:'Sin acciones adicionales según la evidencia',unassessed:'Pendiente de evaluación',fulfilled:'Cumplimiento documentado'})[followup.material_status] || 'Pendiente de evaluación'],
   ['Compromisos documentados pendientes', String(followup.pending_measure_ids?.length ?? '—')],
   ['Restitución coordinada pendiente', followup.return_pending ? 'Sí' : 'Sin pendiente registrado'],
   ...(followup.order_refund_pending ? [
     ['Saldo por devolver del pedido', 'Pendiente'],
     ['Reintegro de este expediente', followup.refund_pending ? 'Pendiente por autorización vinculada' : 'Asignación por revisar en el pedido']
   ] : []),
   ['Último cumplimiento documentado', date(followup.last_fulfillment_at)],
   ['Seguimiento del proveedor', followup.provider_attention ? 'Revisar incidencia de correo' : 'Sin incidencia registrada'],
   ['Comunicación alternativa del código', date(followup.alternative_code_at)],
   ['Comunicación alternativa de resolución', date(followup.alternative_resolution_at)],
   ['Envío sin confirmar', followup.send_unconfirmed ? 'Revisar reintentos' : 'Sin incidencia registrada'],
   ['Fallo de entrega registrado', followup.delivery_failure ? 'Sí' : 'No'],
   ['Plazo inicial para comunicar el código y adoptar medidas', date(followup.deadline_at)],
   ['Vencimiento', followup.overdue ? 'Vencido con acciones pendientes' : followup.deadline_missed ? 'Atendido fuera de plazo' : 'Sin vencimiento pendiente']
 ];
 for(const [title,value] of entries) box.append(el('p', title + ' · ' + value));
 host.append(box);
}
function renderDetail(r,host){host.replaceChildren();const q=r.request;host.append(el('h3',q.code));renderFollowup(host,r.followup);for(const [title,value]of [['Recepción original',date(q.received_at)],['Incorporación al sistema',date(q.recorded_at)],['Canal original',q.origin_channel],['Administrador que incorporó',q.recorded_by || '—'],['Expediente principal',q.canonical_request_id || '—'], ['Correo',q.email],['Pedido indicado',q.order_hint||'No indicado'],['Información aportada',q.description||'Sin información adicional'],['Identidad',q.verified_at?'Correo verificado':'Pendiente'],['Gestión',label(q.state)],['Versión',q.version],['Pedido vinculado',q.order_id||'Sin vincular'],['Restitución física',label(q.return_status)],['Respuesta al solicitante',q.resolution||'Sin resolución']]){const p=el('p');p.append(el('strong',title+': '),document.createTextNode(String(value??'')));host.append(p);}host.append(el('h4','Comunicaciones'));for(const m of r.mail)host.append(el('p',label(m.kind)+' · '+label(m.status)+' · '+m.attempts+' intentos'));if(!r.mail.length)host.append(el('p','Sin comunicaciones registradas.'));const history=el('details');history.append(el('summary','Historial de gestión'));for(const h of r.history){const item=el('p');item.append(el('strong','Incorporado '+date(h.at)+' · '+(evidenceLabels[h.action]||h.action)));if(h.effective_at)item.append(el('span',' · Fecha efectiva '+date(h.effective_at)));for(const [k,v]of Object.entries(h.details||{}))item.append(el('span',' · '+k+': '+v));history.append(item);}host.append(history,el('h4','Movimientos financieros vinculados'));for(const id of r.financial_links)host.append(el('p',id));if(!r.financial_links.length)host.append(el('p','Ninguno. Esta pantalla no registra pagos, obligaciones ni reintegros.'));}
const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
function clear(){generation++;selected=null;operation=null;document.getElementById('withdrawal-admin-content')?.replaceChildren();}
window.addEventListener('cubica:auth-ready',()=>{if(!allowed()||activeOwner!==session.supabaseUserId)clear();});
async function load(){if(!allowed())return;const g=++generation,owner=session.supabaseUserId,host=document.getElementById('withdrawal-admin-content');const current=()=>g===generation&&allowed()&&owner===session.supabaseUserId;activeOwner=owner;operation=null;let detailRevision=0,listRevision=0;host.replaceChildren();host.className='wd-admin wd-card';
 const filters=el('div');filters.className='wd-filters';const search=el('input');search.placeholder='Código, correo o pedido';search.setAttribute('aria-label','Buscar solicitudes');const state=el('select');state.setAttribute('aria-label','Estado');for(const v of ['','attention','overdue','received','processing','resolved','closed']){const o=el('option',v?label(v):'Todos los estados');o.value=v;state.append(o);}const list=el('div'),detail=el('div'),message=el('p');message.setAttribute('role','status');host.append(filters,list,detail,message);const button=(label,fn,parent=filters)=>{const b=el('button',label);b.type='button';b.onclick=fn;parent.append(b);return b;};filters.append(search,state);
 async function refresh(){const revision=++listRevision;try{const data=await rpc('admin_withdrawals',{p_search:search.value,p_state:state.value,p_offset:offset});if(!current()||revision!==listRevision)return;list.replaceChildren();for(const r of data.items){const article=el('article');article.append(el('strong',r.code),el('p',`${date(r.received_at)} · ${r.email} · ${label(r.state)} · ${r.verified_at?'correo verificado':'identidad pendiente'}`));renderFollowup(article,r.followup);renderAttention(article,r);button('Abrir',()=>open(r.id),article);list.append(article);}message.textContent='Página '+(offset/25+1);}catch{if(current())message.textContent='No se pudo consultar. No se ejecutó ningún cambio.';}}
 async function open(id){if(operation&&operation.id!==id&&!confirm('Hay una operación sin confirmar. Su identidad permanece guardada; ¿cambiar de solicitud?'))return;if(selected!==id)operation=null;selected=id;const revision=++detailRevision,detailCurrent=()=>current()&&revision===detailRevision&&selected===id;detail.querySelectorAll('button,input,select,textarea').forEach(e=>e.disabled=true);try{const r=await rpc('admin_withdrawal_detail',{p_id:id});if(!detailCurrent())return;if(!r?.request)throw Error('missing');renderDetail(r,detail);const note=el('p','No se cancelan pedidos ni se generan obligaciones automáticamente. Usá el circuito financiero existente y vinculá el movimiento. Antes de crear otra obligación, revisá los saldos y las solicitudes del mismo pedido. La devolución física no aumenta el stock.');detail.append(note);
 const f=el('form'),action=el('select');for(const [v,label]of [['processing','Iniciar tramitación'],['verify_assisted','Registrar verificación asistida por correo'],['link_order','Vincular pedido'],['link_movement','Vincular movimiento financiero existente'],['return','Registrar restitución física'],['resolve','Registrar resolución y comunicar'],['record_measures','Registrar medidas adoptadas'],['record_fulfillment','Registrar cumplimiento material'],['correct_evidence','Corregir una evidencia registrada'],['unlink_order','Desvincular pedido incorrecto'],['unlink_movement','Desvincular movimiento incorrecto'],['relate_duplicate','Relacionar con expediente principal'],['unlink_duplicate','Corregir relación entre expedientes'], ['manual_communication','Registrar comunicación alternativa realizada'],['close','Cerrar gestión']]){const o=el('option',label);o.value=v;action.append(o);}f.append(action);const inputs={};for(const [name,label]of [['reason','Motivo interno / evidencia'],['canonical_code','Código del expediente principal'], ['order_id','ID de pedido (solo para vincular)'],['identity_evidence','Evidencia de identidad si el correo es diferente'],['movement_id','ID de movimiento financiero existente'],['public_text','Respuesta pública al solicitante (sin datos privados)'],['evidence','Evidencia de la acción realizada']]){const l=el('label',label),i=el('textarea');i.name=name;i.maxLength=2000;l.append(i);f.append(l);inputs[name]=i;}
 const ret=el('select');for(const v of ['coordinated','received_for_inspection']){const o=el('option',label(v));o.value=v;ret.append(o);}f.append(ret);const purpose=el('select');purpose.setAttribute('aria-label','Objeto de la comunicación realizada');for(const [value,title] of [['receipt','Comunicación del código'],['resolution','Comunicación de la resolución']]){const option=el('option',title);option.value=value;purpose.append(option);}f.append(purpose);const emailLabel=el('label','Verifiqué una respuesta recibida desde el correo de contacto. Esto no es una aprobación del derecho de arrepentimiento.'),emailConfirmed=el('input');emailConfirmed.type='checkbox';emailLabel.prepend(emailConfirmed);f.append(emailLabel);const save=el('button','Confirmar acción administrativa');save.type='submit';f.append(save);detail.append(f);const fields={processing:['reason'],verify_assisted:['reason','evidence'],link_order:['reason','order_id','identity_evidence'],link_movement:['reason','movement_id'],return:['reason'],resolve:['reason','public_text'],manual_communication:['reason','evidence'],record_measures:['reason','evidence'],record_fulfillment:['reason','evidence'],correct_evidence:['reason','evidence'],unlink_order:['reason','order_id'],unlink_movement:['reason','movement_id'],relate_duplicate:['reason','canonical_code','evidence'],unlink_duplicate:['reason','canonical_code'], close:['reason']};const evidenceControls=mountEvidenceControls(f,r);action.onchange=()=>{evidenceControls.show(action.value);for(const [name,input]of Object.entries(inputs))input.parentElement.hidden=!fields[action.value].includes(name);emailLabel.hidden=action.value!=='verify_assisted';ret.hidden=action.value!=='return';purpose.hidden=action.value!=='manual_communication';};action.onchange();
 action.setAttribute('aria-label','Acción administrativa');ret.setAttribute('aria-label','Restitución física');const storageKey='cubica.withdrawal.admin.'+owner+'.'+id;
 const attempts = window.cubicaWithdrawalAttempts;
 let stale = false;
 save.disabled = true;
 try {
   const marker = await attempts.read(storageKey);
   if (!detailCurrent()) return;
   if (marker) message.textContent='Hay una identidad administrativa pendiente. Revisá el historial y conciliá antes de iniciar otra operación.';
 } catch {
   if (detailCurrent()) {
     save.disabled = true;
     message.textContent = 'No se puede guardar la identidad en este navegador. La consulta sigue disponible.';
   }
   return;
 }
 save.disabled = false;
 const reload = button('Releer expediente', async () => {
   if (!detailCurrent() || !confirm('¿Descartar los campos locales y consultar la versión vigente?')) return;
   await open(id);
   if (current()) await refresh();
 }, detail);
 reload.hidden = true;
 button('Conciliar operación pendiente', async () => {
   if (!detailCurrent()) return;
   try {
     const key = await attempts.read(storageKey);
     if (!detailCurrent()) return;
     if (!key) { message.textContent = 'No hay operación pendiente.'; return; }
     const fresh = await rpc('admin_withdrawal_detail', { p_id: id });
     const latest = await attempts.read(storageKey);
     if (!detailCurrent() || latest !== key) return;
     const recorded = fresh.history.some(h => h.operation_id === key);
     if (!recorded) {
       if (!confirm('El resultado sigue desconocido. ¿Resolver este intento? Se esperará la operación en curso o se bloqueará su llegada tardía.')) return;
       const result = await rpc('admin_withdrawal_resolve_attempt', { p_id: id, p_operation: key, p_confirmed: true });
       if (!detailCurrent() || !['recorded','voided'].includes(result)) return;
     }
     await attempts.removeIf(storageKey, key);
     if (detailCurrent()) { operation = null; await open(id); }
   } catch { if (detailCurrent()) message.textContent = 'No se pudo conciliar el intento.'; }
 }, detail);
 f.onsubmit = async event => {
   event.preventDefault();
   if (!detailCurrent() || save.disabled) return;
   save.disabled = true;
   let submitted;
   try {
     const expected = await attempts.read(storageKey);
     if (!detailCurrent()) return;
     if (expected && (!operation || operation.id !== id || operation.uuid !== expected)) {
       message.textContent = 'Conciliá el intento anterior antes de iniciar otra operación.'; return;
     }
     if (!confirm('¿Registrar esta acción? Verificá la identidad y el contenido que vas a comunicar.')) return;
     if (expected) submitted = operation;
     else {
       const data = Object.fromEntries(Object.entries(inputs).filter(([,v]) => !v.parentElement.hidden).map(([k,v]) => [k,v.value.trim()]));
       Object.assign(data, evidenceControls.values(action.value));
       if (!ret.hidden) data.return_status = ret.value;
       if (!purpose.hidden) data.purpose = purpose.value;
       if (!emailLabel.hidden) data.email_confirmed = emailConfirmed.checked;
       submitted = { id, uuid: crypto.randomUUID(), args: { p_id:id, p_version:r.request.version, p_action:action.value, p_data:data } };
     }
     const reserved = await attempts.update(storageKey, value =>
       detailCurrent() && value === expected ? submitted.uuid : value);
     if (!detailCurrent()) return;
     if (reserved !== submitted.uuid) {
       message.textContent = 'Conciliá la operación iniciada en otra pestaña antes de continuar.'; return;
     }
     operation = submitted;
     await rpc('admin_withdrawal_action', { ...submitted.args, p_operation:submitted.uuid });
     if (!detailCurrent()) return;
     await attempts.removeIf(storageKey, submitted.uuid);
     if (detailCurrent()) { operation = null; await open(id); await refresh(); }
   } catch (error) {
     if (!detailCurrent()) return;
     if (submitted && error?.code === 'PT409' && error.message === 'version_conflict') {
       stale = true;
       operation = null;
       reload.hidden = false;
       message.textContent = 'La versión cambió. No se aplicó tu acción. Releé el expediente antes de continuar.';
       try { await attempts.removeIf(storageKey, submitted.uuid); }
       catch { if (detailCurrent()) message.textContent += ' Conciliá la identidad pendiente.'; }
     } else {
       message.textContent = 'Resultado no confirmado. Consultá el historial y conciliá el intento.';
     }
   } finally { if (detailCurrent()) save.disabled = stale; }
 };
 }catch{if(detailCurrent())message.textContent='No se pudo abrir la solicitud.';}}
 window.cubicaWithdrawalIntake?.mount(host,{owner,rpc,current,refresh,open});button('Buscar',()=>{offset=0;refresh();});button('Anterior',()=>{offset=Math.max(0,offset-25);refresh();});button('Siguiente',()=>{offset+=25;refresh();});await refresh();}
 window.cubicaWithdrawalAdmin={load,clear};})();
