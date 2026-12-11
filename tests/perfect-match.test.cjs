const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
function loader(stubs={}){const cache=new Map();function load(relative){let filename=path.resolve(__dirname,'..',relative);if(!path.extname(filename))filename+='.ts';if(cache.has(filename))return cache.get(filename).exports;const mod=new Module(filename,module);mod.filename=filename;mod.paths=Module._nodeModulePaths(path.dirname(filename));const original=mod.require.bind(mod);mod.require=name=>{if(name in stubs)return stubs[name];if(name.startsWith('@/'))return load(name.slice(2));if(name.startsWith('.'))return load(path.relative(path.resolve(__dirname,'..'),path.resolve(path.dirname(filename),name)));return original(name)};cache.set(filename,mod);mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,filename);return mod.exports}return load}

const pm=loader()('lib/einsatz/perfectMatch.ts');
const geo=loader()('lib/einsatz/geo.ts');
const base={userId:'u',name:'X',phone:'',region:'wien-noe-bgl',distanceKm:5,distanceSource:'geo',workingDays:null,isStamm:false,marketVisits:0,weekCount:0,busySameDay:false,absent:false,alreadyAssignedHere:false,inviteState:null,sameDayInvites:0};
const c=(over)=>({...base,...over});

test('busy, absent, declined, assigned and far promotors are never recommended',()=>{
 const {qualified,excluded}=pm.rankCandidates([
  c({userId:'ok',name:'Ok'}),
  c({userId:'busy',busySameDay:true}),
  c({userId:'sick',absent:true}),
  c({userId:'no',inviteState:'withdrawn'}),
  c({userId:'here',alreadyAssignedHere:true}),
  c({userId:'far',distanceKm:120}),
 ],'wien-noe-bgl','Mo');
 assert.deepEqual(qualified.map(q=>q.userId),['ok']);
 assert.deepEqual(excluded,{assigned:1,busy:1,absent:1,declined:1,far:1});
});

test('closer, Stamm and experienced promotors rank first; wrong weekday and load push down',()=>{
 const {qualified}=pm.rankCandidates([
  c({userId:'far',name:'Far',distanceKm:45}),
  c({userId:'near',name:'Near',distanceKm:3}),
  c({userId:'stamm',name:'Stamm',distanceKm:20,isStamm:true}),
  c({userId:'busyweek',name:'Busy',distanceKm:3,weekCount:5}),
  c({userId:'noday',name:'NoDay',distanceKm:3,workingDays:['Di','Mi']}),
 ],'wien-noe-bgl','Mo');
 assert.equal(qualified[0].userId,'stamm');
 assert.equal(qualified[1].userId,'near');
 assert.equal(qualified.at(-1).userId,'far');
 assert.ok(qualified.find(q=>q.userId==='noday').chips.includes('Kein Wunschtag'));
 assert.ok(qualified.find(q=>q.userId==='near').score>qualified.find(q=>q.userId==='busyweek').score);
});

test('without coordinates the region decides, postal-code estimate allows close neighbours',()=>{
 assert.equal(pm.exclusionReason(c({distanceKm:150,distanceSource:'plz',region:'steiermark'}),'wien-noe-bgl'),'far');
 assert.equal(pm.exclusionReason(c({distanceKm:150,distanceSource:'plz',region:'wien-noe-bgl'}),'wien-noe-bgl'),null);
 assert.equal(pm.exclusionReason(c({distanceKm:10,distanceSource:'plz',region:'oberoesterreich'}),'salzburg'),null);
 assert.equal(geo.estimatePlzDistanceKm('1100','1100'),3);
 assert.equal(geo.estimatePlzDistanceKm('1100','1120'),25);
 assert.equal(geo.estimatePlzDistanceKm('4020','8010'),150);
 assert.ok(Math.abs(geo.haversineKm({lat:48.2082,lng:16.3738},{lat:47.0707,lng:15.4395})-145)<5);
});

test('the AI only sees pseudonymised facts, never names or phone numbers',()=>{
 const {qualified}=pm.rankCandidates([c({userId:'a',name:'Anna Geheim',phone:'+43 660 1234567',isStamm:true}),c({userId:'b',name:'Bernd Privat'})],'wien-noe-bgl','Mo');
 const rows=JSON.stringify(pm.buildAiRows(qualified));
 assert.ok(!rows.includes('Anna')&&!rows.includes('Bernd')&&!rows.includes('660')&&!rows.includes('"a"'));
 assert.match(rows,/"id":"K1"/);
});

test('AI ranking is applied safely: unknown ids ignored, missing kept, ids never leak into reasons',()=>{
 const {qualified}=pm.rankCandidates([c({userId:'a',name:'A',distanceKm:2}),c({userId:'b',name:'B',distanceKm:4}),c({userId:'c',name:'C',distanceKm:6})],'wien-noe-bgl','Mo');
 const {list,applied}=pm.applyAiRanking(qualified,{ranking:[{id:'K3',grund:'Wohnt nah und hat Erfahrung.'},{id:'K9',grund:'x'},{id:'K1',grund:'Besser als K2.'}]});
 assert.equal(applied,true);
 assert.deepEqual(list.map(x=>x.userId),['c','a','b']);
 assert.equal(list[0].reasoning,'Wohnt nah und hat Erfahrung.');
 assert.ok(!list[1].reasoning.includes('K2'));
 assert.equal(pm.applyAiRanking(qualified,{nope:true}).applied,false);
});

test('geocoding is cached and stays within its budget',async()=>{
 const upserts=[];const service={from:()=>({upsert:async rows=>{upserts.push(...rows);return{error:null}}})};
 let calls=0;const fetchImpl=async()=>{calls++;return{ok:true,json:async()=>[{lat:'48.1',lon:'16.3'}]}};
 const known=new Map([['plz:1100',{lat:48,lng:16,label:'1100'}]]);
 const reqs=['1100','1110','1120','1130'].map(p=>({key:'plz:'+p,label:p,query:{postalcode:p}}));
 const r=await geo.ensureGeoPoints(service,reqs,known,{budget:2,fetchImpl,delayMs:0});
 assert.equal(calls,2);assert.equal(r.geocoded,2);assert.equal(r.stillMissing,1);
 assert.deepEqual(upserts.map(u=>u.key),['plz:1110','plz:1120']);
});
