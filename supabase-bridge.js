/* Cúbica + Supabase
   Etapa 2: autenticación real + catálogo online.
   Productos/categorías/colores se leen desde Supabase.
   El administrador puede migrar el catálogo local actual una sola vez.
*/
(function(){
  const cfg = window.CUBICA_CONFIG || {};
  const url = cfg.supabaseUrl;
  const key = cfg.supabasePublishableKey;
  if(!url || !key || !window.supabase){
    console.warn("Supabase no está configurado.");
    return;
  }

  // Capturar el tipo antes de que Supabase consuma y limpie el hash.
  const recoveryFromUrl = new URLSearchParams(window.location.hash.slice(1)).get("type")==="recovery";
  const callbackParams = new URLSearchParams(window.location.hash.slice(1));
  let callbackFailed = callbackParams.has("error");
  let recoveryPending = recoveryFromUrl || new URLSearchParams(window.location.search||"").get("view")==="reset";
  window.cubicaAuthCallbackBlocked = callbackFailed || recoveryPending;
  const recoveryStorageKey = "cubica_password_recovery_user";
  let recoveryActive = false;
  window.cubicaPasswordRecoveryActive = false;
  const domReady = new Promise(resolve=>{
    if(document.readyState!=="loading") resolve();
    else document.addEventListener("DOMContentLoaded",resolve,{once:true});
  });

  function clearPasswordRecovery(){
    recoveryActive=false;
    window.cubicaPasswordRecoveryActive=false;
    sessionStorage.removeItem(recoveryStorageKey);
    recoveryPending=false;
    callbackFailed=false;
    window.cubicaAuthCallbackBlocked=false;
    if(window.history?.replaceState){
      const destination=new URL(window.location.href);
      if(destination.searchParams.get("view")==="reset")destination.searchParams.delete("view");
      if(new URLSearchParams(destination.hash.slice(1)).has("error"))destination.hash="";
      window.history.replaceState(null,"",destination.href);
    }
  }

  window.cubicaDismissAuthCallback=clearPasswordRecovery;

  const client = window.supabase.createClient(url, key);
  const privacy=window.cubicaSessionPrivacy;
  privacy?.protect(client);
  window.cubicaSupabase = client;

  let catalogLoadedFromSupabase = false;
  let catalogSyncTimer = null;
  let catalogSyncing = false;
  let catalogLoadInProgress = false;
  const productStockBaseline=new Map();

  function setDataBadge(text, mode="ok"){
    if(typeof updateServerBadge === "function") updateServerBadge(text, mode);
  }

  async function profileFor(user){
    if(!user) return null;
    const { data, error } = await client
      .from("profiles")
      .select("id,email,display_name,role")
      .eq("id", user.id)
      .maybeSingle();

    if(error){
      console.error("No se pudo leer el perfil:", error);
      return { id:user.id, email:user.email || "", display_name:user.email || "", role:"customer" };
    }
    return data || { id:user.id, email:user.email || "", display_name:user.email || "", role:"customer" };
  }

  async function adminMfaStatusFor(profile){
    if(profile?.role!=="admin")return {enforcement_enabled:false,current_level:"aal1",verified_factor_count:0,access_allowed:true};
    try{
      const {data,error}=await client.rpc("get_admin_mfa_status");
      if(error)throw error;
      if(data?.is_admin===true)return data;
      throw new Error("Estado MFA administrativo inválido");
    }catch(error){
      // La base sigue siendo la barrera de seguridad. Con MFA obligatorio, la
      // interfaz también falla de forma cerrada si no puede confirmar el estado.
      console.warn("No se pudo consultar el estado MFA administrativo.");
      return {enforcement_enabled:true,current_level:"aal1",verified_factor_count:0,access_allowed:false,status_unavailable:true};
    }
  }

  async function applySupabaseSession(sbSession, showToast=false, ticket=privacy?.begin(sbSession)){
    if(privacy&&(ticket===null||!privacy.current(ticket)))return;
    if(!sbSession?.user){
      session = null;
      localStorage.removeItem(STORAGE.session);
      renderApp();
      window.dispatchEvent(new CustomEvent("cubica:auth-ready",{detail:{role:null}}));
      return;
    }

    const profile = await profileFor(sbSession.user);
    if(privacy&&!privacy.current(ticket))return;
    const adminMfa=await adminMfaStatusFor(profile);
    if(privacy&&!privacy.current(ticket))return;
    const metadata=sbSession.user.user_metadata||{};
    const rawProviders=Array.isArray(sbSession.user.app_metadata?.providers)
      ? sbSession.user.app_metadata.providers
      : [sbSession.user.app_metadata?.provider||metadata.provider||""];
    const authProviders=[...new Set(rawProviders.filter(Boolean))];
    const provider=authProviders.includes("google") && authProviders.includes("email")
      ? "google+email"
      : (authProviders[0]||"");
    session = {
      username: profile?.display_name || metadata.full_name || metadata.name || sbSession.user.email || "usuario",
      email: sbSession.user.email || profile?.email || "",
      role: profile?.role === "admin" ? "admin" : "customer",
      supabaseUserId: sbSession.user.id,
      avatarUrl: metadata.avatar_url || metadata.picture || "",
      avatarPath: metadata.avatar_path || "",
      authProvider: provider,
      authProviders,
      adminMfaEnforcement: adminMfa.enforcement_enabled===true,
      adminMfaAal: adminMfa.current_level||"aal1",
      adminMfaVerifiedFactors: Number(adminMfa.verified_factor_count)||0,
      adminMfaAccessAllowed: adminMfa.access_allowed!==false,
      adminMfaStatusUnavailable: adminMfa.status_unavailable===true
    };
    writeLocal(STORAGE.session, session);
    renderApp();
    window.dispatchEvent(new CustomEvent("cubica:auth-ready",{detail:{role:session.role,mfa:{
      enforced:session.adminMfaEnforcement,aal:session.adminMfaAal,
      verifiedFactors:session.adminMfaVerifiedFactors,accessAllowed:session.adminMfaAccessAllowed
    }}}));
    if(session.role==="admin"&&session.adminMfaEnforcement&&!session.adminMfaAccessAllowed){
      window.dispatchEvent(new CustomEvent("cubica:mfa-required"));
    }
    if(showToast) toast(session.role === "admin" ? "Sesión de administrador iniciada" : "Sesión iniciada");
  }

  async function claimCustomerGuestOrders(){
    if(session?.role!=="customer") return 0;
    try{
      const {data,error}=await client.rpc("claim_my_guest_orders");
      if(error){
        const missing=/claim_my_guest_orders|PGRST202|Could not find the function/i.test(String(error.message||"")+" "+String(error.code||""));
        if(!missing) console.warn("No se pudieron vincular pedidos anteriores:",error);
        return 0;
      }
      return Number(data)||0;
    }catch(err){
      console.warn("No se pudieron vincular pedidos anteriores:",err);
      return 0;
    }
  }
  window.cubicaClaimCustomerGuestOrders=claimCustomerGuestOrders;

  function remoteProductToLocal(row, colorsByProduct, mediaByProduct, previousById){
    const previous = previousById.get(row.id) || {};
    const remoteMedia = mediaByProduct.get(row.id) || [];
    return normalizeProduct({
      id: row.id,
      name: row.name,
      category: row.category || "",
      description: row.description || "",
      price: Number(row.price) || 0,
      stock: Number(row.stock) || 0,
      colorMode: row.color_mode === "multiple" ? "multiple" : "single",
      active: row.active !== false,
      published: row.published !== false,
      sortOrder: Number(row.sort_order)||0,
      createdAt: row.created_at||"",
      updatedAt: row.updated_at||"",
      colors: (colorsByProduct.get(row.id) || []).map(c=>({name:c.name,hex:c.hex})),
      // Las recetas se migran en la próxima etapa. Mientras tanto conservamos
      // la receta local si existe en este navegador y el ID coincide.
      recipe: Array.isArray(previous.recipe) ? previous.recipe : [],
      // Si todavía no hay medios en Supabase, conservamos temporalmente los locales.
      media: remoteMedia.length ? remoteMedia : (Array.isArray(previous.media) ? previous.media : [])
    });
  }

  async function fetchProductsCompat(){
    const admin=session?.role==="admin"&&window.cubicaAdminMfaAccessAllowed?.()===true;
    let query=client.from("products").select("id,name,category,description,price,stock,color_mode,active,published,sort_order,created_at,updated_at");
    if(!admin)query=query.eq("active",true);
    let result=await query.order("created_at", { ascending:true }).order("id",{ascending:true});

    if(result.error && /published|sort_order|updated_at|column .* does not exist/i.test(String(result.error.message||""))){
      query=client.from("products").select("id,name,category,description,price,stock,color_mode,active,sort_order,created_at");
      if(!admin)query=query.eq("active",true);
      result=await query.order("created_at", { ascending:true }).order("id",{ascending:true});
    }
    return result;
  }

  async function loadCatalogFromSupabase(){
    if(catalogLoadInProgress) return;
    catalogLoadInProgress = true;
    window.cubicaCatalogState="loading";
    try{
      setDataBadge("Datos: Supabase…","pending");

      const [{data:rows,error:productError},{data:categoryRows,error:categoryError}] = await Promise.all([
        fetchProductsCompat(),
        client.from("product_categories").select("name,sort_order,active").order("sort_order").order("name")
      ]);

      if(productError) throw productError;
      if(categoryError) throw categoryError;
      productCategories=(categoryRows||[]).map((category,index)=>({name:category.name,sortOrder:Number(category.sort_order)||((index+1)*10),active:category.active!==false}));
      writeLocal(STORAGE.productCategories,productCategories);

      if(!rows?.length){
        catalogLoadedFromSupabase = false;
        setDataBadge("Supabase: catálogo pendiente","warn");
        window.cubicaCatalogState="ready";
        window.cubicaCatalogEmpty=true;
        window.dispatchEvent(new CustomEvent("cubica:catalog-ready"));
        if(session?.role==="admin"&&window.cubicaAdminMfaAccessAllowed?.()===true){renderFinishedStock();renderFinishedCategoryManager?.();}

        if(session?.role === "admin" && window.cubicaAdminMfaAccessAllowed?.()===true && !sessionStorage.getItem("cubica_catalog_migration_prompted")){
          sessionStorage.setItem("cubica_catalog_migration_prompted","1");
          setTimeout(async()=>{
            if(!confirm("La base de productos de Supabase está vacía. ¿Migrar ahora el catálogo actual de este navegador a Supabase?")) return;
            try{
              await migrateProductsToSupabase();
            }catch(err){
              console.error(err);
              toast("No se pudo migrar el catálogo: "+(err.message||"error desconocido"));
            }
          },300);
        }
        return;
      }

      const ids = rows.map(r=>r.id);
      productStockBaseline.clear();
      for(const row of rows)productStockBaseline.set(String(row.id),Number(row.stock));
      const previousById = new Map((products||[]).map(p=>[p.id,p]));

      const [{data:colors,error:colorError},{data:media,error:mediaError}] = await Promise.all([
        client.from("product_colors").select("product_id,name,hex,sort_order").in("product_id",ids).order("sort_order"),
        client.from("product_media").select("product_id,media_type,storage_path,public_url,file_name,sort_order").in("product_id",ids).order("sort_order")
      ]);
      if(colorError) throw colorError;
      if(mediaError) throw mediaError;

      const colorsByProduct = new Map();
      for(const c of colors||[]){
        if(!colorsByProduct.has(c.product_id)) colorsByProduct.set(c.product_id,[]);
        colorsByProduct.get(c.product_id).push(c);
      }

      const mediaByProduct = new Map();
      for(const m of media||[]){
        if(!m.public_url) continue;
        if(!mediaByProduct.has(m.product_id)) mediaByProduct.set(m.product_id,[]);
        const storagePath=m.storage_path||"";
        const socialMatch=storagePath.match(/^external\/social\/(youtube|instagram|tiktok)\//);
        mediaByProduct.get(m.product_id).push({
          id:"remote-"+m.product_id+"-"+m.sort_order,
          type:socialMatch?"social":m.media_type,
          src:m.public_url,
          name:m.file_name||"",
          storagePath,
          source:socialMatch?"social":storagePath.startsWith("external/")?"url":"storage",
          provider:socialMatch?socialMatch[1]:""
        });
      }

      products = rows.map((r,i)=>{
        const p=remoteProductToLocal(r,colorsByProduct,mediaByProduct,previousById);
        if(!(p.sortOrder>0)) p.sortOrder=(i+1)*10;
        return p;
      });
      writeLocal(STORAGE.products,products);
      catalogLoadedFromSupabase = true;
      window.cubicaCatalogEmpty=false;
      window.cubicaCatalogState="ready";
      window.dispatchEvent(new CustomEvent("cubica:catalog-ready"));
      setDataBadge("Datos: Supabase","ok");
      renderProducts();
      window.cubicaOpenProductLink?.();
      if(session?.role==="admin"&&window.cubicaAdminMfaAccessAllowed?.()===true) renderFinishedStock();
    }catch(err){
      console.error("Catálogo Supabase",err);
      window.cubicaCatalogState="error";
      window.dispatchEvent(new CustomEvent("cubica:catalog-error"));
      catalogLoadedFromSupabase = false;
      setDataBadge("Supabase: sin conexión","error");
    }finally{
      catalogLoadInProgress = false;
    }
  }

  function productRows(list){
    return list.map(p=>({
      id:String(p.id),
      name:String(p.name||""),
      category:p.category||null,
      description:String(p.description||""),
      price:Number(p.price)||0,
      stock:Math.max(0,Math.trunc(Number(p.stock)||0)),
      color_mode:p.colorMode==="multiple"?"multiple":"single",
      sort_order:Number(p.sortOrder)||0,
      active:p.active!==false,
      published:p.published===true
    }));
  }

  async function manageProductCategory(action,name,{newName=null,active=null}={}){
    if(session?.role!=="admin"||window.cubicaAdminMfaAccessAllowed?.()!==true)throw new Error("Verificá tu segundo factor para administrar categorías.");
    const {data,error}=await client.rpc("manage_admin_product_category",{
      p_action:String(action||""),p_name:String(name||""),p_new_name:newName===null?null:String(newName),p_active:active===null?null:active===true
    });
    if(error)throw error;
    await loadCatalogFromSupabase();
    return data;
  }
  window.cubicaManageProductCategory=manageProductCategory;
  window.cubicaPreviewProductCategoryDelete=async function(name){
    if(session?.role!=="admin"||window.cubicaAdminMfaAccessAllowed?.()!==true)throw new Error("Verificá tu segundo factor para administrar categorías.");
    const {data,error}=await client.rpc("get_admin_product_category_delete_preview",{p_name:String(name||"")});
    if(error)throw error;
    return data;
  };

  function isManagedProductMediaPath(path){
    return typeof path==="string" && path.startsWith("products/");
  }

  async function removeStoragePaths(paths){
    const unique=[...new Set((paths||[]).filter(isManagedProductMediaPath))];
    if(!unique.length) return;
    const {error}=await client.storage.from("product-media").remove(unique);
    if(error) throw error;
  }

  async function syncProductChildren(list){
    for(const p of list){
      let r=await client.from("product_colors").delete().eq("product_id",String(p.id));
      if(r.error) throw r.error;
      const colors=(Array.isArray(p.colors)?p.colors:[])
        .filter(c=>c?.name)
        .map((c,i)=>({product_id:String(p.id),name:String(c.name),hex:/^#[0-9a-f]{6}$/i.test(c.hex||"")?c.hex:"#ffffff",sort_order:i}));
      if(colors.length){
        r=await client.from("product_colors").insert(colors);
        if(r.error) throw r.error;
      }

      // Cada medio puede venir de Supabase Storage o de una URL externa.
      // Si se quitó un archivo gestionado por Storage, borramos también el archivo físico
      // después de actualizar correctamente las referencias en la base.
      const {data:previousMedia,error:previousMediaError}=await client
        .from("product_media")
        .select("storage_path")
        .eq("product_id",String(p.id));
      if(previousMediaError) throw previousMediaError;

      const media=(Array.isArray(p.media)?p.media:[])
        .filter(m=>m?.src && !String(m.src).startsWith("data:"))
        .map((m,i)=>({
          product_id:String(p.id),
          // La tabla mantiene media_type image/video; los embeds sociales se distinguen por storage_path.
          media_type:(m.type==="video"||m.type==="social")?"video":"image",
          storage_path:String(
            m.storagePath ||
            (m.type==="social" && m.provider
              ? `external/social/${m.provider}/${p.id}-${i}`
              : `external/${p.id}/${i}`)
          ),
          public_url:String(m.src),
          file_name:String(m.name||""),
          sort_order:i
        }));

      r=await client.from("product_media").delete().eq("product_id",String(p.id));
      if(r.error) throw r.error;
      if(media.length){
        r=await client.from("product_media").insert(media);
        if(r.error) throw r.error;
      }

      const keepPaths=new Set(media.map(m=>m.storage_path).filter(isManagedProductMediaPath));
      const orphanPaths=(previousMedia||[])
        .map(m=>m.storage_path)
        .filter(path=>isManagedProductMediaPath(path) && !keepPaths.has(path));
      await removeStoragePaths(orphanPaths);
    }
  }

  async function saveProductsToSupabase(list,{removeMissing=true}={}){
    if(session?.role!=="admin"||!window.cubicaAdminMfaAccessAllowed?.()) return;
    if(catalogSyncing) return;
    catalogSyncing=true;
    try{
      if(removeMissing){
        const {data:existing,error}=await client.from("products").select("id");
        if(error) throw error;
        const keep=new Set(list.map(p=>String(p.id)));
        const remove=(existing||[]).map(x=>x.id).filter(id=>!keep.has(String(id)));
        if(remove.length){
          const {data:removedMedia,error:removedMediaError}=await client
            .from("product_media")
            .select("storage_path")
            .in("product_id",remove);
          if(removedMediaError) throw removedMediaError;

          const d=await client.from("products").delete().in("id",remove);
          if(d.error) throw d.error;

          await removeStoragePaths((removedMedia||[]).map(m=>m.storage_path));
        }
      }

      const rows=productRows(list);
      if(rows.length){
        for(const row of rows){
          const expected=productStockBaseline.get(row.id);
          const changeStock=expected===undefined||row.stock!==expected;
          const {error}=await client.rpc("save_admin_inventory_row",{p_table:"products",p_row:row,p_expected:expected??null,p_change_stock:changeStock});
          if(error)throw error;
          if(changeStock)productStockBaseline.set(row.id,row.stock);
        }
      }
      await syncProductChildren(list);
      catalogLoadedFromSupabase=true;
      setDataBadge("Datos: Supabase","ok");
    }finally{
      catalogSyncing=false;
    }
  }

  window.loadCubicaCatalogFromSupabase=loadCatalogFromSupabase;
  window.flushCubicaCatalog=async()=>{
    if(catalogSyncing)throw new Error("Esperá a que termine de guardar el catálogo.");
    if(catalogSyncTimer){clearTimeout(catalogSyncTimer);catalogSyncTimer=null;await saveProductsToSupabase(products,{removeMissing:true});}
  };

  async function uploadProductMedia(file,type){
    if(session?.role!=="admin"||!window.cubicaAdminMfaAccessAllowed?.()) throw new Error("Verificá tu segundo factor para subir archivos.");
    if(!file) throw new Error("Archivo inválido.");

    const allowedImage=["image/jpeg","image/png","image/webp"];
    const allowedVideo=["video/mp4","video/webm"];
    const allowed=type==="video"?allowedVideo:allowedImage;
    const max=type==="video"?8*1024*1024:5*1024*1024;

    if(!allowed.includes(file.type)) throw new Error("Formato de archivo no permitido.");
    if(file.size>max) throw new Error(`${file.name} supera el límite de ${Math.round(max/1024/1024)} MB.`);

    const ext=(file.name.split(".").pop()|| (type==="video"?"mp4":"jpg")).toLowerCase().replace(/[^a-z0-9]/g,"");
    const token=(globalThis.crypto?.randomUUID?.()||Math.random().toString(36).slice(2)).replace(/-/g,"");
    const path=`products/${session.supabaseUserId||"admin"}/${Date.now()}-${token}.${ext}`;

    const {error}=await client.storage.from("product-media").upload(path,file,{
      cacheControl:"3600",
      upsert:false,
      contentType:file.type
    });
    if(error) throw error;

    const {data}=client.storage.from("product-media").getPublicUrl(path);
    if(!data?.publicUrl) throw new Error("No se pudo obtener la URL pública del archivo.");

    return {
      id:"m"+Date.now().toString(36)+Math.random().toString(36).slice(2,7),
      type:type==="video"?"video":"image",
      src:data.publicUrl,
      name:file.name,
      storagePath:path,
      source:"storage"
    };
  }
  window.cubicaUploadProductMedia=uploadProductMedia;

  async function uploadProfileAvatar(file){
    if(session?.role!=="admin"||!window.cubicaAdminMfaAccessAllowed?.()) throw new Error("Verificá tu segundo factor para cambiar la foto de perfil.");
    if(!file) throw new Error("Archivo inválido.");
    const allowed=["image/jpeg","image/png","image/webp"];
    if(!allowed.includes(file.type)) throw new Error("Usá una imagen JPG, PNG o WEBP.");
    if(file.size>3*1024*1024) throw new Error("La foto de perfil no puede superar 3 MB.");

    const ext=(file.name.split(".").pop()||"jpg").toLowerCase().replace(/[^a-z0-9]/g,"");
    const token=(globalThis.crypto?.randomUUID?.()||Math.random().toString(36).slice(2)).replace(/-/g,"");
    const path=`profiles/${session.supabaseUserId}/avatar-${Date.now()}-${token}.${ext}`;
    const oldPath=session.avatarPath||"";

    const {error:uploadError}=await client.storage.from("product-media").upload(path,file,{
      cacheControl:"3600",
      upsert:false,
      contentType:file.type
    });
    if(uploadError) throw uploadError;

    const {data:publicData}=client.storage.from("product-media").getPublicUrl(path);
    const publicUrl=publicData?.publicUrl;
    if(!publicUrl){
      await client.storage.from("product-media").remove([path]).catch(()=>{});
      throw new Error("No se pudo obtener la URL de la foto.");
    }

    const {data:updateData,error:updateError}=await client.auth.updateUser({
      data:{avatar_url:publicUrl,avatar_path:path}
    });
    if(updateError){
      await client.storage.from("product-media").remove([path]).catch(()=>{});
      throw updateError;
    }

    if(oldPath && oldPath!==path && oldPath.startsWith("profiles/")){
      const {error:removeError}=await client.storage.from("product-media").remove([oldPath]);
      if(removeError) console.warn("No se pudo borrar el avatar anterior:",removeError);
    }

    session.avatarUrl=publicUrl;
    session.avatarPath=path;
    writeLocal(STORAGE.session,session);
    return {publicUrl,path,user:updateData?.user||null};
  }
  window.cubicaUploadProfileAvatar=uploadProfileAvatar;

  async function migrateProductsToSupabase(){
    if(session?.role!=="admin"||!window.cubicaAdminMfaAccessAllowed?.()) throw new Error("Verificá tu segundo factor para migrar productos.");
    if(!Array.isArray(products)||!products.length) throw new Error("No hay productos locales para migrar.");
    setDataBadge("Supabase: migrando…","pending");
    await saveProductsToSupabase(products,{removeMissing:false});
    await loadCatalogFromSupabase();
    toast("Catálogo migrado a Supabase correctamente.");
  }
  window.migrateCubicaProductsToSupabase=migrateProductsToSupabase;

  // Cada cambio de productos hecho desde el panel admin se replica a Supabase.
  window.cubicaOnLocalWrite = function(key,value){
    if(key!==STORAGE.products || session?.role!=="admin"||!window.cubicaAdminMfaAccessAllowed?.()) return;
    clearTimeout(catalogSyncTimer);
    catalogSyncTimer=setTimeout(async()=>{
      catalogSyncTimer=null;
      try{
        await saveProductsToSupabase(value,{removeMissing:true});
      }catch(err){
        console.error("Sincronización de productos",err);
        setDataBadge("Supabase: sin sincronizar","error");
        toast("El cambio quedó local, pero no pudo sincronizarse con Supabase.");
      }
    },500);
  };

  function authRedirectUrl(){
    return window.cubicaAuthRedirectUrl?.() || window.location.origin+window.location.pathname;
  }

  async function signInWithGoogle(){
    const {data,error}=await client.auth.signInWithOAuth({
      provider:"google",
      options:{
        redirectTo:authRedirectUrl(),
        queryParams:{prompt:"select_account"}
      }
    });
    if(error) throw error;
    return data;
  }

  async function signInWithEmail(email,password){
    const {data,error}=await client.auth.signInWithPassword({email,password});
    if(error) throw error;
    await applySupabaseSession(data.session,true);
    if(session?.role==="customer") await claimCustomerGuestOrders();
    if(!catalogLoadedFromSupabase) await loadCatalogFromSupabase();
    return data;
  }

  async function signUpWithEmail(name,email,password){
    const {data,error}=await client.auth.signUp({
      email,
      password,
      options:{
        emailRedirectTo:authRedirectUrl(),
        data:{full_name:name,name}
      }
    });
    if(error) throw error;
    if(data.session){
      await applySupabaseSession(data.session,true);
      if(session?.role==="customer") await claimCustomerGuestOrders();
    }
    return data;
  }

  async function sendPasswordReset(email){
    const {data,error}=await client.auth.resetPasswordForEmail(email,{
      redirectTo:window.location.origin+window.location.pathname+"?view=reset"
    });
    if(error) throw error;
    return data;
  }

  async function updatePassword(password){
    if(!recoveryActive || callbackFailed)throw new Error("Recovery session required");
    const {data,error}=await client.auth.updateUser({password});
    if(error) throw error;
    clearPasswordRecovery();
    return data;
  }

  async function signOutCubica(){
    privacy?.end();
    const {error}=await client.auth.signOut();
    if(error) throw error;
    clearPasswordRecovery();
    session=null;
    localStorage.removeItem(STORAGE.session);
    renderApp();
    window.dispatchEvent(new CustomEvent("cubica:auth-ready",{detail:{role:null}}));
  }

  window.cubicaSignInWithGoogle=signInWithGoogle;
  window.cubicaSignInWithEmail=signInWithEmail;
  window.cubicaSignUpWithEmail=signUpWithEmail;
  window.cubicaSendPasswordReset=sendPasswordReset;
  window.cubicaUpdatePassword=updatePassword;
  window.cubicaSignOut=signOutCubica;
  window.cubicaRefreshSupabaseSession=async function(){
    const ticket=privacy?.capture();
    const {data,error}=await client.auth.getSession();
    if(error)throw error;
    if(privacy&&!privacy.current(ticket)){await authQueue;return null;}
    await applySupabaseSession(data.session,false);
    await authQueue;
    return data.session;
  };

  // Suscribirse antes de getSession o consultas: PASSWORD_RECOVERY no se repite.
  // Diferir el trabajo para liberar el bloqueo interno de Auth antes de usar su API.
  let authQueue=Promise.resolve();
  let observedAuthUser=null;
  client.auth.onAuthStateChange((event,newSession)=>{
    const userId=newSession?.user?.id||null;
    const effectiveSignIn=event==="SIGNED_IN"&&userId!==null&&userId!==observedAuthUser;
    observedAuthUser=userId;
    const ticket=privacy?.begin(newSession,event);
    if(event==="SIGNED_OUT"){
      clearPasswordRecovery();
    }else if(!callbackFailed && userId && (event==="PASSWORD_RECOVERY" ||
      (event==="INITIAL_SESSION" && (recoveryFromUrl || sessionStorage.getItem(recoveryStorageKey)===userId)))){
      recoveryActive=true;
      window.cubicaPasswordRecoveryActive=true;
      recoveryPending=false;
      window.cubicaAuthCallbackBlocked=true;
      sessionStorage.setItem(recoveryStorageKey,userId);
    }else if(recoveryActive && sessionStorage.getItem(recoveryStorageKey)!==userId){
      clearPasswordRecovery();
    }
    const authDeferred=new Promise(resolve=>setTimeout(resolve,0));
    authQueue=authQueue.then(()=>authDeferred).then(async()=>{
        await domReady;
        if(privacy&&(ticket===null||!privacy.current(ticket)))return;
        if(callbackFailed || (recoveryPending && !recoveryActive)){
          window.dispatchEvent(new CustomEvent("cubica:recovery-invalid"));
          return;
        }
        await applySupabaseSession(newSession,false,ticket);
        if(privacy&&!privacy.current(ticket))return;
        if(recoveryActive && newSession?.user){
          window.dispatchEvent(new CustomEvent("cubica:password-recovery"));
          return;
        }
        if(newSession?.user && session?.role==="customer"){
          const claimed=await claimCustomerGuestOrders();
          if(event==="SIGNED_IN" && claimed>0){
            toast(`Vinculamos ${claimed} pedido${claimed===1?"":"s"} anterior${claimed===1?"":"es"} a tu cuenta.`);
          }
        }
        if((session?.role==="admin"&&window.cubicaAdminMfaAccessAllowed?.()===true)||!newSession?.user||!catalogLoadedFromSupabase) await loadCatalogFromSupabase();
        if(!recoveryActive && (event==="INITIAL_SESSION"||effectiveSignIn)){
          const opened=window.cubicaOpenCheckoutLink?.()||window.cubicaOpenOrdersLink?.()||window.cubicaOpenProductLink?.();
          if(!opened && event==="SIGNED_IN" && session?.role==="customer") showSection("store");
        }
      }).catch(err=>console.error("No se pudo sincronizar la sesión",err));
  });

  document.addEventListener("DOMContentLoaded",()=>{
    loadCatalogFromSupabase();
  });
})();
