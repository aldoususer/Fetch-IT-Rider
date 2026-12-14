
const timingStub={withBookingTelemetry:(_,fn)=>fn,timeBooking:(_,fn)=>fn(),recordBookingTiming(){},bookingFailure(){}};
const clientTimingStub={startBookingTiming:()=>({headers:{},response(){},finish(){}})};
const transactionStub={timedDatabase:db=>db,bookingTransaction:(db,fn)=>db.$transaction(fn)};
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
function load(file,deps={},globals={},source=fs.readFileSync(file,'utf8')){deps={"@/lib/booking-telemetry":timingStub,"@/lib/booking-transaction":transactionStub,"@/lib/booking-client-timing":clientTimingStub,"@/lib/booking-mutation-client":{savedMutation:async()=>null},"@/lib/receipt-email":{scheduleReceiptDelivery(){}},...deps};const exports={};vm.runInNewContext(ts.transpileModule(source,{fileName:file,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,require:name=>{if(name==="@/lib/ride-confirmation-policy")return require("./helpers/ride-confirmation-policy.cjs");if(name==="@/lib/payout-shares"||name==="./payout-shares")return load("src/lib/payout-shares.ts");if(name==="@/lib/online-funding"||name==="./online-funding")return load("src/lib/online-funding.ts");if(name==="@/lib/fare-policy")return require("./helpers/fare-policy.cjs");if(!(name in deps))throw Error(name);return deps[name];},Date,Response,AbortController,AbortSignal,console,...globals});return exports;}
const policy=load('src/lib/payment-policy.ts');
const base={customerPickupConfirmedAt:new Date(),customerDropoffConfirmedAt:new Date(),id:'job',refCode:'LOCAL-PAYMENT',type:'RIDE',riderId:'rider',status:'IN_TRANSIT',paymentMethod:'CASH',paymentStatus:'UNPAID',totalFare:100,customerPaidAt:null,riderReceivedAt:null,customerPaidAmount:null,riderReceivedAmount:null,vehicleClass:'SEDAN',distanceKm:1};
const paid={...base,paymentStatus:'PAID',customerPaidAt:new Date(),riderReceivedAt:new Date(),customerPaidAmount:100,riderReceivedAmount:100};
class DispatchError extends Error{constructor(message,status=409){super(message);this.status=status;}}
function api(record,{uid='rider'}={}){let booking={...record},writes=0,events=0,totals=0,locked=false;
 const tx={$queryRaw:async()=>{locked=true;return[];},booking:{findUnique:async()=>{assert(locked);return booking;},findUniqueOrThrow:async()=>booking,update:async({data})=>{assert(locked);writes++;booking={...booking,...data};return booking;}},riderProfile:{update:async()=>totals++},deliveryProof:{findFirst:async()=>({id:'proof'})}};
 const module=load('src/app/api/bookings/[id]/route.ts',{'@/lib/matching-policy':{},'next/headers':{},'@/lib/demo-payments':{settleDemoEarnings:async()=>{}},'@/lib/payment-policy':policy,'@/lib/dispatch':{DispatchError},'@/lib/request-guard':{withRequestLog:(_,fn)=>fn,RateLimitError:class extends Error{},limitRequests:async()=>{},safeErrorCode:()=>''},'@/lib/db-data':{bookingView:b=>b,riderSelect:{}},'@/lib/booking-events':{recordBookingEvent:async()=>events++},'next/server':{NextResponse:{json:(body,options)=>Response.json(body,options)}},'@/lib/db':{db:{$transaction:fn=>fn(tx),booking:{findUniqueOrThrow:async()=>booking}}},'@/lib/rider-access':{getRiderSession:async()=>({uid,role:'RIDER'})},'@/lib/constants':{VEHICLES:{SEDAN:{speedKph:20}}},'@/lib/fare':{etaMinutes:()=>2},'@/lib/ticket':{buildTicketSnapshot:()=>null},'@/lib/job-privacy':{},'@/lib/delivery-challenge':{},'@/lib/payments':{deliveryPaymentError:async()=>null,settleCoveredReward:async()=>{}}});
 return{run:(status='DELIVERED')=>module.PATCH({json:async()=>({status})},{params:Promise.resolve({id:'job'})}),get writes(){return writes;},get events(){return events;},get totals(){return totals;},get booking(){return booking;}};
}
test('cash ride cannot complete with missing, one-sided, mismatched or refunded payment',async()=>{
 const cases=[base,{...base,riderReceivedAt:new Date(),riderReceivedAmount:100},{...base,customerPaidAt:new Date(),customerPaidAmount:100},{...paid,paymentStatus:'PENDING'},{...paid,customerPaidAmount:90},{...paid,riderReceivedAmount:90},{...paid,paymentStatus:'REFUNDED'},{...paid,customerPaidAt:null},{...paid,riderReceivedAt:null}];
 for(const booking of cases){const h=api(booking),response=await h.run();assert.equal(response.status,409);assert.match((await response.json()).error,/payment|cash|fare/i);assert.equal(h.writes,0);assert.equal(h.events,0);assert.equal(h.totals,0);assert.equal(h.booking.status,'IN_TRANSIT');}
});
test('both exact cash confirmations allow completion once; retries do not duplicate earnings or events',async()=>{
 const h=api(paid);assert.equal((await h.run()).status,200);assert.equal(h.writes,1);assert.equal(h.events,1);assert.equal(h.totals,1);assert.equal((await h.run()).status,200);assert.equal(h.writes,1);assert.equal(h.events,1);assert.equal(h.totals,1);
});
test('paid online ride can complete; unpaid or refunded online payment cannot',async()=>{
 for(const method of ['DEMO_GCASH','DEMO_MAYA','DEMO_BANK']){assert.equal((await api({...base,paymentMethod:method,paymentStatus:'PAID'}).run()).status,200);for(const paymentStatus of ['UNPAID','PENDING','REFUNDED','FAILED'])assert.equal((await api({...base,paymentMethod:method,paymentStatus}).run()).status,409);}
});
test('payment confirmation does not bypass assignment or trip-stage checks',async()=>{
 assert.equal((await api(paid,{uid:'someone-else'}).run()).status,403);for(const status of ['ACCEPTED','PICKED_UP','CANCELLED'])assert.equal((await api({...paid,status}).run()).status,409);
 assert.equal((await api({...base,status:'PICKED_UP'}).run('IN_TRANSIT')).status,200);
});
function nodes(node){return !node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(nodes):[node,...nodes(node.props?.children)];}
test('rider endpoints block starting and completing a ride until the corresponding customer acknowledgement',async()=>{
 const notPicked=api({...base,status:'PICKED_UP',customerPickupConfirmedAt:null,customerDropoffConfirmedAt:null});
 let response=await notPicked.run('IN_TRANSIT');assert.equal(response.status,409);assert.match((await response.json()).error,/on board/);assert.equal(notPicked.writes,0);
 const notArrived=api({...paid,customerDropoffConfirmedAt:null});response=await notArrived.run();assert.equal(response.status,409);assert.match((await response.json()).error,/drop-off/);assert.equal(notArrived.writes,0);
 assert.equal((await api({...base,status:'PICKED_UP',customerDropoffConfirmedAt:null}).run('IN_TRANSIT')).status,200);
 assert.equal((await api(paid).run()).status,200);
});
const text=node=>typeof node==='string'?node:Array.isArray(node)?node.map(text).join(' '):node&&typeof node==='object'?text(node.props?.children):'';
function flow(record=base,{applyUpdates=false}={}){const file='src/components/fetchit/rider/rider-dashboard.tsx',source=fs.readFileSync(file,'utf8'),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),fn=ast.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name.text==='ActiveJobFlow');
 const constants=ast.statements.filter(s=>ts.isVariableStatement(s)&&s.declarationList.declarations.some(d=>['STATUS_STEPS','NEXT_STATUS'].includes(d.name.text))).map(s=>s.getText(ast)).join('\n');
 const slots=[],bodies=[],updates=[];let index=0,resolve,pickupStage=null,riderAtDropoff=false;const effects=[];const hooks={useRef(initial){const i=index++;return slots[i]??={current:initial};},useState(initial){const i=index++;if(!(i in slots))slots[i]=initial;return[slots[i],v=>slots[i]=v];},useEffect(fn){index++;effects.push(fn);}};
 const runtime={jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};const globals={riderNextAction:require("./helpers/rider-next-action.cjs").riderNextAction,CustomerConfirmationChecklist:"CustomerConfirmationChecklist",rideConfirmationError:require("./helpers/ride-confirmation-policy.cjs").rideConfirmationError,...hooks,useAppStore: fn=>fn({user:{id:'rider'}}),SlowRequestFeedback:'SlowRequestFeedback',...clientTimingStub,savedMutation:async()=>null,AbortSignal,useToast:()=>({toast(){}}),useBookingRecovery:()=>({ready:true,recheck:async()=>{}}),cn:()=>'',statusLabel:s=>s,nextJobStop:()=>({label:'Drop-off',address:'Local test',navigation:'dropoff'}),riderShare:j=>j.totalFare,
 fetch:async(_,options)=>{bodies.push(JSON.parse(options.body));return new Promise(done=>resolve=done);},loadStatsThroughReload:async()=>{},pickupCodeFeedback:message=>message};
 globals.validRoutePoint=point=>Number.isFinite(point?.lat)&&Number.isFinite(point?.lng);
 for(const name of ['Button','Card','CardContent','Stat','CheckCircle2','CircleDot','Users','Package','Navigation','Wallet','ChevronDown','PaymentCard','JobRouteMap','ReleaseBooking','PickupProgress','PickupQrScanner','TrackingTicketCard','Phone','Label','KeyRound','Input','ProofCapture','ShieldCheck','Loader2'])globals[name]=name;
 const helpers=ast.statements.filter(s=>ts.isFunctionDeclaration(s)&&['activeJobStatusLabel','compactAddress'].includes(s.name.text)).map(s=>s.getText(ast)).join('\n');
 const module=load(file,{'react/jsx-runtime':runtime},globals,constants+'\n'+helpers+'\nexport '+fn.getText(ast));
 const render=()=>{index=0;return module.ActiveJobFlow({job:record,pickupStage,onPickupStageChange(stage){pickupStage=stage;},riderAtDropoff,onDropoffArrival(){riderAtDropoff=true;},connected:true,connectionReady:true,onUpdated(booking){updates.push(booking);if(applyUpdates)record=booking;},onClose(){},onDraftChange(){}});};
 return{render,find:(type,label)=>nodes(render()).find(n=>n.type===type&&(!label||text(n).trim()===label)),complete:()=>nodes(render()).find(n=>n.type==='Button'&&text(n).trim()==='Complete ride'),payment:()=>nodes(render()).find(n=>n.type==='PaymentCard'),get requests(){return bodies.length;},bodies,updates,finish(response=Response.json({booking:{...paid,status:'DELIVERED'}})){resolve(response);}};
}

const acceptedRide = { ...base, status: 'ACCEPTED', customerPickupConfirmedAt: null, customerDropoffConfirmedAt: null };

test('manually entered six-digit pickup code preserves its leading zero', async () => {
 const h = flow(acceptedRide, { applyUpdates: true });
 const currentStep = () => nodes(h.render()).find(node => node.type === 'li' && node.props['aria-current'] === 'step');
 assert.equal(text(currentStep()).trim(), 'ACCEPTED');
 h.find('PickupProgress').props.onStageChange('HEADING');
 assert.equal(text(currentStep()).trim(), 'Heading to pickup');
 h.find('PickupProgress').props.onStageChange('ARRIVED');
 assert.equal(text(currentStep()).trim(), 'Arrived at pickup');
 assert.equal(h.find('JobRouteMap').props.hideRouteTools, true);
 assert(h.find('PickupQrScanner'));
 assert.equal(h.find('Button', 'Verify code'), undefined);
 h.find('Button', 'Enter 6-digit code').props.onClick();
 assert.equal(h.find('PickupQrScanner'), undefined);
 h.find('Input').props.onChange({ target: { value: '01234' } });
 assert.equal(h.requests, 0);
 assert(h.find('Button', 'Verify code').props.disabled);
 h.find('Input').props.onChange({ target: { value: '012345' } });
 const verification = h.find('Button', 'Verify code').props.onClick();
 assert.deepEqual(h.bodies, [{ status: 'PICKED_UP', otp: '012345' }]);
 assert.equal(text(currentStep()).trim(), 'Arrived at pickup');
 h.finish(Response.json({ booking: { ...acceptedRide, status: 'PICKED_UP' } }));
 await verification;
 assert.equal(h.updates.length, 1);
 assert.equal(text(currentStep()).trim(), 'Pickup code verified');
 assert(h.find('CustomerConfirmationChecklist'));
});

test('QR submits the scanned code once and advances only after successful verification', async () => {
 const h = flow(acceptedRide, { applyUpdates: true });
 h.find('PickupProgress').props.onStageChange('ARRIVED');
 h.find('Button', 'Enter 6-digit code').props.onClick();
 h.find('Input').props.onChange({ target: { value: '999999' } });
 h.find('Button', 'Use QR instead').props.onClick();
 const scanner = h.find('PickupQrScanner');
 const verification = scanner.props.onScan('012345');
 scanner.props.onScan('012345');
 assert.deepEqual(h.bodies, [{ status: 'PICKED_UP', otp: '012345' }]);
 assert.equal(h.updates.length, 0);
 assert.match(text(h.render()), /Verifying pickup code…/);
 h.finish(Response.json({ error: 'Pickup code did not match.' }, { status: 400 }));
 await verification;
 assert.equal(h.updates.length, 0);
 assert.equal(h.find('Input'), undefined);
 assert.match(text(h.render()), /Pickup code did not match/);
 const retry = h.find('PickupQrScanner').props.onScan('001234');
 h.finish(Response.json({ booking: { ...acceptedRide, status: 'PICKED_UP' } }));
 await retry;
 assert.deepEqual(h.bodies.at(-1), { status: 'PICKED_UP', otp: '001234' });
 assert.equal(h.updates.length, 1);
 assert(h.find('CustomerConfirmationChecklist'));
 assert.equal(h.find('Button', 'Start trip'), undefined);
});
test('payment is the next action and completion only appears after saved payment is ready',async()=>{
 const h=flow();assert.equal(h.complete(),undefined);assert.equal(h.requests,0);assert(nodes(h.render()).some(n=>n.type==='Button'&&text(n)==='Review payment'));
 h.payment().props.onPaymentReady(true);assert.equal(h.complete().props.disabled,false);const button=h.complete(),first=button.props.onClick(),second=button.props.onClick();assert.equal(h.requests,1);h.finish();await Promise.all([first,second]);
 h.payment().props.onPaymentReady(false);assert.equal(h.complete(),undefined);assert(h.find('Button','Review payment'));
});
test('the active map stays visible above the passenger instruction and cash actions are blocked',()=>{
 const h=flow({...base,customerPickupConfirmedAt:null,customerDropoffConfirmedAt:null});
 const rendered=nodes(h.render());
 const confirmation=rendered.findIndex(node=>node.type==='CustomerConfirmationChecklist');
 const map=rendered.findIndex(node=>node.type==='JobRouteMap');
 assert(map>=0&&map<confirmation);
 assert.equal(rendered[map].props.layout,'current');
 assert.match(rendered[confirmation].props.label,/I’m on board/);
 assert(rendered.find(node=>node.props?.className==='rd-payment-panel').props.hidden);
 assert(h.payment().props.actionsDisabled);
 h.payment().props.onPaymentReady(true);
 assert.equal(h.complete(),undefined);
 assert(!h.find('Button','Review customer confirmations'));
});
test('ride arrival reveals the passenger prompt while payment remains blocked',()=>{
 const h=flow({...base,customerDropoffConfirmedAt:null});
 assert.equal(h.find('CustomerConfirmationChecklist'),undefined);
 assert(h.payment().props.actionsDisabled);
 h.find('Button','I’m at drop-off').props.onClick();
 assert.match(h.find('CustomerConfirmationChecklist').props.label,/I’ve arrived at drop-off/);
 assert(h.payment().props.actionsDisabled);
 assert.equal(h.complete(),undefined);
});
test('cash received waiting state replaces the review action until payment is ready',()=>{
 const h=flow();
 h.payment().props.onCashWaitingChange(true);
 assert.match(text(h.render()),/Cash received · Waiting for customer confirmation/);
 assert.equal(h.find('Button','Review payment'),undefined);
 assert.equal(h.complete(),undefined);
 h.payment().props.onPaymentReady(true);
 assert(h.complete());
 assert.doesNotMatch(text(h.render()),/Waiting for customer confirmation/);
});
test('shared payment policy preserves delivery cash walls and validates online readiness',()=>{
 assert.match(policy.deliveryCashCompletionError({...base,type:'DELIVERY'}),/drop-off/);assert.equal(policy.deliveryCashCompletionError({...paid,type:'DELIVERY'}),null);assert(policy.completionPaymentError({...base,paymentMethod:'DEMO_GCASH'}));assert.equal(policy.completionPaymentError({...base,paymentMethod:'DEMO_GCASH',paymentStatus:'PAID'}),null);
});
function card(record,role='RIDER',embedded=false,docked=false){
 const slots=[],effects=new Map(),queued=[],reports=[],actions=[],handlers={};let index=0,reply=()=>Response.json({booking:record}),readOnly=false;
 const hooks={useState(initial){const i=index++;if(!(i in slots))slots[i]=initial;return[slots[i],value=>slots[i]=value];},useRef(initial){const i=index++;return slots[i]??={current:initial};},useEffect(fn,deps){const i=index++,prior=effects.get(i);if(!prior||deps.some((value,n)=>!Object.is(value,prior[n]))){effects.set(i,deps);queued.push(fn);}}};
 const runtime={jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})},report=value=>reports.push(value),actionReport=value=>actions.push(value);
 const module=load('src/components/fetchit/shared/payment-card.tsx',{'react':hooks,'react/jsx-runtime':runtime,'@/components/ui/button':{Button:'button'},'@/lib/payment-policy':policy},{document:{hidden:false},navigator:{onLine:true},setInterval:()=>1,clearInterval(){},window:{addEventListener:(name,fn)=>handlers[name]=fn,removeEventListener(){}},fetch:async(...args)=>reply(...args)});
 const render=()=>{index=0;const tree=module.PaymentCard({bookingId:'job',role,readOnly,embedded,onPaymentReady:report,onPaymentAction:docked?actionReport:undefined});while(queued.length)queued.shift()();return tree;};
 return{render,reports,actions,handlers,setReply:fn=>reply=fn,setReadOnly:value=>readOnly=value,async ready(){render();await new Promise(resolve=>setImmediate(resolve));return render();}};
}
test('payment card reports readiness only for matching saved confirmations or paid online checkout',async()=>{
 for(const [record,expected]of [[base,false],[{...paid,customerPaidAt:null},false],[{...paid,riderReceivedAt:null},false],[{...paid,riderReceivedAmount:99},false],[paid,true],[{...base,paymentMethod:'DEMO_GCASH'},false],[{...base,paymentMethod:'DEMO_GCASH',paymentStatus:'PAID'},true],[{...paid,type:'DELIVERY',dropoffReachedAt:null},false]]){
  const h=card(record);await h.ready();assert.equal(h.reports.at(-1),expected,JSON.stringify(record));
 }
});
test('a failed payment refresh blocks completion until a successful recheck; read-only mode never enables it',async()=>{
 const h=card(paid);await h.ready();assert.equal(h.reports.at(-1),true);h.setReply(()=>Promise.reject(Error('Network unavailable')));await h.handlers.focus();h.render();assert.equal(h.reports.at(-1),false);
 h.setReply(()=>Response.json({booking:paid}));await h.handlers.focus();h.render();assert.equal(h.reports.at(-1),true);h.setReadOnly(true);h.render();assert.equal(h.reports.at(-1),false);
});
test('ride feedback identifies the missing participant for customer and rider',async()=>{
 const waitingCustomer={...paid,customerPaidAt:null,paymentStatus:'PENDING'};
 const rider=card(waitingCustomer);assert.match(text(await rider.ready()),/Waiting for the customer/);
 const customer=card(waitingCustomer,'CUSTOMER');assert.match(text(await customer.ready()),/Confirm cash paid after handing/);
 const waitingRider=card({...paid,riderReceivedAt:null},'CUSTOMER');assert.match(text(await waitingRider.ready()),/Waiting for the rider/);
});
test('a failed payment recheck keeps entered delivery proof mounted while blocking submission',()=>{
 const h=flow({...base,type:'DELIVERY'});h.payment().props.onPaymentReady(true);h.find('Button','Capture signature & photo').props.onClick();assert(h.find('ProofCapture'));
 h.find('ProofCapture').props.onProofState({busy:false,preparing:false,hasSignature:true,hasPhoto:true});assert.equal(h.find('Button','Complete delivery').props.disabled,false);
 h.payment().props.onPaymentReady(false);assert(h.find('ProofCapture'));assert.equal(h.find('ProofCapture').props.disabled,true);assert.equal(h.find('Button','Complete delivery'),undefined);assert(h.find('Button','Review payment'));
});


test('embedded Rider cash controls stay hidden before the drop-off stage',async()=>{
 for(const status of ['ACCEPTED','PICKED_UP']){
  const rider=card({...base,status},'RIDER',true);assert(!nodes(await rider.ready()).some(n=>n.type==='form'));
 }
 const transit=card(base,'RIDER',true);assert(nodes(await transit.ready()).some(n=>n.type==='form'));
 const customer=card({...base,status:'ACCEPTED'},'CUSTOMER');assert(nodes(await customer.ready()).some(n=>n.type==='input'&&typeof n.props.onChange==='function'));
});
test('embedded payment groups participant confirmations without repeating the fare',async()=>{
 const h=card(base,'RIDER',true),tree=await h.ready(),copy=text(tree);
 assert.match(copy,/Cash received by you/);assert.match(copy,/Customer payment/);
 assert.equal((copy.match(/150|100\.00/g)||[]).length,1);
});


test('docked cash confirmation submits the displayed booking fare without an editable field',async()=>{
 const h=card(base,'RIDER',true,true);await h.ready();
 const updatedFare={...base,totalFare:112.50};
 h.setReply(()=>Response.json({booking:updatedFare}));await h.handlers.focus();
 const tree=h.render(),action=h.actions.at(-1);
 assert.equal(action.formId,'payment-action-job');assert.equal(action.label,'Confirm cash received');assert.equal(action.disabled,false);
 assert.match(text(tree),/Cash to collect\s+₱\s*112\.50/);
 const form=nodes(tree).find(n=>n.type==='form');assert.equal(form.props.id,action.formId);
 assert(!nodes(tree).some(n=>n.type==='input'));
 assert(!nodes(form).some(n=>n.type==='button'&&n.props.type==='submit'));
 let calls=0,reply;h.setReply((_,options)=>{calls++;assert.equal(options.method,'POST');assert.deepEqual(JSON.parse(options.body),{amount:'112.50'});return new Promise(resolve=>reply=resolve);});
 form.props.onSubmit({preventDefault(){}});form.props.onSubmit({preventDefault(){}});assert.equal(calls,1);
 h.render();assert.equal(h.actions.at(-1).disabled,true);assert.equal(h.actions.at(-1).busy,true);
 reply(Response.json({booking:{...updatedFare,riderReceivedAt:new Date(),riderReceivedAmount:112.50}}));await new Promise(resolve=>setImmediate(resolve));h.render();assert.equal(h.actions.at(-1),null);
});
test('delivery arrival is the docked action before cash becomes available',async()=>{
 const h=card({...base,type:'DELIVERY',dropoffReachedAt:null},'RIDER',true,true),tree=await h.ready();
 assert.equal(h.actions.at(-1).label,'I’m at drop-off');assert(nodes(tree).some(n=>n.type==='form'&&n.props.id==='payment-action-job'));
 assert(!nodes(tree).some(n=>n.type==='input'));
});
