const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
const source=relative=>fs.readFileSync(path.resolve(__dirname,'..',relative),'utf8');
function load(relative){const filename=path.resolve(__dirname,'..',relative),mod=new Module(filename,module);mod.filename=filename;mod.paths=Module._nodeModulePaths(path.dirname(filename));mod._compile(ts.transpileModule(source(relative),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename);return mod.exports}

// The bottom bar of the promotor app must never disappear because of a leftover flag.
// This was fixed on 24.11.2025 (470ac75) and lost again in an unrelated commit (c621165).
const bar=load('lib/navigation/promotorBar.ts');
const stored=flags=>bar.readFullScreenFlags(key=>flags[key]??null);
const PAGES=['/promotors/dashboard','/promotors/einsatz','/promotors/statistiken','/promotors/profil','/promotors/datenschutz'];

test('a chat flag left on the phone does not hide the bar on any other page',()=>{
 const flags=stored({isInChatMode:'true'});
 assert.equal(flags.chat,true);
 for(const page of PAGES)assert.equal(bar.isFullScreenView(page,flags),false,page);
 assert.equal(bar.isFullScreenView(null,flags),false);
});

test('a paused or abandoned training does not hide the bar on any other page',()=>{
 for(const key of ['showVideoPlayer','showPDFReader','showQuiz']){
  const flags=stored({[key]:'true'});
  for(const page of [...PAGES,bar.CHAT_PATH])assert.equal(bar.isFullScreenView(page,flags),false,`${key} on ${page}`);
  assert.equal(bar.isFullScreenView(bar.TRAINING_PATH,flags),true,key);
 }
});

test('an open chat is still full screen, the chat list is not',()=>{
 assert.equal(bar.isFullScreenView(bar.CHAT_PATH,stored({isInChatMode:'true'})),true);
 assert.equal(bar.isFullScreenView(bar.CHAT_PATH,stored({isInChatMode:'false'})),false);
 assert.equal(bar.isFullScreenView(bar.CHAT_PATH,stored({})),false);
});

test('the shell hides its navigation only through the page-aware check',()=>{
 const shell=source('app/SiteLayout.tsx');
 assert.match(shell,/const isFullScreen = isFullScreenView\(pathname, fullScreenFlags\)/);
 assert.equal((shell.match(/\{!isFullScreen && \(/g)||[]).length,2,'Eddie button and bottom bar');
 assert.doesNotMatch(shell,/isInChatMode|showVideoPlayer|showPDFReader|showQuiz|setIsInChat/,'flags are read in lib/navigation/promotorBar.ts only');
});

test('leaving the chat page with a chat open resets the flag',()=>{
 assert.match(source('app/promotors/chat/page.tsx'),/useEffect\(\(\) => \(\) => \{\s*localStorage\.setItem\('isInChatMode', 'false'\);\s*window\.dispatchEvent\(new Event\("storage"\)\);\s*\}, \[\]\);/);
});
