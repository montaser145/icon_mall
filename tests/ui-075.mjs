import { launch, open, serve, nav, URL0 } from './lib.mjs';
import assert from 'node:assert/strict';
const server=await serve(),browser=await launch();
let failed=0;
async function check(name,run,w=375,lang='ar',path='#v-chat'){
 const p=await open(browser,{lang,path,w,h:w===320?568:667,extra:{demo:false}});
 p.setDefaultTimeout(10000);
 const el=s=>p.locator(s),click=s=>el(s).first().click();
 async function ask(text){
   const i=await el('.bot').count();
   await el('#cq').fill(text);await el('#cq').press('Enter');
   const reply=el('.bot').nth(i);await reply.waitFor();return reply.innerText();
 }
 async function plan(q='رتبلي زيارة غدا وقهوة وهدية بميزانية ١٥٠ شيكل'){
   await ask(q);await el('.bot').last().locator('.agent-run').click();
   await el('.trip input').first().waitFor();
 }
 try{await run({p,el,click,ask,plan});assert.deepEqual(p.errs,[]);console.log('ok',name)}
 catch(e){failed++;console.error('FAIL',name,e.message.slice(0,210))}
 finally{await p.context().close()}
}
async function start(x,q){
 await x.plan(q);await x.click('.trip .agent-run');await x.el('.trip-summary').waitFor();
}
async function close(p){await p.keyboard.press('Escape');await p.locator('.trip').waitFor({state:'hidden'})}
try{
await Promise.all([
 check('invalid stop never routes to a different destination',async x=>{
   await start(x);await close(x.p);
   assert.match(await x.ask('خذني للمحطة الرابعة'),/المحطات المتاحة/);
   assert.match(await x.ask('take me to stop 9'),/المحطات المتاحة/);
   assert.match(x.p.url(),/v-chat$/);
 }),
 check('old chat cannot launch a replacement plan',async x=>{
   await start(x,'رتبلي زيارة قهوة وهدية بميزانية ٨٠ شيكل');await close(x.p);
   await x.ask('كم ضايل؟');const old=x.el('.bot').last(),index=await x.el('.bot').count()-1;
   assert.equal(await old.locator('.agent-run').count(),1);
   await start(x,'رتبلي زيارة عطر بميزانية ٢٠٠ شيكل');await close(x.p);
   assert.equal(await x.el('.bot').nth(index).locator('.agent-run').count(),0);
 }),
 check('pizza stays specific, exclusion stays excluded',async({plan,click,el,p})=>{
   await plan('رتبلي زيارة بيتزا وقهوة بميزانية ١٠٠ شيكل');await click('.trip .agent-run');
   assert.match(await el('.trip-stop select').first().locator('option:checked').innerText(),/بيتزا/);
   await close(p);await plan('رتبلي زيارة هدية بدون قهوة');
   assert.equal(await el('.agent-choices [aria-pressed=true]').count(),1);
 },320),
 check('explicit budget carry only, scoped to current request',async({ask,plan,el,p})=>{
   await ask('قهوة لحد ٢٠ شيكل');await plan('رتبلي زيارة قهوة بنفس الميزانية');
   assert.equal(await el('.trip input').first().inputValue(),'20');
   await close(p);await plan('رتبلي زيارة قهوة');assert.equal(await el('.trip input').first().inputValue(),'');
 }),
 check('coffee uses group total and checks budget',async({ask})=>{
   assert.match(await ask('قهوة لشخصين بميزانية ٥٠ شيكل'),/32/);
   assert.match(await ask('قهوة لشخصين بميزانية ٣٠ شيكل'),/الأرخص.*32/);
 })
]);
await Promise.all([
 check('offer expiration invalidates directions before arrival',async x=>{
   const {p,el,click}=x;await el('#cq').waitFor();
   // Expire the promotion independently of the shop's closing time.
   const end=await p.evaluate(()=>{
     const db=JSON.parse(localStorage['icon-ai.db']),offer=db.offers.find(o=>o.id==='o3');
     offer.end=new Date(offer.end).setHours(17,0,0,0);
     localStorage['icon-ai.db']=JSON.stringify(db);
     return offer.end;
   });
   await p.clock.install({time:new Date(end-30000)});await p.reload();
   await start(x,'رتبلي زيارة قهوة وهدية');await el('.trip-stop select').first().selectOption('o3');await click('.visit-route');
   await el('.visit-legs').waitFor();await p.clock.fastForward(31000);
   await el('.visit-interrupted').waitFor();
   assert.equal(await p.getByRole('button',{name:'وصلت',exact:true}).count(),0);
   await click('.visit-review');await el('.trip-summary').waitFor();
   await el('.trip-stop select').first().selectOption({index:1});
   await click('.visit-route');await el('.visit-pass').waitFor();
   await p.getByRole('button',{name:'وصلت',exact:true}).click();
   await el('.visit-resume').waitFor();assert.match(await el('.visit-resume').innerText(),/1\/2/);
 }),
 check('history after arrival offers next instead of arrival again',async x=>{
   await start(x,'رتبلي زيارة قهوة وهدية');await x.click('.visit-route');
   const arrival=x.p.getByRole('button',{name:'وصلت',exact:true});
   await arrival.click();await x.p.waitForURL(/v-chat$/);await x.p.goBack();await x.el('.visit-legs').waitFor();
   assert.equal(await arrival.count(),0);assert.match(await x.el('.visit-continue').innerText(),/هدية/);
 }),
 check('edit from chat needs review and supports undo',async x=>{
   await start(x);await close(x.p);await x.ask('احذف المحطة الثانية');
   await x.click('.visit-change');assert.match(await x.el('.visit-diff').innerText(),/48/);
   await x.click('.trip .agent-run');assert.equal(await x.el('.trip-stop').count(),2);
   await x.click('.visit-undo');assert.equal(await x.el('.trip-stop').count(),3);
   await close(x.p);await x.ask('بدّل القهوة بعطر');await x.click('.visit-change');
   await x.click('.trip .agent-run');assert.match(await x.el('.trip-stop').nth(1).innerText(),/عطر/);
 },360),
 check('visited does not mean paid',async x=>{
   await start(x);await x.click('.trip-buttons button:last-child');await close(x.p);
   assert.match(await x.ask('كم صرفت لحد الآن؟'),/المؤكد.*0/);
   await x.click('.visit-resume');await x.click('.visit-paid');await close(x.p);
   assert.match(await x.ask('كم صرفت لحد الآن؟'),/المؤكد.*18/);
 }),
 check('home resumes in one tap and floor grouping is optional',async x=>{
   await start(x);await close(x.p);await nav(x.p,'v-home');await x.click('.visit-resume');
   await x.el('.trip-summary').waitFor();await x.click('.visit-sort');
   assert.match(await x.el('.visit-diff').innerText(),/قهوة/);await x.click('.trip .agent-run');
   assert.match(await x.el('.trip-stop').first().innerText(),/قهوة/);
   assert.ok(await x.p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 },320)
]);
await check('reuse group only when requested and clear per chat',async({p,ask,plan,el})=>{
  await ask('قهوة لشخصين بميزانية ٥٠ شيكل');
  await el('.agent-memory').click();await el('.memory-scopes summary').click();
  assert.match(await el('.memory-scopes').innerText(),/50/);await p.keyboard.press('Escape');
  await plan('رتبلي زيارة قهوة بنفس العدد ونفس الميزانية');
  assert.equal(await el('.trip-fields select').inputValue(),'2');
  assert.equal(await el('.trip input').inputValue(),'50');
  await close(p);await ask('انسَ طلبي');
  await el('.bot .agent-run').click();await el('.trip input').waitFor();
  assert.equal(await el('.trip input').inputValue(),'');assert.equal(await el('.trip-fields select').inputValue(),'1');
});
await check('English edits, confirmation and budget fit',async x=>{
  await start(x,'Plan my visit for lunch coffee and gift with a budget of 40 ILS');
  await x.click('.visit-trim');assert.match(await x.el('.visit-diff').innerText(),/34/);
  await close(x.p);await x.ask('replace coffee with perfume');await x.click('.visit-change');
  assert.match(await x.el('.visit-diff').innerText(),/Perfume/);
  await x.click('.trip .agent-run');assert.match(await x.el('.trip-stop').nth(1).innerText(),/Perfume/);
},390,'en');
await check('3D route stops guiding when its offer expires',async x=>{
  const {p,el,click}=x;
  await el('#cq').waitFor();
  const end=await p.evaluate(()=>JSON.parse(localStorage['icon-ai.db']).offers.find(o=>o.id==='o1').end);
  await p.clock.install({time:new Date(end-60000)});await p.reload();
  await start(x,'رتبلي زيارة بيتزا وقهوة');await click('.visit-route');
  await p.waitForURL(/v-tour/);await el('.route-step').waitFor({timeout:25000});
  await click('.route-step');await el('.visit-arrive').waitFor();
  await p.clock.fastForward(61000);
  await el('.visit-interrupted').waitFor();assert.equal(await el('.visit-arrive').count(),0);
  assert.equal(await el('.trail-stop').count(),0);
  await click('.visit-review');await el('.trip-summary').waitFor();
  assert.match(await el('.trip-summary').innerText(),/0\/2/);
},375);
for(const w of [320,390]){
 const p=await browser.newPage({viewport:{width:w,height:w===320?568:844},isMobile:true,hasTouch:true});
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 try{
  await p.route(/fonts\.(googleapis|gstatic)/,r=>r.abort());
  await p.goto(URL0+'#v-chat');
  const el=s=>p.locator(s).first(),tap=s=>el(s).tap();
  await el('#cq').fill('رتبلي زيارة قهوة وهدية');await el('#cq').press('Enter');
  await tap('.bot .agent-run');await tap('.trip .agent-run');await tap('.visit-route');
  await el('.visit-pass').waitFor();await p.waitForFunction(()=>!document.documentElement.dataset.nav);
  const box=await el('.visit-arrive').boundingBox();
  assert.ok(box.y+box.height<=p.viewportSize().height,'arrival must be visible at '+w);
  await tap('.visit-skip');await el('.visit-diff').waitFor();
  assert.equal(await p.locator('.agent-choices [aria-pressed=true]').count(),1);
  await tap('.trip .agent-run');assert.equal(await p.locator('.trip-stop').count(),1);
  await tap('.visit-undo');assert.equal(await p.locator('.trip-stop').count(),2);
  await tap('.visit-route');await tap('.visit-review');
  assert.match(await el('.trip-summary').innerText(),/0\/2/);
  assert.deepEqual(errors,[]);console.log('ok tap, skip, undo, restart and open above map',w);
 }finally{await p.close()}
}
}finally{await browser.close();server.close()}
process.exitCode=failed?1:0;
