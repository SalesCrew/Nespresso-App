const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),source=relative=>fs.readFileSync(path.join(root,relative),'utf8');
function load(relative,stubs={}){const filename=path.join(root,relative),mod=new Module(filename,module);mod.filename=filename;mod.paths=Module._nodeModulePaths(path.dirname(filename));const original=mod.require.bind(mod);mod.require=id=>id in stubs?stubs[id]:original(id);mod._compile(ts.transpileModule(source(relative),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename);return mod.exports}
const {openPromotorAccount}=load('lib/promotors/openAccount.ts');

// Small stand-in for Supabase: auth users plus tables with eq filters.
function fake({users=[],tables={},fail={}}={}){
 const db={user_profiles:[],promotor_profiles:[],applications:[],onboarding_steps:[],...tables},calls=[];
 const from=table=>{const filters=[];let action='select',payload;
  const run=()=>{calls.push({table,action,payload});if(fail[`${table}.${action}`])return {data:null,error:{message:'fixture failure'}};const rows=db[table];
   if(action==='insert'){for(const r of [].concat(payload))rows.push({...r});return {data:null,error:null}}
   if(action==='upsert'){const hit=rows.find(r=>r.user_id===payload.user_id);hit?Object.assign(hit,payload):rows.push({...payload});return {data:null,error:null}}
   const hits=rows.filter(r=>filters.every(([k,v])=>r[k]===v));if(action==='update')hits.forEach(r=>Object.assign(r,payload));return {data:hits.map(r=>({...r})),error:null}};
  const q={select:()=>q,eq:(k,v)=>(filters.push([k,v]),q),insert:p=>(action='insert',payload=p,q),upsert:p=>(action='upsert',payload=p,q),update:p=>(action='update',payload=p,q),
   maybeSingle:async()=>{const r=run();return r.error?r:{data:r.data[0]??null,error:null}},then:(ok,no)=>Promise.resolve().then(run).then(ok,no)};return q};
 const admin={
  createUser:async i=>{calls.push({auth:'create'});if(fail.create)return {data:{user:null},error:fail.create};if(users.some(u=>u.email.toLowerCase()===i.email.toLowerCase()))return {data:{user:null},error:{code:'email_exists',message:'A user with this email address has already been registered'}};const user={id:`new-${users.length}`,email:i.email,password:i.password};users.push(user);return {data:{user},error:null}},
  listUsers:async({page,perPage})=>({data:{users:users.slice((page-1)*perPage,page*perPage)},error:null}),
  updateUserById:async(id,change)=>{calls.push({auth:'update',id,change});if(fail.update)return {data:null,error:fail.update};const u=users.find(x=>x.id===id);if(change.password)u.password=change.password;if(change.ban_duration==='none')u.banned=false;return {data:{user:u},error:null}},
  deleteUser:async id=>{calls.push({auth:'delete',id});users.splice(users.findIndex(u=>u.id===id),1);return {error:null}}};
 return {svc:{from,auth:{admin}},db,users,calls};
}
const input={email:'Zoe@Fixture.invalid',password:'neues-passwort',displayName:'Zoe Neu'};
const returning=(profile={},extra={})=>fake({users:[{id:'old',email:'zoe@fixture.invalid',password:'alt',banned:true}],tables:{user_profiles:[{user_id:'old',role:'promotor',deleted:true,display_name:'Zoe Alt',...profile}]},...extra});

test('a new e-mail still gets a brand-new account',async()=>{
 const f=fake(),r=await openPromotorAccount(f.svc,input);
 assert.deepEqual(r,{ok:true,userId:'new-0',reactivated:false});
 assert.equal(f.db.user_profiles[0].role,'promotor');assert.equal(f.db.user_profiles[0].display_name,'Zoe Neu');
});

test('a deleted promotor gets the old account back: same id, login open, new password',async()=>{
 const f=returning(),r=await openPromotorAccount(f.svc,input);
 assert.deepEqual(r,{ok:true,userId:'old',reactivated:true});
 assert.equal(f.users.length,1);assert.equal(f.users[0].banned,false);assert.equal(f.users[0].password,'neues-passwort');
 assert.equal(f.db.user_profiles.length,1);assert.equal(f.db.user_profiles[0].deleted,false);assert.equal(f.db.user_profiles[0].display_name,'Zoe Neu');
});

test('accounts in use are never touched',async()=>{
 for(const [profile,message] of [[{deleted:false},/aktiven Promotor mit dieser E-Mail: Zoe Alt/],[{role:'admin_staff'},/Admin-Konto/],[{role:'admin_staff',deleted:false},/Admin-Konto/]]){
  const f=returning(profile),before=JSON.stringify(f.db),r=await openPromotorAccount(f.svc,input);
  assert.equal(r.ok,false);assert.equal(r.status,409);assert.match(r.error,message);
  assert.equal(JSON.stringify(f.db),before);assert.equal(f.users[0].password,'alt');assert.equal(f.calls.some(c=>c.auth==='update'),false);
 }
 const orphan=fake({users:[{id:'x',email:'zoe@fixture.invalid',password:'alt'}]}),r=await openPromotorAccount(orphan.svc,input);
 assert.equal(r.status,409);assert.match(r.error,/ohne Promotor-Profil/);assert.equal(orphan.users[0].password,'alt');
});

test('two clicks at once: one reactivates, the other is told it is active',async()=>{
 const f=returning(),results=await Promise.all([openPromotorAccount(f.svc,input),openPromotorAccount(f.svc,{...input,password:'zweites'})]);
 assert.equal(results.filter(r=>r.ok).length,1);assert.equal(results.find(r=>!r.ok).status,409);
 assert.equal(f.calls.filter(c=>c.auth==='update').length,1);assert.equal(f.db.user_profiles[0].deleted,false);
});

test('if the login cannot be opened the promotor stays deleted',async()=>{
 const f=returning({},{fail:{update:{code:'weak_password',message:'weak'}}}),r=await openPromotorAccount(f.svc,input);
 assert.equal(r.status,400);assert.match(r.error,/Passwort/);
 assert.equal(f.db.user_profiles[0].deleted,true);assert.equal(f.db.user_profiles[0].display_name,'Zoe Alt');assert.equal(f.users[0].banned,true);
});

test('a failed profile does not leave a login behind that blocks the e-mail',async()=>{
 const f=fake({fail:{'user_profiles.insert':true}}),r=await openPromotorAccount(f.svc,input);
 assert.equal(r.ok,false);assert.equal(f.users.length,0);
});

test('the account is found beyond the first page of users',async()=>{
 const users=Array.from({length:1000},(_,i)=>({id:`u${i}`,email:`u${i}@fixture.invalid`}));users.push({id:'old',email:'zoe@fixture.invalid',banned:true});
 const f=fake({users,tables:{user_profiles:[{user_id:'old',role:'promotor',deleted:true,display_name:'Zoe Alt'}]}});
 assert.equal((await openPromotorAccount(f.svc,input)).userId,'old');
});

test('wrong addresses are explained in German',async()=>{
 const f=fake({fail:{create:{code:'validation_failed',message:'Unable to validate email address: invalid format'}}}),r=await openPromotorAccount(f.svc,input);
 assert.equal(r.status,400);assert.match(r.error,/E-Mail-Adresse ist ungültig/);
});

function route(f,audit=[]){return load('app/api/auth/create-promotor/route.ts',{
 'next/server':{NextResponse:{json:(body,init)=>({body,status:init?.status??200})}},
 '@/lib/auth/routeGuards':{requireAdmin:async()=>({ok:true,user:{id:'admin'}})},
 '@/lib/audit/dataAccess':{recordDataAccess:async e=>audit.push(e)},
 '@/lib/promotors/openAccount':{openPromotorAccount},
 '@/lib/supabase/service':{createSupabaseServiceClient:()=>f.svc}}).POST}

test('accepting again takes the new application, keeps what it leaves empty and is logged',async()=>{
 const f=returning(),audit=[];
 f.db.applications.push({id:'a2',status:'received',email:'zoe@fixture.invalid',phone:'+43 2',address:'Neugasse 2',city:'',preferredRegion:'oberoesterreich',workingDays:['Mo']});
 f.db.promotor_profiles.push({user_id:'old',application_id:'a1',phone:'+43 1',address:'Altgasse 1',city:'Linz',bank_iban:'AT-TEST',height:'170'});
 f.db.onboarding_steps.push({user_id:'old',step_key:'documents',status:'done'});
 const res=await route(f,audit)({json:async()=>({email:input.email,display_name:'Zoe Neu',password:'neues-passwort',applicationId:'a2'})});
 assert.equal(res.status,200);assert.equal(res.body.reactivated,true);assert.equal(res.body.user_id,'old');
 const p=f.db.promotor_profiles[0];assert.equal(f.db.promotor_profiles.length,1);
 assert.deepEqual([p.application_id,p.phone,p.address,p.city,p.height,p.bank_iban],['a2','+43 2','Neugasse 2','Linz','170','AT-TEST']);
 assert.equal(f.db.applications[0].status,'approved');
 assert.equal(f.db.onboarding_steps.find(s=>s.step_key==='documents').status,'done');assert.equal(f.db.onboarding_steps.length,4);
 assert.deepEqual(audit.map(a=>[a.action,a.subjectUserId]),[['promotor_reactivated','old']]);
});

test('a refused account leaves the application open',async()=>{
 const f=returning({deleted:false});f.db.applications.push({id:'a2',status:'received'});
 const res=await route(f)({json:async()=>({email:input.email,display_name:'Zoe Neu',password:'neues-passwort',applicationId:'a2'})});
 assert.equal(res.status,409);assert.equal(typeof res.body.error,'string');assert.equal(f.db.applications[0].status,'received');
 const short=await route(f)({json:async()=>({email:input.email,display_name:'Zoe Neu',password:'abc'})});
 assert.equal(short.status,400);assert.match(short.body.error,/6 bis 128 Zeichen/);
});
