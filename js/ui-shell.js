/* CÚBICA 3D — shell de interfaz: navegación, cuenta, secciones y paginación. */

// El email y los retornos de Auth pueden solicitar una sección concreta.
let ordersLinkActive = new URLSearchParams(window.location.search).get("view")==="orders"
  || sessionStorage.getItem("cubica_auth_destination")==="orders";
let ordersLinkOpened = false;
if(ordersLinkActive) sessionStorage.setItem("cubica_auth_destination","orders");

window.cubicaAuthRedirectUrl = function(){
  const redirect=new URL(window.location.pathname,window.location.origin);
  if(ordersLinkActive) redirect.searchParams.set("view","orders");
  return redirect.href;
};
window.cubicaOpenOrdersLink = function(){
  if(new URLSearchParams(window.location.search).get("view")==="orders")ordersLinkActive=true;
  if(!ordersLinkActive || window.cubicaAuthCallbackBlocked || window.cubicaPasswordRecoveryActive ||
    new URLSearchParams(window.location.hash.slice(1)).get("type")==="recovery") return false;
  $("welcome-view")?.classList.add("hidden");
  ordersLinkOpened=true;
  showSection(session?"orders":"login");
  return true;
};
window.cubicaNavigateAfterSignIn = function(){
  if(window.cubicaAdminMfaChallengeRequired?.()){showSection("mfa");return;}
  if(!window.cubicaOpenOrdersLink()) showSection("store");
};
window.cubicaAdminMfaAccessAllowed=function(){
  return session?.role!=="admin"||session?.adminMfaEnforcement!==true||session?.adminMfaAccessAllowed===true;
};
window.cubicaAdminMfaChallengeRequired=function(){
  return session?.role==="admin"&&session?.adminMfaEnforcement===true&&session?.adminMfaAccessAllowed!==true;
};

const WELCOME_MESSAGES = [
  "Hay cosas que comprás porque las necesitás. Y hay otras que elegís porque simplemente querés tenerlas. Bienvenido a Cúbica.",
  "Que una impresión salga de una máquina no significa que sea una más. En Cúbica, cada objeto empieza con una idea y termina en tus manos.",
  "A veces un pequeño objeto puede cambiar un rincón, acompañar un momento o simplemente sacarte una sonrisa. Gracias por pasar por Cúbica.",
  "Elegiste algo hecho en 3D. Nosotros queremos que cuando llegue a tus manos se sienta mucho más que eso: que se sienta tuyo.",
  "Detrás de cada producto de Cúbica hay tiempo, material y muchas decisiones. Pero lo más importante sucede cuando finalmente llega a vos.",
  "No imprimimos solamente objetos. Le damos forma a ideas para que puedan encontrar un lugar en tu mundo. Bienvenido a Cúbica.",
  "Tu próxima compra puede terminar en un estante, en un escritorio, en una habitación o convertirse en un regalo inolvidable. Descubrila en Cúbica.",
  "Hay algo especial en recibir algo que fue creado para vos. Ojalá encuentres en Cúbica eso que estabas buscando sin saberlo.",
  "Cada pieza tiene un origen: una idea. Y quizás hoy esa idea encuentre un lugar en tu casa. Bienvenido a Cúbica.",
  "Gracias por elegir un emprendimiento que crea de a una pieza por vez. Esperamos que encuentres algo que realmente quieras llevarte.",
  "Lo que hoy ves en pantalla, mañana puede estar en tus manos. Elegí, imaginá y dejá que Cúbica haga el resto.",
  "Cúbica nace de transformar material en objetos con propósito. Ahora queremos transformar tu elección en algo que puedas disfrutar."
];
window.cubicaDefaultWelcomeMessages=[...WELCOME_MESSAGES];

function navItems(){
  // La barra superior queda deliberadamente limpia. La gestión vive en el panel lateral.
  return [["store","Tienda"]];
}
function setupNav(){
  const nav=$("main-nav"); if(!nav)return;
  nav.innerHTML="";
  navItems().forEach(([id,label])=>{
    const b=document.createElement("button");
    b.textContent=label;b.dataset.section=id;b.onclick=()=>showSection(id);nav.appendChild(b);
  });
  updateCartBadge();
}
function accountSidebarEligible(){
  return Boolean(session)&&!window.cubicaAdminMfaChallengeRequired?.();
}
function shouldPinAccountSidebar(){
  if(!accountSidebarEligible())return false;
  const viewport=document.documentElement?.clientWidth||window.innerWidth||0;
  const sidebarWidth=Math.min(276,Math.max(248,viewport*.22));
  const usableMain=viewport-sidebarWidth-48;
  return usableMain>=720&&window.matchMedia?.("(min-height: 520px)")?.matches!==false;
}
function refreshAccountSidebarLayout(){
  const sidebar=$("account-sidebar"),overlay=$("account-sidebar-overlay"),menu=$("sidebar-menu-btn");
  if(!sidebar||!overlay)return;
  const eligible=accountSidebarEligible(),pinned=eligible&&shouldPinAccountSidebar();
  document.body.classList.toggle("account-sidebar-pinned",pinned);
  sidebar.classList.toggle("hidden",!eligible);
  menu?.classList.toggle("hidden",!eligible||pinned);
  if(menu)menu.setAttribute("aria-expanded",sidebar.classList.contains("open")&&!pinned?"true":"false");
  if(pinned){
    sidebar.classList.remove("open");
    sidebar.setAttribute("aria-hidden","false");
    overlay.classList.add("hidden");
    overlay.classList.remove("visible");
    document.body.classList.remove("sidebar-open");
  }else if(!eligible){
    sidebar.classList.remove("open");
    sidebar.setAttribute("aria-hidden","true");
    overlay.classList.add("hidden");
    overlay.classList.remove("visible");
    document.body.classList.remove("sidebar-open");
  }else{
    sidebar.setAttribute("aria-hidden",sidebar.classList.contains("open")?"false":"true");
  }
}
function openAccountSidebar(){
  if(!session){showSection("login");return;}
  if(window.cubicaAdminMfaChallengeRequired?.()){showSection("mfa");return;}
  closeProfileMenu();
  const sidebar=$("account-sidebar"), overlay=$("account-sidebar-overlay");
  if(!sidebar||!overlay)return;
  renderAccountSidebar();
  if(shouldPinAccountSidebar()){refreshAccountSidebarLayout();return;}
  sidebar.classList.add("open");
  sidebar.setAttribute("aria-hidden","false");
  $("sidebar-menu-btn")?.setAttribute("aria-expanded","true");
  overlay.classList.remove("hidden");
  requestAnimationFrame(()=>overlay.classList.add("visible"));
  document.body.classList.add("sidebar-open");
  $("account-sidebar-close")?.focus({preventScroll:true});
}
function closeAccountSidebar(){
  const sidebar=$("account-sidebar"), overlay=$("account-sidebar-overlay");
  if(!sidebar||!overlay)return;
  if(shouldPinAccountSidebar()){refreshAccountSidebarLayout();return;}
  sidebar.classList.remove("open");
  sidebar.setAttribute("aria-hidden","true");
  $("sidebar-menu-btn")?.setAttribute("aria-expanded","false");
  overlay.classList.remove("visible");
  setTimeout(()=>{if(!sidebar.classList.contains("open"))overlay.classList.add("hidden");},180);
  document.body.classList.remove("sidebar-open");
}
function renderAccountSidebar(){
  const name=$("sidebar-user-name"), role=$("sidebar-user-role"), email=$("sidebar-user-email");
  if(name)name.textContent=session?.username||"Visitante";
  if(role)role.textContent=session?(session.role==="admin"?"Administrador":"Cliente"):"Sin sesión iniciada";
  if(email)email.textContent=session?.email||"";
  const img=$("sidebar-avatar-img"), fallback=$("sidebar-avatar-fallback");
  if(img&&fallback){
    if(session?.avatarUrl){img.src=session.avatarUrl;img.classList.remove("hidden");fallback.classList.add("hidden");}
    else{img.removeAttribute("src");img.classList.add("hidden");fallback.classList.remove("hidden");}
  }
  document.querySelectorAll(".account-sidebar .admin-only").forEach(el=>el.classList.toggle("hidden",session?.role!=="admin"||!window.cubicaAdminMfaAccessAllowed()||(el.dataset.stageC==="admin"&&!window.cubicaStageCAdminEnabled?.())));
  document.querySelectorAll(".account-sidebar .customer-only").forEach(el=>el.classList.toggle("hidden",session?.role!=="customer"));
  document.querySelectorAll(".account-sidebar .session-only").forEach(el=>el.classList.toggle("hidden",!session));
  const ordersLabel=$("sidebar-orders-label");
  if(ordersLabel)ordersLabel.textContent=session?.role==="admin"?"Ventas / Pedidos":"Mis pedidos";
  const editBadge=$("avatar-edit-badge");
  if(editBadge)editBadge.classList.toggle("hidden",session?.role!=="admin");
  const avatarButton=$("sidebar-avatar-button"),canEditAvatar=session?.role==="admin"&&window.cubicaAdminMfaAccessAllowed?.()===true;
  if(avatarButton){avatarButton.disabled=!canEditAvatar;avatarButton.title=canEditAvatar?"Cambiar foto de perfil":"Foto de perfil";}
  refreshAccountSidebarLayout();
}
function openProfileMenu(){
  if(!session){showSection("login");return;}
  if(window.cubicaAdminMfaChallengeRequired?.()){showSection("mfa");return;}
  closeAccountSidebar();
  const menu=$("profile-menu"),button=$("profile-btn");if(!menu||!button)return;
  menu.classList.remove("hidden");button.setAttribute("aria-expanded","true");
  menu.querySelector('[role="menuitem"]')?.focus({preventScroll:true});
}
function closeProfileMenu({restoreFocus=false}={}){
  const menu=$("profile-menu"),button=$("profile-btn");if(!menu||!button)return;
  const wasOpen=!menu.classList.contains("hidden");
  menu.classList.add("hidden");button.setAttribute("aria-expanded","false");
  if(wasOpen&&restoreFocus)button.focus({preventScroll:true});
}
function toggleProfileMenu(){
  const menu=$("profile-menu");
  if(!session){showSection("login");return;}
  menu?.classList.contains("hidden")?openProfileMenu():closeProfileMenu({restoreFocus:true});
}
function showSection(id){
  if(window.cubicaAuthCallbackBlocked && id!=="login")id="login";
  if(id==="configuration"&&!window.cubicaStageCAdminEnabled?.()){
    toast("Configuración del sitio todavía no está habilitada.");
    id="store";
  }
  // Un administrador con MFA obligatorio pendiente solo puede completar el
  // desafío. El cierre de sesión se ofrece dentro de esa misma pantalla.
  if(window.cubicaAdminMfaChallengeRequired?.() && id!=="mfa")id="mfa";
  // Al navegar voluntariamente a otra sección, dejar de forzar el destino del email.
  if((ordersLinkOpened||["checkout","cart"].includes(id)) && !["orders","login"].includes(id)){
    ordersLinkActive=false;
    ordersLinkOpened=false;
    sessionStorage.removeItem("cubica_auth_destination");
    const current=new URL(window.location.href);
    if(current.searchParams.get("view")==="orders"){
      current.searchParams.delete("view");
      window.history.replaceState(null,"",current.href);
    }
  }
  const requested=id;
  const section=$("section-"+id);
  if(!section)return;
  if(id==="orders" && !session){
    toast("Iniciá sesión para consultar tus pedidos.");
    id="login";
  }
  if(["stock-finished","stock-supplies","budget","analytics","community","delivery","configuration","withdrawals"].includes(id)){
    if(session?.role!=="admin"){
      toast("Esta sección es exclusiva del administrador.");
      id="login";
    }else if(!window.cubicaAdminMfaAccessAllowed()){
      toast("Verificá tu segundo factor para continuar.");
      id="mfa";
    }
  }
  if(id==="mfa"&&session?.role!=="admin")id=session?"profile":"login";
  if(id==="profile" && !session){
    id="login";
  }
  window.cubicaCheckoutNavigation?.(id);
  window.cubicaProductNavigation?.(id);
  document.querySelectorAll(".page-section").forEach(sec=>sec.classList.add("hidden"));
  $("section-"+id).classList.remove("hidden");
  document.querySelectorAll(".nav button").forEach(b=>b.classList.toggle("active",b.dataset.section===id));
  document.querySelectorAll("[data-sidebar-section]").forEach(b=>b.classList.toggle("active",b.dataset.sidebarSection===id));
  if(!shouldPinAccountSidebar())closeAccountSidebar();
  closeProfileMenu();
  if(id==="store") renderProducts(); if(id==="cart") renderCart(); if(id==="orders") renderOrders();
  if(id==="profile") {renderProfile();window.cubicaDelivery?.renderProfile();window.cubicaBuyerProfile?.renderProfile();}
  if(id==="withdrawals")window.cubicaWithdrawalAdmin?.load();
  if(id==="delivery")window.cubicaDelivery?.loadAdmin();
  if(id==="stock-finished") renderFinishedStock(); if(id==="stock-supplies") renderSupplies();
  if(id==="budget") renderBudget(); if(id==="analytics") renderAnalytics();
  if(id==="community")window.loadCommunityModeration?.(false);
  if(id==="configuration")window.cubicaSiteExperience?.loadAdmin?.();
  if(id==="analytics")window.loadProductPerformance?.();
  if(requested==="store" && typeof window.cubicaTrackEvent==="function") window.cubicaTrackEvent("page_view",null,{section:"store"});
}
function renderWelcome(){
  const message=$("welcome-message");
  if(message){
    const messages=Array.isArray(window.cubicaWelcomeMessages)&&window.cubicaWelcomeMessages.length?window.cubicaWelcomeMessages:WELCOME_MESSAGES;
    let index=Math.floor(Math.random()*messages.length);
    const previous=Number(sessionStorage.getItem("cubica_welcome_index"));
    if(messages.length>1 && index===previous) index=(index+1)%messages.length;
    sessionStorage.setItem("cubica_welcome_index",index);
    message.textContent=messages[index];
  }
}
function renderProfile(){
  if(!session){
    for(const id of ["profile-page-name","profile-page-email","profile-page-provider","profile-page-subtitle","profile-page-account-type"]){
      const el=$(id); if(el)el.textContent="";
    }
    const img=$("profile-page-avatar"),fallback=$("profile-page-avatar-fallback");
    if(img){img.removeAttribute("src");img.classList.add("hidden");}
    if(fallback)fallback.classList.remove("hidden");
    return;
  }

  const isAdmin=session.role==="admin";
  const name=$("profile-page-name");
  const email=$("profile-page-email");
  const provider=$("profile-page-provider");
  const subtitle=$("profile-page-subtitle");
  const accountType=$("profile-page-account-type");

  if(name)name.textContent=session.username||(isAdmin?"Administrador":"Cliente");
  if(email)email.textContent=session.email||"";

  if(provider){
    if(session.authProvider==="google+email")provider.textContent="Google + email y contraseña";
    else if(session.authProvider==="google")provider.textContent="Google";
    else if(session.authProvider==="email")provider.textContent="Email y contraseña";
    else provider.textContent=isAdmin?"Email y contraseña":"Cuenta Cúbica";
  }

  if(subtitle){
    subtitle.textContent=isAdmin
      ?"Administrá los datos visibles de tu cuenta de administrador."
      :"Tu cuenta está protegida por tu proveedor de acceso. Cúbica no almacena contraseñas de terceros.";
  }

  if(accountType)accountType.textContent=isAdmin?"Administrador Cúbica":"Cliente Cúbica";

  const img=$("profile-page-avatar"),fallback=$("profile-page-avatar-fallback");
  if(img&&fallback){
    if(session.avatarUrl){
      img.src=session.avatarUrl;
      img.classList.remove("hidden");
      fallback.classList.add("hidden");
    }else{
      img.removeAttribute("src");
      img.classList.add("hidden");
      fallback.classList.remove("hidden");
    }
  }
}
function renderApp(){
  const redirectPrivate=!session&&["profile","orders","mfa","stock-finished","stock-supplies","budget","analytics","community","delivery","configuration","withdrawals"].some(id=>{
    const page=$("section-"+id);
    return page&&!page.classList.contains("hidden");
  });
  $("app").classList.remove("hidden");
  const mfaPending=Boolean(window.cubicaAdminMfaChallengeRequired?.());
  document.body.classList.toggle("mfa-pending",mfaPending);
  const brandHome=$("brand-home");
  if(brandHome){
    brandHome.setAttribute("aria-disabled",mfaPending?"true":"false");
    brandHome.tabIndex=mfaPending?-1:0;
  }
  const logout=$("logout-btn"); if(logout)logout.classList.toggle("hidden",!session);

  const topImg=$("profile-avatar-top"), topFallback=$("profile-icon-fallback"), profileBtn=$("profile-btn");
  if(profileBtn)profileBtn.title=session?(session.role==="admin"?"Administrador":"Mi cuenta"):"Ingresar";
  if(topImg&&topFallback){
    if(session?.avatarUrl){topImg.src=session.avatarUrl;topImg.classList.remove("hidden");topFallback.classList.add("hidden");}
    else{topImg.removeAttribute("src");topImg.classList.add("hidden");topFallback.classList.remove("hidden");}
  }

  // No quitar .hidden de las secciones de página al refrescar la sesión.
  document.querySelectorAll(".admin-only").forEach(el=>{
    if(el.closest?.("#account-sidebar")) return;
    if(el.classList.contains("page-section")){
      if(session?.role!=="admin"||!window.cubicaAdminMfaAccessAllowed()||(el.dataset.stageC==="admin"&&!window.cubicaStageCAdminEnabled?.())) el.classList.add("hidden");
    }else{
      el.classList.toggle("hidden",session?.role!=="admin"||!window.cubicaAdminMfaAccessAllowed());
    }
  });
  document.querySelectorAll(".customer-only").forEach(el=>{
    if(el.closest?.("#account-sidebar")) return;
    if(el.classList.contains("page-section")){
      if(session?.role!=="customer") el.classList.add("hidden");
    }else{
      el.classList.toggle("hidden",session?.role!=="customer");
    }
  });

  renderAccountSidebar();
  renderProfile();
  setupNav();
  renderProducts();
  renderCart();
  if(redirectPrivate)showSection("login");
}

window.cubicaShellInternals={accountSidebarEligible,shouldPinAccountSidebar,refreshAccountSidebarLayout};
function paginationNumbers(totalPages,currentPage){
  if(totalPages<=7)return Array.from({length:totalPages},(_,i)=>i+1);
  const pages=[1];
  const start=Math.max(2,currentPage-1);
  const end=Math.min(totalPages-1,currentPage+1);
  if(start>2)pages.push("…");
  for(let p=start;p<=end;p++)pages.push(p);
  if(end<totalPages-1)pages.push("…");
  pages.push(totalPages);
  return pages;
}
function renderPagination(id,{page,totalPages,totalItems,pageSize,setter,pageSizeSetter}){
  const box=$(id);if(!box)return;
  const start=totalItems?(page-1)*pageSize+1:0;
  const end=Math.min(totalItems,page*pageSize);
  const pages=paginationNumbers(totalPages,page);
  box.classList.remove("hidden");
  box.innerHTML=`
    <div class="pagination-summary">${totalItems?`Mostrando <strong>${start}–${end}</strong> de <strong>${totalItems}</strong>`:"0 resultados"} · Página <strong>${page}</strong> de <strong>${totalPages}</strong></div>
    <div class="pagination-controls">
      <button class="pagination-btn pagination-arrow" type="button" onclick="${setter}(${page-1})" ${page<=1?"disabled":""} aria-label="Página anterior">‹</button>
      ${pages.map(p=>p==="…"
        ? '<span class="pagination-ellipsis">…</span>'
        : `<button class="pagination-btn ${p===page?"active":""}" type="button" onclick="${setter}(${p})" ${p===page?'aria-current="page"':""}>${p}</button>`
      ).join("")}
      <button class="pagination-btn pagination-arrow" type="button" onclick="${setter}(${page+1})" ${page>=totalPages?"disabled":""} aria-label="Página siguiente">›</button>
    </div>
    ${pageSizeSetter?`<label class="pagination-size">Por página <select onchange="${pageSizeSetter}(this.value)">${[10,25,50].map(size=>`<option value="${size}" ${Number(pageSize)===size?"selected":""}>${size}</option>`).join("")}</select></label>`:""}`;
}

function openModal(id){
  $(id)?.classList.remove("hidden");
}

function closeModal(id){
  $(id)?.classList.add("hidden");
}
