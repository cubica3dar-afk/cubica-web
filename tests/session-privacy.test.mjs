import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {webcrypto} from 'node:crypto';
const source=f=>fs.readFileSync(new URL('../'+f,import.meta.url),'utf8');
const pending=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const auth=(id='A',aal='aal2',sid='session-'+id,expires=2000000000)=>({user:{id},expires_at:expires,access_token:'header.'+Buffer.from(JSON.stringify({session_id:sid,aal})).toString('base64url')+'.synthetic'});
function storage(data=new Map(),onchange=()=>{}){return new Proxy({}, {ownKeys:()=>[...data.keys()],getOwnPropertyDescriptor:()=>({enumerable:true,configurable:true}),get(_t,k){if(k==='getItem')return key=>data.get(key)??null;if(k==='setItem')return (key,v)=>{data.set(key,String(v));onchange(key);};if(k==='removeItem')return key=>{data.delete(key);onchange(key);};if(k==='length')return data.size;if(k==='key')return i=>[...data.keys()][i]??null;return data.get(k);}});}
function harness({shared=new Map(),tab=new Map(),onStorage=()=>{},now=1900000000000}={}){
 const listeners={},nodes={},jobs=new Map();let nextJob=0;const calls=[];const warnings=[];
 const node=id=>nodes[id]??={textContent:'',value:'',hidden:false,dataset:{},classList:{add(){},remove(){},toggle(){}}};
 const ctx={window:null,session:null,orders:[],STORAGE:{orders:'cubica_orders'},crypto:webcrypto,atob:s=>Buffer.from(s,'base64').toString(),Date:class extends Date{static now(){return now;}},setTimeout:(fn,ms)=>{jobs.set(++nextJob,{fn,at:now+ms});return nextJob;},clearTimeout:id=>jobs.delete(id),localStorage:storage(shared,onStorage),sessionStorage:storage(tab),CustomEvent:class{constructor(type,opts={}){this.type=type;this.detail=opts.detail;}},document:{getElementById:node,querySelectorAll:()=>[],addEventListener(){}},renderApp(){},renderOrders(){},renderAnalytics(){},read:(key,fallback)=>{try{return JSON.parse(shared.get(key)||'null')??fallback;}catch{return fallback;}},writeLocal:(key,value)=>shared.set(key,JSON.stringify(value)),toast(){},console:{error:e=>warnings.push(e),warn:e=>warnings.push(e)}};
 ctx.window={CUBICA_CONFIG:{mode:'supabase'},addEventListener:(n,fn)=>(listeners[n]??=[]).push(fn),dispatchEvent:event=>{for(const fn of listeners[event.type]||[])fn(event);},cubicaAdminMfaAccessAllowed:()=>ctx.session?.role==='admin'&&ctx.session?.aal==='aal2'};
 vm.createContext(ctx);vm.runInContext(source('js/session-privacy.js'),ctx);
 const client={rpc:(name,args)=>{const job=pending();calls.push({name,args,...job});return job.promise;},from:()=>{const job=pending();calls.push({name:'table',...job});const q={select(){return q;},eq(){return q;},then:(a,b)=>job.promise.then(a,b)};return q;}};
 ctx.window.cubicaSessionPrivacy.protect(client);ctx.window.cubicaSupabase=client;
 const api=ctx.window.cubicaSessionPrivacy;
 return {ctx,api,shared,tab,calls,jobs,nodes,node,client,warnings,event:(type,detail)=>ctx.window.dispatchEvent(new ctx.CustomEvent(type,{detail})),receive:key=>{for(const fn of listeners.storage||[])fn({key});},login:(id='A',role='admin',aal='aal2')=>{const ticket=api.begin(auth(id,aal));ctx.session={supabaseUserId:id,role,aal};return ticket;},sales:()=>vm.runInContext(source('supabase-sales.js'),ctx),advance:ms=>{now+=ms;for(const [id,job]of jobs)if(job.at<=now){jobs.delete(id);job.fn();}}};
}
const row={id:'SYNTHETIC-ORDER',customer_name:'SYNTHETIC CLIENT',customer_email:'qa@example.invalid',phone:'1100000000',order_items:[]};

test('admin logout with a pending sales request discards late rows and clears private cache/DOM',async()=>{
 const h=harness();h.sales();h.login();const work=h.ctx.window.loadCubicaSalesFromSupabase();h.node('orders-list').textContent='SYNTHETIC PRIVATE';h.node('budget-review-summary').textContent='SYNTHETIC PRIVATE';h.node('budget-items-list').textContent='SYNTHETIC PRIVATE';h.shared.set('cubica_orders',JSON.stringify([row]));h.api.end();h.calls[0].resolve({data:[row]});await work;
 assert.equal(h.ctx.session,null);assert.equal(h.ctx.orders.length,0);assert.equal(h.node('orders-list').textContent,'');assert.equal(h.node('budget-review-summary').textContent,'');assert.equal(h.node('budget-items-list').textContent,'');assert.ok(!String(h.shared.get('cubica_orders')).includes('SYNTHETIC'));
});
test('A -> B -> A discards first A request even though the final user ID matches',async()=>{
 const h=harness();h.sales();h.login('A','customer');const work=h.ctx.window.loadCubicaCustomerOrdersFromSupabase();h.login('B','customer');h.login('A','customer');h.calls[0].resolve({data:[row]});await work;assert.equal(h.ctx.orders.length,0);
});
test('new account can load while old account request is pending; old finally cannot replace it',async()=>{
 const h=harness();h.sales();h.login('A','customer');const old=h.ctx.window.loadCubicaCustomerOrdersFromSupabase();h.login('B','customer');const fresh=h.ctx.window.loadCubicaCustomerOrdersFromSupabase();assert.equal(h.calls.length,2);h.calls[1].resolve({data:[{...row,id:'B-ORDER'}]});await fresh;h.calls[0].resolve({data:[row]});await old;assert.equal(h.ctx.orders[0].id,'B-ORDER');
});
test('admin losing AAL2 invalidates outstanding data even for the same account',async()=>{
 const h=harness();h.sales();h.login();const work=h.ctx.window.loadCubicaSalesFromSupabase();h.login('A','admin','aal1');h.calls[0].resolve({data:[row]});await work;assert.equal(h.ctx.orders.length,0);await h.ctx.window.loadCubicaSalesFromSupabase();assert.equal(h.calls.length,1);
});
test('private table thenables and chained RPC results are rejected after a boundary',async()=>{
 const h=harness();h.login();const query=h.client.from('profiles').select('*').eq('id','A'),rpc=h.client.rpc('get_admin_quote',{});h.api.end();h.calls[0].resolve({data:[row]});h.calls[1].resolve({data:row});for(const result of [await query,await rpc]){assert.equal(result.data,null);assert.equal(result.error.code,'SESSION_CHANGED');}
});
test('logout removes only private caches and account attempts, retaining public preferences/cart/guest capability',()=>{
 const shared=new Map([['cubica_cart','["QA cart"]'],['cubica_finished_products','["public"]'],['theme','dark'],['cubica_order_page_size','25']]);const tab=new Map([['cubica_commercial_checkout_v1:guest','{"token":"synthetic-capability"}'],['cubica_commercial_checkout_v1:A','{"token":"account-private"}']]);const h=harness({shared,tab});h.login();shared.set('cubica_quotes','private');shared.set('cubica_orders.legacy-unreviewed','private');h.api.end();
 assert.equal(shared.get('cubica_cart'),'["QA cart"]');assert.equal(shared.get('theme'),'dark');assert.equal(shared.get('cubica_order_page_size'),'25');assert.equal(shared.get('cubica_finished_products'),'["public"]');assert.equal(shared.has('cubica_quotes'),false);assert.equal(shared.has('cubica_orders.legacy-unreviewed'),false);assert.equal(tab.has('cubica_commercial_checkout_v1:A'),false);assert.equal(tab.has('cubica_commercial_checkout_v1:guest'),true);assert.equal(h.api.guestRecoveryNeedsConfirmation(),true);
});
test('reload after logout cannot restore old private cache or the revoked SDK session',()=>{
 const shared=new Map(),tab=new Map();const a=harness({shared,tab});a.login();shared.set('cubica_orders','private');a.api.end();const b=harness({shared,tab});assert.equal(b.ctx.session,null);assert.equal(b.ctx.orders.length,0);assert.equal(b.api.begin(auth()),null);assert.equal(shared.has('cubica_orders'),false);
});
test('cross-tab logout invalidates pending requests before SDK notification arrives',async()=>{
 const shared=new Map(),queue=[];let a,b;a=harness({shared,onStorage:key=>queue.push(()=>b?.receive(key))});b=harness({shared,onStorage:key=>queue.push(()=>a?.receive(key))});a.login();b.login();queue.length=0;
 const result=b.client.rpc('get_admin_orders',{});a.api.end();while(queue.length)queue.shift()();b.calls[0].resolve({data:[row]});assert.equal((await result).error.code,'SESSION_CHANGED');assert.equal(b.ctx.session,null);assert.equal(b.api.begin(auth()),null);
});
test('expiry clears private state and late results; a genuinely refreshed token can establish session again',async()=>{
 const h=harness();h.api.begin(auth('A','aal2','expiry',1900000001));h.ctx.session={role:'customer',supabaseUserId:'A'};h.ctx.orders=[row];const result=h.client.rpc('get_customer_orders');h.advance(1001);h.calls[0].resolve({data:[row]});assert.equal((await result).error.code,'SESSION_CHANGED');assert.equal(h.ctx.session,null);assert.equal(h.ctx.orders.length,0);assert.notEqual(h.api.begin(auth('A','aal2','expiry',1900000030)),null);
});
test('normal token refresh for same session and AAL keeps a current response valid',async()=>{
 const h=harness();h.login();const result=h.client.rpc('get_customer_orders');h.api.begin(auth('A','aal2','session-A',2000000010));h.calls[0].resolve({data:[row]});assert.equal((await result).data[0].id,row.id);
});
test('bfcache page restore purges stale data before refreshing identity',()=>{
 const h=harness();h.login();h.ctx.orders=[row];h.ctx.window.dispatchEvent({type:'pageshow',persisted:true});assert.equal(h.ctx.session,null);assert.equal(h.ctx.orders.length,0);
});
test('production mode core never boots or persists personal cache while cart/preferences work',()=>{
 const h=harness();h.shared.set('cubica_orders',JSON.stringify([row]));h.shared.set('cubica_session',JSON.stringify({role:'admin'}));h.ctx.window.escapeHtml=undefined;
 vm.runInContext(source('js/core.js'),h.ctx);assert.equal(vm.runInContext('orders.length',h.ctx),0);assert.equal(vm.runInContext('session',h.ctx),null);
 vm.runInContext("writeLocal(STORAGE.orders,[{customerEmail:'qa@example.invalid'}]);writeLocal(STORAGE.cart,[{productId:'QA',qty:1}]);",h.ctx);assert.equal(h.shared.has('cubica_orders'),false);assert.ok(h.shared.get('cubica_cart').includes('QA'));
});

test('real Auth bridge cannot restore profile after queued SIGNED_OUT',async()=>{
 const h=harness();let callback,release;Object.assign(h.ctx,{URLSearchParams,Promise,products:[],renderProducts(){},renderFinishedStock(){},showSection(){},productCategories:[],normalizeProduct:x=>x});h.ctx.document.readyState='complete';h.ctx.window.location={hash:'',search:'',origin:'http://127.0.0.1',pathname:'/'};
 h.client.from=table=>{const q=new Proxy({}, {get:(_t,k)=>k==='then'?(yes,no)=>(table==='profiles'?new Promise(r=>release=r):Promise.resolve({data:[]})).then(yes,no):()=>q});return q;};
 h.client.auth={onAuthStateChange:fn=>callback=fn,getSession:async()=>({data:{session:null}})};h.ctx.window.supabase={createClient:()=>h.client};Object.assign(h.ctx.window.CUBICA_CONFIG,{supabaseUrl:'http://127.0.0.1',supabasePublishableKey:'synthetic'});
 vm.runInContext(source('supabase-bridge.js'),h.ctx);callback('SIGNED_IN',auth());h.advance(0);await new Promise(r=>setImmediate(r));assert.equal(typeof release,'function');callback('SIGNED_OUT',null);h.advance(0);release({data:{id:'A',role:'customer',display_name:'SYNTHETIC PRIVATE',email:'qa@example.invalid'}});await new Promise(r=>setImmediate(r));await new Promise(r=>setImmediate(r));assert.equal(h.ctx.session,null);assert.equal(h.ctx.orders.length,0);assert.ok(!String(h.shared.get('cubica_session')).includes('SYNTHETIC'));
});
test('shared checkout transport does not send with credentials obtained after logout',async()=>{
 const h=harness();h.login();const session=pending();let sent=0;h.client.auth={getSession:()=>session.promise};Object.assign(h.ctx.window.CUBICA_CONFIG,{turnstileSiteKey:'synthetic',supabaseUrl:'http://127.0.0.1',supabasePublishableKey:'synthetic'});h.ctx.AbortSignal=AbortSignal;h.ctx.fetch=async()=>{sent++;return {ok:true,json:async()=>({order_id:'SYNTHETIC'})};};vm.runInContext(source('js/turnstile-ui.js'),h.ctx);
 const result=h.ctx.window.cubicaTurnstile.createOrder({});h.api.end();session.resolve({data:{session:auth()}});await assert.rejects(result,e=>e.code==='SESSION_CHANGED');assert.equal(sent,0);
});
test('shared checkout transport rejects late creation response without retry or personal result',async()=>{
 const h=harness();h.login();const response=pending();let sent=0;h.client.auth={getSession:async()=>({data:{session:auth()}})};Object.assign(h.ctx.window.CUBICA_CONFIG,{turnstileSiteKey:'synthetic',supabaseUrl:'http://127.0.0.1',supabasePublishableKey:'synthetic'});h.ctx.AbortSignal=AbortSignal;h.ctx.fetch=()=>{sent++;return response.promise;};vm.runInContext(source('js/turnstile-ui.js'),h.ctx);
 const result=h.ctx.window.cubicaTurnstile.createOrder({});await new Promise(r=>setImmediate(r));h.api.end();response.resolve({ok:true,json:async()=>({order_id:'SYNTHETIC'})});await assert.rejects(result,e=>e.code==='SESSION_CHANGED');assert.equal(sent,1);
});

 test('logout removes hidden analytics customer details and administrative summaries',()=>{
 const h=harness();h.login();const ids=['analytics-customers-table','analytics-summary-cards','analytics-sales-breakdown','analytics-products-table','analytics-production-grid','sales-chart'];
 for(const id of ids)h.node(id).textContent='SYNTHETIC PRIVATE';h.api.end();for(const id of ids)assert.equal(h.node(id).textContent,'',id);
});
