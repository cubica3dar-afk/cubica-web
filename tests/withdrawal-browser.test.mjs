// Local browser only: fresh Chrome profile, loopback HTTP, synthetic RPC, external requests blocked.
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';
const root=process.cwd(),run=fs.mkdtempSync(path.join(root,'outputs/withdrawal-browser-')),calls=[],received=new Map();let lose=true;
const server=http.createServer(async(req,res)=>{const url=new URL(req.url,'http://localhost');res.setHeader('Cache-Control','no-store');
 if(url.pathname==='/github-config.js'){res.setHeader('Content-Type','application/javascript');return res.end('window.CUBICA_CONFIG={supabaseUrl:location.origin,withdrawalContact:"qa@example.invalid"};');}
 if(url.pathname==='/js/withdrawal-config.js'){res.setHeader('Content-Type','application/javascript');return res.end('window.CUBICA_WITHDRAWAL_CONFIG={withdrawalContact:"qa@example.invalid"};');}
 if(url.pathname==='/functions/v1/withdrawal'){let text='';for await(const b of req)text+=b;const body=JSON.parse(text);calls.push(body);res.setHeader('Content-Type','application/json');if(body.action==='receive'){received.set(body.id,{code:'ARR-SYNTHETIC-QA',received_at:'2026-12-12T12:00:00Z',identity_verified:true,state:'closed',resolution:'SENSITIVE_SENTINEL'});if(lose){lose=false;res.statusCode=503;return res.end('{}');}}return res.end(JSON.stringify({receipt:received.get(body.id)||null}));}
 if(url.pathname==='/admin-qa'){res.setHeader('Content-Type','text/html');return res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/css/withdrawal.css"><body class="withdrawal-page"><main><h1>Solicitudes de arrepentimiento · QA</h1><div id="withdrawal-admin-content"></div></main><script>let session={role:'admin',supabaseUserId:'qa-owner'};window.qaCalls=[];window.cubicaAdminMfaAccessAllowed=()=>true;window.cubicaSupabase={rpc:async(n,a)=>{qaCalls.push({n,a});if(n==='admin_withdrawal_intake')return {data:{request:{code:'ARR-QA-EXTERNAL',id:'11111111-1111-4111-8111-111111111111'}}};if(n==='admin_withdrawal_action')return {error:{message:'synthetic uncertain'}};if(n==='admin_withdrawal_detail'&&window.qaEvidenceDetail)return {data:qaEvidenceDetail};if(n==='admin_withdrawal_detail'&&window.qaHold===a.p_id)await new Promise(r=>{window.qaRelease=r});if(n==='admin_withdrawals')return {data:{items:[{id:'11111111-1111-4111-8111-111111111111',code:'ARR-SYNTHETIC',email:'qa@example.invalid',state:'received',received_at:'2026-12-12T12:00:00Z',version:1,communication_alert:true},{id:'22222222-2222-4222-8222-222222222222',code:'ARR-SYNTHETIC-2',email:'qa2@example.invalid',state:'received',version:1}]}};return {data:{request:{id:a.p_id,code:a.p_id.startsWith('1111')?'ARR-SYNTHETIC':'ARR-SYNTHETIC-2',email:'qa@example.invalid',version:1,state:'received'},history:[],mail:[],financial_links:[]}}}};</script><script src="/js/withdrawal-attempts.js"></script>${url.searchParams.has("intake")?'<script src="/js/withdrawal-admin-intake.js"></script>':''}<script src="/js/withdrawal-admin.js"></script><script>cubicaWithdrawalAdmin.load();</script>`);}
 const file=path.resolve(root,'.'+decodeURIComponent(url.pathname));if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.statusCode=404;return res.end();}res.setHeader('Content-Type',file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'application/javascript');res.end(fs.readFileSync(file));});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const chrome=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--disable-popup-blocking','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--metrics-recording-only','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',`--user-data-dir=${path.join(run,'profile')}`,'--remote-debugging-port=0','about:blank'],{windowsHide:true,stdio:'ignore'});
let ws,seq=0;const pending=new Map(),errors=[],passed=[];const wait=ms=>new Promise(r=>setTimeout(r,ms));
const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq,t=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method));},15000);pending.set(id,{resolve:v=>{clearTimeout(t);resolve(v);},reject});ws.send(JSON.stringify({id,method,params}));});
const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,userGesture:true,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;};
const until=async e=>{for(let i=0;i<80;i++){if(await evaluate(e))return;await wait(100);}throw Error('UI timeout '+e);};
const check=async(n,fn)=>{await fn();passed.push(n);console.log('PASS '+n);};const shot=async(n,width)=>{await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<500});await wait(100);assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);const p=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});fs.writeFileSync(path.join(run,n+'.png'),Buffer.from(p.data,'base64'));};
try{
 const portFile=path.join(run,'profile/DevToolsActivePort');for(let i=0;i<100&&!fs.existsSync(portFile);i++)await wait(100);const port=Number(fs.readFileSync(portFile,'utf8').split('\n')[0]);const tabs=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}return;}if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text);if(m.method==='Fetch.requestPaused'){const ok=m.params.request.url.startsWith(origin+'/');call(ok?'Fetch.continueRequest':'Fetch.failRequest',ok?{requestId:m.params.requestId}:{requestId:m.params.requestId,errorReason:'BlockedByClient'}).catch(()=>{});}};
 await call('Runtime.enable');await call('Page.enable');await call('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});await call('Page.navigate',{url:origin+'/arrepentimiento.html'});await until("!!document.getElementById('withdrawal-form')?.onsubmit");
 await check('desktop and mobile 390px fit, labels and alternate channel present',async()=>{await shot('public-desktop',1280);await shot('public-mobile',390);assert.equal(await evaluate("document.querySelector('[name=order]').required"),false);assert.equal(await evaluate("document.querySelector('[name=description]').required"),false);assert.equal(await evaluate("document.querySelector('#wd-alternative a').href"),'mailto:qa@example.invalid');});
 await check('double click sends one request; lost response preserves identity and private form',async()=>{await evaluate("document.querySelector('[name=email]').value='synthetic@example.invalid';document.querySelector('#withdrawal-form').requestSubmit();document.querySelector('#withdrawal-form').requestSubmit()");await until("document.querySelector('#wd-status').textContent.includes('No pudimos')");assert.equal(calls.filter(c=>c.action==='receive').length,1);assert.equal(await evaluate("document.querySelector('[name=email]').value"),'synthetic@example.invalid');const marker=JSON.parse(await evaluate("localStorage.getItem('cubica.withdrawal.attempt.v1')"));assert.deepEqual(Object.keys(marker).sort(),['access','id']);});
 await check('reload and lookup recover receipt without resubmitting; copy/download available',async()=>{await evaluate('window.qaReloadMarker=true');await call('Page.reload');await until("typeof window.qaReloadMarker==='undefined' && document.readyState==='complete'");await until("!!document.getElementById('recover')?.onclick");await evaluate("document.getElementById('recover').click()");await until("!document.querySelector('#wd-receipt').hidden");assert.equal(calls.filter(c=>c.action==='receive').length,1);assert.equal(calls.at(-1).action,'lookup');assert.equal(await evaluate("document.getElementById('download').hidden"),false);await shot('receipt-mobile',390);});
 await check('verification fragment removed before request; no automatic token consumption',async()=>{const before=calls.length;await call('Page.navigate',{url:origin+'/arrepentimiento.html#id=11111111-1111-4111-8111-111111111111&verify='+'b'.repeat(64)});await until("!document.getElementById('verification')?.hidden");assert.equal(await evaluate('location.hash'),'');assert.equal(calls.length,before);});
 await call('Page.navigate',{url:origin+'/admin-qa'});await until("!!document.querySelector('.wd-admin article')");
 await check('admin list/filter and detail render with alert, desktop/mobile',async()=>{await evaluate("document.querySelector('.wd-admin article button').click()");await until("!!document.querySelector('.wd-admin form')?.onsubmit");await shot('admin-desktop',1280);await shot('admin-mobile',390);});

 await check('late detail cannot replace another request; session reaffirmation preserves fields',async()=>{await evaluate("window.qaHold='11111111-1111-4111-8111-111111111111';document.querySelectorAll('.wd-admin article button')[0].click();document.querySelectorAll('.wd-admin article button')[1].click()");await until("document.querySelector('.wd-admin h3')?.textContent==='ARR-SYNTHETIC-2'");await until("typeof qaRelease==='function'");await evaluate("qaRelease();qaHold=null");await wait(100);assert.equal(await evaluate("document.querySelector('.wd-admin h3').textContent"),'ARR-SYNTHETIC-2');await evaluate("document.querySelector('[name=reason]').value='Synthetic pending edit';dispatchEvent(new Event('cubica:auth-ready'))");assert.equal(await evaluate("document.querySelector('[name=reason]').value"),'Synthetic pending edit');});
 await check('ambiguous admin operation keeps only UUID; changing request never reuses it',async()=>{await evaluate("window.confirm=()=>true;document.querySelector('.wd-admin form').requestSubmit()");await until("document.querySelector('[role=status]').textContent.includes('Resultado no confirmado')");const before=await evaluate("qaCalls.filter(c=>c.n==='admin_withdrawal_action').at(-1).a");assert.equal(before.p_id,'22222222-2222-4222-8222-222222222222');const stored=await evaluate("localStorage.getItem('cubica.withdrawal.admin.qa-owner.22222222-2222-4222-8222-222222222222')");assert.equal(stored,before.p_operation);await evaluate("document.querySelectorAll('.wd-admin article button')[0].click()");await until("document.querySelector('.wd-admin h3')?.textContent==='ARR-SYNTHETIC'");await evaluate("document.querySelector('[name=reason]').value='Other synthetic action';document.querySelector('.wd-admin form').requestSubmit()");await until("document.querySelector('[role=status]').textContent.includes('Resultado no confirmado')");const after=await evaluate("qaCalls.filter(c=>c.n==='admin_withdrawal_action').at(-1).a");assert.equal(after.p_id,'11111111-1111-4111-8111-111111111111');assert.notEqual(after.p_operation,before.p_operation);});
 await check('reload requires reconciliation; no replay with edited data',async()=>{await evaluate('window.qaReloadMarker=true');await call('Page.reload');await until("typeof window.qaReloadMarker==='undefined' && document.readyState==='complete'");await until("!!document.querySelector('.wd-admin article')");await evaluate("document.querySelector('.wd-admin article button').click()");await until("!!document.querySelector('.wd-admin form')?.onsubmit");await evaluate("window.confirm=()=>true;document.querySelector('[name=reason]').value='Changed after reload';document.querySelector('.wd-admin form').requestSubmit()");await until("document.querySelector('[role=status]').textContent.includes('Conciliá')");assert.equal(await evaluate("qaCalls.some(c=>c.n==='admin_withdrawal_action')"),false);await evaluate("localStorage.removeItem('cubica.withdrawal.admin.qa-owner.11111111-1111-4111-8111-111111111111')");});
 await check('cancel admin action sends no write; logout clears private DOM',async()=>{await evaluate("window.confirm=()=>false;document.querySelector('[name=reason]').value='Synthetic reason';document.querySelector('.wd-admin form').requestSubmit()");await wait(50);assert.equal(await evaluate("qaCalls.some(c=>c.n==='admin_withdrawal_action')"),false);await evaluate("session=null;window.dispatchEvent(new Event('cubica:auth-ready'))");assert.equal(await evaluate("document.getElementById('withdrawal-admin-content').textContent"),'');});

 await check('customer and administrator AAL1 cannot load the admin panel',async()=>{const before=await evaluate('qaCalls.length');await evaluate("(async()=>{session={role:'client',supabaseUserId:'synthetic-client'};await cubicaWithdrawalAdmin.load();session={role:'admin',supabaseUserId:'qa-owner'};cubicaAdminMfaAccessAllowed=()=>false;await cubicaWithdrawalAdmin.load();})()");assert.equal(await evaluate('qaCalls.length'),before);assert.equal(await evaluate("document.getElementById('withdrawal-admin-content').textContent"),'');});
 // Two independent documents share a fresh browser profile. They execute the real handlers.
 const reloadPublicPair = async () => {
   await call('Page.navigate', {url: origin + '/arrepentimiento.html'});
   await until("!!document.querySelector('#withdrawal-form')?.onsubmit");
   await evaluate("localStorage.removeItem('cubica.withdrawal.attempt.v1'); window.qaSecond=window.open('/arrepentimiento.html','qaSecond'); true");
   await until("!!qaSecond?.document.querySelector('#withdrawal-form')?.onsubmit");
 };
 const submitBoth = `for(const page of [window,qaSecond]){page.confirm=()=>true;page.document.querySelector('[name=email]').value='pair@example.invalid';page.document.getElementById('withdrawal-form').requestSubmit();}`;
 let holdReceipt;
 await reloadPublicPair();
 await check('two existing tabs submit together with one identity; forget invalidates delayed responses in both', async () => {
   const before = calls.length;
   await evaluate("for(const page of [window,qaSecond]){const orig=page.fetch.bind(page);page.fetch=async(...args)=>{const response=await orig(...args);if(JSON.parse(args[1].body).action==='receive')await new Promise(resolve=>page.qaResume=resolve);return response;};}");
   await evaluate(submitBoth);
   await until("!!window.qaResume || !!qaSecond.qaResume");
   const receives = calls.slice(before).filter(c => c.action === 'receive');
   assert.equal(receives.length,1);
   assert.equal(new Set(calls.slice(before).map(c=>c.id)).size,1);
   await until("!document.getElementById('forget').hidden && !qaSecond.document.getElementById('forget').hidden");
   await evaluate("document.getElementById('forget').click();true");
   await until("localStorage.getItem('cubica.withdrawal.attempt.v1')===null && qaSecond.document.getElementById('forget').hidden");
   await evaluate("(window.qaResume||qaSecond.qaResume)();true");
   await wait(100);
   assert.equal(await evaluate("document.getElementById('wd-receipt').textContent+qaSecond.document.getElementById('wd-receipt').textContent"),'');
   assert.ok(received.has(receives[0].id));
   assert.equal(await evaluate("Boolean(localStorage.getItem('cubica.withdrawal.attempt.v1'))"),false);
 });
 await check('explicit independent requests can reuse an email; receipt excludes mocked sensitive resolution and email',async()=>{
   await evaluate("window.qaSecond.close();");
   await reloadPublicPair();
   for (let i=0;i<2;i++) {
     if (i) {
       await evaluate("window.confirm=()=>true; document.getElementById('new-request').click()");
       await until("!document.getElementById('withdrawal-form').hidden && !localStorage.getItem('cubica.withdrawal.attempt.v1')");
     }
     const before=calls.length;
     await evaluate("document.querySelector('[name=email]').value='pair@example.invalid';document.getElementById('withdrawal-form').requestSubmit()");
     await until("!document.getElementById('wd-receipt').hidden");
     assert.equal(calls.slice(before).filter(c=>c.action==='receive').length,1);
     const value=await evaluate("document.getElementById('wd-receipt').textContent");
     assert.doesNotMatch(value,/SENSITIVE_SENTINEL|pair@example|Identidad|Estado/);
     if (!i) holdReceipt=calls.at(-1).id; else assert.notEqual(calls.at(-1).id,holdReceipt);
   }
 });
 await check('two admin tabs cannot overwrite an outstanding marker; logout discards a delayed response',async()=>{
   await evaluate("qaSecond.close();true");
   await call('Page.navigate',{url:origin+'/admin-qa'});
   await until("!!document.querySelector('.wd-admin article button')");
   await evaluate("localStorage.removeItem('cubica.withdrawal.admin.qa-owner.11111111-1111-4111-8111-111111111111');window.qaSecond=window.open('/admin-qa','qaSecond');true");
   await until("!!qaSecond?.document.querySelector('.wd-admin article button')");
   await evaluate("for(const page of [window,qaSecond]){page.confirm=()=>true;page.document.querySelector('.wd-admin article button').click();}");
   await until("!!document.querySelector('.wd-admin form')?.onsubmit && !!qaSecond.document.querySelector('.wd-admin form')?.onsubmit");
   await evaluate("for(const page of [window,qaSecond]){const orig=page.cubicaSupabase.rpc.bind(page.cubicaSupabase);page.cubicaSupabase.rpc=async(n,a)=>{if(n==='admin_withdrawal_action'){page.qaFinishing=a; await new Promise(resolve=>page.qaFinish=resolve);return {data:{}};}return orig(n,a);};page.document.querySelector('[name=reason]').value='Synthetic concurrent operations';page.document.querySelector('.wd-admin form').requestSubmit();}");
   await until("!!window.qaFinish || !!qaSecond.qaFinish");
   await wait(100);
   assert.equal(await evaluate("Number(!!window.qaFinish)+Number(!!qaSecond.qaFinish)"),1);
   const key='cubica.withdrawal.admin.qa-owner.11111111-1111-4111-8111-111111111111';
   const uuid=await evaluate("(window.qaFinishing||qaSecond.qaFinishing).p_operation");
   assert.equal(await evaluate("localStorage.getItem('"+key+"')"),uuid);
   await evaluate("const sender=window.qaFinish?window:qaSecond;sender.eval(\"session={role:'client',supabaseUserId:'client-new'};window.dispatchEvent(new Event('cubica:auth-ready'))\");sender.qaFinish(true);");
   await wait(100);
   assert.equal(await evaluate("sender.document.getElementById('withdrawal-admin-content').textContent"),'');
   assert.equal(await evaluate("localStorage.getItem('"+key+"')"),uuid);
   // A late completion can never delete a newer reservation.
   assert.equal(await evaluate("(async()=>{const k='qa-conditional';await cubicaWithdrawalAttempts.update(k,()=> 'second-operation');await cubicaWithdrawalAttempts.removeIf(k,'old-operation');return localStorage.getItem(k);})()"),'second-operation');
   await evaluate("qaSecond.close()");
 });
 await check('public form works with Web Locks unavailable, and IndexedDB unavailable separately; fallback email always visible',async()=>{
   await call('Page.navigate',{url:origin+'/arrepentimiento.html'});
   await until("!!document.getElementById('withdrawal-form')?.onsubmit");
   await evaluate("localStorage.removeItem('cubica.withdrawal.attempt.v1');Object.defineProperty(navigator,'locks',{value:undefined,configurable:true});document.querySelector('[name=email]').value='fallback@example.invalid';document.getElementById('withdrawal-form').requestSubmit()");
   await until("!document.getElementById('wd-receipt').hidden");
   await call('Page.navigate',{url:origin+'/arrepentimiento.html?fallback=2'});
   await until("!!document.getElementById('withdrawal-form')?.onsubmit");
   await evaluate("localStorage.removeItem('cubica.withdrawal.attempt.v1');Object.defineProperty(window,'indexedDB',{value:undefined,configurable:true});document.querySelector('[name=email]').value='fallback@example.invalid';document.getElementById('withdrawal-form').requestSubmit()");
   await until("!document.getElementById('wd-receipt').hidden");
   const before=calls.length;
   await evaluate("window.confirm=()=>true;document.getElementById('new-request').click()");
   await until("!localStorage.getItem('cubica.withdrawal.attempt.v1')");
   await evaluate("Object.defineProperty(navigator,'locks',{value:undefined});document.querySelector('[name=email]').value='fallback@example.invalid';document.getElementById('withdrawal-form').requestSubmit()");
   await until("document.getElementById('wd-status').textContent.includes('correo alternativo')");
   assert.equal(calls.length,before);assert.equal(await evaluate("document.querySelector('#wd-alternative a').href"),'mailto:qa@example.invalid');
 });

 await check('integrated assistance panel sends external intake and purpose-specific evidence from the real forms',async()=>{
   await call('Page.navigate',{url:origin+'/admin-qa?intake=1'});
   await until("!!document.querySelector('.wd-intake form')?.onsubmit && !!document.querySelector('.wd-admin article button')");
   await evaluate("window.confirm=()=>true;let q=document.querySelector('.wd-intake');q.open=true;const fields=q.querySelector('form').elements;const values={received:'2026-12-11T10:00',reference:'qa-message-id',email:'only@example.invalid',reason:'Synthetic intake',evidence:'Synthetic confirmed email receipt'};for(const [key,value] of Object.entries(values)) fields.namedItem(key).value=value;q.querySelector('form').requestSubmit()");
   await until("qaCalls.some(c=>c.n==='admin_withdrawal_intake')");
   const args=await evaluate("qaCalls.find(c=>c.n==='admin_withdrawal_intake').a");
   assert.equal(args.p_email,'only@example.invalid');assert.equal(args.p_channel,'email');assert.ok(args.p_received_at);
   await evaluate("localStorage.removeItem('cubica.withdrawal.admin.qa-owner.11111111-1111-4111-8111-111111111111');document.querySelector('.wd-admin article button').click()");
   await until("!!document.querySelector('[aria-label=\u0022Acción administrativa\u0022]')");
   await evaluate("const action=document.querySelector('[aria-label=\u0022Acción administrativa\u0022]');action.value='manual_communication';action.onchange();const actionForm=action.form;const purpose=actionForm.querySelector('[aria-label=\u0022Objeto de la comunicación realizada\u0022]');purpose.value='resolution';actionForm.elements.effective_at.value='2026-12-11T10:00';actionForm.elements.reason.value='Synthetic reason';actionForm.elements.evidence.value='Synthetic communication evidence';actionForm.requestSubmit()");
   await until("qaCalls.some(c=>c.n==='admin_withdrawal_action')");
   const action=await evaluate("qaCalls.find(c=>c.n==='admin_withdrawal_action').a");assert.deepEqual(action.p_data,{reason:'Synthetic reason',evidence:'Synthetic communication evidence',purpose:'resolution',effective_at:await evaluate("new Date('2026-12-11T10:00').toISOString()")});
 });

 await check('closed case shows outstanding work and sends dated evidence against the chosen original',async()=>{
   const id='11111111-1111-4111-8111-111111111111',mid='33333333-3333-4333-8333-333333333333';
   const note={id:mid,action:'record_measures',effective_at:'2026-12-10T16:00:00Z',recorded_at:'2026-12-12T14:00:00Z',material_required:true,evidence:'Compromiso sintético de restitución'};
   const sample={request:{id,code:'ARR-SYNTHETIC',state:'closed',version:9},followup:{material_pending_count:1,material_status:'pending',pending_measure_ids:[mid],order_refund_pending:true,refund_pending:true,deadline_missed:false,provider_attention:true},current_evidence:[note],history:[{...note,at:note.recorded_at,details:{}}],mail:[],financial_links:[]};
   await evaluate('window.qaEvidenceDetail='+JSON.stringify(sample));
   const marker='cubica.withdrawal.admin.qa-owner.'+id;
   await evaluate("localStorage.removeItem("+JSON.stringify(marker)+");document.querySelector('.wd-admin article button').click()");
   await until("document.querySelector('.wd-admin h3')?.parentElement.textContent.includes('Hay compromisos pendientes')");
   const text=await evaluate("document.querySelector('.wd-admin h3').parentElement.textContent");
   assert.match(text,/Reintegro de este expediente · Pendiente por autorización vinculada/);assert.match(text,/Fecha efectiva/);assert.match(text,/Incorporado/);
   for(const [name,ref,material] of [['record_fulfillment','measure_id',null],['correct_evidence','evidence_id',null],['record_measures',null,'no'],['return',null,null]]){
    await evaluate("localStorage.removeItem("+JSON.stringify(marker)+");window.confirm=()=>true;{const a=document.querySelector('[aria-label=\"Acción administrativa\"]');a.value="+JSON.stringify(name)+";a.onchange();const f=a.form.elements;if(!f.evidence_target.disabled){f.evidence_target.value="+JSON.stringify(mid)+";f.evidence_target.onchange();}if(!f.material_required.disabled)f.material_required.value="+JSON.stringify(material||'')+";f.effective_at.value='2026-12-11T13:07';f.reason.value='Revisión sintética';f.evidence.value='Constancia sintética del hecho';a.form.requestSubmit();}true");
    await until("qaCalls.filter(c=>c.n==='admin_withdrawal_action').at(-1)?.a.p_action==="+JSON.stringify(name));
    const args=await evaluate("qaCalls.filter(c=>c.n==='admin_withdrawal_action').at(-1).a");
    assert.equal(args.p_version,9);
    assert.equal(args.p_data.effective_at,await evaluate("new Date('2026-12-11T13:07').toISOString()"));
    if(ref) assert.equal(args.p_data[ref],mid);
    if(material) assert.equal(args.p_data.material_required,false);
    if(name==='return') assert.equal(args.p_data.return_status,'coordinated');
   }
 });
 await check('shared order balance prompts review without labeling an unrelated case as owing a refund',async()=>{
   await evaluate(`(async()=>{
     const details=window.qaEvidenceDetail;
     details.followup={order_refund_pending:true,refund_pending:false,material_status:'not_required',pending_measure_ids:[]};
     const rpc=cubicaSupabase.rpc;
     cubicaSupabase.rpc=async(n,a)=>n==='admin_withdrawals'
       ? {data:{items:[{...details.request,communication_alert:true,followup:details.followup}]}}
       : rpc(n,a);
     await cubicaWithdrawalAdmin.load();
     document.querySelector('.wd-admin article button').click();
   })()`);
   await until("document.querySelector('.wd-admin h3')?.parentElement.textContent.includes('Asignación por revisar en el pedido')");
   const alert=await evaluate("document.querySelector('.wd-admin article .wd-alert').textContent");
   assert.match(alert,/El pedido tiene saldo por devolver/);
   assert.doesNotMatch(alert,/Cumplimiento material pendiente|comunicaciones/);
   const text=await evaluate("document.querySelector('.wd-admin h3').parentElement.textContent");
   assert.match(text,/Saldo por devolver del pedido · Pendiente/);
   assert.doesNotMatch(text,/Pendiente por autorización vinculada/);
 });
 assert.deepEqual(errors,[]);console.log('BROWSER PASS '+passed.length+' '+run);fs.writeFileSync(path.join(run,'report.json'),JSON.stringify({passed,errors,synthetic:true,externalNetworkBlocked:true}));
}finally{try{await call('Browser.close');}catch{}ws?.close();chrome.kill();await new Promise(r=>server.close(r));}
