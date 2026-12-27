const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
function loader(stubs={}){const cache=new Map();function load(relative){let filename=path.resolve(__dirname,'..',relative);if(!path.extname(filename))filename+='.ts';if(cache.has(filename))return cache.get(filename).exports;const mod=new Module(filename,module);mod.filename=filename;mod.paths=Module._nodeModulePaths(path.dirname(filename));const original=mod.require.bind(mod);mod.require=name=>{if(name in stubs)return stubs[name];if(name.startsWith('@/'))return load(name.slice(2));if(name.startsWith('.'))return load(path.relative(path.resolve(__dirname,'..'),path.resolve(path.dirname(filename),name)));return original(name)};cache.set(filename,mod);mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,filename);return mod.exports}return load}

const sv=loader()('lib/identity/socialSecurityNumber.ts');
const BIRTH='15.03.1990', SUFFIX='150390';

// The onboarding field shows getSocialSecuritySerial(stored) and stores composeSocialSecurityNumber(typed).
function field(birthDate=BIRTH){let stored='';return{type(text){stored=sv.composeSocialSecurityNumber(text,birthDate);return sv.getSocialSecuritySerial(stored,birthDate)},get stored(){return stored}}}

test('typing the serial digit by digit shows exactly what was typed',()=>{
 const f=field();
 assert.equal(f.type('1'),'1');
 assert.equal(f.type('12'),'12');
 assert.equal(f.type('123'),'123');
 assert.equal(f.type('1234'),'1234');
 assert.equal(f.stored,'1234'+SUFFIX);
 assert.equal(sv.isValidSocialSecurityNumber(f.stored,BIRTH),true);
});

test('backspace removes one typed digit and clearing leaves the field empty',()=>{
 const f=field();
 f.type('1234');
 assert.equal(f.type('123'),'123');
 assert.equal(f.type('1'),'1');
 assert.equal(f.type(''),'');
 assert.equal(sv.isValidSocialSecurityNumber(f.stored,BIRTH),false);
});

test('serials that look like birth date digits stay as typed',()=>{
 const f=field();
 for(const s of['15','150','390','1503','0390'])assert.equal(f.type(s),s);
});

test('changing the birth date keeps a half-typed serial',()=>{
 const stored=sv.composeSocialSecurityNumber('12',BIRTH);
 const moved=sv.composeSocialSecurityNumber(sv.getSocialSecuritySerial(stored,BIRTH),'01.02.1985');
 assert.equal(moved,'12010285');
 assert.equal(sv.getSocialSecuritySerial(moved,'01.02.1985'),'12');
});

test('complete and older stored formats still give the 4-digit serial',()=>{
 assert.equal(sv.getSocialSecuritySerial('1234'+SUFFIX,BIRTH),'1234');
 assert.equal(sv.getSocialSecuritySerial(SUFFIX+'1234',BIRTH),'1234');
 assert.equal(sv.getSocialSecuritySerial('1234',BIRTH),'1234');
 assert.equal(sv.getSocialSecuritySerial('1234 15 03 90',BIRTH),'1234');
 assert.equal(sv.getSocialSecuritySerial('1234'+SUFFIX,''),'1234');
 assert.equal(sv.getSocialSecuritySerial('12',null),'12');
});
