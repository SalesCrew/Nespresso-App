const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
function loader(stubs={}){const cache=new Map();function load(relative){let filename=path.resolve(__dirname,'..',relative);if(!path.extname(filename))filename+='.ts';if(cache.has(filename))return cache.get(filename).exports;const mod=new Module(filename,module);mod.filename=filename;mod.paths=Module._nodeModulePaths(path.dirname(filename));const original=mod.require.bind(mod);mod.require=name=>{if(name in stubs)return stubs[name];if(name.startsWith('@/'))return load(name.slice(2));if(name.startsWith('.'))return load(path.relative(path.resolve(__dirname,'..'),path.resolve(path.dirname(filename),name)));return original(name)};cache.set(filename,mod);mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,filename);return mod.exports}return load}

const lib=loader()('lib/einsatz/inviteDeclineReasons.ts');
const invited=[
 {id:'a1',date:'Mo., 14.12.2026',time:'09:00-18:00',location:'MediaMarkt Wien Mitte'},
 {id:'a2',date:'Di., 15.12.2026',time:'09:00-18:00',location:'Saturn Shopping City Süd'},
 {id:'a3',date:'Mi., 16.12.2026',time:'09:00-18:00',location:'mediamarkt wien mitte '},
 {id:'a4',date:'Do., 17.12.2026',time:'10:00-19:00',location:'Interspar Graz'},
];

test('accepting everything needs no reasons and applies every invitation',()=>{
 assert.deepEqual(lib.groupUnselectedByMarket(invited,invited.map(a=>a.id)),[]);
 assert.deepEqual(lib.buildInviteResponses(invited,invited.map(a=>a.id),{}).map(r=>[r.assignmentId,r.status]),[['a1','applied'],['a2','applied'],['a3','applied'],['a4','applied']]);
});

test('unselected dates are grouped per market, case and spacing ignored',()=>{
 const groups=lib.groupUnselectedByMarket(invited,['a2']);
 assert.equal(groups.length,2);
 assert.deepEqual(groups[0].assignments.map(a=>a.id),['a1','a3']);
 assert.equal(groups[0].location,'MediaMarkt Wien Mitte');
 assert.deepEqual(groups[1].assignments.map(a=>a.id),['a4']);
});

test('every market without a real reason blocks sending',()=>{
 const groups=lib.groupUnselectedByMarket(invited,['a2']);
 assert.deepEqual(lib.missingReasonKeys(groups,{}),groups.map(g=>g.key));
 assert.deepEqual(lib.missingReasonKeys(groups,{[groups[0].key]:'Urlaub',[groups[1].key]:'   '}),[groups[1].key]);
 assert.throws(()=>lib.buildInviteResponses(invited,['a2'],{[groups[0].key]:'Urlaub'}),/Begründung/);
});

test('each declined date carries its market reason; selected dates are applied',()=>{
 const groups=lib.groupUnselectedByMarket(invited,['a2']);
 const responses=lib.buildInviteResponses(invited,['a2'],{[groups[0].key]:'  Urlaub  ',[groups[1].key]:'Zu weit weg'});
 assert.deepEqual(responses,[
  {assignmentId:'a2',status:'applied'},
  {assignmentId:'a1',status:'withdrawn',reason:'Urlaub'},
  {assignmentId:'a3',status:'withdrawn',reason:'Urlaub'},
  {assignmentId:'a4',status:'withdrawn',reason:'Zu weit weg'},
 ]);
});

test('reasons are trimmed and capped',()=>{
 assert.equal(lib.normalizeDeclineReason(null),'');
 assert.equal(lib.normalizeDeclineReason('x'.repeat(lib.DECLINE_REASON_MAX_LENGTH+50)).length,lib.DECLINE_REASON_MAX_LENGTH);
});

function fakeSupabase(rows){
 const calls=[];
 const client={from(table){const q={table,filters:{},op:null,payload:null,returning:false};
  const builder={select(cols){if(q.op==='update')q.returning=true;else q.op='select';q.cols=cols;return builder},update(payload){q.op='update';q.payload=payload;return builder},eq(col,val){q.filters[col]=val;return builder},
   then(resolve,reject){calls.push(q);let data=null;const hit=r=>Object.entries(q.filters).every(([k,v])=>r[k]===v);
    if(q.op==='select')data=rows.filter(hit);
    if(q.op==='update'){const matched=rows.filter(hit);for(const r of matched)Object.assign(r,q.payload);if(q.returning)data=matched.map(r=>({id:r.id}))}
    return Promise.resolve({data,error:null}).then(resolve,reject)}};return builder}};
 return{client,calls};
}
function loadRoute(userId,rows){
 const fake=fakeSupabase(rows);
 const stubs={'next/server':{NextResponse:{json:(body,init)=>({body,status:init?.status||200})}},
  '@/lib/supabase/server':{createSupabaseServerClient:()=>({auth:{getUser:async()=>({data:{user:userId?{id:userId}:null}})}})},
  '@/lib/supabase/service':{createSupabaseServiceClient:()=>fake.client}};
 return{route:loader(stubs)('app/api/assignments/[id]/invites/respond/route.ts'),fake};
}
const request=body=>({json:async()=>body});

test('declining with a reason stores it in decline_reason only for the caller',async()=>{
 const rows=[{id:'inv1',assignment_id:'a1',user_id:'me',status:'invited',metadata:{source:'bulk'}},{id:'inv2',assignment_id:'a1',user_id:'other',status:'invited',metadata:{}}];
 const {route,fake}=loadRoute('me',rows);
 const res=await route.POST(request({status:'withdrawn',reason:'  Urlaub '}),{params:{id:'a1'}});
 assert.equal(res.status,200);
 assert.equal(rows[0].status,'withdrawn');
 assert.equal(rows[0].decline_reason,'Urlaub');
 assert.ok(rows[0].responded_at);
 assert.deepEqual(rows[0].metadata,{source:'bulk'});
 assert.deepEqual(rows[1],{id:'inv2',assignment_id:'a1',user_id:'other',status:'invited',metadata:{}});
 assert.equal(fake.calls.length,1);
});

test('withdrawn without a reason and applied keep the previous behaviour',async()=>{
 const rows=[{id:'inv1',assignment_id:'a1',user_id:'me',status:'invited',metadata:{}},{id:'inv2',assignment_id:'a2',user_id:'me',status:'invited',metadata:{}}];
 const {route,fake}=loadRoute('me',rows);
 assert.equal((await route.POST(request({status:'withdrawn'}),{params:{id:'a1'}})).status,200);
 assert.equal((await route.POST(request({status:'applied',reason:'ignored'}),{params:{id:'a2'}})).status,200);
 assert.deepEqual(rows.map(r=>[r.status,'decline_reason' in r]),[['withdrawn',false],['applied',false]]);
 assert.equal(fake.calls.filter(c=>c.returning).length,0);
});

test('unknown invitation and anonymous callers are refused',async()=>{
 assert.equal((await loadRoute('me',[]).route.POST(request({status:'withdrawn',reason:'x'}),{params:{id:'a1'}})).status,404);
 assert.equal((await loadRoute(null,[]).route.POST(request({status:'withdrawn',reason:'x'}),{params:{id:'a1'}})).status,401);
});

test('the migration adds a nullable, length-checked decline_reason column',()=>{
 const dir=path.resolve(__dirname,'../supabase/migrations');
 const file=fs.readdirSync(dir).find(f=>f.endsWith('invitation_decline_reason.sql'));
 assert.ok(file,'migration file present');
 const sql=fs.readFileSync(path.join(dir,file),'utf8');
 assert.match(sql,/add column if not exists decline_reason text;/);
 assert.match(sql,/char_length\(decline_reason\) between 1 and 1000/);
 assert.doesNotMatch(sql,/not null|drop column|update public/i);
});

test('admin invite details return each decline reason next to the name',async()=>{
 const tables={
  assignment_invitations:[
   {assignment_id:'a1',user_id:'u1',status:'withdrawn',decline_reason:'Urlaub'},
   {assignment_id:'a1',user_id:'u2',status:'rejected',decline_reason:null},
   {assignment_id:'a1',user_id:'u3',status:'applied',decline_reason:null},
   {assignment_id:'a2',user_id:'u1',status:'invited',decline_reason:null},
  ],
  user_profiles:[{user_id:'u1',display_name:'Anna'},{user_id:'u2',display_name:'Ben'},{user_id:'u3',display_name:'Cleo'}],
 };
 const client={from(table){const f=[];const b={select(){return b},in(col,vals){f.push(r=>vals.includes(r[col]));return b},
  then(res,rej){return Promise.resolve({data:tables[table].filter(r=>f.every(fn=>fn(r))),error:null}).then(res,rej)}};return b}};
 const stubs={'next/server':{NextResponse:{json:(body,init)=>({body,status:init?.status||200})}},
  '@/lib/auth/routeGuards':{requireAdmin:async()=>({ok:true})},
  '@/lib/supabase/service':{createSupabaseServiceClient:()=>client}};
 const route=loader(stubs)('app/api/assignments/invites/details/route.ts');
 const res=await route.GET({url:'http://x/api/assignments/invites/details?ids=a1,a2'});
 assert.deepEqual(res.body.details.a1.rejected,['Anna','Ben']);
 assert.deepEqual(res.body.details.a1.rejectedDetails,[{name:'Anna',reason:'Urlaub'},{name:'Ben',reason:null}]);
 assert.deepEqual(res.body.details.a1.accepted,['Cleo']);
 assert.deepEqual(res.body.details.a2.rejectedDetails,[]);
});
