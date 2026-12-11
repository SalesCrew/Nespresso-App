const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
function loader(stubs={}){const cache=new Map();function load(relative){let filename=path.resolve(__dirname,'..',relative);if(!path.extname(filename))filename+='.ts';if(cache.has(filename))return cache.get(filename).exports;const mod=new Module(filename,module);mod.filename=filename;mod.paths=Module._nodeModulePaths(path.dirname(filename));const original=mod.require.bind(mod);mod.require=name=>{if(name in stubs)return stubs[name];if(name.startsWith('@/'))return load(name.slice(2));if(name.startsWith('.'))return load(path.relative(path.resolve(__dirname,'..'),path.resolve(path.dirname(filename),name)));return original(name)};cache.set(filename,mod);mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,filename);return mod.exports}return load}

// One lead per Einsatz: live list updates, route mapping and the DB rule.
const inbox=loader()('lib/einsatz/invitationInbox.ts');
const guard=loader()('lib/einsatz/leadGuard.ts');
const item=(assignmentId,userId,extra={})=>({invitationId:`${assignmentId}-${userId}`,assignmentId,userId,kind:'lead',staffed:false,competitors:0,blockReason:null,...extra});
const group=(userId,items)=>({userId,name:userId,items,confirmable:0});

test('the list recomputes contested slots from what is shown',()=>{
 const groups=inbox.withLiveBlockReasons([
  group('lubica',[item('a1','lubica'),item('a2','lubica')]),
  group('ben',[item('a2','ben'),item('a3','ben',{staffed:true})]),
 ]);
 assert.deepEqual(groups[0].items.map(i=>i.blockReason),[null,'contested']);
 assert.deepEqual(groups[1].items.map(i=>i.blockReason),['contested','staffed']);
 assert.deepEqual(groups.map(g=>g.confirmable),[2,1]);
 assert.equal(groups[0].items[1].competitors,1);
});

test('confirming Lubica takes the same Einsatz out of every other card at once',()=>{
 const data={accepted:inbox.withLiveBlockReasons([
  group('lubica',[item('a1','lubica'),item('a2','lubica')]),
  group('ben',[item('a2','ben'),item('a4','ben')]),
  group('cara',[item('a2','cara')]),
 ]),declined:[{assignmentId:'a2',userId:'dora',staffed:false},{assignmentId:'a9',userId:'emil',staffed:false}]};
 const next=inbox.applyConfirmResults(data,[{assignmentId:'a1',userId:'lubica'},{assignmentId:'a2',userId:'lubica'}],[]);
 assert.deepEqual(next.accepted.map(g=>[g.userId,g.items.map(i=>i.assignmentId)]),[['ben',['a4']]]);
 assert.deepEqual(next.accepted[0].items.map(i=>i.blockReason),[null]);
 assert.equal(next.accepted[0].confirmable,1);
 assert.deepEqual(next.declined.map(d=>d.staffed),[true,false]);
});

test('a buddy confirmation does not remove lead Zusagen for the same Einsatz',()=>{
 const data={accepted:[group('ben',[item('a5','ben')]),group('cara',[item('a5','cara',{kind:'buddy'})])],declined:[]};
 const next=inbox.applyConfirmResults(data,[{assignmentId:'a5',userId:'cara',kind:'buddy'}],[]);
 assert.deepEqual(next.accepted.map(g=>g.userId),['ben']);
});

test('slots the server reports as taken are marked staffed; declines just leave',()=>{
 const data={accepted:inbox.withLiveBlockReasons([group('ben',[item('a6','ben'),item('a7','ben')]),group('cara',[item('a7','cara')])]),declined:[]};
 const taken=inbox.applyConfirmResults(data,[],[{assignmentId:'a6',userId:'ben'}]);
 assert.deepEqual(taken.accepted[0].items.map(i=>[i.assignmentId,i.blockReason]),[['a6','staffed'],['a7','contested']]);
 const declined=inbox.removeHandled(data,[{assignmentId:'a7',userId:'cara'}]);
 assert.deepEqual(declined.accepted.map(g=>g.userId),['ben']);
 assert.deepEqual(declined.accepted[0].items.map(i=>i.blockReason),[null,null]);
});

test('only the database lead-conflict error counts as a lead conflict',()=>{
 assert.equal(guard.isLeadConflict({code:'23505',message:'assignment_already_has_lead'}),true);
 assert.equal(guard.isLeadConflict({code:'23505',message:'duplicate key value violates unique constraint "assignment_participants_pkey"'}),false);
 assert.equal(guard.isLeadConflict(null),false);
});

// PostgREST-style fake that can refuse a second lead like the trigger does.
function fakeDb(tables,{enforceLead=true}={}){
 const writes=[];
 function q(table){
  const rows=()=>tables[table]||(tables[table]=[]);
  let filters=[],op='select',payload=null,single=false;
  const api={
   select(){return api},eq(c,v){filters.push(r=>r[c]===v);return api},neq(c,v){filters.push(r=>r[c]!==v);return api},
   in(c,vs){filters.push(r=>vs.includes(r[c]));return api},maybeSingle(){single=true;return api},
   update(p){op='update';payload=p;return api},upsert(p){op='upsert';payload=p;return api},delete(){op='delete';return api},
   then(res,rej){return Promise.resolve(run()).then(res,rej)}
  };
  function run(){
   const match=rows().filter(r=>filters.every(f=>f(r)));
   if(op==='delete'){tables[table]=rows().filter(r=>!match.includes(r));writes.push({table,op,n:match.length});return{error:null}}
   if(op==='update'){match.forEach(r=>Object.assign(r,payload));writes.push({table,op,payload,n:match.length});return{data:match.map(r=>({id:r.id})),error:null}}
   if(op==='upsert'){
    for(const p of Array.isArray(payload)?payload:[payload]){
     if(enforceLead&&table==='assignment_participants'&&p.role==='lead'&&rows().some(r=>r.assignment_id===p.assignment_id&&r.role==='lead'&&r.user_id!==p.user_id)){
      writes.push({table,op:'refused',payload:p});return{error:{code:'23505',message:'assignment_already_has_lead'}};
     }
     const hit=rows().find(r=>r.assignment_id===p.assignment_id&&r.user_id===p.user_id);hit?Object.assign(hit,p):rows().push({...p});
    }
    writes.push({table,op,payload});return{error:null};
   }
   return single?{data:match[0]||null,error:null}:{data:match,error:null};
  }
  return api;
 }
 return {client:{from:q},writes,tables};
}
const stubs=(db)=>({
 'next/server':{NextResponse:{json:(body,init)=>({body,status:init?.status||200})}},
 '@/lib/auth/routeGuards':{requireAdmin:async()=>({ok:true,user:{id:'admin'}})},
 '@/lib/supabase/service':{createSupabaseServiceClient:()=>db.client},
});
const req=(body)=>({json:async()=>body,url:'http://x/api'});

test('Rückmeldungen confirm reports "staffed" when the database refuses a second lead',async()=>{
 // The staffed check passes (it reads an empty participant list), then the write is refused,
 // as when another admin confirmed someone a moment earlier.
 const tables={
  assignments:[{id:'a1',status:'open',buddy_user_id:null}],
  assignment_invitations:[{id:'i1',assignment_id:'a1',user_id:'lubica',role:'lead',status:'applied',is_buddy_tag:false}],
  assignment_participants:[],
 };
 const db=fakeDb(tables);
 const realFrom=db.client.from;let reads=0;
 db.client.from=(t)=>{const api=realFrom(t);if(t==='assignment_participants'&&reads++===0){tables.assignment_participants.push({assignment_id:'a1',user_id:'ben',role:'lead'});const all=tables.assignment_participants;tables.assignment_participants=[];const sel=api.select;api.select=(...a)=>{const r=sel(...a);tables.assignment_participants=all;return r};const origThen=api.then;api.then=(res,rej)=>{tables.assignment_participants=[];return origThen((v)=>{tables.assignment_participants=all;return res(v)},rej)};}return api};
 const route=loader(stubs(db))('app/api/admin/invitation-inbox/route.ts');
 const res=await route.POST(req({action:'confirm',items:[{assignmentId:'a1',userId:'lubica'}]}));
 assert.deepEqual(res.body.results.map(r=>r.result),['staffed']);
 assert.ok(db.writes.some(w=>w.table==='assignment_participants'&&w.op==='refused'),'the database refusal path was exercised');
 assert.equal(tables.assignments[0].status,'open');
 assert.equal(tables.assignment_invitations[0].status,'applied');
});

test('choosing a lead in the Einsatz detail replaces the old lead instead of adding a second',async()=>{
 const tables={assignments:[{id:'a1',status:'assigned'}],assignment_participants:[{assignment_id:'a1',user_id:'old',role:'lead'},{assignment_id:'a1',user_id:'buddy',role:'buddy'}]};
 const db=fakeDb(tables);
 const route=loader(stubs(db))('app/api/assignments/[id]/participants/choose/route.ts');
 const res=await route.POST(req({user_id:'new',role:'lead'}),{params:{id:'a1'}});
 assert.equal(res.status,200);
 assert.deepEqual(tables.assignment_participants.map(p=>[p.user_id,p.role]).sort(),[['buddy','buddy'],['new','lead']]);
 assert.deepEqual(db.writes.filter(w=>w.table==='assignment_participants').map(w=>w.op),['delete','upsert']);
 // Buddies and trainers never remove anyone.
 const db2=fakeDb({assignments:[{id:'a1'}],assignment_participants:[{assignment_id:'a1',user_id:'lead1',role:'lead'}]});
 await loader(stubs(db2))('app/api/assignments/[id]/participants/choose/route.ts').POST(req({user_id:'b',role:'buddy'}),{params:{id:'a1'}});
 assert.deepEqual(db2.tables.assignment_participants.map(p=>p.user_id).sort(),['b','lead1']);
});

test('a refused lead write in the Einsatz detail answers 409 with a readable message',async()=>{
 const db=fakeDb({assignments:[{id:'a1'}],assignment_participants:[]});
 const realFrom=db.client.from;
 db.client.from=(t)=>{const api=realFrom(t);if(t==='assignment_participants'){const up=api.upsert;api.upsert=(p)=>{db.tables.assignment_participants.push({assignment_id:'a1',user_id:'racer',role:'lead'});return up(p)}}return api};
 const res=await loader(stubs(db))('app/api/assignments/[id]/participants/choose/route.ts').POST(req({user_id:'new',role:'lead'}),{params:{id:'a1'}});
 assert.equal(res.status,409);
 assert.match(res.body.error,/schon einen Lead-Promotor/);
});

test('the Excel update import removes the old lead before adding the new one',()=>{
 const src=fs.readFileSync(path.join(__dirname,'..','app/api/assignments/import/route.ts'),'utf8');
 const body=src.slice(src.indexOf('async function setLeadParticipant'),src.indexOf('async function',src.indexOf('async function setLeadParticipant')+10));
 assert.ok(body.indexOf('.delete()')>0&&body.indexOf('.delete()')<body.indexOf('.upsert('));
});

test('the migration refuses a second lead with a lock, without touching existing rows',()=>{
 const sql=fs.readFileSync(path.join(__dirname,'..','supabase/migrations/20261211150000_single_lead_per_assignment.sql'),'utf8');
 assert.match(sql,/before insert or update of assignment_id, user_id, role/);
 assert.match(sql,/pg_advisory_xact_lock\(hashtextextended\('assignment-lead:'/);
 assert.match(sql,/errcode = '23505'/);
 assert.match(sql,/message = 'assignment_already_has_lead'/);
 assert.match(sql,/security definer\s+set search_path = public, pg_temp/);
 assert.match(sql,/revoke all on function public\.enforce_single_lead_participant\(\) from public, anon, authenticated/);
 assert.doesNotMatch(sql,/\bdelete\s+from\b|\bupdate\s+public\.assignment_participants\b|create unique index/i);
});
