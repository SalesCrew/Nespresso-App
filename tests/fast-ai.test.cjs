const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
function loader(stubs={}){const cache=new Map();function load(relative){let filename=path.resolve(__dirname,'..',relative);if(!path.extname(filename))filename+='.ts';if(cache.has(filename))return cache.get(filename).exports;const mod=new Module(filename,module);mod.filename=filename;mod.paths=Module._nodeModulePaths(path.dirname(filename));const original=mod.require.bind(mod);mod.require=name=>{if(name in stubs)return stubs[name];if(name.startsWith('@/'))return load(name.slice(2));if(name.startsWith('.'))return load(path.relative(path.resolve(__dirname,'..'),path.resolve(path.dirname(filename),name)));return original(name)};cache.set(filename,mod);mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,filename);return mod.exports}return load}

const ai=loader()('lib/ai/fastJson.ts');
const todo=loader()('lib/ai/whatsTodo.ts');
const reply=(status,body)=>({status,json:async()=>body});

test('fast model defaults to GPT-5.6 Luna with JSON output',async()=>{
 let sent;const fetchImpl=async(url,init)=>{sent={url,body:JSON.parse(init.body)};return reply(200,{choices:[{message:{content:'{"ok":1}'}}]})};
 const r=await ai.requestFastJson({system:'s',user:'u',fetchImpl,apiKey:'k',baseUrl:'http://x/v1'});
 assert.deepEqual(r,{ok:true,data:{ok:1},model:'gpt-5.6-luna'});
 assert.equal(sent.url,'http://x/v1/chat/completions');
 assert.equal(sent.body.model,'gpt-5.6-luna');
 assert.deepEqual(sent.body.response_format,{type:'json_object'});
});

test('reasoning_effort is dropped once if the model rejects it',async()=>{
 const bodies=[];const fetchImpl=async(url,init)=>{const b=JSON.parse(init.body);bodies.push(b);return 'reasoning_effort' in b?reply(400,{error:{message:'Unsupported parameter: reasoning_effort'}}):reply(200,{choices:[{message:{content:'{"a":2}'}}]})};
 const r=await ai.requestFastJson({system:'s',user:'u',fetchImpl,apiKey:'k'});
 assert.equal(r.ok,true);assert.equal(bodies.length,2);
});

test('no key, exhausted credit and broken JSON all fail softly',async()=>{
 assert.deepEqual(await ai.requestFastJson({system:'s',user:'u',apiKey:''}),{ok:false,reason:'no_api_key'});
 assert.deepEqual(await ai.requestFastJson({system:'s',user:'u',apiKey:'k',fetchImpl:async()=>reply(429,{error:{code:'credit_balance_exhausted'}})}),{ok:false,reason:'http_429_credit_balance_exhausted'});
 assert.deepEqual(await ai.requestFastJson({system:'s',user:'u',apiKey:'k',fetchImpl:async()=>reply(200,{choices:[{message:{content:'nope'}}]})}),{ok:false,reason:'bad_json'});
});

test('to-do text from the model is only used when every number is a real count',()=>{
 const facts=todo.buildTodoFacts({openMonth:12,openWeek:3,waitingAccepted:9,newDeclines:2,sickRequests:1,emergencyRequests:0,missingContracts:4,newApplications:5},new Date('2026-12-11T09:00:00Z'));
 assert.equal(todo.validateTodoText('Hallo! Kurz:\n\n• 9 Zusagen warten.\n\n• 3 Einsätze diese Woche offen.',facts)?.startsWith('Hallo!'),true);
 assert.equal(todo.validateTodoText('Hallo! Es gibt 17 offene Einsätze diese Woche, bitte prüfen.',facts),null);
 assert.equal(todo.validateTodoText(42,facts),null);
 const fallback=todo.deterministicTodoText(facts,['A','B']);
 assert.match(fallback,/9 angenommene Einsatz-Anfrage/);assert.match(fallback,/2 neue Absage/);assert.match(fallback,/A, B haben noch keinen/);
 assert.ok(!JSON.stringify(facts).includes('A, B'));
});
