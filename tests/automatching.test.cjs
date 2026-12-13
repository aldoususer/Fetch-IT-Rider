const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
function load(file,imports={},globals={}){ const feeGuard = { readRiderFeeOfferPause: async () => null, readRiderFeeOfferPauses: async () => new Map() }; imports = { './rider-fee-offer-pause': feeGuard, '@/lib/rider-fee-offer-pause': feeGuard, ...imports }; imports={'@/lib/rider-cancellation-policy':require('./helpers/cancellation-policy.cjs'),...imports};const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{fileName:file,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,require:name=>{ if (name === './qa-dispatch' || name === '@/lib/qa-dispatch') return require('./qa-dispatch.cjs'); if (name === './qa-location-picker') return { QaLocationPicker: 'QaLocationPicker' }; if(!(name in imports))throw Error(name);return imports[name];},Response,URL,Headers,Date,AbortSignal,...globals});return exports;}
const roads=load('src/lib/road-routing.ts'),policy=load('src/lib/matching-policy.ts',{'./road-routing':roads});
const now=Date.now(),fix=(age=0,accuracy=10)=>({lat:16.0206,lng:120.2321,locationAt:new Date(now-age),locationAccuracy:accuracy});
test('old, imprecise, missing and future GPS cannot enter matching',()=>{for(const value of [null,fix(120001),fix(0,101),fix(0,-1),fix(-6000),{...fix(),lat:999},{...fix(),locationAt:null}])assert.equal(policy.usableMatchingLocation(value,now),false);assert.equal(policy.usableMatchingLocation(fix(119000),now),true);assert.equal(policy.usableMatchingLocation(fix(31000),now,30000),false);});
test('online and acceptance require actual capture time and accurate coordinates',()=>{for(const value of [{}, {...fix(),accuracy:10}, {lat:16,lng:120,accuracy:500,capturedAt:now},{lat:16,lng:120,accuracy:10,capturedAt:now-31000}])assert.throws(()=>policy.onlineLocationInput(value,now));assert.equal(policy.onlineLocationInput({lat:16,lng:120,accuracy:10,capturedAt:now-1000},now).locationAt.getTime(),now-1000);});
const nearby=(id,longitudeOffset,completedBookings=0,age=0)=>({id,completedBookings,serviceRating:null,riderPresence:{...fix(age),lng:120.2321+longitudeOffset,onlineAt:new Date(now-60000),lastOfferAt:null}});
test('pickup shortlist excludes stale GPS and riders beyond the configured radius',()=>{
 const result=policy.shortlistRiders([nearby('far',1),nearby('stale',0,0,180000),nearby('near',.001),nearby('next',.002)],fix(),5,now);
 assert.deepEqual(Array.from(result,rider=>rider.id),['near','next']);
});
test('a rider with fewer completed bookings gets shortlisted ahead of three closer riders',()=>{
 const result=policy.shortlistRiders([
  nearby('busy-history-a',.001,5),nearby('busy-history-b',.002,5),nearby('busy-history-c',.003,5),
  nearby('new-rider',.02),nearby('out-of-range',.1),nearby('stale',0,0,180000),
 ],fix(),5,now);
 assert.deepEqual(Array.from(result,rider=>rider.id),['new-rider','busy-history-a','busy-history-b']);
});
const candidate=(id,distance,eta,age=0,wait=60000,completedBookings=0)=>({id,lat:16+distance/111195,lng:120,locationAt:new Date(now-age),waitingSince:new Date(now-wait),distanceMeters:distance,pickupEtaSeconds:eta,completedBookings,serviceRating:null});
test('completed bookings are the first ranking rule with a road ETA or distance fallback',()=>{
 for(const eta of [420,null]){
  const result=policy.rankRiders([candidate('five-jobs',500,60,0,60000,5),candidate('zero-jobs',1500,eta,90000,1000,0)],now);
  assert.equal(result[0].id,'zero-jobs');
 }
});
test('road ETA can correctly prefer a farther rider with a direct road',()=>{const result=policy.rankRiders([candidate('across-river',500,900),candidate('direct-road',1500,180)],now);assert.equal(result[0].id,'direct-road');});
test('routing outage uses comparable distance units for every rider',()=>{const result=policy.rankRiders([candidate('partial-route',1500,10),candidate('near-no-route',500,null)],now);assert.equal(result[0].id,'near-no-route');});
test('fresh GPS takes priority and similar pickup times favour the longest-waiting rider',()=>{assert.equal(policy.rankRiders([candidate('older',100,10,90000),candidate('fresh',500,60)],now)[0].id,'fresh');assert.equal(policy.rankRiders([candidate('recent-offer',500,100,0,1000),candidate('waiting',550,105,0,60000)],now)[0].id,'waiting');});
test('same-position riders with tied totals take each other’s slots in last-offer order', () => {
  const longestWait = candidate('longest-wait', 500, 90, 90000, 120000, 9);
  const recentOffer = candidate('recent-offer', 500, 90, 0, 1000, 9);
  const elsewhere = candidate('elsewhere', 100, 30, 90000, 60000, 9);
  const fewerJobs = candidate('fewer-jobs', 500, 90, 0, 1000, 8);
  for (const useRoadEta of [true, false]) {
    const riders = [recentOffer, elsewhere, longestWait, fewerJobs].map(rider =>
      useRoadEta ? rider : { ...rider, pickupEtaSeconds: null }
    );
    assert.deepEqual(Array.from(policy.rankRiders(riders, now), rider => rider.id),
      ['fewer-jobs', 'longest-wait', 'elsewhere', 'recent-offer']);
  }
});

test('a same-position shortlist uses the last offer time before the three-rider limit', () => {
  const riders = [1000, 2000, 3000, 4000].map(wait => {
    const rider = nearby(String(wait), 0, 9);
    rider.riderPresence.lastOfferAt = new Date(now - wait);
    return rider;
  });
  assert.deepEqual(Array.from(policy.shortlistRiders(riders, fix(), 5, now), rider => rider.id),
    ['4000', '3000', '2000']);
});

test('higher service ratings win comparable pickup ties without displacing unrated riders or better pickup bands', () => {
  for (const byRoad of [true, false]) {
    const withEta = eta => byRoad ? eta : null;
    const low = { ...candidate('low', 525, withEta(105), 0, 120000), serviceRating: 2 };
    const unrated = candidate('unrated', 535, withEta(110), 0, 90000);
    const high = { ...candidate('high', 545, withEta(115), 0, 1000), serviceRating: 5 };
    const far = { ...candidate('far', 825, withEta(155), 0, 180000), serviceRating: 5 };
    assert.deepEqual(Array.from(policy.rankRiders([low, unrated, high, far], now), r => r.id),
      ['high', 'unrated', 'low', 'far']);
  }
});

test('a higher-rated colocated rider can enter the shortlist before the three-rider limit', () => {
  const riders = [1, 2, 3, 4].map(rating => {
    const rider = { ...nearby(String(rating), 0), serviceRating: rating };
    rider.riderPresence.lastOfferAt = new Date(now - (5 - rating) * 1000);
    return rider;
  });
  assert.deepEqual(Array.from(policy.shortlistRiders(riders, fix(), 5, now), r => r.id), ['4', '3', '2']);
});

test('matching respects daily totals, vehicle search bands and the offer window', async t => {
  const { cancellationDay } = require('./helpers/cancellation-policy.cjs');
  const { start, end } = cancellationDay(new Date(now));
  const counts = (type, count) => Array.from({ length: count }, () => ({
    type, status: 'DELIVERED', deliveredAt: new Date(now),
  }));
  const runOffer = async (type, firstHistory, secondHistory, roadRoute, scores = [], vehicleClass = "SEDAN", meters = [0, 0], busy = false) => {
    const booking = { id: 'job', type, status: 'PENDING', paymentMethod: 'CASH', updatedAt: new Date(now),
      pickupLat: fix().lat, pickupLng: fix().lng, vehicleClass, excludedRiderIds: [] };
    const dispatch = { phase: 'SEARCHING', workerToken: 'worker', workerUntil: new Date(now + 60000), attempts: 0 };
    let offered;
    const presence = wait => ({ ...fix(), lat: fix().lat + meters[wait === 1000 ? 0 : 1] / 6371000 * 180 / Math.PI, lastOfferAt: new Date(now - wait) });
    const tx = {
      $queryRaw: async () => [],
      booking: { findUnique: async () => booking, update: async ({ data }) => { assert.equal(data.assignmentExpiresAt - data.matchedAt, 45000); offered = data.riderId; } },
      autoDispatch: { findUnique: async () => dispatch, update: async ({data}) => { if (data.phase === "OPEN") offered = "open"; else assert.equal(data.attempts.increment, 1); } },
      riderPresence: { findUnique: async ({where}) => presence(where.userId === "first" ? 1000 : 60000), update: async () => {} },
      customerPushSubscription: { findFirst: async () => ({ id: 'subscription' }) },
    };
    const db = {
      ...tx, $transaction: fn => fn(tx), platformConfig: { findUnique: async () => null },
      customerReview: { groupBy: async ({ where }) => {
        assert.equal(where.booking.type, type);
        assert.equal(where.booking.status, 'DELIVERED');
        assert.deepEqual(Array.from(where.riderId.in), ['first', 'second']);
        return scores.filter(score => score.type === type).map(score => ({
          riderId: score.riderId, _avg: { rating: score.rating },
        }));
      } },
      user: { findMany: async ({ where, select }) => {
        assert.equal(where.riderApprovals.some.service, type);
        const filter = select._count.select.bookingsAsRider.where;
        assert.equal(filter.status, 'DELIVERED');
        assert.equal(filter.deliveredAt.gte.getTime(), start.getTime());
        assert.equal(filter.deliveredAt.lt.getTime(), end.getTime());
        return [firstHistory, secondHistory].map((history, index) => ({
          id: index === 0 ? 'first' : 'second', riderApprovals: [{}],
          riderPresence: presence(index === 0 ? 1000 : 60000),
          _count: { bookingsAsRider: history.filter(job =>
            job.status === filter.status && (!filter.type || job.type === filter.type) &&
            job.deliveredAt >= filter.deliveredAt.gte && job.deliveredAt < filter.deliveredAt.lt
          ).length },
        }));
      } },
    };
    const worker = load('src/lib/automatching.ts', {
      'node:crypto': require('node:crypto'), './eta-policy': { planningTravelSeconds: (_, duration) => duration }, './road-routing': roads,
      './matching-policy': policy, './rider-eligibility': { liveApprovalWhere: () => ({}), approvalCoversRoute: () => true },
      './rider-coverage': { bookingCoverageAreas: () => ['lingayen'] },
      './platform-policy': { defaultPlatformSettings: () => ({
        automatchingEnabled: true, matchingRadiusKm: 5, matchingMaxOffers: 3, matchingOfferSeconds: 45,
      }) },
      './job-expiry': { requestHasExpired: () => false }, './rider-cancellation-policy': { cancellationDay },
      './road-routing-service': { routingEnabled: () => !!roadRoute, roadRoute }, './dispatch': { reserveAvailableRider: async (_, id) => { if (busy && id === 'first') throw {status: 409}; } },
      './booking-events': { recordBookingEvent: async () => {} }, './rider-push-tasks': { queueRiderPushTask: async () => {} },
    });
    await worker.advanceAutomaticMatching(db, booking.id, dispatch.workerToken);
    return offered;
  };

  for (const [vehicle, inner, middle, outer] of [
    ['TRICYCLE', 500, 750, 1000], ['MOTORCYCLE', 500, 1000, 1500], ['SEDAN', 1000, 1500, 2000],
  ]) {
    await t.test(vehicle + ' searches nearest band first and opens beyond the maximum', async () => {
      for (const service of ['RIDE', 'DELIVERY']) {
        const offer = (meters, busy = false, route) =>
          runOffer(service, counts(service, 8), [], route, [], vehicle, meters, busy);
        assert.equal(await offer([inner - 1, inner + 1]), 'first');
        assert.equal(await offer([middle - 1, middle + 1]), 'first');
        assert.equal(await offer([outer - 1, outer + 1]), 'first');
        assert.equal(await offer([outer + 1, 4900]), 'open');
        assert.equal(await offer([100, 350]), 'second');
        assert.equal(await offer([100, middle - 1], true), 'second');
        assert.equal(await offer([100, outer - 1], false, async rider => {
          if (rider.id === 'first') throw {status: 422};
          return { coordinates: [], distanceMeters: outer, durationSeconds: 120 };
        }), 'second');
      }
    });
  }

  assert.equal(await runOffer('RIDE', counts('DELIVERY', 12), counts('RIDE', 2)), 'second');
  assert.equal(await runOffer('DELIVERY', counts('RIDE', 12), counts('DELIVERY', 2)), 'second');

  const first = [...counts('RIDE', 5), ...counts('DELIVERY', 4)];
  const second = [...counts('RIDE', 4), ...counts('DELIVERY', 5)];
  assert.equal(await runOffer('RIDE', first, second), 'second');
  assert.equal(await runOffer('DELIVERY', first, second), 'second');

  const scores = [
    { type: 'RIDE', riderId: 'first', rating: 5 }, { type: 'RIDE', riderId: 'second', rating: 2 },
    { type: 'DELIVERY', riderId: 'first', rating: 2 }, { type: 'DELIVERY', riderId: 'second', rating: 5 },
  ];
  assert.equal(await runOffer('RIDE', first, second, undefined, scores), 'first');
  assert.equal(await runOffer('DELIVERY', first, second, undefined, scores), 'second');
  assert.equal(await runOffer('RIDE', counts('DELIVERY', 12), counts('RIDE', 2), undefined, scores), 'second');

  let lookups = 0;
  const invalidRoute = async () => {
    lookups++;
    // The shared provider lease rejects a duplicate request as temporarily busy.
    const code = lookups === 1 ? 'ROUTE_SNAP' : 'ROUTE_BUSY';
    throw Object.assign(new Error(code), { code });
  };
  assert.equal(await runOffer('RIDE', first, second, invalidRoute), 'open');
  assert.equal(lookups, 1);
});

class RiderError extends Error{constructor(message,status=400){super(message);this.status=status;}}
function statusHarness({subscription=true,role='RIDER'}={}){let online=false,writes=0,scheduled=0;const tx={$queryRaw:async()=>[],riderProfile:{findUnique:async()=>({vehicleClass:'SEDAN'})},customerPushSubscription:{findFirst:async()=>subscription?{id:'sub'}:null},riderPresence:{findUnique:async()=>null,upsert:async({update})=>{writes++;online=update.isOnline;return{isOnline:online};}}};const api=load('src/app/api/rider/status/route.ts',{'@/lib/rider-eligibility':{approvedServices:async()=>['RIDE']},'next/server':{NextResponse:{json:(body,opts)=>Response.json(body,opts)}},'@/lib/db':{db:{$transaction:fn=>fn(tx)}},'@/lib/session':{getSession:async()=>({uid:'rider',role})},'@/lib/rider-access':{requireRider:async s=>{if(s.role!=='RIDER')throw new RiderError('Forbidden',403);return s;},RiderError,riderErrorResponse:e=>Response.json({error:e.message},{status:e.status||400})},'next/headers':{cookies:async()=>({get:()=>({value:'device'})})},'@/lib/matching-policy':policy,'@/lib/push-delivery':{schedulePushDelivery:()=>scheduled++}});return{run:body=>api.POST({headers:new Headers(),nextUrl:new URL('https://rider.test'),json:async()=>body}),get online(){return online;},get writes(){return writes;},get scheduled(){return scheduled;}};}
test('refused notifications, missing subscription or invalid GPS leave the rider offline',async()=>{for(const [options,body]of [[{}, {online:true,notificationPermission:'denied',location:{lat:16,lng:120,accuracy:10,capturedAt:Date.now()}}],[{subscription:false},{online:true,notificationPermission:'granted',location:{lat:16,lng:120,accuracy:10,capturedAt:Date.now()}}],[{}, {online:true,notificationPermission:'granted'}]]){const h=statusHarness(options),response=await h.run(body);assert(response.status>=400);assert.equal(h.online,false);assert.equal(h.writes,0);assert.equal(h.scheduled,0);}});
test('online requires both preparations; going offline never needs permissions or GPS',async()=>{const h=statusHarness();assert.equal((await h.run({online:true,notificationPermission:'granted',location:{lat:16,lng:120,accuracy:10,capturedAt:Date.now()}})).status,200);assert.equal(h.online,true);assert.equal(h.scheduled,1);assert.equal((await h.run({online:false})).status,200);assert.equal(h.online,false);});
test('location capture failures resolve to actionable feedback, never a fabricated fix',async()=>{for(const [code,pattern]of [[1,/blocked/],[2,/location service/],[3,/timed out/]]){const client=load('src/lib/rider-location-client.ts',{}, {window:{isSecureContext:true},navigator:{geolocation:{getCurrentPosition:(_,failure)=>failure({code})}}});await assert.rejects(client.captureRiderLocation(),pattern);}});
test('location with poor accuracy is not silently used to go online',async()=>{const client=load('src/lib/rider-location-client.ts',{}, {window:{isSecureContext:true},navigator:{geolocation:{getCurrentPosition:success=>success({coords:{latitude:16,longitude:120,accuracy:1000},timestamp:Date.now()})}}});await assert.rejects(client.captureRiderLocation(),/approximate/);});

function onlineDialogHarness({qaId,initialPin,receive,enabled=false,capture=()=>Promise.resolve({lat:16,lng:120,accuracy:10,capturedAt:Date.now()}),notify=()=>Promise.resolve(),online=false,offline=()=>Promise.resolve()}={}){
 const state=[],refs=[],cleanups=[];let cursor=0,ready=0,closed=0;const jsx=(type,props)=>({type,props});
 const hooks={useState(initial){const i=cursor++;if(!(i in state))state[i]=initial;return[state[i],value=>state[i]=value];},useRef(initial){const i=cursor++;return refs[i]??={current:initial};},useEffect(fn){const i=cursor++;if(!(i in cleanups))cleanups[i]=fn();}};
 const Button='Button',api=load('src/components/fetchit/rider/go-online-dialog.tsx',{'react/jsx-runtime':{jsx,jsxs:jsx},react:hooks,'lucide-react':{Bell:'Bell',CheckCircle2:'Check',Loader2:'Loader',MapPin:'Map'},'@/components/ui/button':{Button},'@/components/ui/dialog':{Dialog:'Dialog',DialogContent:'Content',DialogDescription:'Description',DialogHeader:'Header',DialogTitle:'Title'},'@/lib/rider-location-client':{captureRiderLocation:capture}});
 const text=node=>typeof node==='string'?node:Array.isArray(node)?node.map(text).join(''):node&&typeof node==='object'?text(node.props?.children):'';
 const all=(node,result=[])=>{if(node&&typeof node==='object'){if(node.type===Button)result.push(node);const children=node.props?.children;for(const child of Array.isArray(children)?children:[children])all(child,result);}return result;};
 return{render(){cursor=0;const tree=api.GoOnlineDialog({qaId,initialPin,open:true,isOnline:online,onGoOffline:offline,notificationsReady:enabled,enableNotifications:notify,onReady:async fix=>{receive?.(fix);ready++;},onOpenChange:value=>{if(!value){closed++;cleanups.forEach(fn=>fn?.());}}});return label=>all(tree).find(button=>text(button).trim()===label);},get ready(){return ready;},get closed(){return closed;}};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('online popup never advances after notification permission is refused',async()=>{const h=onlineDialogHarness({notify:()=>Promise.reject(Error('Permission refused'))});h.render()('Enable notifications').props.onClick();await flush();assert(h.render()('Enable notifications'));assert.equal(h.ready,0);assert.equal(h.closed,0);});
test('cancelling GPS acquisition prevents a late fix from putting the rider online',async()=>{let complete;const h=onlineDialogHarness({enabled:true,capture:()=>new Promise(resolve=>complete=resolve)});h.render()('Enable location & go online').props.onClick();h.render()('Not now').props.onClick();complete({lat:16,lng:120,accuracy:10,capturedAt:Date.now()});await flush();assert.equal(h.ready,0);assert.equal(h.closed,1);});
test('already-enabled notifications skip a redundant step and double taps go online once',async()=>{const h=onlineDialogHarness({enabled:true});const button=h.render()('Enable location & go online');button.props.onClick();button.props.onClick();await flush();assert.equal(h.ready,1);assert.equal(h.closed,1);});

test('test pin uses the same coordinates across riders without asking for browser GPS', async () => {
  const initialPin = { lat: 16.0206, lng: 120.2321 };
  for (const code of ['car21', 'car22']) {
    const qaId = 'demo_activity_rider_qa_20261213_v1_' + code;
    let fix;
    const dialog = onlineDialogHarness({ enabled: true, qaId, initialPin,
      capture: () => { throw Error('Unexpected GPS request'); }, receive: value => { fix = value; } });
    dialog.render()('Go online with pin').props.onClick();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(fix.simulatedFor, qaId);
    assert.equal(fix.lat, initialPin.lat);
    assert.equal(fix.lng, initialPin.lng);
    assert.equal(dialog.ready, 1);
  }
});
