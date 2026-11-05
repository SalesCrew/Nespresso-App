const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
function loader(stubs={}){const cache=new Map();function load(relative){let filename=path.resolve(__dirname,'..',relative);if(!path.extname(filename))filename+='.ts';if(cache.has(filename))return cache.get(filename).exports;const mod=new Module(filename,module);mod.filename=filename;mod.paths=Module._nodeModulePaths(path.dirname(filename));const original=mod.require.bind(mod);mod.require=name=>{if(name in stubs)return stubs[name];if(name.startsWith('@/'))return load(name.slice(2));if(name.startsWith('.'))return load(path.relative(path.resolve(__dirname,'..'),path.resolve(path.dirname(filename),name)));return original(name)};cache.set(filename,mod);mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,filename);return mod.exports}return load}

const {selectVisit,historicalCheckoutError,visitWallClockNow}=loader()('lib/einsatz/visitWorkflow.ts');
test('resuming uploads skips every required photo that is already saved',()=>{
 const {nextRequiredPhotoStep}=loader()('lib/einsatz/visitWorkflow.ts');
 assert.equal(nextRequiredPhotoStep({foto_kapsellade:'saved',foto_pos_gesamt:'saved'}),1);
 assert.equal(nextRequiredPhotoStep({foto_maschine:'new',foto_kapsellade:'saved',foto_pos_gesamt:'saved'}),4);
 assert.equal(nextRequiredPhotoStep({foto_maschine:'saved',foto_pos_gesamt:'saved'}),2);
});
const visit=(id,day,status='assigned')=>({id,title:id,start_ts:day+'T09:00:00.000Z',end_ts:day+'T18:00:00.000Z',status,type:'promotion'});
const record=(id,day,end=null)=>({id:'track-'+id,assignment_id:id,user_id:'owner',actual_start_time:day+'T10:00:00.000Z',actual_end_time:end,status:end?'beendet':'gestartet'});

test('an unfinished visit survives its planned end, refresh, and the next day',()=>{
 const assignments=[visit('old','2026-11-04'),visit('next','2026-11-05')],tracking=[record('old','2026-11-04')];
 for(const now of ['2026-11-04T17:59:59Z','2026-11-04T18:00:01Z','2026-11-06T18:00:01Z'])assert.equal(selectVisit(assignments,tracking,new Date(now)).assignment.id,'old');
});
test('multiple open visits can be selected while upcoming work remains reachable',()=>{
 const assignments=[visit('older','2026-10-29'),visit('recent','2026-11-04'),visit('planned','2026-11-05')],tracking=[record('older','2026-10-29'),record('recent','2026-11-04')],now=new Date('2026-11-05T10:00Z');
 const defaultVisit=selectVisit(assignments,tracking,now);assert.equal(defaultVisit.assignment.id,'recent');assert.equal(defaultVisit.unfinished.length,2);assert.equal(defaultVisit.scheduled.id,'planned');
 assert.equal(selectVisit(assignments,tracking,now,'older').assignment.id,'older');assert.equal(selectVisit(assignments,tracking,now,'planned').assignment.id,'planned');
 assert.equal(selectVisit(assignments,tracking,now,null,true).assignment.id,'planned');
});
test('only a saved checkout removes an open visit; completed and training visits are skipped',()=>{
 const old=visit('old','2026-11-04'),next=visit('next','2026-11-05'),training={...visit('training','2026-11-04'),type:'schulung'};
 const result=selectVisit([old,next,training],[record('old','2026-11-04','2026-11-04T18:01Z'),record('training','2026-11-04')],new Date('2026-11-05T10:00Z'),'old');
 assert.equal(result.assignment.id,'next');assert.equal(result.unfinished.length,0);
});
test('historical checkout requires a confirmed real end time and rejects invalid ranges',()=>{
 const schedule=visit('old','2026-11-04'),started=record('old','2026-11-04'),now=new Date('2026-11-05T10:00Z');
 assert.equal(historicalCheckoutError(schedule,started,'2026-11-04T18:01Z',false,now),'HISTORICAL_CHECKOUT_TIME_REQUIRED');
 assert.equal(historicalCheckoutError(schedule,started,'2026-11-04T18:01Z',true,now),null);
 assert.equal(historicalCheckoutError(schedule,started,'2026-11-04T08:00Z',true,now),'INVALID_CHECKOUT_TIME');
 assert.equal(historicalCheckoutError(schedule,started,'2026-11-06T18:00Z',true,now),'INVALID_CHECKOUT_TIME');
 assert.equal(historicalCheckoutError(schedule,{},'2026-11-04T18:00Z',true,now),'VISIT_NOT_STARTED');
 assert.equal(visitWallClockNow(now),'2026-11-05T11:00:00.000Z');
});
function selectionFixture(user='owner'){
 const assignments=[visit('old','2026-11-04'),visit('next','2026-11-05')],tracking=[{...record('old','2026-11-04'),foto_maschine_url:'owner/old/foto.jpg'}];let reads=0;
 const service={from(table){reads++;let items=table==='assignment_participants'?[{assignment_id:'old',user_id:'owner'},{assignment_id:'next',user_id:'owner'}]:table==='assignments'?assignments:tracking;const q={select:()=>q,eq(k,v){items=items.filter(r=>r[k]===v);return q},in(k,values){items=items.filter(r=>values.includes(r[k]));return q},order:()=>q,range:()=>q,then:resolve=>Promise.resolve({data:items}).then(resolve)};return q}};
 const auth=user?{ok:true,user:{id:user},isAdmin:false}:{ok:false,response:require('next/server').NextResponse.json({error:'unauthorized'},{status:401})};
 const {GET}=loader({'@/lib/auth/routeGuards':{requireUser:async()=>auth},'@/lib/supabase/service':{createSupabaseServiceClient:()=>service}})('app/api/me/next-assignment/route.ts');
 return{request:query=>GET(new Request('http://fixture.invalid/api/me/next-assignment'+query)),reads:()=>reads};
}
test('visit API returns the owned historical snapshot and keeps foreign selections inaccessible',async()=>{
 const own=selectionFixture();let response=await own.request('?assignment_id=old');assert.equal(response.status,200);const data=await response.json();assert.equal(data.assignment.id,'old');assert.equal(data.tracking.user_id,'owner');assert.match(data.tracking.foto_maschine_url,/^\/api\/einsatz-photos/);
 assert.equal((await own.request('?assignment_id=foreign')).status,404);const other=selectionFixture('other');assert.equal((await other.request('?assignment_id=old')).status,404);const anon=selectionFixture(null);assert.equal((await anon.request('')).status,401);assert.equal(anon.reads(),0);
});
function checkoutFixture(options={}){
 let existing={...record('old','2000-01-02'),foto_maschine_url:'machine',foto_kapsellade_url:'capsules',foto_pos_gesamt_url:'pos',...options.existing};let writes=0,race=!!options.race;
 const service={from(table){let change,clauses=[];const q={select:()=>q,eq:(k,v)=>{clauses.push([k,v]);return q},is:(k,v)=>{clauses.push([k,v]);return q},update:v=>{change=v;return q},single:async()=>q.maybeSingle(),maybeSingle:async()=>{
  if(table==='assignment_participants')return{data:options.foreign?null:{user_id:'owner'}};
  if(table==='assignments')return{data:visit('old','2000-01-02')};
  if(table==='assignment_tracking'){
   if(change&&race){race=false;existing.actual_end_time='2000-01-02T17:00:00.000Z';existing.status='beendet'}
   if(change&&clauses.some(([k,v])=>existing[k]!==v))return{data:null};
   if(change){writes++;existing={...existing,...change}}return{data:{...existing}};
  }return{data:{role:'promotor'}};
 }};return q}};
 const {PATCH}=loader({'@/lib/supabase/server':{createSupabaseServerClientAsync:async()=>({auth:{getUser:async()=>({data:{user:{id:'owner'}}})}})},'@/lib/supabase/service':{createSupabaseServiceClient:()=>service},'@/lib/storage/einsatzPhotos':{withEinsatzPhotoUrls:r=>r}})('app/api/assignments/today/route.ts');
 return{patch:data=>PATCH(new Request('http://fixture.invalid/api/assignments/today',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({assignment_id:'old',status:'beendet',actual_end_time:'2000-01-02T18:01:00.000Z',...data})})),row:()=>existing,writes:()=>writes};
}
test('checkout preserves historical attendance until explicit end time and all photos are supplied',async()=>{
 const f=checkoutFixture();let r=await f.patch({});assert.equal(r.status,409);assert.equal((await r.json()).code,'HISTORICAL_CHECKOUT_TIME_REQUIRED');assert.equal(f.writes(),0);
 r=await f.patch({historical_checkout:true});assert.equal(r.status,200,await r.text());assert.equal(f.row().actual_end_time,'2000-01-02T18:01:00.000Z');assert.equal(f.writes(),1);
 r=await f.patch({historical_checkout:true,actual_end_time:'2000-01-02T22:00Z'});assert.equal(r.status,200);assert.equal(f.writes(),1);assert.equal(f.row().actual_end_time,'2000-01-02T18:01:00.000Z');
 const missing=checkoutFixture({existing:{foto_pos_gesamt_url:null}});r=await missing.patch({historical_checkout:true});assert.equal(r.status,409);assert.equal((await r.json()).code,'REQUIRED_PHOTOS_MISSING');assert.equal(missing.writes(),0);
});
test('a simultaneous checkout cannot overwrite the end time already saved by another request',async()=>{
 const f=checkoutFixture({race:true});const response=await f.patch({historical_checkout:true});assert.equal(response.status,200);assert.equal(f.writes(),0);assert.equal(f.row().actual_end_time,'2000-01-02T17:00:00.000Z');
 const foreign=checkoutFixture({foreign:true});assert.equal((await foreign.patch({historical_checkout:true})).status,403);assert.equal(foreign.writes(),0);
});
function photoFixture(options={}){
 let active={id:'track',assignment_id:'old',user_id:'owner',actual_start_time:'2000-01-02T10:00Z',actual_end_time:null,...options.existing},removed=0,signed=0;
 const service={from(table){let change,clauses=[];const q={select:()=>q,eq:(k,v)=>{clauses.push([k,v]);return q},is:(k,v)=>{clauses.push([k,v]);return q},not:()=>q,update:v=>{change=v;return q},maybeSingle:async()=>{
  if(table==='assignment_participants')return{data:options.foreign?null:{user_id:'owner'}};
  if(change&&options.failSave)return{error:{message:'Injected write failure'}};
  if(change&&clauses.some(([k,v])=>active[k]!==v))return{data:null};
  if(change)active={...active,...change};return{data:{...active}};
 }};return q},storage:{from:()=>({createSignedUploadUrl:async path=>{signed++;return{data:{path,token:'fixture'}}},info:async()=>{if(options.finishDuringInfo)active.actual_end_time='2000-01-02T18:00Z';return{data:{size:100,contentType:'image/jpeg'}}},remove:async()=>{removed++;return{}}})}};
 const api=loader({'@/lib/supabase/server':{createSupabaseServerClientAsync:async()=>({auth:{getUser:async()=>({data:{user:{id:'owner'}}})}})},'@/lib/supabase/service':{createSupabaseServiceClient:()=>service}})('app/api/me/einsatz-photos/upload/route.ts');
 const req=(method,data)=>new Request('http://fixture.invalid/api/me/einsatz-photos/upload',{method,headers:{'Content-Type':'application/json'},body:JSON.stringify({assignment_id:'old',photo_type:'foto_maschine',content_type:'image/jpeg',file_size:100,path:'owner/old/foto_maschine_new.jpg',...data})});
 return{prepare:()=>api.POST(req('POST',{})),confirm:()=>api.PATCH(req('PATCH',{})),state:()=>({active,removed,signed})};
}
test('historical uploads remain allowed while unstarted, finished and foreign visits are rejected',async()=>{
 const valid=photoFixture();assert.equal((await valid.prepare()).status,200);assert.equal(valid.state().signed,1);
 for(const options of [{existing:{actual_start_time:null}},{existing:{actual_end_time:'2000-01-02T18:00Z'}},{foreign:true}]){const f=photoFixture(options);assert.ok([403,409].includes((await f.prepare()).status));assert.equal(f.state().signed,0)}
});
test('a photo confirmation cannot mutate a concurrently finished visit or delete its valid upload',async()=>{
 const f=photoFixture({finishDuringInfo:true});assert.equal((await f.confirm()).status,409);assert.equal(f.state().removed,0);assert.equal(f.state().active.foto_maschine_url,undefined);
});
test('an uncertain photo-reference write does not delete the uploaded file',async()=>{
 const f=photoFixture({failSave:true});assert.equal((await f.confirm()).status,500);assert.equal(f.state().removed,0);
});
