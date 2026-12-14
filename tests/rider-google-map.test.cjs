const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
function load(file,imports={},globals={}){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{if(!(name in imports))throw Error(name);return imports[name];},Response,URL,Date,AbortController,setTimeout,clearTimeout,...globals});return exports;}
class RateLimitError extends Error {}
function permit({key='browser-test-key',enabled='1',limit='100',role='RIDER',fail=false}={}){const calls=[];const api=load('src/app/api/rider/map-session/route.ts',{
 'next/server':{NextResponse:{json:(body,options)=>Response.json(body,options)}},'@/lib/session':{getSession:async()=>({uid:'fixture',role})},
 '@/lib/rider-access':{requireRider:async s=>{if(s.role!=='RIDER')throw Error('role');return s;},riderErrorResponse:()=>Response.json({error:'unavailable'},{status:403})},
 '@/lib/request-guard':{RateLimitError,withRequestLog:(_,fn)=>fn,limitRequests:async(...args)=>{calls.push(args);if(fail)throw new RateLimitError();}},
 },{process:{env:{NEXT_PUBLIC_GOOGLE_MAPS_API_KEY:key,GOOGLE_MAPS_ENABLED:enabled,GOOGLE_MAPS_DAILY_LIMIT:limit}}});return{calls,run:(origin='https://rider.test')=>api.POST({headers:new Headers({Origin:origin,Host:'rider.test'})})};}
test('only same-origin riders may reserve Google loads; responses are not cacheable',async()=>{for(const config of [{role:'CUSTOMER'},{}]){const h=permit(config);const response=await h.run(config.role?'https://rider.test':'https://evil.test');assert.equal(response.status,403);assert.equal(h.calls.length,0);}const response=await permit().run();assert.match(response.headers.get('cache-control'),/no-store/);});
test('missing key or disabled Google switch uses standard map without consuming quota',async()=>{for(const config of [{key:''},{enabled:'0'}]){const h=permit(config);assert.equal((await(await h.run()).json()).provider,'standard');assert.equal(h.calls.length,0);}});
test('daily allowance is global, atomically reserved, and cannot exceed the configured hard ceiling',async()=>{for(const [limit,expected]of [['9999',100],['25',25],['NaN',100]]){const h=permit({limit});assert.equal((await(await h.run()).json()).provider,'google');assert.deepEqual(h.calls[1],['rider:google-map-day-v1','all-riders',expected,86400000]);}});
test('quota denial fails over without exposing a browser key',async()=>{const h=permit({fail:true});const data=await(await h.run()).json();assert.equal(data.provider,'standard');assert.equal(data.reason,'limit');assert.equal(data.key,undefined);});
function sdkFixture(){let maps=0;const markers=[],lines=[];let bounds=0,cleared=0;const sdk={Map:class{constructor(){maps++;}fitBounds(){bounds++;}getZoom(){return 13;}setZoom(){}panTo(){}},Marker:class{constructor(options){this.options=options;this.moves=[];markers.push(this);}setPosition(p){this.moves.push(p);}setMap(map){this.map=map;}},Polyline:class{constructor(){lines.push(this);}setPath(path){this.path=path;}setMap(map){this.map=map;}},LatLngBounds:class{extend(){}},SymbolPath:{CIRCLE:0},event:{clearInstanceListeners(){cleared++;}}};return{sdk,markers,lines,get maps(){return maps;},get bounds(){return bounds;},get cleared(){return cleared;}};}
test('rerouting, GPS movement, stage reset and resizing reuse one Google map',()=>{const h=sdkFixture(),host={replaceChildren(){this.cleared=true;}},api=load('src/lib/rider-map-renderer.ts');const map=api.googleRiderMap(host,h.sdk,{lat:16,lng:120},{lat:16.1,lng:120.1});map.route({coordinates:[[120,16],[120.05,16.05],[120.1,16.1]]});map.rider({lat:16.01,lng:120.01});map.rider({lat:16.02,lng:120.02});map.route({coordinates:[[120.02,16.02],[120.1,16.1]]});map.resize();map.zoom(1);map.center({lat:16.02,lng:120.02});map.route(null);assert.equal(h.maps,1);assert.equal(h.lines.length,1);assert.equal(h.markers.length,3);assert.equal(h.markers[2].moves.length,1);assert.equal(h.lines[0].path.length,0);map.destroy();assert.equal(h.cleared,1);assert.equal(host.cleared,true);assert(h.markers.every(m=>m.map===null));});
function hookFixture({provider='google',loading,traffic}={}){let cursor=0,google=0,standard=0,requests=0,loads=0;const slots=[],effects=[],listeners={},adapters=[];let intersection,resize;
 const adapter=()=>{const item={roads:[],positions:[],trafficCalls:[],traffic(value){this.trafficCalls.push(value);return true;},route(p){this.roads.push(p);},rider(p){this.positions.push(p);},resize(){},zoom(){},center(){},destroy(){this.destroyed=true;}};adapters.push(item);return item;};
 const react={useCallback(fn,deps){const i=cursor++,old=slots[i];if(!old||deps.some((d,j)=>!Object.is(d,old.deps[j])))slots[i]={deps,fn};return slots[i].fn;},useRef(value){const i=cursor++;return slots[i]??(slots[i]={current:value});},useState(value){const i=cursor++;if(!slots[i])slots[i]={value};return[slots[i].value,v=>slots[i].value=v];},useEffect(fn,deps){const i=cursor++,old=slots[i];if(!old||deps.some((d,j)=>!Object.is(d,old.deps[j]))){slots[i]={deps,cleanup:old?.cleanup};effects.push(()=>{slots[i].cleanup?.();slots[i].cleanup=fn();});}}};
 const api=load('src/hooks/use-rider-job-map.ts',{react,'@/lib/map-basemap':{attachBaseMap(){}},'@/lib/rider-google-maps':{GOOGLE_MAP_FAILURE:'auth-failure',loadRiderGoogleMaps:async()=>{loads++;if(loading)await loading;return{};}},'@/lib/rider-map-renderer':{googleRiderMap:()=>{google++;return adapter();},standardRiderMap:()=>{standard++;return adapter();}},leaflet:{}},{fetch:async()=>{requests++;return Response.json({provider,traffic,key:'fixture'});},window:{addEventListener:(n,f)=>listeners[n]=f,removeEventListener:n=>delete listeners[n]},IntersectionObserver:class{constructor(fn){intersection=fn;}observe(){}disconnect(){}},ResizeObserver:class{constructor(fn){resize=fn;}observe(){}disconnect(){}}});
 const host={current:{}};return{render(road=null,rider=null,mode=true){cursor=0;const result=api.useRiderJobMap(host,{lat:16,lng:120},{lat:16.1,lng:120.1},road,rider,true,undefined,undefined,mode,true);effects.splice(0).forEach(fn=>fn());return result;},visible:()=>intersection([{isIntersecting:true}]),resize:()=>resize(),authFailure:()=>listeners['auth-failure'](),unmount(){slots.forEach(s=>s?.cleanup?.());},adapters,get requests(){return requests;},get loads(){return loads;},get google(){return google;},get standard(){return standard;}};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('Rider map permits one-finger drag and a tap on the yellow line only opens comparison',()=>{
 const h=sdkFixture(),host={replaceChildren(){}},mapOptions=[];
 h.sdk.Map=class extends h.sdk.Map{constructor(element,options){super(element,options);mapOptions.push(options);}};
 h.sdk.Polyline.prototype.addListener=function(event,callback){assert.equal(event,'click');this.tap=callback;};
 h.sdk.Polyline.prototype.setOptions=function(options){this.style=options;};
 const Polyline=h.sdk.Polyline;
 h.sdk.Polyline=class extends Polyline{constructor(options){super(options);this.options=options;}};
 const map=load('src/lib/rider-map-renderer.ts').googleRiderMap(host,h.sdk,{lat:16,lng:120},{lat:16.1,lng:120.1});
 const current={coordinates:[[120,16],[120.1,16.1]]},alternate={coordinates:[[120,16],[120.05,16.08],[120.1,16.1]]};
 let comparisons=0;
 map.route(current,alternate,()=>{comparisons++;});
 assert.equal(mapOptions[0].gestureHandling,'greedy');assert.equal(mapOptions[0].scrollwheel,false);
 assert.equal(h.lines[1].options.strokeColor,'#eab308');
 h.lines[1].tap();assert.equal(comparisons,1);assert.equal(h.lines[0].path.length,2);
 map.route(alternate,current,()=>{});assert.equal(h.lines[0].path.length,3);assert.equal(h.maps,1);
 map.destroy();assert.equal(h.lines[1].map,null);
});
test('traffic toggles reuse one overlay and one map; route and GPS updates retain it; closing detaches it',()=>{
 const h=sdkFixture(),layers=[];h.sdk.Polyline.prototype.setOptions=function(options){this.style=options;};
 h.sdk.TrafficLayer=class{constructor(options){this.options=options;this.maps=[];layers.push(this);}setMap(map){this.maps.push(map);}};
 const host={replaceChildren(){}},map=load('src/lib/rider-map-renderer.ts').googleRiderMap(host,h.sdk,{lat:16,lng:120},{lat:16.1,lng:120.1});
 assert.equal(layers.length,0);assert.equal(map.traffic(true),true);assert.equal(layers.length,1);assert.equal(layers[0].options.autoRefresh,true);const google=layers[0].maps[0];assert(google);assert.equal(h.lines[0].style.strokeColor,'#2563eb');
 map.route({coordinates:[[120,16],[120.1,16.1]]});map.rider({lat:16.02,lng:120.02});map.resize();assert.equal(layers[0].maps.at(-1),google);
 assert.equal(map.traffic(false),true);assert.equal(layers[0].maps.at(-1),null);assert.equal(h.lines[0].style.strokeColor,'#b94717');assert.equal(map.traffic(true),true);assert.equal(layers.length,1);assert.equal(h.maps,1);
 map.destroy();assert.equal(layers[0].maps.at(-1),null);assert.equal(map.traffic(true),false);assert.equal(h.maps,1);
});
test('unsupported or failed traffic overlay preserves the base map and directions',()=>{
 const h=sdkFixture(),host={replaceChildren(){throw Error('Must not clear a working map');}},map=load('src/lib/rider-map-renderer.ts').googleRiderMap(host,h.sdk,{lat:16,lng:120},{lat:16.1,lng:120.1});
 assert.equal(map.traffic(true),false);let detached=false;h.sdk.TrafficLayer=class{setMap(value){if(value)throw Error('Unavailable');detached=true;}};
 assert.equal(map.traffic(true),false);assert(detached);map.route({coordinates:[[120,16],[120.1,16.1]]});assert.equal(h.lines[0].path.length,2);assert.equal(h.maps,1);assert.equal(h.cleared,0);
});
test('offscreen jobs consume no Google load; route/GPS/resize updates reserve no extra sessions',async()=>{const h=hookFixture();h.render();assert.equal(h.requests,0);h.visible();await flush();assert.equal(h.google,1);const route={coordinates:[[120,16],[120.1,16.1]]};h.render(route,{lat:16.01,lng:120.01});h.render(route,{lat:16.02,lng:120.02});h.resize();assert.equal(h.requests,1);assert.equal(h.google,1);assert.equal(h.adapters[0].positions.at(-1).lat,16.02);h.unmount();assert.equal(h.adapters[0].destroyed,true);});
test('traffic stays off until a route loads, then enables without another map reservation; stage reset disables it',async()=>{const h=hookFixture();h.render();h.visible();await flush();h.render().toggleTraffic();assert.equal(h.render().traffic,'off');assert.deepEqual(h.adapters[0].trafficCalls,[false]);const road={coordinates:[[120,16],[120.1,16.1]]};h.render(road);assert.equal(h.render(road).traffic,'on');h.render(road).toggleTraffic();assert.equal(h.render(road).traffic,'off');h.render(road).toggleTraffic();assert.equal(h.render(road).traffic,'on');h.render(null);assert.equal(h.render().traffic,'off');assert.deepEqual(h.adapters[0].trafficCalls,[false,true,false,true,false]);assert.equal(h.requests,1);assert.equal(h.loads,1);assert.equal(h.google,1);h.authFailure();await flush();await flush();assert.equal(h.render().traffic,'off');assert.equal(h.render().state,'standard');h.unmount();});
test('route loaded before Google finishes enables traffic when the existing map becomes ready',async()=>{let release;const loading=new Promise(r=>release=r),h=hookFixture({loading});h.render();h.visible();await flush();const road={coordinates:[[120,16],[120.1,16.1]]};h.render(road);release();await flush();assert.equal(h.render(road).traffic,'on');assert.deepEqual(h.adapters[0].trafficCalls,[true]);assert.equal(h.requests,1);assert.equal(h.google,1);h.unmount();});
test('server quota fallback never loads the Google SDK',async()=>{const h=hookFixture({provider:'standard'});h.render();h.visible();await flush();await flush();assert.equal(h.loads,0);assert.equal(h.google,0);assert.equal(h.standard,1);h.unmount();});
test('closing a job while Google loads creates no late billable map',async()=>{let release;const loading=new Promise(r=>release=r),h=hookFixture({loading});h.render();h.visible();await flush();h.unmount();release();await flush();assert.equal(h.google,0);assert.equal(h.standard,0);});
test('Google authentication failure switches to standard map once and keeps ORS geometry',async()=>{const h=hookFixture();h.render();h.visible();await flush();const road={coordinates:[[120,16],[120.1,16.1]]};h.render(road);h.authFailure();h.authFailure();await flush();await flush();assert.equal(h.standard,1);assert.equal(h.adapters[0].destroyed,true);assert.equal(h.adapters[1].roads.at(-1),road);h.unmount();});
function loaderFixture(){const window=new EventTarget(),scripts=[],timers=new Map();let serial=0;const document={createElement:()=>({remove(){this.removed=true;}}),head:{appendChild:s=>scripts.push(s)}};const api=load('src/lib/rider-google-maps.ts',{}, {window,document,Event,setTimeout:fn=>{timers.set(++serial,fn);return serial;},clearTimeout:id=>timers.delete(id)});return{window,scripts,timers,load:api.loadRiderGoogleMaps};}
test('concurrent SDK consumers share one script and network failures can retry',async()=>{const h=loaderFixture(),first=h.load('fixture'),second=h.load('fixture');assert.equal(first,second);assert.equal(h.scripts.length,1);const failed=assert.rejects(first,/unavailable/);h.scripts[0].onerror();await failed;assert.equal(h.scripts[0].removed,true);const next=h.load('fixture');assert.equal(h.scripts.length,2);h.window.google={maps:sdkFixture().sdk};h.window.__fetchitRiderGoogleReady();await next;await h.load('fixture');assert.equal(h.scripts.length,2);assert.equal(h.timers.size,0);assert(!h.scripts[1].src.includes('libraries=places'));});
test('SDK timeout releases waiters and auth failure prevents repeated billed attempts',async()=>{const h=loaderFixture(),first=h.load('fixture');const failed=assert.rejects(first,/unavailable/);[...h.timers.values()][0]();await failed;const second=h.load('fixture'),denied=assert.rejects(second,/unavailable/);h.window.gm_authFailure();await denied;await assert.rejects(h.load('fixture'),/unavailable/);assert.equal(h.scripts.length,2);});

test('Start trip turns on Google traffic once without reserving a new map', async () => {
  const h = hookFixture();
  const road = {coordinates: [[120,16],[120.1,16.1]]};
  h.render(road, null, false);
  h.visible();
  await flush();
  assert.equal(h.render(road, null, false).traffic, 'off');
  const trip = route => h.render(route, null, 'trip');
  trip(null);
  assert.equal(trip(road).traffic, 'on');
  trip(road).toggleTraffic();
  trip(null);
  assert.equal(trip({...road}).traffic, 'off');
  trip(road).toggleTraffic();
  assert.equal(trip(road).traffic, 'on');
  assert.equal(h.requests, 1);
  assert.equal(h.google, 1);
  h.unmount();
});

test('reopening a trip loads traffic even before directions arrive', async () => {
  const h = hookFixture();
  h.render(null, null, 'trip');
  h.visible();
  await flush();
  assert.equal(h.render(null, null, 'trip').traffic, 'on');
  h.unmount();
});

test('TomTom starts at passenger pickup verification and respects Hide through route refresh', async () => {
  for (const reopen of [false, true]) {
    const h = hookFixture({provider: 'standard', traffic: 'tomtom'});
    const trip = road => h.render(road, null, 'trip');
    h.render(null, null, reopen ? 'trip' : false);
    h.visible();
    await flush();
    if (!reopen) {
      assert.equal(h.render(null, null, false).traffic, 'off');
      trip(null);
    }
    assert.equal(trip(null).traffic, 'on');
    trip(null).toggleTraffic();
    const road = {coordinates: [[120,16],[120.1,16.1]]};
    assert.equal(trip(road).traffic, 'off');
    trip(road).toggleTraffic();
    assert.equal(trip({...road}).traffic, 'on');
    assert.deepEqual(h.adapters[0].trafficCalls, [true, false, true]);
    assert.equal(h.requests, 1);
    h.unmount();
  }
});

test('closing a job survives a detached map provider throwing during cleanup', async () => {
  const h = hookFixture();
  h.render();
  h.visible();
  await flush();
  assert.equal(h.google, 1);
  let calls = 0;
  h.adapters[0].destroy = () => { calls++; throw Error('Already detached'); };
  assert.doesNotThrow(() => h.unmount());
  assert.equal(calls, 1);
});
