const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
function load(file,deps={},globals={}){deps={'@/lib/proof-drafts':{removeProofDraft:async()=>{}},'@/lib/store':{useAppStore:{getState:()=>({user:null})}},...deps};const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,Date,URL,Promise,Set,Error,AbortController,require(name){if(!(name in deps))throw Error(name);return deps[name];},...globals});return exports;}
const alerts=load('src/lib/rider-alerts.ts'),workspace=load('src/lib/rider-workspace.ts');
function workerHarness(){
 const handlers={},shown=[],visible=new Map(),opened=[],messages=[];let owner='rider-a',clients=[];
 const indexedDB={open(){const request={};queueMicrotask(()=>{request.result={close(){},transaction(){const tx={objectStore:()=>({get(){const operation={result:owner};queueMicrotask(()=>tx.oncomplete());return operation;},put(value){owner=value;queueMicrotask(()=>tx.oncomplete());return{};}})};return tx;}};request.onsuccess();});return request;}};
 const self={location:{origin:'https://rider.test'},skipWaiting(){},addEventListener(type,handler){(handlers[type]??=[]).push(handler);},registration:{async showNotification(title,options){const notification={title,...options,close(){visible.delete(options.tag);}};shown.push(notification);visible.set(options.tag,notification);},async getNotifications(){return[...visible.values()];}},clients:{async matchAll(){return clients;},async openWindow(url){opened.push(url);}}};
 vm.runInNewContext(fs.readFileSync('public/sw.js','utf8'),{URL,Promise,indexedDB,self});
 async function dispatch(type,data){for(const handler of handlers[type]??[]){let pending;handler({...data,waitUntil(task){pending=task;}});await pending;}}
 return{shown,visible,opened,messages,dispatch,get owner(){return owner;},addClient(){clients=[{url:'https://rider.test/',postMessage(message){messages.push(message);},async focus(){messages.push('focused');}}];},account(id,origin='https://rider.test/'){return dispatch('message',{data:{type:'RIDER_PUSH_ACCOUNT',riderId:id},source:{url:origin},ports:[{postMessage(message){messages.push(message);}}]});}};
}
const notice={id:'notice-a',recipientRole:'RIDER',customerId:'rider-a',category:'DELIVERY',title:'New delivery request',body:'FIT-TEST · Open to check availability.',url:'/?job=booking-a'};
test('push displays with every Rider page closed and opens the booking on tap',async()=>{const h=workerHarness();await h.dispatch('push',{data:{json:()=>notice}});assert.equal(h.shown.length,1);assert.equal(h.shown[0].tag,notice.id);await h.dispatch('notificationclick',{notification:h.shown[0]});assert.equal(h.opened[0],'https://rider.test/?job=booking-a');});
test('at-least-once push delivery replaces the same visible tag instead of piling up',async()=>{const h=workerHarness();for(let i=0;i<2;i++)await h.dispatch('push',{data:{json:()=>notice}});assert.equal(h.visible.size,1);});
test('logout persists account removal, closes old alerts and drops queued old-account pushes',async()=>{const h=workerHarness();await h.dispatch('push',{data:{json:()=>notice}});await h.account(null);assert.equal(h.owner,null);assert.equal(h.visible.size,0);await h.dispatch('push',{data:{json:()=>notice}});assert.equal(h.shown.length,1);});
test('account switch and foreign-origin messages cannot expose the previous rider notification',async()=>{const h=workerHarness();await h.account('rider-b');await h.account('rider-a','https://evil.test/');assert.equal(h.owner,'rider-b');await h.dispatch('push',{data:{json:()=>notice}});assert.equal(h.shown.length,0);});
test('wrong roles, malformed payloads and cross-origin deep links are rejected',async()=>{for(const patch of [{recipientRole:'CUSTOMER'},{url:'https://evil.test/?job=a'},{url:'javascript:alert(1)'},{category:'SUPPORT'},{id:42}]){const h=workerHarness();await h.dispatch('push',{data:{json:()=>({...notice,...patch})}});assert.equal(h.shown.length,0);}});
test('foreground clients receive a refresh signal and tapping preserves their open form',async()=>{const h=workerHarness();h.addClient();await h.dispatch('push',{data:{json:()=>notice}});assert.equal(h.messages[0].type,'FETCHIT_RIDER_PUSH');await h.dispatch('notificationclick',{notification:h.shown[0]});assert(h.messages.some(message=>message.type==='RIDER_NOTIFICATION'));assert.equal(h.opened.length,0);});
test('server inbox deduplicates a foreground alert and preserves its existing read state',()=>{
 const local={id:'b:new',bookingId:'b',refCode:'FIT-B',kind:'new',title:'New delivery request',body:'Review route.',read:true,history:false,createdAt:'2026-10-30T10:00:00Z'};
 const server={...local,id:'server:n',serverId:'n',read:false};const merged=alerts.mergeRiderInbox([local],[server]);assert.equal(merged.items.length,1);assert.equal(merged.items[0].read,true);assert.equal(merged.acknowledge[0],'n');
});
test('dismissed alerts stay hidden after reloading and while an older inbox response is pending', () => {
 const at = '2026-12-07T12:00:00.000Z';
 const item = { id: 'server:one', serverId: 'one', bookingId: 'a', refCode: 'FIT-A', title: 'New delivery', body: 'Review it.', createdAt: at, read: false, history: false };
 const other = { ...item, id: 'server:two', serverId: 'two', bookingId: 'b', refCode: 'RIDE-B' };
 const baseline = { startedAt: at, checkedAt: at, available: [], statuses: {}, seen: [item.id, other.id], items: [item, other] };
 const afterOne = alerts.dismissRiderAlerts(baseline, item, at);
 const restored = alerts.readRiderAlertState(JSON.parse(JSON.stringify(afterOne)));
 assert.equal(restored.items.length, 1);
 assert.equal(alerts.visibleRiderAlerts([item, other], restored).map(row => row.id).join(','), other.id);
 const afterAll = alerts.dismissRiderAlerts(restored, undefined, at);
 const fresh = { ...item, id: 'server:three', serverId: 'three', createdAt: '2026-12-07T12:00:01.000Z' };
 const advanced = alerts.advanceRiderAlerts(afterAll, { checkedAt: fresh.createdAt, assigned: [], available: [] }).state;
 assert.equal(alerts.visibleRiderAlerts([item, other, fresh], advanced).map(row => row.id).join(','), fresh.id);
});
test('a late recovery response cannot reopen a terminal booking',()=>{for(const status of ['CANCELLED','DELIVERED']){const current={status,updatedAt:'2026-10-30T10:00:00Z'};assert.equal(workspace.mergeRiderJob(current,{status:'ACCEPTED',updatedAt:'2026-10-30T11:00:00Z'}),current);}});
function recoveryHarness(){
 const slots=[],effects=new Map(),cleanup=new Map(),queued=[],handlers={},documentHandlers={},requests=[],bookings=[],timers=[];let index=0,connected=true,reply=()=>Promise.resolve(Response.json({booking:{id:'b',status:'ACCEPTED'}}));
 const hooks={useRef(value){const i=index++;return slots[i]??={current:value};},useState(value){const i=index++;if(!(i in slots))slots[i]=value;return[slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value;}];},useCallback(fn,deps){const i=index++;const old=slots[i];if(!old||deps.some((dep,n)=>!Object.is(dep,old.deps[n])))slots[i]={fn,deps};return slots[i].fn;},useEffect(fn,deps){const i=index++;const old=effects.get(i);if(!old||deps.some((dep,n)=>!Object.is(dep,old[n]))){effects.set(i,deps);queued.push(()=>{cleanup.get(i)?.();cleanup.set(i,fn());});}}};
 const navigator={onLine:true},document={visibilityState:'visible',addEventListener(type,fn){documentHandlers[type]=fn;},removeEventListener(type){delete documentHandlers[type];}},window={addEventListener(type,fn){handlers[type]=fn;},removeEventListener(type){delete handlers[type];}};
 const module=load('src/hooks/use-booking-recovery.ts',{react:hooks},{navigator,document,window,queueMicrotask,setTimeout(fn){timers.push(fn);return timers.length;},clearTimeout(){},fetch(url,options){requests.push({url,...options});return reply(options);}});
 const onBooking=booking=>bookings.push(booking);
 function render(){index=0;const result=module.useBookingRecovery('b',onBooking,connected);while(queued.length)queued.shift()();return result;}
 return{render,requests,bookings,handlers,navigator,timers,setReply(fn){reply=fn;},setConnected(value){connected=value;return render();},async flush(){await new Promise(resolve=>setImmediate(resolve));return render();}};
}
test('recovery allows no writes until the latest booking has been read',async()=>{const h=recoveryHarness();assert.equal(h.render().ready,false);const state=await h.flush();assert.equal(state.ready,true);assert.equal(h.requests[0].method,undefined);assert.equal(h.bookings[0].status,'ACCEPTED');});
test('offline and failed rechecks keep actions blocked and resume only after successful verification',async()=>{const h=recoveryHarness();h.render();await h.flush();h.navigator.onLine=false;h.handlers.offline();assert.equal(h.render().ready,false);h.navigator.onLine=true;h.setReply(()=>Promise.reject(Error('connection lost')));await h.handlers.online();let state=await h.flush();assert.equal(state.ready,false);assert.match(state.error,/connection lost/);h.setReply(()=>Promise.resolve(Response.json({booking:{id:'b',status:'CANCELLED'}})));await state.recheck();state=await h.flush();assert.equal(h.bookings.at(-1).status,'CANCELLED');assert.equal(h.requests.filter(request=>request.method&&request.method!=='GET').length,0);});
test('a response from before a connection change is discarded',async()=>{const h=recoveryHarness();let release;h.setReply(()=>new Promise(resolve=>{release=resolve;}));h.render();await h.flush();h.setConnected(false);release(Response.json({booking:{id:'b',status:'ACCEPTED'}}));await h.flush();assert.equal(h.bookings.length,0);assert.equal(h.render().ready,false);});

test('delayed delivery of an expired offer never shows an actionable job notification',async()=>{const h=workerHarness();await h.dispatch('push',{data:{json:()=>({...notice,expiresAt:Date.now()-1000})}});assert.equal(h.shown.length,0);});

test('new offers replace the previous Android notification and keep the service clear', async () => {
  const h = workerHarness();
  const expiry = Date.now() + 20_000;
  const offer = { ...notice, kind: 'offer', expiresAt: expiry };
  await h.dispatch('push', { data: { json: () => offer } });
  await h.dispatch('push', { data: { json: () => ({ ...offer, id: 'newer', category: 'RIDE', expiresAt: expiry + 1 }) } });
  await h.dispatch('push', { data: { json: () => offer } });
  assert.equal(h.visible.size, 1);
  assert.equal(h.shown.length, 2);
  assert.equal(h.shown.at(-1).title, 'New ride offer');
  assert.equal(h.shown.at(-1).body, 'Tap to review the pickup and fare.');
});

test('a previously displayed offer that has expired opens the job requests list', async () => {
  const h = workerHarness();
  await h.dispatch('push', { data: { json: () => ({ ...notice, kind: 'offer', expiresAt: Date.now() + 20_000 }) } });
  const notification = h.shown[0];
  notification.data.expiresAt = Date.now() - 1;
  await h.dispatch('notificationclick', { notification });
  assert.equal(h.opened[0], 'https://rider.test/?tab=available');
});
