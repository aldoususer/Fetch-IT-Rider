const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const text=n=>typeof n==='string'?n:Array.isArray(n)?n.map(text).join(''):n&&typeof n==='object'?text(n.props?.children):'';
function nodes(n,result=[]){if(n&&typeof n==='object'){if(n.type)result.push(n);for(const child of Array.isArray(n)?n:[n.props?.children])nodes(child,result);}return result;}
function render(map,{road=null,stage='ACCEPTED',navigation='pickup',enabled=true,layout='preview',passengerRide=false}={}){const exports={},jsx=(type,props)=>({type,props});let index=0,mappedRoute,autoTraffic;const deps={react:{useRef:()=>({current:null}),useState:value=>[++index===1?road:value,()=>{}],useCallback:fn=>fn,useEffect:()=>{}},'react/jsx-runtime':{jsx,jsxs:jsx},'lucide-react':{ChevronDown:'icon',LocateFixed:'icon',Maximize2:'icon',Minimize2:'icon'},'./road-directions':{RoadDirections:'directions'},'@/lib/road-routing':{validRoutePoint:()=>true},'@/lib/store':{useAppStore:fn=>fn({user:{roadRouting:enabled}})},'@/lib/rider-map-renderer':{STOP_TRAFFIC_RADIUS_KM:5},'@/hooks/use-rider-job-map':{useRiderJobMap:(_host,_pickup,_dropoff,route,_fix,_valid,_alt,_compare,auto)=>{mappedRoute=route;autoTraffic=auto;return map;}},'@/components/ui/button':{Button:'button'}};vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/components/fetchit/rider/job-route-map.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,Date,Number,require:name=>deps[name]});const tree=exports.JobRouteMap({pickup:{lat:16,lng:120},dropoff:{lat:16.1,lng:120.1},bookingId:'b',stage,navigation,layout,passengerRide});return{tree,mappedRoute,autoTraffic};}
test('preview, history, completed jobs and disabled routing have no route loader or traffic controls',()=>{for(const opts of [{stage:'PENDING'},{stage:'MATCHED'},{navigation:'none'},{stage:'DELIVERED'},{enabled:false}]){const {tree,mappedRoute}=render({state:'google',traffic:'on'},{...opts,road:{leg:'pickup',route:{coordinates:[]}}});assert(!nodes(tree).some(n=>n.type==='directions'));assert(!text(tree).includes('traffic'));assert.equal(mappedRoute,null);}});
test('accepted job has one route loader and no traffic toggle until route has loaded',()=>{const {tree}=render({state:'google',traffic:'off'});assert.equal(nodes(tree).filter(n=>n.type==='directions').length,1);assert(!nodes(tree).some(n=>n.type==='button'&&/traffic/.test(text(n))));});
test('loaded route exposes touch-sized traffic control, legend and pressed state',()=>{let calls=0;const route={coordinates:[]},options={road:{leg:'pickup',route}},map={state:'google',traffic:'on',toggleTraffic:()=>calls++};let {tree,mappedRoute}=render(map,options);assert.equal(mappedRoute,route);let button=nodes(tree).find(n=>n.type==='button'&&text(n)==='Hide traffic');assert(button);assert.equal(button.props['aria-pressed'],true);assert.match(button.props.className,/min-h-12/);button.props.onClick();assert.equal(calls,1);assert.match(text(tree),/An uncoloured road has no traffic status shown here/);map.traffic='off';tree=render(map,options).tree;button=nodes(tree).find(n=>n.type==='button'&&text(n)==='Show traffic');assert.equal(button.props['aria-pressed'],false);});
test('standard-map fallback hides traffic controls and a failed overlay remains retryable after route load',()=>{const opts={road:{leg:'pickup',route:{coordinates:[]}}};const fallback=render({state:'standard',traffic:'on'},opts).tree;assert(!nodes(fallback).some(n=>n.type==='button'&&/traffic/.test(text(n))));const failed=render({state:'google',traffic:'unavailable',toggleTraffic(){}},opts).tree;assert.match(text(failed),/Traffic display could not load/);assert(nodes(failed).some(n=>n.type==='button'&&text(n)==='Show traffic'));const stale=render({state:'google',traffic:'on'},{...opts,stage:'PICKED_UP',navigation:'dropoff'});assert.equal(stale.mappedRoute,null);assert(!text(stale.tree).includes('Google traffic:'));});
test('Current job requests automatic directions with traffic opt-in', () => {
  const { tree, autoTraffic } = render({ state: 'google', traffic: 'off' }, { layout: 'current' });
  const directions = nodes(tree).find(node => node.type === 'directions');
  assert.equal(directions.props.autoLoad, true);
  assert.equal(autoTraffic, false);
});

test('TomTom traffic is available on active Leaflet jobs before directions load', () => {
  const map = { state: 'standard', trafficProvider: 'tomtom', traffic: 'off', toggleTraffic() {} };
  const active = render(map, { enabled: false, layout: 'current' }).tree;
  assert(nodes(active).some(node => node.type === 'button' && text(node) === 'Show traffic'));
  assert(!nodes(active).some(node => node.type === 'directions'));
  const history = render(map, { stage: 'DELIVERED', navigation: 'none' }).tree;
  assert(!nodes(history).some(node => node.type === 'button' && text(node) === 'Show traffic'));
});

test('an active job can compare an alternate from the map while directions are collapsed', () => {
  let comparisons = 0;
  const map = { state: 'standard', trafficProvider: 'tomtom', traffic: 'on' };
  const path = { coordinates: [] };
  const road = { leg: 'pickup', route: path, alternative: path, onCompare: () => comparisons++ };
  const { tree } = render(map, { road, layout: 'current' });
  const compare = nodes(tree).find(node => node.type === 'button' && text(node) === 'Compare routes');
  assert(compare);
  compare.props.onClick();
  assert.equal(comparisons, 1);
  const singleRoute = render(map, { road: { leg: 'pickup', route: path }, layout: 'current' });
  assert(!nodes(singleRoute.tree).some(node => node.type === 'button' && text(node) === 'Compare routes'));
});

test('passenger drop-off shows one traffic toggle on the map outside collapsed tools', () => {
  const map = { state: 'google', traffic: 'on' };
  for (const stage of ['PICKED_UP', 'IN_TRANSIT']) {
    const opts = { stage, navigation: 'dropoff', layout: 'current', passengerRide: true };
    const { tree, autoTraffic } = render(map, opts);
    assert.equal(autoTraffic, 'trip');
    const buttons = elem => nodes(elem).filter(n => n.type === 'button' && text(n) === 'Hide traffic');
    assert.equal(buttons(tree).length, 1);
    assert.equal(buttons(nodes(tree).find(n => n.props.className === 'rd-active-map-canvas')).length, 1);
    assert.equal(render(map, {...opts, passengerRide: false}).autoTraffic, false);
    assert.equal(render(map, {...opts, stage: 'ACCEPTED', navigation: 'pickup'}).autoTraffic, false);
  }
});
