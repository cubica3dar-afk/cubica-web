// Real browser handlers in a minimal DOM, with synthetic RPC/Edge and no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import {execFileSync} from 'node:child_process';
// Exercise the merged working-tree checkout, not the previous PR head.
const gitFile=f=>fs.readFileSync(new URL('../'+f,import.meta.url),'utf8');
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
async function setup({edge,rpc,storage=new Map(),storageFails=false,user=null,settings=options,track}={}){
 const root=new Node(),dom=[],listeners={},calls=[],writes=[],edgeCalls=[],confirmations=[];let accept=false,record=null;
 root.innerHTML='<section id="section-checkout"><div id="checkout-layout"><form id="checkout-form"><input id="customer-email" value="qa@example.invalid"><input id="customer-phone" value="1112345678"><input id="customer-notes" value="QA notes"><select id="payment-method"></select></form><button id="checkout-confirm-btn"></button><div id="checkout-delivery-total-host"></div></div></section><div id="delivery-admin-content"></div><div id="order-delivery-panel"></div>';
 const ctx={console,Intl,crypto:webcrypto,Uint8Array,session:user,cart:[{productId:'qa',qty:2,color:''}],products:[{id:'qa',price:1000,stock:10}],orders:[],STORAGE:{cart:'cart'},writeLocal:(k,v)=>writes.push([k,structuredClone(v)]),renderCart(){},sessionStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>{if(storageFails)throw Error('Storage unavailable');storage.set(k,v);},removeItem:k=>storage.delete(k)},confirm:m=>{confirmations.push(m);return accept;},navigator:{clipboard:{writeText:async()=>{}}},document:{getElementById:id=>root.querySelector('#'+id),createElement:tag=>new Node(tag),addEventListener:(name,fn)=>dom.push(fn),querySelector:s=>root.querySelector(s)},window:{cubicaTrackEvent:track,cubicaCheckoutAuthReady:true,cubicaCheckout:{confirmAllowed:()=>true},cubicaValidateCheckout(){if(!ctx.cart.length)throw Error('Empty cart');},cubicaCheckoutBuyerName:()=> 'QA Customer',cubicaAdminMfaAccessAllowed:()=>ctx.session?.aal==='aal2',addEventListener:(n,fn)=>(listeners[n]??=[]).push(fn),cubicaDelivery:{refreshCheckout(){},refreshTotal(){},renderAdminOrder:async()=>{},customerHtml:()=>''},cubicaSupabase:{rpc:async(n,a)=>{calls.push({n,a:structuredClone(a)});if(rpc)return rpc(n,a);if(n==='get_checkout_availability')return {data:true};if(n==='get_checkout_options')return{data:settings};if(n==='reconcile_checkout'||n==='get_checkout_receipt')return{data:record};if(n==='checkout_customer_action')return {data:record};throw Error('Unexpected RPC '+n);}},cubicaTurnstile:{enabled:()=>true,requireToken:async()=> 'synthetic-turnstile',createOrder:async p=>{edgeCalls.push(structuredClone(p));if(edge)return edge(p);record=structuredClone(receipt);return record;},complete(){},handleFailure(){}}}};
 vm.runInNewContext(gitFile('js/checkout-commercial.js'),ctx);
 for(const fn of dom)fn();await tick();
 const field=(k,v)=>{const n=root.querySelector('#commercial-fields').querySelector(`[name="${k}"]`);n.value=v;n.onchange?.();return n;};
 if(root.querySelector('#commercial-fields').querySelector('[name="mode"]')){field('mode','pickup');field('pickup_id',point);}
 return {ctx,root,calls,writes,edgeCalls,confirmations,storage,field,api:ctx.window.cubicaCommercial,set accept(v){accept=v;},set record(v){record=v;},emit:n=>{for(const fn of listeners[n]||[])fn();},key:()=>`cubica_commercial_checkout_v1:${ctx.session?.supabaseUserId||'guest'}`,admin:()=>vm.runInNewContext(gitFile('js/checkout-commercial-admin.js'),ctx)};
}
test('PR7 maintenance rejection retains cart, pending identity and exact retry body',async()=>{
 const h=await setup({edge:async()=>{const e=Error('Maintenance');e.code='order_checkout_maintenance';throw e;}});
 await h.api.submit();const pending=JSON.parse(h.storage.get(h.key()));assert.equal(h.ctx.cart.length,1);assert.ok(pending.payload);assert.equal(h.root.querySelector('#commercial-recovery').hidden,false);
 h.field('pickup_id','changed-after-submit');await h.api.submit();assert.equal(h.edgeCalls.length,2);assert.deepEqual(h.edgeCalls[0],h.edgeCalls[1]);assert.equal(h.edgeCalls[1].delivery.request_id,pending.request_id);assert.equal(h.ctx.cart.length,1);
});
test('PR7 existing receipt recovery during maintenance reads only and confirms once',async()=>{
 const h=await setup({edge:async()=>{const e=Error('Maintenance');e.code='order_checkout_maintenance';throw e;}});
 await h.api.submit();h.record=receipt;const calls=h.edgeCalls.length;await h.api.recover();await h.api.recover();assert.equal(h.edgeCalls.length,calls);assert.equal(h.ctx.cart.length,0);assert.equal(JSON.parse(h.storage.get(h.key())).order_id,receipt.order_id);
});
test('PR7 missing maintenance response stays ambiguous without generating a new identity',async()=>{
 const h=await setup({edge:async()=>{throw Error('Response lost');}});await h.api.submit();const pending=JSON.parse(h.storage.get(h.key()));await h.api.recover();assert.equal(h.edgeCalls.length,1);assert.equal(JSON.parse(h.storage.get(h.key())).request_id,pending.request_id);assert.equal(h.ctx.cart.length,1);
});
test('current Turnstile client surfaces maintenance without retrying or reporting success',async()=>{
 let calls=0;const ctx={AbortSignal,fetch:async()=>{calls++;return {ok:false,json:async()=>({error:'order_checkout_maintenance'})};},document:{addEventListener(){}},window:{CUBICA_CONFIG:{turnstileSiteKey:'synthetic',supabaseUrl:'https://qa.invalid',supabasePublishableKey:'synthetic'},cubicaSupabase:{auth:{getSession:async()=>({data:{session:null}})}}}};
 vm.runInNewContext(fs.readFileSync(new URL('../js/turnstile-ui.js',import.meta.url),'utf8'),ctx);
 await assert.rejects(ctx.window.cubicaTurnstile.createOrder({}),e=>e.code==='order_checkout_maintenance'&&/temporalmente cerradas/.test(e.message));assert.equal(calls,1);
});
test('cache version refers to the new maintenance message',()=>{
 assert.match(fs.readFileSync(new URL('../index.html',import.meta.url),'utf8'),/js\/turnstile-ui\.js\?v=session-privacy1/);
});

test('merged entrypoint preserves commercial checkout, importer fix and maintenance cache',()=>{
 const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
 for(const asset of ['js/turnstile-ui.js?v=session-privacy1','supabase-sales.js?v=session-privacy1','js/checkout-ui.js?v=maintenance-coordination1','js/checkout-commercial.js?v=refunds2','js/checkout-commercial-admin.js?v=refunds-atomic1']){assert.equal(html.split('src="'+asset+'"').length-1,1,asset);}
 const scripts=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8')).scripts;for(const name of ['test:maintenance','test:checkout','test:checkout-postgres','test:checkout-upgrade'])assert.ok(scripts[name]);
});
