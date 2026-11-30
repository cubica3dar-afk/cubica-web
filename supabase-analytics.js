/* Cúbica + Supabase — eventos de navegación para el dashboard de Análisis */
(function(){
  const client=window.cubicaSupabase;
  if(!client)return;

  window.cubicaAnalyticsEvents=Array.isArray(window.cubicaAnalyticsEvents)?window.cubicaAnalyticsEvents:[];
  let analyticsAvailable=true;
  let loadInProgress=false;
  window.addEventListener('cubica:privacy-reset',()=>{loadInProgress=false;window.cubicaAnalyticsEvents=[];});

  function adminAccessAllowed(){
    return typeof session!=="undefined"&&session?.role==="admin"&&window.cubicaAdminMfaAccessAllowed?.()===true;
  }

  function analyticsSessionId(){
    let id=sessionStorage.getItem("cubica_analytics_session");
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id||"")){
      id=globalThis.crypto.randomUUID();
      sessionStorage.setItem("cubica_analytics_session",id);
    }
    return id;
  }

  function publicMetrics(eventName,value){
    const m=value&&typeof value==='object'&&!Array.isArray(value)?value:{};
    if(eventName==='page_view')return {section:['store','product','cart','checkout','login','home'].includes(m.section)?m.section:'home'};
    const keys={product_view:[],add_to_cart:['qty','price'],checkout_started:['items'],purchase:['order_number','total','units']}[eventName];
    if(!keys)return null;return Object.fromEntries(keys.filter(k=>Object.hasOwn(m,k)).map(k=>[k,m[k]]));
  }
  async function trackEvent(eventName,productId=null,metadata={}){
    if(!analyticsAvailable)return;
    const safeMetadata=publicMetrics(eventName,metadata);if(!safeMetadata)return;
    // Las visitas del administrador no se mezclan con las métricas comerciales.
    if(typeof session!=="undefined" && session?.role==="admin")return;
    try{
      const {error}=await client.rpc("track_public_event",{
        p_event_name:eventName,
        p_product_id:productId?String(productId):null,
        p_session_id:analyticsSessionId(),
        p_metadata:safeMetadata
      });
      if(error){
        if(/track_public_event|PGRST202|Could not find the function|analytics_events/i.test(String(error.message||"")+" "+String(error.code||""))){
          analyticsAvailable=false;
          return;
        }
        console.warn("Evento de analítica no registrado:",error);
      }
    }catch(err){
      console.warn("Analítica no disponible:",err);
    }
  }
  window.cubicaTrackEvent=trackEvent;

  async function loadAnalyticsEvents(){
    if(loadInProgress || !adminAccessAllowed())return;
    loadInProgress=true;
    try{
      const {data,error}=await client
        .from("analytics_events")
        .select("id,event_name,product_id,session_id,metadata,created_at")
        .order("created_at",{ascending:false})
        .limit(5000);
      if(error)throw error;
      window.cubicaAnalyticsEvents=data||[];
      window.dispatchEvent(new CustomEvent("cubica:analytics-ready",{detail:{count:window.cubicaAnalyticsEvents.length}}));
      if(typeof renderAnalytics==="function" && document.getElementById("section-analytics") && !document.getElementById("section-analytics").classList.contains("hidden")){
        renderAnalytics();
      }
    }catch(err){
      if(/analytics_events|relation .* does not exist|42P01/i.test(String(err.message||"")+" "+String(err.code||""))){
        analyticsAvailable=false;
      }else{
        console.warn("No se pudo cargar analítica:",err);
      }
    }finally{
      loadInProgress=false;
    }
  }
  window.loadCubicaAnalytics=loadAnalyticsEvents;

  window.addEventListener("cubica:auth-ready",e=>{
    if(e.detail?.role==="admin"&&e.detail?.mfa?.accessAllowed===true)loadAnalyticsEvents();
  });

  document.addEventListener("DOMContentLoaded",()=>{
    setTimeout(()=>{
      if(typeof session!=="undefined" && session?.role==="admin")return;
      if(sessionStorage.getItem("cubica_page_view_sent")==="1")return;
      sessionStorage.setItem("cubica_page_view_sent","1");
      trackEvent("page_view",null,{section:"home"});
    },1200);
  });
})();
