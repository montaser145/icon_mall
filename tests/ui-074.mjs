import { launch, open, serve, URL0 } from './lib.mjs';
import assert from 'node:assert/strict';
const server=await serve(),browser=await launch();
let failed=0;
async function check(name,run,w=375,lang='ar',path='#v-chat'){
 const p=await open(browser,{lang,path,w,h:w===320?568:667,extra:{demo:false}});
 p.setDefaultTimeout(7000);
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
try{
await Promise.all([
 check('dialect and explicit reset',async({ask,el})=>{
   await ask('قهوة لحد ٢٠ شيكل');
   assert.match(await ask('نفس الميزانية بس بيتزا'),/ضمن 20/);
   assert.match(await ask('شيل الميزانية'),/69/);
   assert.doesNotMatch(await el('.agent-memory').innerText(),/20/);
   await ask('انسَ طلبي');assert.equal(await el('.agent-memory').count(),0);
   assert.equal(await el('.me').count(),4);
 }),
 check('decimal and distinct choices',async({el,plan,click})=>{
   await plan('رتبلي زيارة هدية وكنافة');await el('.trip input').first().fill('٥٠٫٥');
   assert.equal(await el('.trip input').first().inputValue(),'50.5');
   await click('.trip .agent-run');
   const ids=await el('.trip-stop select').evaluateAll(es=>es.map(e=>e.value));
   assert.equal(new Set(ids.filter(Boolean)).size,2);
 },320),
 check('Arabic categories and party',async({el,plan,p,click})=>{
   await plan('رتبلي زيارة فيها عطر وكنافة وأطفال بميزانية ١٢٠ شيكل');
   assert.equal(await el('.agent-choices [aria-pressed=true]').count(),3);
   await p.keyboard.press('Escape');await plan('رتبلي زيارة غدا وقهوة لشخصين بميزانية ١٥٠ شيكل');
   await click('.trip .agent-run');assert.match(await el('.trip-summary').innerText(),/94/);
 }),
 check('edit preserves selections, completed stops and balances',async({el,plan,click,p,ask})=>{
   await plan();await click('.trip .agent-run');await el('.trip-stop select').first().selectOption({index:1});
   await click('.trip-buttons button:last-child');await click('.trip .agent-run');
   await el('.trip input').first().fill('200');await click('.trip .agent-run');
   assert.match(await el('.trip-summary').innerText(),/64/);
   assert.match(await el('.trip-stop[data-current=true]').innerText(),/قهوة/);
   await p.keyboard.press('Escape');await click('.bot .agent-run');
   await el('.trip-summary').waitFor();await p.keyboard.press('Escape');
   assert.match(await ask('كم ضايل من ميزانيتي؟'),/136/);
   await p.reload();await el('.visit-resume').first().waitFor();
 }),
 check('coupon intent shows action before claiming',async({el,ask})=>{
   await ask('بدي الكوبون');assert.match(await el('.bot').last().innerText(),/تصفّح العروض/);
   await ask('عروض بيتزا');await ask('بدي الكوبون');
   assert.equal(await el('.bot').last().locator('.agent-claim button').count(),1);
 }),
 check('directory results visible on small phone',async({el})=>{
   await el('#dq').waitFor();assert.ok((await el('.lines').first().boundingBox()).y<460)
 },320,'ar','#v-stores')
]);
await Promise.all([
 check('arrival advances, unfinished map return does not',async({el,plan,click,p})=>{
   await plan('رتبلي زيارة قهوة وهدية');await click('.trip .agent-run');await click('.visit-route');
   await p.getByRole('button',{name:'وصلت',exact:true}).click();
   await p.waitForURL(/v-chat$/);await click('.visit-resume');
   assert.match(await el('.trip-stop[data-current=true]').innerText(),/هدية/);
   await click('.trip-stop[data-current=true] .visit-route');await p.waitForURL(/v-(way|tour)/);
   await p.goBack();await click('.visit-resume');
   assert.match(await el('.trip-stop[data-current=true]').innerText(),/هدية/);
 }),
 check('completed quote survives expiry',async({p,el,plan,click})=>{
   await el('#cq').waitFor();// Expire the promotion independently of the shop's closing time.
   const end=await p.evaluate(()=>{
     const db=JSON.parse(localStorage['icon-ai.db']),offer=db.offers.find(o=>o.id==='o3');
     offer.end=new Date(offer.end).setHours(17,0,0,0);
     localStorage['icon-ai.db']=JSON.stringify(db);
     return offer.end;
   });
   await p.clock.install({time:new Date(end-30000)});await p.reload();
   await plan('رتبلي زيارة قهوة وهدية بميزانية ١٠٠ شيكل');await click('.trip .agent-run');
   await el('.trip-stop select').first().selectOption('o3');await click('.trip-buttons button:last-child');
   const before=await el('.trip-summary').innerText();await p.clock.fastForward(31000);
   assert.equal(await el('.trip-summary').innerText(),before);
   assert.match(await el('.trip-stop[data-current=true]').innerText(),/هدية/);
 }),
 check('comparison keeps original ranks across new searches',async({ask,el})=>{
   await ask('عروض اليوم');await ask('قارن الأول والثالث');await ask('قهوة');
   assert.match(await el('.compare-choices strong').last().innerText(),/^3/);
 }),
 check('visit budget in chat needs confirmation and preserves progress',async({plan,click,el,p,ask})=>{
   await plan();await click('.trip .agent-run');await click('.trip-buttons button:last-child');
   await p.keyboard.press('Escape');
   assert.match(await ask('عدّل ميزانية الزيارة إلى ٢٠٠٫٥ شيكل'),/200.5/);
   assert.match(await el('.visit-resume').innerText(),/102/);
   await el('.bot').last().locator('.agent-run').click();
   assert.equal(await el('.trip input').first().inputValue(),'200.5');
   await click('.trip .agent-run');
   assert.match(await el('.trip-summary').innerText(),/152.5/);
   assert.match(await el('.trip-stop[data-current=true]').innerText(),/قهوة/);
 }),
 check('English plan on short screen',async({plan,el,click,p,ask})=>{
   await plan('Plan my visit for lunch and coffee with a budget of 100 ILS');await click('.trip .agent-run');
   await p.keyboard.press('Escape');assert.match(await ask('How much is left?'),/66/);
   await el('.visit-resume').first().waitFor();
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 },320,'en')
]);
const phone=await browser.newPage({viewport:{width:320,height:568},isMobile:true,hasTouch:true});
try{
 const errors=[];
 phone.on('pageerror',e=>errors.push(e.message));
 phone.setDefaultTimeout(12000);
 await phone.route(/fonts\.(googleapis|gstatic)/,r=>r.abort());
 await phone.goto(URL0+'#v-chat');
 const target=s=>phone.locator(s).first();
 const tap=s=>target(s).tap();
 const send=async q=>{await target('#cq').fill(q);await target('#cq').press('Enter')};
 await send('رتبلي زيارة غدا وقهوة وهدية بميزانية ١٥٠ شيكل');
 await tap('.bot .agent-run');await tap('.trip .agent-run');await tap('.visit-route');
 await phone.waitForURL(/v-tour-/);
 await target('canvas[data-route],.tour-map').waitFor({timeout:25000});
 await tap('.route-step');await tap('.visit-arrive');
 await phone.waitForURL(/v-chat$/);
 assert.match(await target('.visit-resume').innerText(),/قهوة/);
 await send('خذني للمحطة الثانية');await phone.waitForURL(/v-tour-s05-route/);
 await target('canvas[data-route],.tour-map').waitFor({timeout:25000});
 await phone.getByRole('button',{name:'2D',exact:true}).tap();
 await target('.tour-map').waitFor();
 await target('.visit-legs').waitFor();
 assert.match(await target('.visit-legs [aria-current=step]').innerText(),/قهوة/);
 await phone.goBack();await target('.visit-resume').waitFor();await phone.reload();
 await target('.visit-resume').waitFor();
 await send('انسَ طلبي');await phone.getByText(/مسحت ذاكرة الطلب/).waitFor();
 assert.match(await target('.visit-resume').innerText(),/1\/3/);
 assert.deepEqual(errors,[]);
 console.log('ok touch 3D transfer, arrival, 2D, back, reload and scoped reset');
}finally{await phone.context().close()}
}finally{await browser.close();server.close()}
process.exitCode=failed?1:0;
