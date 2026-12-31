import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setImmediate as tick} from 'node:timers/promises';

class Node {
  children = [];
  value = '';
  append(...nodes) {
    for (const node of nodes) { node.parentElement = this; this.children.push(node); }
  }
  setAttribute(name, value) { this[name] = value; }
  reset() {}
  all() { return [this, ...this.children.flatMap(n => n.all())]; }
}

const script = fs.readFileSync('js/withdrawal-admin-intake.js', 'utf8');
function setup(markers = new Map()) {
  let active = true;
  let rpc = async () => ({request:{code:'QA-ONLY',id:'case-1'}});
  const calls = [], opened = [];
  const store = {
    read:k=>markers.get(k)||null,
    async update(k,fn){const v=fn(this.read(k));markers.set(k,v);return v;},
    async removeIf(k,v){if(this.read(k)===v) markers.delete(k);}
  };
  const env = {
    document:{createElement(tag){const node=new Node();node.tag=tag;return node;}},
    window:{cubicaWithdrawalAttempts:store}, confirm:()=>true, crypto:{randomUUID}, Date, Intl
  };
  vm.runInNewContext(script,env);
  const host=new Node();
  env.window.cubicaWithdrawalIntake.mount(host,{
    owner:'synthetic-operator',current:()=>active,refresh:async()=>{},
    open:async id=>opened.push(id),
    rpc:async(n,a)=>{calls.push([n,a]);return rpc(n,a);}
  });
  const nodes=host.all();
  const byName=n=>nodes.find(x=>x.name===n);
  Object.entries({received:'2026-12-01T09:00',channel:'email',reference:'mail-qa-001',email:'buyer@example.invalid',reason:'Synthetic demonstrator',evidence:'Synthetic original message',order:'',version:'',code:''}).forEach(([k,v])=>{byName(k).value=v;});
  byName('independent').checked=false;
  return {
    byName,markers,calls,opened,loseAccess:()=>{active=false;},setRpc:fn=>{rpc=fn;},
    submit:()=>nodes.find(n=>n.tag==='form').onsubmit({preventDefault(){}}),
    reconcile:()=>nodes.find(n=>n.type==='button').onclick(),
    reread:()=>nodes.find(n=>n.textContent==='Consultar versión vigente').onclick(),
    status:()=>nodes.find(n=>n.role==='status').textContent
  };
}

test('alternate-channel association passes only the reviewed code, timestamp, version and evidence',async()=>{
 const f=setup();f.byName('code').value='arr-existing';f.byName('code').oninput();f.byName('version').value='5';
 f.byName('channel').value='other_authorized';f.byName('channel').onchange();
 f.byName('channel_detail').value='Synthetic authorized support desk';
 f.submit();await tick();
 const [[name,args]]=f.calls;
 assert.equal(name,'admin_withdrawal_intake');assert.equal(args.p_existing_code,'ARR-EXISTING');
 assert.equal(args.p_version,5);assert.equal(args.p_channel,'other_authorized');
 assert.equal(args.p_channel_detail,'Synthetic authorized support desk');
 assert.equal(args.p_received_at,new Date('2026-12-01T09:00').toISOString());
 assert.ok(args.p_source_ref);assert.deepEqual(f.opened,['case-1']);assert.equal(f.markers.size,0);
});

test('ambiguous intake survives remount, cannot overwrite marker, and resolves before any fresh submit',async()=>{
 const f=setup();f.setRpc(async()=>{throw Error('network');});f.submit();await tick();
 const op=f.calls[0][1].p_operation;assert.equal([...f.markers.values()][0],op);
 const again=setup(f.markers);again.submit();await tick();assert.equal(again.calls.length,0);
 again.setRpc(async(n,a)=>{assert.equal(n,'admin_withdrawal_intake_attempt');assert.equal(a.p_operation,op);return {status:'recorded',request_id:'old-case'};});
 await again.reconcile();assert.deepEqual(again.opened,['old-case']);assert.equal(f.markers.size,0);
});

test('sign-out while an external intake is pending discards its late response',async()=>{
 const f=setup();let finish;
 f.setRpc(()=>new Promise(resolve=>{finish=resolve;}));f.submit();await tick();
 f.loseAccess();finish({request:{code:'QA-ONLY',id:'old-case'}});await tick();
 assert.deepEqual(f.opened,[]);assert.equal(f.markers.size,1);
});

test('external receipt PT409 frees only the rejected operation, keeps form and reads on demand',async()=>{
 const f=setup();
 f.byName('code').value='ARR-EXISTING';f.byName('version').value='3';
 f.setRpc(async(n,args)=>{
   if(n==='admin_withdrawal_intake') throw {code:'PT409',message:'version_conflict'};
   assert.equal(n,'admin_withdrawals');assert.equal(args.p_search,'ARR-EXISTING');
   return {items:[{code:args.p_search,version:4}]};
 });
 f.submit();await tick();
 assert.equal(f.calls.length,1);assert.equal(f.markers.size,0);
 assert.match(f.status(),/versión cambió/);
 await f.reread();
 assert.match(f.status(),/vigente: 4/);
 assert.equal(f.calls.length,2);assert.equal(f.byName('version').value,'3');
 assert.equal(f.byName('reference').value,'mail-qa-001');
});

test('other conflicts are ambiguous and keep the same pending UUID',async()=>{
 const f=setup();f.setRpc(async()=>{throw {code:'23505',message:'version_conflict'};});
 f.submit();await tick();f.submit();await tick();
 assert.equal(f.calls.length,1);
 assert.equal([...f.markers.values()][0],f.calls[0][1].p_operation);
});
