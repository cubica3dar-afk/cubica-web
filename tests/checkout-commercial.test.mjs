// Real browser handlers in a minimal DOM, with synthetic RPC/Edge and no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import {normalizeOrderRequest} from '../supabase/functions/create-order/worker.js';
const decode=s=>s.replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
class Node {
 constructor(tag='div',attrs={}){this.tag=tag;this.attrs=attrs;this.children=[];this.dataset={};this.value=attrs.value||'';this.checked='checked'in attrs;this.disabled=false;this.hidden='hidden'in attrs;this.textContent='';for(const [k,v]of Object.entries(attrs))if(k.startsWith('data-'))this.dataset[k.slice(5)]=v;}
 set id(v){this.attrs.id=v;}get id(){return this.attrs.id;}
 get name(){return this.attrs.name;}get type(){return this.attrs.type;}
 get firstElementChild(){return this.children[0];}
 appendChild(n){n.parent=this;this.children.push(n);return n;}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}
 setAttribute(k,v){this.attrs[k]=v;}
 set innerHTML(html){this.html=html;this.children=[];const stack=[this];for(const token of html.match(/<[^>]+>|[^<]+/g)||[]){if(token.startsWith('</')){if(stack.length>1)stack.pop();}else if(token.startsWith('<')){const tag=token.match(/^<([\w-]+)/)?.[1];if(!tag)continue;const attrs={};for(const m of token.slice(tag.length+1,-1).matchAll(/([\w-]+)(?:="([^"]*)")?/g))attrs[m[1]]=decode(m[2]||'');const node=stack.at(-1).appendChild(new Node(tag,attrs));if(!['input','br','img','link'].includes(tag))stack.push(node);}else{stack.at(-1).textContent+=decode(token);if(stack.at(-1).tag==='textarea')stack.at(-1).value+=decode(token);}}for(const select of this.querySelectorAll('select')){const option=select.querySelectorAll('option').find(n=>'selected'in n.attrs)||select.children[0];select.value=option?.attrs.value||'';}}
 get innerHTML(){return this.html||'';}
 matches(s){if(s.includes(','))return s.split(',').some(x=>this.matches(x));if(s.startsWith('#'))return this.id===s.slice(1);const m=s.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);return m?m[1]in this.attrs&&(m[2]===undefined||this.attrs[m[1]]===m[2]):this.tag===s;}
 querySelectorAll(s){return this.children.flatMap(n=>[...(n.matches(s)?[n]:[]),...n.querySelectorAll(s)]);}
 querySelector(s){return this.querySelectorAll(s)[0]||null;}
}
const point='b6deef29-dcf3-4b7a-8b67-6d993e85d955';
const options={ready:true,uber_enabled:true,pickup_points:[{id:point,name:'Synthetic square',description:'QA public',instructions:'Coordinate'}],bank:{cbu:'0'.repeat(22),bank:'QA BANK',holder:'QA'},contact:'QA contact'};
const receipt={order_id:'aa13c17b-36fc-47fa-8b38-b8016ffb5953',order_number:'QA-100',items:[{name:'QA product',qty:2,price:1000}],commercial:{version:1,products_total:2000,products_credited:0,uber_status:'not_requested',uber_quote:null,pickup_public:{name:'Synthetic square'}},delivery_mode:'pickup',options};
const tick=()=>new Promise(r=>setTimeout(r,0));
async function setup({edge,rpc,storage=new Map(),storageFails=false,user=null,settings=options,track,available=true}={}){
 const root=new Node(),dom=[],listeners={},calls=[],writes=[],edgeCalls=[],confirmations=[];let accept=false,record=null;
 root.innerHTML='<section id="section-checkout"><div id="checkout-layout"><form id="checkout-form"><input id="customer-email" value="qa@example.invalid"><input id="customer-phone" value="1112345678"><input id="customer-notes" value="QA notes"><select id="payment-method"></select></form><button id="checkout-confirm-btn"></button><div id="checkout-delivery-total-host"></div></div></section><div id="delivery-admin-content"></div><div id="order-delivery-panel"></div>';
 const ctx={console,Intl,crypto:webcrypto,Uint8Array,session:user,cart:[{productId:'qa',qty:2,color:''}],products:[{id:'qa',price:1000,stock:10}],orders:[],STORAGE:{cart:'cart'},writeLocal:(k,v)=>writes.push([k,structuredClone(v)]),renderCart(){},sessionStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>{if(storageFails)throw Error('Storage unavailable');storage.set(k,v);},removeItem:k=>storage.delete(k)},confirm:m=>{confirmations.push(m);return accept;},navigator:{clipboard:{writeText:async()=>{}}},document:{getElementById:id=>root.querySelector('#'+id),createElement:tag=>new Node(tag),addEventListener:(name,fn)=>dom.push(fn),querySelector:s=>root.querySelector(s)},window:{cubicaTrackEvent:track,cubicaCheckoutAuthReady:true,cubicaCheckout:{confirmAllowed:()=>true},cubicaValidateCheckout(){if(!ctx.cart.length)throw Error('Empty cart');},cubicaCheckoutBuyerName:()=> 'QA Customer',cubicaAdminMfaAccessAllowed:()=>ctx.session?.aal==='aal2',addEventListener:(n,fn)=>(listeners[n]??=[]).push(fn),cubicaDelivery:{refreshCheckout(){},refreshTotal(){},renderAdminOrder:async()=>{},customerHtml:()=>''},cubicaSupabase:{rpc:async(n,a)=>{calls.push({n,a:structuredClone(a)});if(rpc)return rpc(n,a);if(n==='get_checkout_availability')return{data:available};if(n==='get_checkout_options')return{data:settings};if(n==='reconcile_checkout'||n==='get_checkout_receipt')return{data:record};if(n==='checkout_customer_action')return {data:record};throw Error('Unexpected RPC '+n);}},cubicaTurnstile:{enabled:()=>true,requireToken:async()=> 'synthetic-turnstile',createOrder:async p=>{edgeCalls.push(structuredClone(p));if(edge)return edge(p);record=structuredClone(receipt);return record;},complete(){},handleFailure(){}}}};
 vm.runInNewContext(fs.readFileSync(new URL('../js/checkout-commercial.js',import.meta.url),'utf8'),ctx);
 for(const fn of dom)fn();await tick();
 const field=(k,v)=>{const n=root.querySelector('#commercial-fields').querySelector(`[name="${k}"]`);n.value=v;n.onchange?.();return n;};
 if(root.querySelector('#commercial-fields').querySelector('[name="mode"]')){field('mode','pickup');field('pickup_id',point);}
 return {ctx,root,calls,writes,edgeCalls,confirmations,storage,field,api:ctx.window.cubicaCommercial,set accept(v){accept=v;},set record(v){record=v;},emit:n=>{for(const fn of listeners[n]||[])fn();},key:()=>`cubica_commercial_checkout_v1:${ctx.session?.supabaseUserId||'guest'}`,admin:()=>vm.runInNewContext(fs.readFileSync(new URL('../js/checkout-commercial-admin.js',import.meta.url),'utf8'),ctx)};
}
test('new frontend against predecessor without checkout RPC fails closed, preserving cart without a write',async()=>{
 const h=await setup({rpc:async()=>({error:{code:'PGRST202',message:'get_checkout_options missing from predecessor schema'}})});
 assert.match(h.root.querySelector('#commercial-message').textContent,/No pudimos cargar/);
 await h.api.submit();
 assert.equal(h.edgeCalls.length,0);assert.equal(h.ctx.cart.length,1);assert.equal(h.storage.size,0);
 assert.ok(h.calls.every(c=>['get_checkout_options','get_checkout_availability'].includes(c.n)));assert.match(h.root.querySelector('#commercial-message').textContent,/todavía no está habilitada/);
});
test('guest and registered orders use transfer, persistent receipt, server total and clear cart only on confirmation',async()=>{
 for(const user of [null,{supabaseUserId:'customer-A',role:'customer'}]){const h=await setup({user});await h.api.submit();assert.equal(h.edgeCalls.length,1);assert.equal(h.edgeCalls[0].payment,'Transferencia');assert.equal(h.edgeCalls[0].items[0].price,undefined);assert.equal(h.ctx.cart.length,0);assert.equal(h.ctx.products[0].stock,10);assert.equal(h.root.querySelector('#commercial-receipt').hidden,false);assert.match(h.root.querySelector('#commercial-receipt').innerHTML,/QA-100/);assert.equal(JSON.parse(h.storage.get(h.key())).order_id,receipt.order_id);assert.ok(!h.storage.get(h.key()).includes('qa@example'));}
});
test('missing security or storage stops request without discarding cart',async()=>{
 const h=await setup();h.ctx.window.cubicaTurnstile=null;await h.api.submit();assert.equal(h.edgeCalls.length,0);assert.equal(h.ctx.cart.length,1);
 const fail=await setup({storageFails:true});await fail.api.submit();assert.equal(fail.edgeCalls.length,0);assert.equal(fail.ctx.cart.length,1);
});
test('double click sends once; no optimistic stock changes',async()=>{
 let resolve,started;const ready=new Promise(r=>started=r);const h=await setup({edge:()=>{started();return new Promise(r=>resolve=r);}});const pending=h.api.submit();await ready;await h.api.submit();assert.equal(h.edgeCalls.length,1);assert.equal(h.ctx.cart.length,1);h.record=receipt;resolve(receipt);await pending;assert.equal(h.ctx.cart.length,0);assert.equal(h.ctx.products[0].stock,10);
});
test('lost response reconciles read-only without duplicating create',async()=>{
 const h=await setup({edge:async()=>{throw Error('Response lost');}});await h.api.submit();assert.equal(h.ctx.cart.length,1);assert.equal(h.root.querySelector('#commercial-recovery').hidden,false);h.record=receipt;await h.api.recover();assert.equal(h.edgeCalls.length,1);assert.equal(h.ctx.cart.length,0);
});
test('retry preserves exact original body and identity despite changed fields/cart; reload restores pending attempt',async()=>{
 const storage=new Map(),h=await setup({storage,edge:async()=>{throw Error('network');}});await h.api.submit();const original=h.edgeCalls[0];h.root.querySelector('#customer-notes').value='Changed';h.ctx.cart[0].qty=4;await h.api.submit();assert.deepEqual(h.edgeCalls[1],original);assert.equal(h.ctx.cart[0].qty,4);
 const reloaded=await setup({storage,edge:async()=>{throw Error('network');}});await reloaded.api.submit();assert.deepEqual(reloaded.edgeCalls[0],original);
});
test('authentication change while sending cannot expose receipt or clear another user cart',async()=>{
 let resolve,started;const ready=new Promise(r=>started=r);const h=await setup({edge:()=>{started();return new Promise(r=>resolve=r);}});const pending=h.api.submit();await ready;h.ctx.session={supabaseUserId:'different'};h.emit('cubica:auth-ready');resolve(receipt);await pending;await tick();assert.equal(h.ctx.cart.length,1);assert.equal(h.root.querySelector('#commercial-receipt').hidden,true);assert.equal(h.storage.has(h.key()),false);
});
test('Uber UI requires all address fields, declares review, enforces preview limit and Edge preserves neighborhood',async()=>{
 const h=await setup();h.field('mode','uber');assert.throws(()=>h.api.buildPayload(),/Completá/);for(const [k,v]of Object.entries({street:'Synthetic',number:'123',neighborhood:'QA',city:'CABA',postal_code:'1405'}))h.field(k,v);h.root.querySelector('[name="caba"]').checked=true;
 h.ctx.products[0].price=10000;const p=h.api.buildPayload();assert.equal(p.delivery.mode,'uber');const normalized=normalizeOrderRequest({...p,turnstile_token:'synthetic'});assert.equal(normalized.rpc.p_delivery.address.neighborhood,'QA');assert.equal(normalized.rpc.p_delivery.quote_id,undefined);h.ctx.products[0].price=10001;assert.throws(()=>h.api.buildPayload(),/20.000/);assert.match(h.root.querySelector('#commercial-fields').innerHTML,/no está confirmada/);assert.match(h.root.querySelector('#checkout-delivery-total-host').innerHTML,/pendiente/);
});
test('disabled pickup or unapproved bank cannot be bypassed through form values',async()=>{
 const h=await setup({settings:{...options,ready:false}});assert.throws(()=>h.api.buildPayload(),/transferencia aprobados/);const p=await setup();p.field('pickup_id','invented');assert.throws(()=>p.api.buildPayload(),/habilitado/);
});
test('receipt escapes text and does not call Uber free or paid before accreditation',async()=>{
 const h=await setup(),r=structuredClone(receipt);r.delivery_mode='uber';r.commercial.uber_status='pending_review';r.items[0].name='<script>bad()</script>';const html=h.api.receiptHtml(r);assert.ok(!html.includes('<script>'));assert.match(html,/pendiente de aprobación/);assert.match(html,/Costo de envío pendiente/);assert.ok(!html.includes('Retiro gratuito'));assert.match(html,/Pendiente de acreditación/);
});
test('customer cancellation executes no action RPC; transfer notice sends version not amount',async()=>{
 const h=await setup();await h.api.submit();await h.api.customerAction('report_transfer');assert.equal(h.calls.filter(c=>c.n==='checkout_customer_action').length,0);h.accept=true;await h.api.customerAction('report_transfer');const action=h.calls.find(c=>c.n==='checkout_customer_action');assert.equal(action.a.p_expected_version,1);assert.equal(action.a.amount,undefined);
});
test('admin forms preserve private/public separation, default new point disabled, and AAL1 has no RPC',async()=>{
 const h=await setup({user:{supabaseUserId:'admin',role:'admin',aal:'aal1'}});h.admin();await h.ctx.window.cubicaCommercialAdmin.settings();assert.equal(h.calls.some(c=>c.n==='admin_checkout_settings'),false);
 h.ctx.session.aal='aal2';h.ctx.window.cubicaSupabase.rpc=async(n)=>{assert.equal(n,'admin_checkout_settings');return {data:{settings:{version:1,bank:{},approved:false,uber_enabled:false},points:[]}};};await h.ctx.window.cubicaCommercialAdmin.settings();const host=h.root.querySelector('#delivery-admin-content');host.querySelector('[data-new]').onclick();assert.equal(host.querySelector('[name="enabled"]').checked,false);assert.ok(host.querySelector('[name="private_instructions"]'));assert.ok(host.querySelector('[name="public_instructions"]'));assert.equal(host.querySelector('[name="approved"]').checked,false);
});
test('Edge preserves legacy shipping canonical form while accepting new pickup identity',()=>{
 const id=webcrypto.randomUUID(),base={client_order_id:id,items:[{product_id:'QA',qty:1}],delivery:{mode:'pickup',request_id:id,quote_token:'a'.repeat(64),pickup_id:point},turnstile_token:'synthetic'};assert.equal(normalizeOrderRequest(base).rpc.p_delivery.pickup_id,point);delete base.delivery.pickup_id;assert.equal(Object.hasOwn(normalizeOrderRequest(base).rpc.p_delivery,'pickup_id'),false);base.delivery.mode='shipping';base.delivery.quote_id=webcrypto.randomUUID();base.delivery.address={street:'QA'};const old=normalizeOrderRequest(base).rpc.p_delivery;assert.equal(Object.hasOwn(old.address,'neighborhood'),false);assert.equal(old.quote_id,base.delivery.quote_id);
});
test('delivery draft survives refresh and same-owner restoration without retaining another account address',async()=>{
 const h=await setup();h.field('mode','uber');h.field('street','Synthetic edited street');h.root.querySelector('[name="caba"]').checked=true;const draft=h.ctx.window.cubicaDelivery.exportDraft();await h.api.loadOptions();assert.equal(h.root.querySelector('[name="street"]').value,'Synthetic edited street');assert.equal(h.root.querySelector('[name="caba"]').checked,true);
 const reload=await setup();reload.ctx.window.cubicaDelivery.restoreDraft(draft);assert.equal(reload.root.querySelector('[name="street"]').value,'Synthetic edited street');reload.ctx.session={supabaseUserId:'different'};reload.emit('cubica:auth-ready');await tick();assert.equal(reload.root.querySelector('[name="street"]').value,'');reload.ctx.window.cubicaDelivery.restoreDraft(draft);assert.equal(reload.root.querySelector('[name="street"]').value,'');
});
test('definitive backend rejection unlocks editing; ambiguous rejection keeps immutable attempt',async()=>{
 for(const code of ['order_pickup_unavailable','order_invalid_address','order_creation_failed']){const h=await setup({edge:async()=>{const e=Error('Synthetic');e.code=code;throw e;}});await h.api.submit();assert.equal(h.edgeCalls.length,1);assert.equal(h.ctx.cart.length,1);assert.equal(h.storage.has(h.key()),code==='order_creation_failed');assert.equal(h.root.querySelector('#customer-email').disabled,code==='order_creation_failed');}
});
test('registered owner can reopen receipt from history; cancelled receipt never instructs a transfer',async()=>{
 const h=await setup({user:{supabaseUserId:'owner',role:'customer'}});let shown='';h.ctx.showSection=s=>shown=s;h.record=receipt;await h.api.openReceipt(receipt.order_id);assert.equal(shown,'checkout');assert.equal(JSON.parse(h.storage.get(h.key())).order_id,receipt.order_id);assert.equal(h.edgeCalls.length,0);assert.equal(h.ctx.cart.length,1);
 const cancelled={...receipt,order_status:'Cancelado'};const html=h.api.receiptHtml(cancelled);assert.match(html,/No transfieras/);assert.ok(!html.includes('CBU:'));
});

function analytics(h){const events=[];h.ctx.window.cubicaTrackEvent=(...args)=>events.push(JSON.parse(JSON.stringify(args)));return events;}
test('purchase uses confirmed server metrics once, never balance or repeated receipt/payment/Uber actions',async()=>{
 const h=await setup(),events=analytics(h);await h.api.submit();
 assert.deepEqual(events,[['purchase',null,{order_number:'QA-100',total:2000,units:2}]]);
 await h.api.recover();await h.api.recover();h.accept=true;
 h.record={...receipt,commercial:{...receipt.commercial,version:2,products_credited:2000}};
 await h.api.customerAction('report_transfer');
 h.record={...receipt,delivery_mode:'uber',commercial:{...receipt.commercial,uber_status:'approved',uber_quote:500,quote_version:1}};
 await h.api.recover();await h.api.customerAction('accept_uber_quote');await h.api.recover();assert.equal(events.length,1);
});
test('purchase after lost response recovery, including reload, is attempted once by stable order identity',async()=>{
 const storage=new Map(),h=await setup({storage,edge:async()=>{throw Error('lost');}}),events=analytics(h);
 await h.api.submit();assert.equal(events.length,0);h.record=receipt;await h.api.recover();assert.equal(events.length,1);
 const restored=await setup({storage});const again=analytics(restored);restored.record=receipt;await restored.api.recover();assert.equal(again.length,0);
 // Even another pending envelope for the same order cannot repeat it.
 storage.set(restored.key(),JSON.stringify({owner:'guest',payload:{},order_id:receipt.order_id}));await restored.api.recover();assert.equal(again.length,0);
});
test('history consultation without creation intent never produces purchase',async()=>{
 const h=await setup({user:{supabaseUserId:'owner'}}),events=analytics(h);h.ctx.showSection=()=>{};h.record=receipt;
 await h.api.openReceipt(receipt.order_id);await h.api.recover();assert.equal(events.length,0);
});
test('failed and explicitly rejected orders never produce purchase',async()=>{
 for(const code of ['order_pickup_unavailable','order_network_error']){const h=await setup({edge:async()=>{throw Object.assign(Error('QA'),{code});}}),events=analytics(h);await h.api.submit();await h.api.recover();assert.equal(events.length,0);}
});
test('session change while creating does not attribute another owner purchase or expose personal fields',async()=>{
 let done;const h=await setup({edge:()=>new Promise(r=>done=r)}),events=analytics(h);const pending=h.api.submit();await tick();h.ctx.session={supabaseUserId:'other'};h.emit('cubica:auth-ready');done(receipt);await pending;assert.equal(events.length,0);
});
test('shared browser marker and lock prevent duplicate attempts; analytics failure does not fail the order',async()=>{
 const shared=new Map();const run=async()=>{const h=await setup();h.ctx.localStorage={getItem:k=>shared.get(k),setItem:(k,v)=>shared.set(k,v)};h.ctx.navigator.locks={request:async(_key,fn)=>fn()};const events=analytics(h);await h.api.submit();return events;};
 assert.equal((await run()).length,1);assert.equal((await run()).length,0);assert.deepEqual([...shared.values()],['1']);
 const h=await setup();let calls=0;h.ctx.window.cubicaTrackEvent=()=>{calls++;return Promise.reject(Error('analytics offline'));};await h.api.submit();await h.api.recover();assert.equal(calls,1);assert.equal(h.ctx.cart.length,0);
});
test('unwritable analytics marker skips telemetry safely and admin purchases stay excluded',async()=>{
 const h=await setup(),events=analytics(h);h.ctx.localStorage={getItem(){return null;},setItem(){throw Error('denied');}};await h.api.submit();assert.equal(events.length,0);assert.equal(h.ctx.cart.length,0);
 const a=await setup({user:{supabaseUserId:'admin',role:'admin'}}),adminEvents=analytics(a);await a.api.submit();assert.equal(adminEvents.length,0);
});

test('reload recovers an unconfirmed lost response and emits its confirmed metrics',async()=>{
 const storage=new Map(),h=await setup({storage,edge:async()=>{throw Error('lost');}});await h.api.submit();const events=[];
 await setup({storage,track:(...a)=>events.push(JSON.parse(JSON.stringify(a))),rpc:async n=>({data:n==='get_checkout_options'?options:receipt})});
 assert.deepEqual(events,[['purchase',null,{order_number:'QA-100',total:2000,units:2}]]);
});
test('session changes while waiting for analytics lock suppress attribution',async()=>{
 const h=await setup(),events=analytics(h);let release;
 h.ctx.navigator.locks={request:(_key,fn)=>new Promise(resolve=>release=()=>{fn();resolve();})};const submit=h.api.submit();await tick();
 h.ctx.session={supabaseUserId:'other'};h.emit('cubica:auth-ready');release();await submit;assert.equal(events.length,0);
});


test('receipt uses original snapshot, escapes instructions and never falls back to current options',async()=>{
 const h=await setup(),r=structuredClone(receipt);r.options={bank:{bank:'SYNTHETIC ORIGINAL',holder:'QA',cbu:'0'.repeat(22)},contact:'SYNTHETIC OLD CONTACT',transfer_instructions:'<img src=x onerror=alert(1)>'};
 const html=h.api.receiptHtml(r);assert.match(html,/SYNTHETIC ORIGINAL/);assert.ok(!html.includes('<img'));assert.match(html,/&lt;img/);
 r.options=null;const old=h.api.receiptHtml(r);assert.match(old,/no tiene instrucciones bancarias originales/);assert.ok(!old.includes(options.bank.bank));assert.ok(!old.includes(options.contact));
});

test('history pagination and filters preserve unsaved bank fields and execute read RPC only',async()=>{
 const h=await setup({user:{supabaseUserId:'admin',role:'admin',aal:'aal2'}});h.admin();const calls=[];
 const item={id:4,actor:'synthetic-admin',created_at:'2026-11-29T12:00:00Z',kind:'settings',entity_id:'singleton',action:'update',previous_version:1,new_version:2,previous_values:{bank:'QA A'},new_values:{bank:'<script>QA B</script>'}};
 h.ctx.window.cubicaSupabase.rpc=async(n,a)=>{calls.push({n,a});if(n==='admin_checkout_settings')return{data:{settings:{version:1,bank:{},transfer_instructions:'QA initial'},points:[]}};assert.equal(n,'admin_checkout_configuration_history');return{data:{items:[item],has_more:a.p_before==null,next_before:4}};};
 await h.ctx.window.cubicaCommercialAdmin.settings();const host=h.root.querySelector('#delivery-admin-content'),bank=host.querySelector('[name="bank"]');bank.value='UNSAVED QA';
 await host.querySelector('[data-load-history]').onclick();assert.equal(bank.value,'UNSAVED QA');assert.ok(!host.querySelector('[data-history-rows]').innerHTML.includes('<script>'));assert.match(host.querySelector('[data-history-rows]').innerHTML,/&lt;script/);
 await host.querySelector('[data-history-next]').onclick();assert.equal(calls.at(-1).a.p_before,4);assert.equal(bank.value,'UNSAVED QA');
 await host.querySelector('[data-history-prev]').onclick();assert.equal(calls.at(-1).a.p_before,null);
 host.querySelector('[data-kind]').value='pickup_point';await host.querySelector('[data-kind]').onchange();assert.equal(calls.at(-1).a.p_kind,'pickup_point');assert.equal(calls.at(-1).a.p_before,null);assert.equal(host.querySelector('[name="bank"]'),bank);assert.equal(bank.value,'UNSAVED QA');
 assert.ok(calls.every(c=>['admin_checkout_settings','admin_checkout_configuration_history','admin_checkout_maintenance_status'].includes(c.n)));
});

test('history response arriving after logout does not disclose private values or resurrect UI',async()=>{
 const h=await setup({user:{supabaseUserId:'admin',role:'admin',aal:'aal2'}});h.admin();let release;
 h.ctx.window.cubicaSupabase.rpc=async n=>n==='admin_checkout_settings'?{data:{settings:{version:1,bank:{}},points:[]}}:n==='get_checkout_availability'?{data:true}:n==='get_checkout_options'?{data:options}:new Promise(r=>release=r);
 await h.ctx.window.cubicaCommercialAdmin.settings();const host=h.root.querySelector('#delivery-admin-content'),rows=host.querySelector('[data-history-rows]');
 const pending=host.querySelector('[data-load-history]').onclick();h.ctx.session=null;h.emit('cubica:auth-ready');release({data:{items:[{new_values:{bank:'PRIVATE SYNTHETIC'}}]}});await pending;assert.ok(!rows.innerHTML.includes('PRIVATE SYNTHETIC'));
});

test('bank form sends transfer instructions and expected version only after explicit confirmation',async()=>{
 const h=await setup({user:{supabaseUserId:'admin',role:'admin',aal:'aal2'}});h.admin();const calls=[];
 h.ctx.window.cubicaSupabase.rpc=async(n,a)=>{calls.push({n,a});return{data:{settings:{version:8,bank:{},transfer_instructions:'QA saved'},points:[]}};};
 await h.ctx.window.cubicaCommercialAdmin.settings();const form=h.root.querySelector('[data-bank]');form.querySelector('[name="transfer_instructions"]').value='QA modified';form.onsubmit({preventDefault(){}});await tick();assert.equal(calls.filter(x=>x.n==='admin_save_checkout_settings').length,0);
 h.accept=true;form.onsubmit({preventDefault(){}});await tick();const write=calls.find(x=>x.n==='admin_save_checkout_settings');assert.equal(write.a.p_expected_version,8);assert.equal(write.a.p_transfer_instructions,'QA modified');
});

test('saved guest capability requires explicit recovery after an account transition; cancellation reads nothing',async()=>{
 const h=await setup();await h.api.submit();let needs=true;
 h.ctx.window.cubicaSessionPrivacy={guestRecoveryNeedsConfirmation:()=>needs,authorizeGuestRecovery:()=>needs=false};
 h.ctx.session={supabaseUserId:'SYNTHETIC_A',role:'customer'};h.emit('cubica:auth-ready');await tick();h.ctx.session=null;const before=h.calls.filter(c=>['reconcile_checkout','get_checkout_receipt'].includes(c.n)).length;h.emit('cubica:auth-ready');await tick();
 assert.equal(h.calls.filter(c=>['reconcile_checkout','get_checkout_receipt'].includes(c.n)).length,before);assert.equal(h.root.querySelector('#commercial-receipt').hidden,true);assert.ok(h.storage.has('cubica_commercial_checkout_v1:guest'));
 await h.api.recover();assert.equal(h.calls.filter(c=>['reconcile_checkout','get_checkout_receipt'].includes(c.n)).length,before);
 h.accept=true;await h.api.recover();assert.equal(needs,false);assert.equal(h.root.querySelector('#commercial-receipt').hidden,false);
});

function availability(h,open){const original=h.ctx.window.cubicaSupabase.rpc;h.ctx.window.cubicaSupabase.rpc=async(n,a)=>n==='get_checkout_availability'?{data:open}:original(n,a);}
test('closed initial state and reopening preserve cart and fields without sending',async()=>{
 const h=await setup();availability(h,false);await h.api.refreshAvailability();assert.equal(h.root.querySelector('#checkout-confirm-btn').disabled,true);await h.api.submit();assert.equal(h.edgeCalls.length,0);assert.equal(h.ctx.cart.length,1);assert.equal(h.storage.size,0);availability(h,true);await h.api.refreshAvailability();assert.equal(h.root.querySelector('#checkout-confirm-btn').disabled,false);assert.equal(h.root.querySelector('#customer-email').value,'qa@example.invalid');await h.api.submit();assert.equal(h.edgeCalls.length,1);
});
test('close while filling is rechecked before send; unknown availability fails closed',async()=>{for(const open of [false,null]){const h=await setup();availability(h,open);await h.api.submit();assert.equal(h.edgeCalls.length,0);assert.equal(h.ctx.cart.length,1);}});
test('maintenance response retains exact identity and recovery, retry waits for reopening',async()=>{
 const h=await setup({edge:async()=>{throw Object.assign(Error('maintenance'),{code:'order_checkout_maintenance'});}});await h.api.submit();const original=h.storage.get(h.key());assert.ok(original);assert.match(h.root.querySelector('#commercial-recovery').innerHTML,/rechazada por mantenimiento/);assert.equal(h.root.querySelector('[data-retry]').disabled,true);assert.equal(h.ctx.cart.length,1);h.record=receipt;await h.api.recover();assert.equal(h.edgeCalls.length,1);assert.equal(h.root.querySelector('#commercial-receipt').hidden,false);
});
test('maintenance response never discards concurrently confirmed identity',async()=>{let h;h=await setup({edge:async()=>{h.record=receipt;throw Object.assign(Error('closed'),{code:'order_checkout_maintenance'});}});await h.api.submit();assert.equal(h.root.querySelector('#commercial-receipt').hidden,false);assert.equal(JSON.parse(h.storage.get(h.key())).order_id,receipt.order_id);});
test('successful in-flight creation survives observed closure',async()=>{let resolve;const h=await setup({edge:()=>new Promise(r=>resolve=r)});const pending=h.api.submit();await tick();availability(h,false);await h.api.refreshAvailability();h.record=receipt;resolve(receipt);await pending;assert.equal(h.ctx.cart.length,0);assert.equal(h.root.querySelector('#commercial-receipt').hidden,false);});
test('late availability cannot overwrite a newer closed response',async()=>{const h=await setup();let release;h.ctx.window.cubicaSupabase.rpc=()=>new Promise(r=>release=r);const old=h.api.refreshAvailability();h.ctx.window.cubicaSupabase.rpc=async()=>({data:false});await h.api.refreshAvailability();release({data:true});await old;assert.equal(h.root.querySelector('#checkout-confirm-btn').disabled,true);});
test('unknown 503 remains ambiguous and keeps original attempt',async()=>{const h=await setup({edge:async()=>{throw Object.assign(Error('503'),{code:'database_unavailable'});}});await h.api.submit();assert.match(h.root.querySelector('#commercial-recovery').innerHTML,/resultado aún no pudo confirmarse/);assert.ok(h.storage.has(h.key()));assert.equal(h.ctx.cart.length,1);});

test('closed at initial mount disables confirmation independently of approved bank',async()=>{const h=await setup({available:false});assert.equal(h.root.querySelector('#checkout-confirm-btn').disabled,true);assert.match(h.root.querySelector('#commercial-availability').textContent,/cerradas/);assert.equal(h.edgeCalls.length,0);});
test('maintenance failed reconciliation and reopen retry retain the same identity',async()=>{let h,attempts=0;h=await setup({edge:async()=>{if(++attempts===1)throw Object.assign(Error('closed'),{code:'order_checkout_maintenance'});h.record=receipt;return receipt;}});await h.api.submit();const first=h.edgeCalls[0];await h.api.refreshAvailability();await h.api.submit();assert.deepEqual(h.edgeCalls[1],first);assert.equal(h.ctx.cart.length,0);assert.equal(JSON.parse(h.storage.get(h.key())).order_id,receipt.order_id);});

test('pre-update stored attempt remains recoverable when availability is unknown',async()=>{
 const storage=new Map();const request_id='11111111-1111-4111-8111-111111111111';
 const old={owner:'guest',request_id,token:'a'.repeat(64),cart:[{productId:'qa',qty:2,color:''}],payload:{client_order_id:request_id,delivery:{request_id,quote_token:'a'.repeat(64)}}};
 storage.set('cubica_commercial_checkout_v1:guest',JSON.stringify(old));
 const h=await setup({storage,available:null});assert.equal(h.edgeCalls.length,0);assert.equal(h.storage.get(h.key()),JSON.stringify(old));
 h.record=receipt;await h.api.recover();assert.equal(h.edgeCalls.length,0);assert.equal(JSON.parse(h.storage.get(h.key())).order_id,receipt.order_id);assert.equal(h.root.querySelector('#commercial-receipt').hidden,false);
});

async function integrated(){const h=await setup();h.root.appendChild(new Node('div',{id:'checkout-summary-items'}));h.ctx.URLSearchParams=URLSearchParams;h.ctx.URL=URL;h.ctx.location={hash:'',search:'',href:'https://qa.invalid/',origin:'https://qa.invalid',pathname:'/'};h.ctx.escapeHtml=x=>String(x);h.ctx.money=x=>String(x);h.ctx.document.readyState='loading';vm.runInNewContext(fs.readFileSync(new URL('../js/checkout-ui.js',import.meta.url),'utf8'),h.ctx);return h;}
test('real UI and commercial handlers coordinate closed buyer/cart/catalog renders and invalid open cart',async()=>{const h=await integrated();availability(h,false);await h.api.refreshAvailability();for(let i=0;i<3;i++){h.ctx.window.cubicaCheckout.renderSummary();assert.equal(h.root.querySelector('#checkout-confirm-btn').disabled,true);}availability(h,true);await h.api.refreshAvailability();h.ctx.cart=[];h.ctx.window.cubicaCheckout.renderSummary();await h.api.refreshAvailability();assert.equal(h.root.querySelector('#checkout-confirm-btn').disabled,true);h.ctx.cart=[{productId:'qa',qty:1}];h.ctx.window.cubicaCheckout.renderSummary();assert.equal(h.root.querySelector('#checkout-confirm-btn').disabled,false);h.ctx.window.cubicaCheckoutAuthReady=false;h.api.updateConfirm();assert.equal(h.root.querySelector('#checkout-confirm-btn').disabled,true);});
test('all rejected or ambiguous sends clear sending status',async()=>{for(const code of ['order_checkout_maintenance','database_unavailable','order_pickup_unavailable']){const h=await setup({edge:async()=>{throw Object.assign(Error('synthetic'),{code});}});await h.api.submit();assert.ok(!h.root.querySelector('#commercial-message').textContent.includes('Enviando'));}});

async function maintenanceHarness({user={supabaseUserId:'qa-admin',role:'admin',aal:'aal2'},closed=true,fail='',delay=false}={}){
 const h=await setup({user});let state={closed,version:2,reason:'Synthetic',changed_at:'2026-12-07T12:00:00Z'},writes=[],reads=0,release;
 h.ctx.window.cubicaSupabase.rpc=async(n,a)=>{if(n==='admin_checkout_settings')return{data:{settings:{bank:{}},points:[]}};if(n==='admin_checkout_maintenance_status'){reads++;if(fail==='read')return{error:{code:'network'}};return{data:{...state}};}if(n==='admin_set_checkout_maintenance'){writes.push(a);if(delay)await new Promise(r=>release=r);if(fail==='conflict'){state={...state,version:3};return{error:{code:'40001'}};}state={...state,closed:a.p_closed,version:state.version+1,reason:a.p_reason};if(fail==='lost')return{error:{code:'network'}};return{data:{...state}};}throw Error(n);};h.admin();await h.ctx.window.cubicaCommercialAdmin.settings();await tick();
 return {...h,writes,reads:()=>reads,release:()=>release?.(),setAccept:v=>h.accept=v,host:()=>h.root.querySelector('[data-maintenance]')};
}
test('maintenance AAL1 and ordinary customer issue no administrative RPC',async()=>{for(const user of [{role:'customer',supabaseUserId:'qa',aal:'aal2'},{role:'admin',supabaseUserId:'qa',aal:'aal1'}]){const h=await maintenanceHarness({user});assert.equal(h.reads(),0);assert.equal(h.writes.length,0);}});
test('maintenance reason and reopen confirmation are mandatory; close is one explicit action',async()=>{const h=await maintenanceHarness();const host=h.host();await host.querySelector('[data-open]').onclick();assert.equal(h.writes.length,0);host.querySelector('[name="maintenance_reason"]').value='QA authorized';await host.querySelector('[data-open]').onclick();assert.equal(h.writes.length,0);h.setAccept(true);await host.querySelector('[data-open]').onclick();assert.equal(h.writes[0].p_confirm_reopen,true);assert.equal(h.writes[0].p_expected_version,2);await host.querySelector('[data-close]').onclick();assert.equal(h.writes[1].p_closed,true);assert.equal(h.writes[1].p_expected_version,3);assert.equal(h.writes[1].p_confirm_reopen,false);});
test('lost response and version conflict reread without repeating mutation',async()=>{for(const fail of ['lost','conflict']){const h=await maintenanceHarness({closed:false,fail});h.host().querySelector('[name="maintenance_reason"]').value='QA close';await h.host().querySelector('[data-close]').onclick();assert.equal(h.writes.length,1);assert.equal(h.reads(),2);assert.match(h.host().querySelector('[data-result]').textContent,/no se repitió/);}});
test('unknown maintenance fails closed in UI without claiming purchases are closed',async()=>{const h=await maintenanceHarness({fail:'read'});assert.equal(h.host().querySelector('[data-open]').disabled,true);assert.equal(h.host().querySelector('[data-close]').disabled,true);assert.match(h.host().querySelector('[data-state]').textContent,/desconocido/);});
test('maintenance double click makes one call and late logout response cannot repaint identity',async()=>{const h=await maintenanceHarness({closed:false,delay:true});const host=h.host();host.querySelector('[name="maintenance_reason"]').value='QA close';const p=host.querySelector('[data-close]').onclick();await tick();await host.querySelector('[data-close]').onclick();assert.equal(h.writes.length,1);h.ctx.session=null;h.emit('cubica:auth-ready');const before=host.querySelector('[data-state]').textContent;h.release();await p;assert.equal(host.querySelector('[data-state]').textContent,before);});
test('maintenance reread preserves unsaved banking and reason fields',async()=>{const h=await maintenanceHarness();h.root.querySelector('[name="bank"]').value='UNSAVED QA';h.host().querySelector('[name="maintenance_reason"]').value='Draft reason';await h.host().querySelector('[data-read]').onclick();assert.equal(h.root.querySelector('[name="bank"]').value,'UNSAVED QA');assert.equal(h.host().querySelector('[name="maintenance_reason"]').value,'Draft reason');});

async function refundEditorHarness({mode='ok',persistent=new Map(),movements=[],user={role:'admin',aal:'aal2',supabaseUserId:'synthetic-admin'}}={}){
 const h=await setup({user});h.ctx.localStorage={getItem:k=>persistent.get(k)||null,setItem:(k,v)=>persistent.set(k,v),removeItem:k=>persistent.delete(k)};h.ctx.navigator.locks={request:async(_k,fn)=>fn()};h.admin();const rec={...structuredClone(receipt),financial:{received:100,refunded:0,retained:100,refund_due:100,movements:structuredClone(movements)}};let refreshes=0,release;const mutations=[];
 h.ctx.window.cubicaSupabase.rpc=async(n,p)=>{if(n==='get_checkout_availability')return{data:false};if(n==='get_checkout_receipt'){if(mode==='unreadable')return{error:{code:'network'}};return{data:rec};}if(n==='admin_checkout_financial_attempt'){if(mode==='unreadable')return{error:{code:'network'}};return{data:{status:rec.financial.movements.some(m=>m.id===p.p_request_id)?'recorded':'unknown'}};}if(n==='admin_resolve_checkout_financial_attempt'){return{data:{status:rec.financial.movements.some(m=>m.id===p.p_request_id)?'recorded':'voided'}};}if(n!=='admin_record_checkout_financial_movement')return{data:options};mutations.push(structuredClone(p));if(mode==='delay')await new Promise(r=>release=r);if(mode==='conflict')return{error:{code:'40001'}};rec.financial.movements.push({id:p.p_request_id,kind:p.p_kind,amount:p.p_amount});if(mode==='lost'||mode==='unreadable')return{error:{code:'network'}};return{data:rec};};
 const target=h.root.querySelector('#order-delivery-panel'),current=()=>h.ctx.session===user&&user?.role==='admin'&&user?.aal==='aal2';
 const mount=()=>h.ctx.window.cubicaCommercialAdmin.financialEditor(target,rec,current,async()=>{refreshes++;});mount();const form=target.querySelector('form');
 const fill=()=>{for(const [k,v]of Object.entries({financial_kind:'refunded',financial_amount:'50',financial_reason:'Synthetic refund',financial_bank:'QA BANK',financial_account:'QA ACCOUNT',financial_bank_date:'2026-12-01',financial_reference:'QA bank reference',financial_date:'2026-12-01T10:00'}))form.querySelector(`[name="${k}"]`).value=v;form.querySelector('[name="financial_confirmed"]').checked=true;};
 return{...h,form,fill,mutations,mount,persistent,refreshes:()=>refreshes,release:()=>release?.(),submit:()=>form.onsubmit({preventDefault(){}})};
}
test('refund form requires confirmed facts and separate explicit confirmation',async()=>{const h=await refundEditorHarness();h.fill();await h.submit();assert.equal(h.mutations.length,0);h.ctx.confirm=()=>true;h.form.querySelector('[name="financial_confirmed"]').checked=false;await h.submit();assert.equal(h.mutations.length,0);h.form.querySelector('[name="financial_confirmed"]').checked=true;await h.submit();assert.equal(h.mutations.length,1);assert.equal(h.refreshes(),1);});
test('refund lost response reconciles by read without another mutation',async()=>{const h=await refundEditorHarness({mode:'lost'});h.fill();h.ctx.confirm=()=>true;await h.submit();assert.equal(h.mutations.length,1);assert.equal(h.refreshes(),1);});
test('refund unknown response retains exact payload and id for explicit retry',async()=>{const h=await refundEditorHarness({mode:'unreadable'});h.fill();h.ctx.confirm=()=>true;await h.submit();h.form.querySelector('[name="financial_amount"]').value='99';await h.submit();assert.deepEqual(h.mutations[0],h.mutations[1]);assert.equal(h.refreshes(),0);});
test('refund stale version rereads but never auto retries or silently overwrites',async()=>{const h=await refundEditorHarness({mode:'conflict'});h.fill();h.ctx.confirm=()=>true;await h.submit();assert.equal(h.mutations.length,1);assert.equal(h.mutations[0].p_expected_version,1);assert.equal(h.refreshes(),0);assert.match(h.form.querySelector('[data-status]').textContent,/todavía desconocido/);});
test('refund double click and late logout response cannot repaint private state',async()=>{const h=await refundEditorHarness({mode:'delay'});h.fill();h.ctx.confirm=()=>true;const first=h.submit();await tick();await h.submit();assert.equal(h.mutations.length,1);h.ctx.session=null;h.emit('cubica:auth-ready');h.release();await first;assert.equal(h.refreshes(),0);});
test('refund AAL1 and customer cannot mount administrative financial form',async()=>{for(const user of [{role:'admin',aal:'aal1'},{role:'customer',aal:'aal2'}]){const h=await refundEditorHarness({user});assert.equal(h.form,null);assert.equal(h.mutations.length,0);}});
test('cancelled customer receipt shows pending vs completed refund without private location or banking references',async()=>{const h=await setup();const r={...structuredClone(receipt),order_status:'Cancelado',pickup_instructions:'PRIVATE LOCATION',financial:{received:100,refunded:30,retained:70,refund_due:70,movements:[{kind:'refunded',amount:30,occurred_at:'2026-12-01',bank_reference:'PRIVATE BANK REF',reason:'PRIVATE REASON'}]}};const html=h.api.receiptHtml(r);assert.match(html,/Pendiente de devolución/);assert.match(html,/Reintegro realizado/);assert.ok(!html.includes('PRIVATE'));assert.ok(!html.includes('Productos abonados'));});

test('real admin order renders refund editor for cancelled store orders and preserves budget controls',async()=>{for(const origin of ['store','budget']){const h=await setup({user:{role:'admin',aal:'aal2',supabaseUserId:'qa-admin'}});h.admin();const rec={...structuredClone(receipt),origin,order_status:origin==='store'?'Cancelado':'Confirmado',financial:{received:100,refunded:0,retained:100,refund_due:100,movements:[]}};h.ctx.window.cubicaSupabase.rpc=async n=>({data:n==='get_checkout_receipt'?rec:{settings:{},points:[]}});await h.ctx.window.cubicaCommercialAdmin.order(rec.order_id,h.root.querySelector('#order-delivery-panel'));assert.equal(!!h.root.querySelector('[name="financial_kind"]'),origin==='store');assert.equal(!!h.root.querySelector('[data-action="credit_products"]'),origin==='budget');}});

test('refund reload/browser restart retains UUID only, blocks new write and resolves on server explicitly',async()=>{
 const persistent=new Map(),a=await refundEditorHarness({mode:'unreadable',persistent});a.fill();a.ctx.confirm=()=>true;await a.submit();
 assert.equal(persistent.size,1);const uuid=[...persistent.values()][0];assert.equal(uuid,a.mutations[0].p_request_id);assert.match(uuid,/^[a-f0-9-]{36}$/);assert.ok(!JSON.stringify([...persistent]).includes('QA bank'));
 const b=await refundEditorHarness({persistent,mode:'conflict'});b.ctx.confirm=()=>true;await b.submit();assert.equal(b.mutations.length,0);assert.equal([...persistent.values()][0],uuid);
 await b.form.querySelector('[data-financial-read]').onclick();assert.equal(persistent.size,1);assert.match(b.form.querySelector('[data-status]').textContent,/demorada puede completarse/);
 b.ctx.confirm=()=>false;await b.form.querySelector('[data-financial-release]').onclick();assert.equal(persistent.size,1);
 b.ctx.confirm=()=>true;await b.form.querySelector('[data-financial-release]').onclick();assert.equal(persistent.size,0);assert.equal(b.refreshes(),1);
});
test('refund lost resolution response keeps UUID and forbids new identity until positive reconciliation',async()=>{
 const h=await refundEditorHarness({mode:'conflict'});h.fill();h.ctx.confirm=()=>true;await h.submit();const uuid=[...h.persistent.values()][0];
 const original=h.ctx.window.cubicaSupabase.rpc;h.ctx.window.cubicaSupabase.rpc=async(n,p)=>n==='admin_resolve_checkout_financial_attempt'?{error:{message:'Lost response'}}:original(n,p);
 await h.form.querySelector('[data-financial-release]').onclick();assert.equal([...h.persistent.values()][0],uuid);
 await h.submit();assert.equal(h.mutations[1].p_request_id,uuid);
 h.ctx.window.cubicaSupabase.rpc=async(n,p)=>n==='admin_checkout_financial_attempt'?{data:{status:'voided'}}:original(n,p);
 await h.form.querySelector('[data-financial-read]').onclick();assert.equal(h.persistent.size,0);
});
test('refund account change/relogin drops private payload, retains scoped marker without exposing another account',async()=>{
 const persistent=new Map(),a=await refundEditorHarness({mode:'unreadable',persistent});a.fill();a.ctx.confirm=()=>true;await a.submit();const old=[...persistent.entries()][0];
 a.ctx.session=null;a.emit('cubica:auth-ready');
 const b=await refundEditorHarness({persistent,user:{role:'admin',aal:'aal2',supabaseUserId:'synthetic-other'}});assert.equal(b.form.querySelector('[name="financial_reason"]').value,'');assert.equal(b.form.querySelector('[data-financial-save]').disabled,false);
 const back=await refundEditorHarness({persistent});back.ctx.confirm=()=>true;await back.submit();assert.equal(back.mutations.length,0);assert.deepEqual([...persistent.entries()][0],old);
});
test('refund unavailable storage or cross-tab coordination fails closed before financial RPC',async()=>{
 for(const failure of ['storage','locks']){
  const h=await refundEditorHarness();h.fill();h.ctx.confirm=()=>true;
  if(failure==='storage')h.ctx.localStorage.setItem=()=>{throw Error('Storage denied');};else h.ctx.navigator.locks=null;
  await h.submit();assert.equal(h.mutations.length,0);
 }
});
test('refund second tab observes persisted identity and cannot replace pending payload',async()=>{
 const persistent=new Map(),a=await refundEditorHarness({mode:'delay',persistent}),b=await refundEditorHarness({persistent});
 a.fill();a.ctx.confirm=()=>true;const wait=a.submit();await tick();b.fill();b.ctx.confirm=()=>true;await b.submit();
 assert.equal(a.mutations.length,1);assert.equal(b.mutations.length,0);a.release();await wait;assert.equal(persistent.size,0);
});
test('customer and admin financial projection shows SQL due, compensated markers and no private data',async()=>{
 const h=await setup(),r={...structuredClone(receipt),financial:{received:700,refunded:0,retained:700,assigned_price:700,commercial_due:300,products_due:300,overpayment:0,obligation:0,refund_due:0,movements:[{id:'old',kind:'received',amount:500,effective:false,bank_reference:'SECRET',reason:'SECRET'},{kind:'compensation',amount:500,reverses:'old'}]}};
 r.commercial.products_total=1000;r.commercial.products_credited=700;
 const html=h.api.receiptHtml(r);assert.match(html,/Saldo comercial pendiente:.*300/);assert.match(html,/Compensado: sin efecto en saldos/);assert.match(html,/Corrección contable \(sin transferencia\)/);assert.ok(!html.includes('SECRET'));
});

test('atomic financial correction selects original reference and preserves whole payload after lost response',async()=>{
 const original={id:'12345678-1234-4234-8234-123456789abc',kind:'received',amount:1200,bank_reference:{bank:'QA BANK',account:'QA ACCOUNT',date:'2026-12-01',transaction:'QA ORIGINAL'},effective:true};
 const h=await refundEditorHarness({mode:'unreadable',movements:[original]});h.fill();
 const select=h.form.querySelector('[name="financial_replaces"]');select.value=original.id;select.onchange();
 h.form.querySelector('[name="financial_amount"]').value='1300';await h.submit();assert.equal(h.mutations.length,0);
 h.ctx.confirm=()=>true;await h.submit();assert.equal(h.mutations[0].p_atomic,true);assert.equal(h.mutations[0].p_replaces,original.id);assert.deepEqual(h.mutations[0].p_bank_reference,original.bank_reference);
 h.form.querySelector('[name="financial_amount"]').value='1400';await h.submit();assert.deepEqual(h.mutations[0],h.mutations[1]);
});
