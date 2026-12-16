const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
function loader(stubs={}){const cache=new Map();function load(relative){let filename=path.resolve(__dirname,'..',relative);if(!path.extname(filename))filename+='.ts';if(cache.has(filename))return cache.get(filename).exports;const mod=new Module(filename,module);mod.filename=filename;mod.paths=Module._nodeModulePaths(path.dirname(filename));const original=mod.require.bind(mod);mod.require=name=>{if(name in stubs)return stubs[name];if(name.startsWith('@/'))return load(name.slice(2));if(name.startsWith('.'))return load(path.relative(path.resolve(__dirname,'..'),path.resolve(path.dirname(filename),name)));return original(name)};cache.set(filename,mod);mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,filename);return mod.exports}return load}

const snap=loader()('lib/einsatz/einsatzplanSnapshot.ts');

test('invite counts and names match the old per-filter endpoints',()=>{
 const {counts,details}=snap.summarizeInvites([
  {a:'e1',s:'invited',n:'Anna',r:null},{a:'e1',s:'applied',n:'Ben',r:null},
  {a:'e1',s:'withdrawn',n:'Cara',r:'Urlaub'},{a:'e1',s:'rejected',n:null,r:null},{a:'e2',s:'accepted',n:'Dora',r:null},
 ]);
 assert.deepEqual(counts.e1,{invited:4,accepted:1,rejected:2});
 assert.deepEqual(counts.e2,{invited:1,accepted:0,rejected:0});
 assert.deepEqual(details.e1.accepted,['Ben']);
 assert.deepEqual(details.e1.pending,['Anna'],'only unanswered invitations are pending');
 assert.deepEqual(details.e2.pending,[]);
 assert.deepEqual(details.e1.rejectedDetails,[{name:'Cara',reason:'Urlaub'},{name:'Unbekannt',reason:null}]);
 assert.equal(counts.e3,undefined);
});

function routeWith(rpcResult,adminOk=true,calls=[]){
 return loader({
  'next/server':{NextResponse:{json:(body,init)=>({body,status:init?.status||200,headers:init?.headers})}},
  '@/lib/auth/routeGuards':{requireAdmin:async()=>adminOk?{ok:true,user:{id:'admin'}}:{ok:false,response:{status:403,body:{error:'forbidden'}}}},
  '@/lib/supabase/service':{createSupabaseServiceClient:()=>({rpc:async(name,args)=>{calls.push([name,args]);return rpcResult}})},
 })('app/api/admin/einsatzplan/route.ts');
}

test('the Einsatzplan list is admin-only and loads in a single database call',async()=>{
 assert.equal((await routeWith({data:{}},false).GET(new Request('http://x/api/admin/einsatzplan'))).status,403);
 const calls=[];
 const res=await routeWith({data:{assignments:[{id:'e1',lead_user_id:'u1',start_ts:'2027-01-04T09:00:00Z',tracking_foto_maschine_url:'u1/e1/m.jpg'},{id:'e2',start_ts:'2027-01-05T09:00:00Z'}],invites:[{a:'e1',s:'applied',n:'Ben',r:null}]},error:null},true,calls)
  .GET(new Request('http://x/api/admin/einsatzplan'));
 assert.deepEqual(calls,[['admin_einsatzplan_snapshot',{p_include_assignments:true}]]);
 assert.equal(res.body.assignments.length,2);
 assert.match(res.body.assignments[0].tracking_foto_maschine_url,/^\/api\/einsatz-photos\?assignment=e1&user=u1&photo=foto_maschine_url$/);
 assert.equal(res.body.assignments[1].tracking_foto_maschine_url,undefined);
 assert.deepEqual(res.body.invites.counts.e1,{invited:1,accepted:1,rejected:0});
 assert.equal(res.headers['Cache-Control'],'no-store');
});

test('invite refresh skips the Einsatz rows; database errors return 500 without details',async()=>{
 const calls=[];
 const res=await routeWith({data:{assignments:null,invites:[]},error:null},true,calls).GET(new Request('http://x/api/admin/einsatzplan?part=invites'));
 assert.deepEqual(calls[0][1],{p_include_assignments:false});
 assert.deepEqual(Object.keys(res.body),['invites']);
 const err=await routeWith({data:null,error:{message:'permission denied for function'}}).GET(new Request('http://x/api/admin/einsatzplan'));
 assert.equal(err.status,500);assert.ok(!JSON.stringify(err.body).includes('permission'));
});
