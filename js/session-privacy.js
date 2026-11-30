/* Session boundaries invalidate private responses; this is not backend authorization. */
(function(){
  if(window.CUBICA_CONFIG?.mode!=="supabase")return;
  const signalKey='cubica_privacy_boundary_v1',revokedKey='cubica_revoked_sessions_v1',guestKey='cubica_guest_receipt_confirmation';
  let generation=0,context=null,timer=null;
  const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('cubica-session-privacy'):null,seen=new Set();
  const safe=(work,fallback=null)=>{try{return work();}catch{return fallback;}};
  const fingerprint=value=>{let n=2166136261;for(const c of value)n=Math.imul(n^c.charCodeAt(0),16777619);return (n>>>0).toString(16);};
  const revoked=()=>{const list=safe(()=>JSON.parse(localStorage.getItem(revokedKey)||'[]'),[]);return Array.isArray(list)?list:[];};
  const remove=(store,key)=>safe(()=>store.removeItem(key));
  function purge(owner,closing=false){
    for(const key of ['cubica_orders','cubica_orders.legacy-unreviewed','cubica_quotes','cubica_session'])remove(localStorage,key);
    safe(()=>{for(const key of Object.keys(sessionStorage))if(key.startsWith('cubica_commercial_checkout_v1:')&&key!=='cubica_commercial_checkout_v1:guest'&&key!=='cubica_commercial_checkout_v1:'+owner)remove(sessionStorage,key);});
    safe(()=>{const draft=JSON.parse(sessionStorage.getItem('cubica_checkout_draft_v1')||'null');if(draft&&draft.owner!=='guest'&&draft.owner!==owner)remove(sessionStorage,'cubica_checkout_draft_v1');});
    if(closing)safe(()=>sessionStorage.setItem(guestKey,'1'));
  }
  function clear(reason,closing=true){
    generation++;clearTimeout(timer);timer=null;context=null;
    session=null;orders=[];window.budgetRows=[];window.cubicaAnalyticsEvents=[];
    purge(null,closing);
    for(const id of ['orders-list','orders-pagination','budget-history-list','budget-detail','budget-pagination','budget-items-list','budget-review-summary','order-management-content','inventory-history-content','analytics-kpis','analytics-customers-table','analytics-summary-cards','analytics-sales-breakdown','analytics-products-table','analytics-production-grid','sales-chart','commercial-receipt','commercial-recovery','delivery-admin-content','order-delivery-panel']){
      const node=document.getElementById(id);if(node){node.textContent='';if(node.dataset)delete node.dataset.quote;if(id.startsWith('commercial-'))node.hidden=true;}
    }
    for(const node of document.querySelectorAll('#section-budget input,#section-budget textarea,#orders-search'))node.value='';
    window.dispatchEvent(new CustomEvent('cubica:privacy-reset',{detail:{reason}}));
    window.dispatchEvent(new CustomEvent('cubica:auth-ready',{detail:{role:null,privacyTransition:true}}));
    if(typeof renderApp==='function')renderApp();
  }
  function notify(){const message={nonce:crypto.randomUUID()};safe(()=>localStorage.setItem(signalKey,JSON.stringify(message)));safe(()=>channel?.postMessage(message));}
  function receive(message){if(!message?.nonce||seen.has(message.nonce))return;seen.add(message.nonce);if(seen.size>64)seen.delete(seen.values().next().value);clear('other-tab');}
  if(channel)channel.onmessage=event=>receive(event.data);
  function end(){
    if(context?.id){const list=revoked();if(!list.includes(context.id))safe(()=>localStorage.setItem(revokedKey,JSON.stringify([...list,context.id].slice(-64))));}
    clear('signout');notify();
  }
  function begin(sbSession,event=''){
    const subject=sbSession?.user?.id;
    if(!subject){if(context||session){end();}return generation;}
    const claims=safe(()=>JSON.parse(atob(sbSession.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))),{});
    const next={id:fingerprint(claims.session_id||sbSession.access_token||subject),owner:subject,aal:claims.aal||'aal1',expires:Number(sbSession.expires_at)||0};
    if(revoked().includes(next.id)||(next.expires&&next.expires*1000<=Date.now())){clear('expired');return null;}
    if(context&&(context.id!==next.id||context.owner!==next.owner||context.aal!==next.aal)){clear('account-change');notify();}
    if(!context)generation++;
    context=next;purge(subject);clearTimeout(timer);
    if(next.expires)timer=setTimeout(()=>{if(context===next)clear('expired');},Math.min(2147483647,Math.max(0,next.expires*1000-Date.now())));
    return generation;
  }
  const capture=()=>generation;
  const current=ticket=>ticket===generation&&(!context?.expires||context.expires*1000>Date.now());
  const stale=()=>({data:null,error:{code:'SESSION_CHANGED',message:'La sesión cambió. Volvé a consultar desde tu cuenta.'}});
  function guard(query,ticket){
    if(!query||typeof query!=='object')return query;
    return new Proxy(query,{get(target,key){
      if(key==='then')return (resolve,reject)=>Promise.resolve(target).then(result=>current(ticket)?result:stale(),error=>{if(!current(ticket))return stale();throw error;}).then(resolve,reject);
      const value=Reflect.get(target,key,target);return typeof value==='function'?(...args)=>guard(value.apply(target,args),ticket):value;
    }});
  }
  function protect(client){
    const rpc=client.rpc.bind(client),from=client.from.bind(client);
    client.rpc=(...args)=>guard(rpc(...args),capture());
    const privateTables=new Set(['profiles','orders','order_items','quotes','quote_versions','analytics_events','inventory_movements']);
    client.from=(table,...args)=>privateTables.has(table)?guard(from(table,...args),capture()):from(table,...args);
    return client;
  }
  window.addEventListener('storage',event=>{if(event.key===signalKey)receive(safe(()=>JSON.parse(event.newValue||localStorage.getItem(signalKey)||'null')));});
  window.addEventListener('pageshow',event=>{if(event.persisted){clear('page-restored');window.cubicaRefreshSupabaseSession?.().catch(()=>{});}});
  window.addEventListener('focus',()=>{if(context?.expires&&context.expires*1000<=Date.now())clear('expired');});
  window.cubicaSessionPrivacy={capture,current,begin,end,protect,guestRecoveryNeedsConfirmation:()=>safe(()=>sessionStorage.getItem(guestKey)==='1',true),authorizeGuestRecovery:()=>remove(sessionStorage,guestKey)};
  // Never bootstrap a verified identity or personal order cache from browser data.
  session=null;orders=[];for(const key of ['cubica_orders','cubica_orders.legacy-unreviewed','cubica_quotes','cubica_session'])remove(localStorage,key);
})();
