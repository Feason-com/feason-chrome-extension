// Explicit isolated QA only. Requires preinstalled Playwright and Chrome for Testing.
// All web requests are intercepted or fail against a dead proxy; never uses a real account.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const profile=await mkdtemp(join(tmpdir(),'feason-notebook-qa-'));
const extension=resolve('extension');
const screenshots = process.env.WRITE_SCREENSHOTS === '1';
const context=await chromium.launchPersistentContext(profile,{channel:process.env.BROWSER_CHANNEL || 'chromium',headless:true,viewport:{width:1280,height:800},args:['--disable-extensions-except='+extension,'--load-extension='+extension,'--proxy-server=127.0.0.1:9','--disable-background-networking','--no-first-run','--disable-sync']});
try {
const id='omkblpgeonilpgkdgieiingkigkhhfhn';
let sw=context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:8000});
console.log('worker',sw.url());
const stamp=new Date().toISOString(), cardId='11111111-1111-4111-8111-111111111111';
const lecture={id:'22222222-2222-4222-8222-222222222222',videoId:'abcdefghijk',videoTitle:'Hope and patience', t:42,text:'Patience grows through practice.',updatedAt:stamp};
const items=[{id:'33333333-3333-4333-8333-333333333333',kind:'page',title:'Hope and ordinary life',url:'https://example.com/hope',quote:'Hope is a practice.',note:'Read with patience.',createdAt:stamp,tags:['reflection']}];
const scripture=[{id:'44444444-4444-4444-8444-444444444444',book:43,chapter:15,verse:5,note:'Abide in the vine.',updated_at:stamp,created_at:stamp,tags:[]}];
const due=[{id:cardId,ref_label:'John 15:5',text:'I am the vine. You are the branches.',translation:'WEB',created_at:stamp,interval:1,ease_factor:2.5,repetitions:0}];
let gradeDenied=true, writes=[];
const wav=Buffer.alloc(44+16000); wav.write('RIFF'); wav.writeUInt32LE(wav.length-8,4); wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
await context.route('**/*',async route=>{
 const req=route.request(),url=new URL(req.url()), path=url.pathname;
 if(url.protocol==='chrome-extension:') return route.continue();
 if(url.origin!=='https://www.feason.com' || !path.startsWith('/api/')) return route.abort();
 if(req.method()==='POST') writes.push({path,body:req.postDataJSON(),authorization:req.headers().authorization,origin:req.headers().origin});
 const json=async (data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
 if(path==='/api/extension/account') return json({id:req.headers().authorization==='Bearer second-synthetic-token'?'second-synthetic-account':'synthetic-account'});
 if(path==='/api/razon/chat') {
   if(req.headers()['x-feasy-permission']!=='synthetic-version') return json({code:'FEASY_PROVIDER_PERMISSION_REQUIRED',version:'synthetic-version',disclosure:'Synthetic consent request'},403);
   return route.fulfill({status:200,contentType:'text/event-stream',body:'data: {"type":"text","delta":"Synthetic answer."}\n\ndata: {"type":"done"}\n\n'});
 }
 if(path==='/api/reading-inbox') return json({items,nextCursor:null});
 if(path==='/api/scripture/notes/append') return json({ok:true});
 if(path==='/api/scripture/notes') return json(scripture);
 if(path==='/api/lecture-notes') return json(url.searchParams.has('video')?{notes:[lecture]}:{lectures:[{videoId:lecture.videoId,videoTitle:lecture.videoTitle,latest:lecture.text,count:1,updatedAt:lecture.updatedAt}]});
 if(path==='/api/memorize') return json(due);
 if(path==='/api/memorize/'+cardId) return json({ok:!gradeDenied,error:'Forbidden'},gradeDenied?403:200);
 if(path==='/api/daily-verse') return json({ref:'John 15:5',text:'I am the vine. You are the branches.'});
 if(path==='/api/extension/passage') {
   const one=url.searchParams.get('reference').includes(':');
   const verse={verse:5,text:'I am the vine. You are the branches.'};
   return json({reference:'John 15'+(one?':5':''),anchor:{book:43,chapter:15,verse:one?5:1},verses:one?[verse]:[{verse:1,text:'I am the true vine, and my Father is the farmer.'},verse],href:'/scripture/john/15#verse-5'});
 }
 if(path==='/api/extension/audio') return route.fulfill({status:200,contentType:'audio/wav',body:wav});
 return json({});
});
const page=await context.newPage();
const capture = async (name) => { if(screenshots) await page.screenshot({path:'store-assets/'+name,type:'jpeg',quality:91}); }; page.on('pageerror',e=>console.log('PAGE ERROR',e.message));
await page.goto('chrome-extension://'+id+'/app.html?surface=tab');
await page.evaluate(()=>chrome.storage.local.set({feasonAuthToken:'synthetic-token'}));
await page.getByText('Hope and ordinary life',{exact:false}).first().waitFor({timeout:15000});
console.log('notebook rendered');
await capture('today-1280x800.jpg');
await page.getByRole('button',{name:'Export notes'}).click();
await page.getByText('Export study sheet').waitFor();
if((await page.locator('.export-preview').textContent()).includes('Read with patience.')) throw Error('Private export default leak');
await page.getByText('Include my private note text').click();
if(!(await page.locator('.export-preview').textContent()).includes('Read with patience.')) throw Error('Missing explicit private export');
await page.getByText('Include my private note text').click();
await capture('page-tools-1280x800.jpg');
console.log('export privacy and preview passed');
await page.getByRole('button',{name:'← Notebook'}).click();
await page.getByRole('button',{name:'Ponder'}).click();
await page.getByRole('button',{name:'Reveal'}).click();
await capture('practice-1280x800.jpg');
await page.getByRole('button',{name:/^Again/}).click();
await page.getByText(/queue is unchanged|Forbidden|could not record/i).first().waitFor();
if(!(await page.getByRole('button',{name:/^Good/}).isVisible())) throw Error('Grade disappeared on denial');
gradeDenied=false;
await page.getByRole('button',{name:/^Good/}).click();
await page.getByText('Your words',{exact:false}).first().waitFor({timeout:1000}).catch(()=>{});
console.log('denied and accepted grade; writes',writes);
await page.getByRole('button',{name:'Notebook'}).click();
const seek=page.getByRole('searchbox',{name:'Seek'});
await seek.fill('John 15:5'); await seek.press('Enter');
await page.getByRole('button',{name:'Download text + narration'}).waitFor();
await capture('scripture-1280x800.jpg');
await page.getByRole('button',{name:'Note on this verse'}).click();
await page.locator('textarea').fill('A synthetic Scripture note.');
await page.getByRole('button',{name:'Save ↵'}).click();
await page.getByRole('button',{name:'Export notes'}).waitFor();
if(!writes.some(w=>w.path==='/api/scripture/notes/append' && w.body.content==='A synthetic Scripture note.' && w.authorization==='Bearer synthetic-token')) throw Error('Scripture append did not use expected route/auth');
console.log('Scripture append passed');
await page.getByRole('button',{name:'Notebook'}).click();
await page.getByRole('button',{name:/Hope and ordinary life|Read with patience/}).first().click();
await page.getByRole('button',{name:'Place →'}).click();
await page.getByRole('button',{name:'Keep point for my mapping'}).click();
await page.getByRole('button',{name:'Copy title'}).waitFor();
const localQueue=await page.evaluate(()=>chrome.storage.local.get('feasonMappingQueue'));
if(localQueue.feasonMappingQueue) throw Error('Mapping stored persistently');
await page.getByRole('button',{name:'Placed / remove'}).click();
await page.getByRole('button',{name:'Copy title'}).waitFor({state:'detached'});
console.log('Mapping handoff passed');
await page.getByRole('button',{name:'Rooms'}).click();
await page.getByRole('textbox',{name:'Room name'}).fill('Hope · sample room');
await page.getByRole('textbox',{name:'Fill this room with'}).fill('hope');
await page.getByRole('button',{name:'New room'}).click();
await page.getByRole('button',{name:'Hope · sample room'}).waitFor();
await capture('rooms-1280x800.jpg');
await page.getByRole('button',{name:'Notebook'}).click();
await page.getByRole('searchbox',{name:'Seek'}).fill('John 15:5'); await page.getByRole('searchbox',{name:'Seek'}).press('Enter');
await page.getByRole('button',{name:'Download text + narration'}).waitFor();
await page.getByRole('button',{name:'Download text + narration'}).click();
await page.getByText('Kept offline ✓').waitFor();
await page.getByRole('button',{name:'Saved offline chapters'}).click();
await page.getByRole('button',{name:'Listen offline'}).waitFor();
await page.getByRole('button',{name:'Read offline'}).click();
await page.getByText('I am the true vine, and my Father is the farmer.',{exact:false}).waitFor();
await page.getByRole('button',{name:'Listen offline'}).click();
await page.locator('audio').waitFor();
await page.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);
console.log('offline audio metadata', await page.locator('audio').evaluate(a=>a.duration));

await page.getByRole('button',{name:'Notebook'}).click();
const seekAgain=page.getByRole('searchbox',{name:'Seek'});
await seekAgain.fill('John 15:5');await seekAgain.press('Enter');
await page.getByRole('button',{name:'Ask',exact:true}).waitFor();
if(writes.some(w=>w.path==='/api/razon/chat')) throw Error('Feasy sent before explicit Ask');
await page.getByRole('textbox',{name:'Your question for Feasy'}).fill('Synthetic question');
await page.getByRole('button',{name:'Ask',exact:true}).click();
await page.getByRole('button',{name:'Agree and ask'}).waitFor();
await page.getByRole('button',{name:'Agree and ask'}).click();
await page.getByText('Synthetic answer.',{exact:true}).waitFor();
const consent=await page.evaluate(()=>chrome.storage.local.get('feasyPermission'));
if(consent.feasyPermission?.owner!=='synthetic-account') throw Error('Consent not account-bound');
console.log('Explicit consent and synthetic answer passed');
// Open a second actual extension surface and hold its second A credential
// digest, then change account while startup A is suspended.
const racing = await context.newPage();
await racing.addInitScript(() => {
  const original = crypto.subtle.digest.bind(crypto.subtle);
  let aDigests=0;
  crypto.subtle.digest=async (algorithm, bytes) => {
    if(new TextDecoder().decode(bytes)==='synthetic-token' && ++aDigests===2) {
      window.__heldAStartup=true;
      await new Promise(resolve=>window.__releaseAStartup=resolve);
    }
    return original(algorithm,bytes);
  };
});
await racing.goto('chrome-extension://'+id+'/app.html?surface=tab');
await racing.waitForFunction(()=>window.__heldAStartup===true);
const oldBinding = await page.evaluate(async()=> (await chrome.runtime.sendMessage({type:'feason:account'})).data);
await page.evaluate(async oldBinding=>{
 await chrome.storage.local.set({feasonAuthToken:'second-synthetic-token'});
 const commands=[
 {type:'feason:note-save',draft:{home:'scripture',text:'stale private note',context:{reference:'John 15:5'}}},
 {type:'feason:journal-save',entry:{encrypted_title:'YQ==.Yg==',encrypted_body:'Yw==.ZA==',salt:'ZQ=='}},
 {type:'feason:ask',question:'stale private question'},
 {type:'feason:feasy-agree',version:'synthetic-version'},
 ];
 for(const command of commands){const response=await chrome.runtime.sendMessage({...command,binding:oldBinding}); if(response.ok!==false||response.code!=='ACCOUNT_CHANGED') throw Error('Stale command accepted: '+command.type);}
},oldBinding);
console.log('Actual stale envelope rejected across token switch');
await racing.getByRole('button',{name:'Rooms'}).waitFor();
await racing.getByRole('button',{name:'Rooms'}).click();
await racing.getByRole('textbox',{name:'Room name'}).waitFor();
await racing.getByRole('textbox',{name:'Room name'}).fill('B-only test room');
await racing.getByRole('button',{name:'New room'}).click();
await racing.getByRole('button',{name:'B-only test room'}).waitFor();
await racing.evaluate(()=>window.__releaseAStartup());
await racing.waitForTimeout(150);
if(await racing.getByRole('button',{name:'Hope · sample room'}).count()) throw Error('A private room resurrected after B startup');
await racing.getByRole('button',{name:'B-only test room'}).waitFor();
console.log('Delayed account-A digest cannot overwrite B rooms in actual Chrome');
await racing.getByRole('button',{name:'Remove',exact:true}).click();
await racing.getByRole('button',{name:'B-only test room'}).waitFor({state:'detached'});
await racing.close();
await page.getByRole('button',{name:'Export notes'}).waitFor();
const after=await page.evaluate(async()=>({local:await chrome.storage.local.get(['feasonRooms','feasonDraftOwner','feasyPermission','feasonPonder']),session:await chrome.storage.session.get(['feasonMappingQueue','feasonChatState'])}));
if(after.local.feasonDraftOwner!=='second-synthetic-account' || (after.local.feasonRooms && (after.local.feasonRooms.owner !== 'second-synthetic-account' || after.local.feasonRooms.value.length !== 0)) || after.local.feasyPermission || after.local.feasonPonder || after.session.feasonMappingQueue || after.session.feasonChatState) throw Error('Private account state survived a switch');
await page.getByRole('button',{name:'Settings'}).click();
await page.getByRole('button',{name:'Sign out'}).click();
await page.getByRole('button',{name:'Sign in to Feason'}).waitFor();
await page.getByRole('button',{name:'Saved offline chapters'}).click();
await context.setOffline(true);
await page.getByRole('button',{name:'Read offline'}).click();
await page.getByText('I am the true vine, and my Father is the farmer.',{exact:false}).waitFor();
await page.getByRole('button',{name:'Listen offline'}).click();
await page.locator('audio').waitFor();
await page.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);
await page.locator('audio').evaluate(audio=>audio.play());
await page.waitForFunction(()=>document.querySelector('audio')?.currentTime>0.05);
console.log('Cached audio played offline');
for (const write of writes) {
  if(write.origin!=='chrome-extension://'+id || write.authorization!=='Bearer synthetic-token') throw Error('Unexpected authenticated write origin or identity');
}
console.log('PASS',writes.map(({path,origin})=>({path,origin})));
} finally { await context.close(); await rm(profile,{recursive:true,force:true}); }
