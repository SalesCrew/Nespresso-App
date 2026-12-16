const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
function loader(stubs={}){const cache=new Map();function load(relative){let filename=path.resolve(__dirname,'..',relative);if(!path.extname(filename))filename+='.ts';if(cache.has(filename))return cache.get(filename).exports;const mod=new Module(filename,module);mod.filename=filename;mod.paths=Module._nodeModulePaths(path.dirname(filename));const original=mod.require.bind(mod);mod.require=name=>{if(name in stubs)return stubs[name];if(name.startsWith('@/'))return load(name.slice(2));if(name.startsWith('.'))return load(path.relative(path.resolve(__dirname,'..'),path.resolve(path.dirname(filename),name)));return original(name)};cache.set(filename,mod);mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,filename);return mod.exports}return load}

const r=loader()('lib/einsatz/einsatzplanRanges.ts');

test('range bounds: open sides, ISO normalisation, junk rejected',()=>{
 assert.equal(r.parseRangeBound(null),null);
 assert.equal(r.parseRangeBound(''),null);
 assert.equal(r.parseRangeBound('2026-09-01T09:00:00+00:00'),'2026-09-01T09:00:00.000Z');
 assert.equal(r.parseRangeBound('2026-09-01T11:00:00+02:00'),'2026-09-01T09:00:00.000Z');
 assert.equal(r.parseRangeBound('gestern'),undefined);
 assert.equal(r.parseRangeBound('x'.repeat(60)),undefined);
});

test('boundaries become consecutive ranges covering the whole time axis',()=>{
 assert.deepEqual(r.rangesFromBoundaries([]),[{from:null,to:null}]);
 assert.deepEqual(r.rangesFromBoundaries(null),[{from:null,to:null}]);
 const ranges=r.rangesFromBoundaries(['2027-03-01T09:00:00+00:00','2026-11-02T09:00:00+00:00','2027-03-01T09:00:00Z','kaputt',7]);
 assert.deepEqual(ranges,[
  {from:null,to:'2026-11-02T09:00:00.000Z'},
  {from:'2026-11-02T09:00:00.000Z',to:'2027-03-01T09:00:00.000Z'},
  {from:'2027-03-01T09:00:00.000Z',to:null},
 ]);
 assert.equal(r.rangeUrl(ranges[0]),'/api/admin/einsatzplan?part=assignments&to=2026-11-02T09%3A00%3A00.000Z');
 assert.equal(r.rangeUrl(ranges[2]),'/api/admin/einsatzplan?part=assignments&from=2027-03-01T09%3A00%3A00.000Z');
});

test('ranges are joined in order and an Einsatz is kept once',()=>{
 assert.deepEqual(r.mergeRangeRows([[{id:'a'},{id:'b'}],[{id:'b'},{id:'c'}],[]]).map(x=>x.id),['a','b','c']);
});

// Fake API: rows spread over time, boundaries every `per` rows like admin_einsatzplan_ranges.
function fakeApi({rows,per=2,fail={}}){
 const calls=[];
 const sorted=[...rows].sort((a,b)=>a.start_ts.localeCompare(b.start_ts)||a.id.localeCompare(b.id));
 const ok=body=>({ok:true,status:200,json:async()=>body,text:async()=>JSON.stringify(body)});
 const bad=status=>({ok:false,status,json:async()=>({}),text:async()=>'kaputt'});
 const fetch=async(url)=>{
  calls.push(url);const u=new URL(url,'http://x');const part=u.searchParams.get('part');
  if(fail[part||'full'])return bad(fail[part||'full']);
  if(part==='ranges')return ok({ranges:sorted.filter((_,i)=>i>0&&i%per===0).map(x=>x.start_ts)});
  if(part==='invites')return ok({invites:{counts:{a:{invited:1,accepted:0,rejected:0}},details:{}}});
  if(part==='assignments'){
   if(fail.range&&u.searchParams.get('from'))return bad(500);
   const from=u.searchParams.get('from'),to=u.searchParams.get('to');
   return ok({assignments:sorted.filter(x=>(!from||new Date(x.start_ts)>=new Date(from))&&(!to||new Date(x.start_ts)<new Date(to)))});
  }
  return ok({assignments:sorted,invites:{counts:{},details:{}}});
 };
 return {fetch,calls};
}
const rows=Array.from({length:9},(_,i)=>({id:'e'+i,start_ts:`2027-0${1+Math.floor(i/2)}-0${1+(i%3)}T09:00:00+00:00`}));

test('loads every Einsatz exactly once through parallel ranges',async()=>{
 const api=fakeApi({rows,per:2});
 const out=await r.loadEinsatzplanSnapshot(api.fetch);
 assert.deepEqual(out.assignments.map(x=>x.id).sort(),rows.map(x=>x.id).sort());
 assert.equal(new Set(out.assignments.map(x=>x.id)).size,rows.length);
 assert.ok(out.invites.counts.a,'invite summary comes from part=invites');
 assert.ok(api.calls.filter(c=>c.includes('part=assignments')).length>=4,'several ranges');
 assert.ok(!api.calls.includes('/api/admin/einsatzplan'),'no full request');
});

test('falls back to the single request without ranges or when a range fails',async()=>{
 for(const fail of [{ranges:500},{invites:500},{range:true}]){
  const api=fakeApi({rows,fail});
  const out=await r.loadEinsatzplanSnapshot(api.fetch);
  assert.equal(out.assignments.length,rows.length,JSON.stringify(fail));
  assert.equal(out.requests,1);
  assert.ok(api.calls.includes('/api/admin/einsatzplan'));
 }
 const api=fakeApi({rows,fail:{ranges:500,full:500}});
 await assert.rejects(r.loadEinsatzplanSnapshot(api.fetch),/Laden fehlgeschlagen: 500/);
});
