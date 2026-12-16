const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
function loader(stubs={}){const cache=new Map();function load(relative){let filename=path.resolve(__dirname,'..',relative);if(!path.extname(filename))filename+='.ts';if(cache.has(filename))return cache.get(filename).exports;const mod=new Module(filename,module);mod.filename=filename;mod.paths=Module._nodeModulePaths(path.dirname(filename));const original=mod.require.bind(mod);mod.require=name=>{if(name in stubs)return stubs[name];if(name.startsWith('@/'))return load(name.slice(2));if(name.startsWith('.'))return load(path.relative(path.resolve(__dirname,'..'),path.resolve(path.dirname(filename),name)));return original(name)};cache.set(filename,mod);mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,filename);return mod.exports}return load}

const mf=loader()('lib/einsatz/marketFilter.ts');
const ALP='aaaaaaaa-0000-4000-8000-000000000001', SCS='aaaaaaaa-0000-4000-8000-000000000002';
const names={[ALP]:'MediaMarkt Salzburg Alpenstraße',[SCS]:'MediaMarkt SCS Water Plaza'};

test('spellings of one text collapse: ß/ss, case and spaces',()=>{
 assert.equal(mf.normalizeMarketText('Media Markt TV-Hifi-Electro GmbH 5020 - Alpenstraße'),mf.normalizeMarketText('Media Markt TV-Hifi-Electro GmbH 5020 - Alpenstrasse'));
 assert.equal(mf.normalizeMarketText('Media Markt TV-Hifi-Electro GmbH 8051  - Nord'),mf.normalizeMarketText(' media markt tv-hifi-electro gmbh 8051 - Nord '));
 assert.equal(mf.marketFilterKey({market:'  '}),'');
 assert.equal(mf.marketFilterKey({market:'x',matched_market_id:ALP}),'m:'+ALP);
});

test('one option per linked market, named like the Märkte list',()=>{
 const items=[
  ...Array(3).fill({market:'Media Markt TV-Hifi-Electro GmbH 5020 - Alpenstraße',matched_market_id:ALP}),
  ...Array(2).fill({market:'Media Markt TV-Hifi-Electro GmbH 5020 - Alpenstrasse',matched_market_id:ALP}),
  {market:'MediaMarkt SCS Water Plaza',matched_market_id:SCS},
  {market:'Media Markt TV-Hifi-Electro GmbH 2334 - SCS Water Plaza',matched_market_id:SCS},
  {market:'Elekrofachhandelstage 4020 - RedZac'},{market:'Elekrofachhandelstage 4020 - RedZac'},
  {market:'Metro 2334'},{market:''},
 ];
 const opts=mf.buildMarketFilterOptions(items,id=>names[id]);
 assert.deepEqual(opts.map(o=>[o.label,o.count]),[
  ['Elekrofachhandelstage 4020 - RedZac',2],
  ['MediaMarkt Salzburg Alpenstraße',5],
  ['MediaMarkt SCS Water Plaza',2],
  ['Metro 2334',1],
 ]);
 // every Einsatz of a market matches its option
 const alp=opts.find(o=>o.label==='MediaMarkt Salzburg Alpenstraße');
 assert.equal(items.filter(i=>mf.marketFilterKey(i)===alp.key).length,5);
});

test('unlinked spellings are one option labelled with the most frequent spelling',()=>{
 const items=[
  {market:'Media Markt TV-Hifi-Electro GmbH 8051 - Nord'},
  {market:'Media Markt TV-Hifi-Electro GmbH 8051  - Nord'},{market:'Media Markt TV-Hifi-Electro GmbH 8051  - Nord'},
 ];
 const opts=mf.buildMarketFilterOptions(items,()=>null);
 assert.equal(opts.length,1);
 assert.deepEqual([opts[0].label,opts[0].count],['Media Markt TV-Hifi-Electro GmbH 8051 - Nord',3]);
});

test('while the market list loads, a linked market shows its location text',()=>{
 const opts=mf.buildMarketFilterOptions([{market:'Media Markt TV-Hifi-Electro GmbH 7111',matched_market_id:ALP}],()=>undefined);
 assert.equal(opts[0].label,'Media Markt TV-Hifi-Electro GmbH 7111');
 assert.equal(opts[0].key,'m:'+ALP);
});

test('an unlinked Einsatz named like a market counts for that market',()=>{
 const byName=mf.marketIdsByName([{id:SCS,name:'MediaMarkt SCS Water Plaza'},{id:ALP,name:'MediaMarkt Salzburg Alpenstraße'}]);
 const items=[{market:'MediaMarkt SCS Water Plaza'},{market:'Media Markt TV-Hifi-Electro GmbH 2334 - SCS Water Plaza',matched_market_id:SCS},{market:'mediamarkt salzburg alpenstrasse'}];
 assert.equal(mf.marketFilterKey(items[0],byName),'m:'+SCS);
 const opts=mf.buildMarketFilterOptions(items,id=>names[id],byName);
 assert.deepEqual(opts.map(o=>[o.label,o.count]),[['MediaMarkt Salzburg Alpenstraße',1],['MediaMarkt SCS Water Plaza',2]]);
});
