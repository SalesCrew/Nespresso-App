const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
function loader(stubs={}){const cache=new Map();function load(relative){let filename=path.resolve(__dirname,'..',relative);if(!path.extname(filename))filename+='.ts';if(cache.has(filename))return cache.get(filename).exports;const mod=new Module(filename,module);mod.filename=filename;mod.paths=Module._nodeModulePaths(path.dirname(filename));const original=mod.require.bind(mod);mod.require=name=>{if(name in stubs)return stubs[name];if(name.startsWith('@/'))return load(name.slice(2));if(name.startsWith('.'))return load(path.relative(path.resolve(__dirname,'..'),path.resolve(path.dirname(filename),name)));return original(name)};cache.set(filename,mod);mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,filename);return mod.exports}return load}

const cw=loader()('lib/einsatz/calendarWeeks.ts');
const day=s=>new Date(s+'T00:00:00Z');

test('ISO week numbers as on Austrian calendars',()=>{
 assert.deepEqual(cw.isoWeekOf(day('2026-12-16')),{week:51,year:2026});
 assert.deepEqual(cw.isoWeekOf(day('2026-01-01')),{week:1,year:2026});
 assert.deepEqual(cw.isoWeekOf(day('2025-12-29')),{week:1,year:2026});
 assert.deepEqual(cw.isoWeekOf(day('2027-01-03')),{week:53,year:2026});
 assert.deepEqual(cw.isoWeekOf(day('2027-01-04')),{week:1,year:2027});
 assert.deepEqual(cw.isoWeekOf(day('2027-12-31')),{week:52,year:2027});
});

test('planning weeks start with the current week and cover next year',()=>{
 const weeks=cw.planningWeeks(new Date(2026,11,16,10,0));
 assert.equal(weeks[0].label,'KW 51/2026 (14.12.-20.12.)');
 assert.deepEqual(weeks.slice(1,4).map(w=>w.label),['KW 52/2026 (21.12.-27.12.)','KW 53/2026 (28.12.-03.01.)','KW 1/2027 (04.01.-10.01.)']);
 assert.equal(weeks.at(-1).label,'KW 52/2027 (27.12.-02.01.)');
 assert.equal(weeks.length,55,"KW 51-53/2026 plus 52 weeks of 2027");
 assert.ok(weeks.every(w=>!w.start.startsWith('2026-01')),'past weeks are not offered');
 const late=cw.planningWeeks(new Date(2026,11,16),'2028-03-01');
 assert.equal(late.at(-1).start,'2028-02-28');
 assert.equal(cw.planningWeeks(new Date(2026,11,20,23,30))[0].week,51,'Sunday evening is still the same week');
});

test('week labels resolve to Monday-Sunday across the turn of the year',()=>{
 assert.deepEqual(cw.weekRangeFromLabel('KW 53/2026 (28.12.-03.01.)'),{start:'2026-12-28',end:'2027-01-03'});
 assert.deepEqual(cw.weekRangeFromLabel('KW 1/2027 (04.01.-10.01.)'),{start:'2027-01-04',end:'2027-01-10'});
 assert.equal(cw.weekRangeFromLabel('KW 53/2027 (x)'),null,'2027 has only 52 weeks');
 assert.deepEqual(cw.weekRangeFromLabel('KW 41 (13.10-19.10)',new Date(2026,5,1)),{start:'2026-10-13',end:'2026-10-19'});
 assert.deepEqual(cw.weekRangeFromLabel('KW 52 (28.12-03.01)',new Date(2026,5,1)),{start:'2026-12-28',end:'2027-01-03'});
 assert.equal(cw.weekRangeFromLabel('Datum'),null);
 assert.equal(cw.weekShortLabel('KW 1/2027 (04.01.-10.01.)'),'KW 1/2027');
});
