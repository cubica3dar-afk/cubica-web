/* Cloudflare Turnstile is mandatory for final order confirmation. The public
   site key is safe in GitHub Pages; the secret exists only in the Edge Function. */
(function(){
  "use strict";
  const config=()=>window.CUBICA_CONFIG||{};
  const enabled=()=>Boolean(String(config().turnstileSiteKey||"").trim());
  let widgetId=null,token="",readyPromise=null;

  const el=id=>document.getElementById(id);
  function message(value,error=false){
    const node=el("checkout-turnstile-message");if(!node)return;
    node.textContent=value||"";node.dataset.state=error?"error":"info";
  }
  function clearToken(){token="";}
  function unavailableError(){
    const error=new Error("La verificación de seguridad no está disponible temporalmente. Tus datos y el carrito siguen guardados; reintentá en unos minutos.");
    error.code="order_protection_not_configured";
    return error;
  }
  function reset(){
    clearToken();
    if(widgetId!==null&&window.turnstile?.reset)window.turnstile.reset(widgetId);
  }
  function render(){
    if(!enabled()||widgetId!==null||!window.turnstile)return;
    const host=el("checkout-turnstile-widget");if(!host)return;
    widgetId=window.turnstile.render(host,{
      sitekey:String(config().turnstileSiteKey).trim(),action:"create_order",theme:"dark",appearance:"interaction-only",size:"flexible",
      callback:value=>{token=String(value||"");message(token?"Verificación lista.":"");},
      "expired-callback":()=>{clearToken();message("La verificación venció. Completala nuevamente.",true);},
      "timeout-callback":()=>{clearToken();message("La verificación tardó demasiado. Intentá nuevamente.",true);},
      "error-callback":()=>{clearToken();message("No se pudo completar la verificación. Reintentá.",true);},
    });
  }
  function load(){
    if(!enabled())return Promise.resolve(false);
    el("checkout-turnstile")?.classList.remove("hidden");
    if(window.turnstile){render();return Promise.resolve(true);}
    if(readyPromise)return readyPromise;
    readyPromise=new Promise((resolve,reject)=>{
      const script=document.createElement("script");
      script.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";script.async=true;script.defer=true;
      script.onload=()=>{render();resolve(true);};
      script.onerror=()=>{message("No se pudo cargar la verificación de seguridad.",true);reject(new Error("turnstile_script_unavailable"));};
      document.head.appendChild(script);
    });
    return readyPromise;
  }
  async function requireToken(){
    if(!enabled())throw unavailableError();
    await load();
    if(!token){message("Completá la verificación de seguridad antes de confirmar.",true);throw new Error("Completá la verificación de seguridad antes de confirmar el pedido.");}
    return token;
  }
  function friendlyError(code,retryAfter){
    if(code==="order_checkout_maintenance")return "Las compras están temporalmente cerradas por mantenimiento. Tus productos siguen en el carrito. Si ya confirmaste un pedido, conservá su comprobante y consultá su estado antes de volver a comprar.";
    if(code==="order_rate_limit")return `Se realizaron demasiados intentos. Esperá ${Math.max(1,Math.ceil((Number(retryAfter)||60)/60))} minuto(s) y volvé a intentar.`;
    if(code==="turnstile_expired_or_used")return "La verificación venció o ya fue utilizada. Completala nuevamente.";
    if(code==="order_turnstile_replayed")return "La verificación ya fue utilizada. Completala nuevamente.";
    if(["turnstile_invalid","turnstile_hostname_mismatch","turnstile_action_mismatch","turnstile_required"].includes(code))return "No pudimos validar la verificación de seguridad. Completala nuevamente.";
    if(code==="turnstile_unavailable")return "La verificación de seguridad no está disponible temporalmente. Reintentá en unos minutos.";
    if(code==="order_protection_not_configured")return "La protección del pedido todavía no está configurada. Contactanos si el problema continúa.";
    if(code==="invalid_authentication")return "La sesión no pudo validarse. Volvé a iniciar sesión o continuá como invitado.";
    if(code==="order_not_available")return "Este intento de compra no coincide con el pedido original. Volvé a revisar el checkout.";
    return "No se pudo registrar el pedido. Tus productos siguen en el carrito para que puedas reintentar.";
  }
  async function createOrder(payload){
    const privacy=window.cubicaSessionPrivacy,ticket=privacy?.capture();
    const assertSession=()=>{if(privacy&&!privacy.current(ticket)){const error=new Error("La sesi\u00f3n cambi\u00f3. Consult\u00e1 tus pedidos antes de volver a comprar.");error.code="SESSION_CHANGED";throw error;}};
    const cfg=config(),client=window.cubicaSupabase;
    if(!enabled()||!client)throw unavailableError();
    let authToken=cfg.supabasePublishableKey;
    try{const {data}=await client.auth.getSession();if(data?.session?.access_token)authToken=data.session.access_token;}catch{/* guest checkout */}
    assertSession();
    let response;
    try{
      response=await fetch(`${String(cfg.supabaseUrl).replace(/\/$/,"")}/functions/v1/create-order`,{
        method:"POST",headers:{apikey:cfg.supabasePublishableKey,Authorization:`Bearer ${authToken}`,"Content-Type":"application/json"},
        body:JSON.stringify(payload),signal:AbortSignal.timeout(20000),
      });
    }catch(error){error.code="order_network_error";throw error;}
    let result={};try{result=await response.json();}catch{/* fixed fallback below */}
    assertSession();
    if(!response.ok){const error=new Error(friendlyError(result.error,result.retry_after));error.code=result.error||"order_creation_failed";error.retryAfter=result.retry_after||0;throw error;}
    return result;
  }
  function handleFailure(error){
    const code=error?.code||"";
    if(/^turnstile_/.test(code)||code==="order_turnstile_replayed"){reset();message(friendlyError(code,error.retryAfter),true);}
  }
  function complete(){reset();message("");}

  document.addEventListener("DOMContentLoaded",()=>{
    if(enabled())load().catch(()=>{});
    else{el("checkout-turnstile")?.classList.remove("hidden");message(unavailableError().message,true);}
  });
  window.cubicaTurnstile={enabled,load,requireToken,createOrder,handleFailure,complete,reset};
})();
