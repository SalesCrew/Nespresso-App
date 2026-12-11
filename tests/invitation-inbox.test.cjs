const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
function loader(stubs={}){const cache=new Map();function load(relative){let filename=path.resolve(__dirname,'..',relative);if(!path.extname(filename))filename+='.ts';if(cache.has(filename))return cache.get(filename).exports;const mod=new Module(filename,module);mod.filename=filename;mod.paths=Module._nodeModulePaths(path.dirname(filename));const original=mod.require.bind(mod);mod.require=name=>{if(name in stubs)return stubs[name];if(name.startsWith('@/'))return load(name.slice(2));if(name.startsWith('.'))return load(path.relative(path.resolve(__dirname,'..'),path.resolve(path.dirname(filename),name)));return original(name)};cache.set(filename,mod);mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,filename);return mod.exports}return load}

// Minimal in-memory PostgREST-style client for the routes under test.
function fakeDb(tables){
 const writes=[];
 function q(table){
  const rows=()=>tables[table]||(tables[table]=[]);
  let filters=[],op='select',payload=null,single=false;
  const api={
   select(){return api},eq(c,v){filters.push(r=>r[c]===v);return api},neq(c,v){filters.push(r=>r[c]!==v);return api},
   in(c,vs){filters.push(r=>vs.includes(r[c]));return api},maybeSingle(){single=true;return api},
   update(p){op='update';payload=p;return api},upsert(p){op='upsert';payload=p;return api},
   then(res,rej){return Promise.resolve(run()).then(res,rej)}
  };
  function run(){
   const match=rows().filter(r=>filters.every(f=>f(r)));
   if(op==='update'){match.forEach(r=>Object.assign(r,payload));writes.push({table,op,payload,n:match.length});return{data:match.map(r=>({id:r.id})),error:null}}
   if(op==='upsert'){const list=Array.isArray(payload)?payload:[payload];for(const p of list){const hit=rows().find(r=>r.assignment_id===p.assignment_id&&r.user_id===p.user_id);hit?Object.assign(hit,p):rows().push({...p})}writes.push({table,op,payload});return{error:null}}
   return single?{data:match[0]||null,error:null}:{data:match,error:null};
  }
  return api;
 }
 return {client:{from:q},writes,tables};
}

const inbox=loader()('lib/einsatz/invitationInbox.ts');
const T=(d,h)=>`2027-01-${String(d).padStart(2,'0')}T${String(h).padStart(2,'0')}:00:00.000Z`;
function seed(){
 return {
  assignments:[
   {id:'a1',start_ts:T(4,9),end_ts:T(4,18),location_text:'MM Wien',matched_market_id:'m1',status:'open',buddy_user_id:null},
   {id:'a2',start_ts:T(5,9),end_ts:T(5,18),location_text:'MM Wien',matched_market_id:'m1',status:'open',buddy_user_id:null},
   {id:'a3',start_ts:T(6,9),end_ts:T(6,18),location_text:'MM Graz',matched_market_id:null,status:'open',buddy_user_id:null},
   {id:'a4',start_ts:T(7,9),end_ts:T(7,18),location_text:'MM Linz',matched_market_id:null,status:'assigned',buddy_user_id:null},
   {id:'old',start_ts:'2026-01-01T09:00:00.000Z',end_ts:'2026-01-01T18:00:00.000Z',location_text:'Alt',matched_market_id:null,status:'open',buddy_user_id:null},
  ],
  assignment_invitations:[
   {id:'i1',assignment_id:'a1',user_id:'anna',role:'lead',status:'applied',responded_at:'2026-12-11T08:00:00Z',is_buddy_tag:false,decline_reason:null,metadata:null},
   {id:'i2',assignment_id:'a2',user_id:'anna',role:'lead',status:'applied',responded_at:'2026-12-11T08:00:00Z',is_buddy_tag:false,decline_reason:null,metadata:null},
   {id:'i3',assignment_id:'a3',user_id:'anna',role:'lead',status:'applied',responded_at:'2026-12-11T08:00:00Z',is_buddy_tag:false,decline_reason:null,metadata:null},
   {id:'i4',assignment_id:'a3',user_id:'ben',role:'lead',status:'applied',responded_at:'2026-12-11T09:00:00Z',is_buddy_tag:false,decline_reason:null,metadata:null},
   {id:'i5',assignment_id:'a4',user_id:'ben',role:'lead',status:'applied',responded_at:'2026-12-11T09:00:00Z',is_buddy_tag:false,decline_reason:null,metadata:null},
   {id:'i6',assignment_id:'a2',user_id:'cara',role:'lead',status:'withdrawn',responded_at:'2026-12-11T10:00:00Z',is_buddy_tag:false,decline_reason:'Urlaub',metadata:null},
   {id:'i7',assignment_id:'old',user_id:'cara',role:'lead',status:'applied',responded_at:'2026-01-01T10:00:00Z',is_buddy_tag:false,decline_reason:null,metadata:null},
  ],
  assignment_participants:[{assignment_id:'a4',user_id:'dora',role:'lead'}],
  user_profiles:[{user_id:'anna',display_name:'Anna'},{user_id:'ben',display_name:'Ben'},{user_id:'cara',display_name:'Cara'}],
  markets:[{id:'m1',name:'MediaMarkt Wien Mitte'}],
 };
}

test('Zusagen are grouped per promotor; contested slots stay in the block, staffed ones are left out',()=>{
 const db=seed();
 const r=inbox.buildInbox({invitations:db.assignment_invitations,assignments:db.assignments,participants:db.assignment_participants,names:new Map(db.user_profiles.map(u=>[u.user_id,u.display_name])),marketNames:new Map([['m1','MediaMarkt Wien Mitte']]),todayKey:'2026-12-11'});
 assert.deepEqual(r.accepted.map(g=>g.name),['Ben','Anna']);
 const anna=r.accepted.find(g=>g.name==='Anna');
 assert.deepEqual(anna.items.map(i=>[i.assignmentId,i.blockReason]),[['a1',null],['a2',null],['a3','contested']]);
 assert.equal(anna.confirmable,3);
 assert.equal(anna.items[0].market,'MediaMarkt Wien Mitte');
 const ben=r.accepted.find(g=>g.name==='Ben');
 assert.deepEqual(ben.items.map(i=>[i.assignmentId,i.blockReason]),[['a3','contested'],['a4','staffed']]);
 assert.deepEqual(r.declined.map(d=>[d.name,d.reason]),[['Cara','Urlaub']]);
 assert.equal(r.counts.accepted,5);
});

function routeWith(db,adminOk=true){
 return loader({
  'next/server':{NextResponse:{json:(body,init)=>({body,status:init?.status||200})}},
  '@/lib/auth/routeGuards':{requireAdmin:async()=>adminOk?{ok:true,user:{id:'admin'}}:{ok:false,response:{status:403,body:{error:'forbidden'}}}},
  '@/lib/supabase/service':{createSupabaseServiceClient:()=>db.client},
 })('app/api/admin/invitation-inbox/route.ts');
}
const post=(body)=>({json:async()=>body});

test('only admins can use the inbox',async()=>{
 const route=routeWith(fakeDb(seed()),false);
 assert.equal((await route.GET()).status,403);
 assert.equal((await route.POST(post({action:'confirm',items:[{assignmentId:'a1',userId:'anna'}]}))).status,403);
});

test('confirming a block assigns each Einsatz like the Einsatzplan detail flow',async()=>{
 const db=fakeDb(seed());const route=routeWith(db);
 const res=await route.POST(post({action:'confirm',items:[{assignmentId:'a1',userId:'anna'},{assignmentId:'a2',userId:'anna'}]}));
 assert.equal(res.body.ok,true);
 assert.deepEqual(db.tables.assignment_participants.filter(p=>p.user_id==='anna').map(p=>[p.assignment_id,p.role,p.chosen_by_admin]),[['a1','lead',true],['a2','lead',true]]);
 assert.deepEqual(db.tables.assignments.filter(a=>['a1','a2'].includes(a.id)).map(a=>a.status),['assigned','assigned']);
 assert.deepEqual(db.tables.assignment_invitations.filter(i=>['i1','i2'].includes(i.id)).map(i=>i.status),['accepted','accepted']);
 assert.equal(db.tables.assignment_invitations.find(i=>i.id==='i6').status,'withdrawn');
});

test('confirming a contested slot rejects the other applicant; staffed slots are refused',async()=>{
 const db=fakeDb(seed());const route=routeWith(db);
 const res=await route.POST(post({action:'confirm',items:[{assignmentId:'a3',userId:'anna'},{assignmentId:'a4',userId:'ben'}]}));
 assert.deepEqual(res.body.results.map(r=>r.result),['ok','staffed']);
 assert.equal(db.tables.assignment_invitations.find(i=>i.id==='i4').status,'rejected');
 assert.equal(db.tables.assignment_invitations.find(i=>i.id==='i5').status,'applied');
 assert.ok(!db.tables.assignment_participants.some(p=>p.assignment_id==='a4'&&p.user_id==='ben'));
});

test('declining and dismissing only touch open rows',async()=>{
 const db=fakeDb(seed());const route=routeWith(db);
 const d=await route.POST(post({action:'decline',items:[{assignmentId:'a1',userId:'anna'},{assignmentId:'a2',userId:'cara'}]}));
 assert.deepEqual(d.body.results.map(r=>r.result),['ok','not_pending']);
 assert.equal(db.tables.assignment_invitations.find(i=>i.id==='i1').status,'rejected');
 const s=await route.POST(post({action:'dismiss',items:[{assignmentId:'a2',userId:'cara'}]}));
 assert.equal(s.body.ok,true);
 const meta=db.tables.assignment_invitations.find(i=>i.id==='i6').metadata;
 assert.equal(meta.admin_dismissed_by,'admin');assert.ok(meta.admin_dismissed_at);
 assert.equal((await route.POST(post({action:'nuke',items:[{assignmentId:'a1',userId:'anna'}]}))).status,400);
});

test('buddy-tag Zusagen are accepted and left to the database trigger',async()=>{
 const s=seed();s.assignment_invitations.push({id:'b1',assignment_id:'a4',user_id:'cara',role:'buddy',status:'applied',responded_at:'2026-12-11T11:00:00Z',is_buddy_tag:true,decline_reason:null,metadata:null});
 const db=fakeDb(s);const route=routeWith(db);
 const res=await route.POST(post({action:'confirm',items:[{assignmentId:'a4',userId:'cara'}]}));
 assert.equal(res.body.ok,true);
 assert.equal(db.tables.assignment_invitations.find(i=>i.id==='b1').status,'accepted');
 assert.ok(!db.writes.some(w=>w.table==='assignment_participants'));
});
