import assert from 'node:assert/strict';
import {launch,serve,URL0,nav} from './lib.mjs';
const server=await serve(),browser=await launch();
let failures=0;
try {
 for(const width of [320,390]){
  const c=await browser.newContext({viewport:{width,height:width===320?568:844},hasTouch:true,isMobile:true});
  await c.route(/fonts\./,r=>r.abort());
  const errors=[];
  const page=async path=>{
    const p=await c.newPage();p.setDefaultTimeout(8000);
    p.on('pageerror',e=>errors.push(e.message));
    await p.clock.setFixedTime(await p.evaluate(()=>new Date(2026,11,29,16).getTime()));
    await p.goto(URL0+'#'+path);await p.locator('main').waitFor();return p;
  };
  const p=await page('v-chat');
  async function check(name,fn){
    try{await fn();console.log('ok',width,name)}
    catch(e){console.error('FAIL',width,name,e.message.slice(0,170));failures++}
  }
  const ask=async q=>{
    const i=await p.locator('.bot').count();
    await p.locator('#cq').fill(q);await p.locator('#cq').press('Enter');
    const reply=p.locator('.bot').nth(i);await reply.waitFor();return reply.innerText();
  };
  const stats=()=>p.evaluate(()=>JSON.parse(localStorage['icon-ai.db']).stats.filter(x=>x.ref==='s22'&&['ai','selected','eligible','planned'].includes(x.type)).reduce((a,x)=>({...a,[x.type]:(a[x.type]||0)+x.n}),{}));
  await ask('رتبلي زيارة بيتزا وقهوة بميزانية ١٠٠ شيكل');
  const before=await stats();
  await p.locator('.bot .agent-run').last().tap();await p.locator('.trip .agent-run').tap();
  await p.locator('.trip-summary').waitFor();
  await check('confirmed stops counted once',async()=>{
    const after=await stats();
    for(const key of ['selected','eligible','ai','planned'])assert.equal(after[key],(before[key]||0)+1,key);
  });
  await p.locator('.trip-buttons button[aria-pressed]').first().tap();
  await p.locator('.visit-paid').tap();await p.keyboard.press('Escape');
  await check('same visitor resumes progress and spend across tabs',async()=>{
    const other=await page('v-home');
    await other.locator('.visit-resume').tap();
    assert.match(await other.locator('.trip-summary').innerText(),/1\/2/);
    assert.match(await other.locator('.trip-summary').innerText(),/₪69/);
    assert.equal((await stats()).planned,1);
    await other.close();
  });
  await check('merchant sees exactly one plan in the report',async()=>{
    const merchant=await c.newPage();
    merchant.setDefaultTimeout(9000);
    await merchant.clock.setFixedTime(await merchant.evaluate(()=>new Date(2026,11,29,16).getTime()));
    await merchant.addInitScript(()=>sessionStorage.setItem('icon-ai.session',JSON.stringify({userId:'u-s22',mallId:'m1',lang:'ar'})));
    await merchant.goto(URL0+'#shop-reports');
    await merchant.locator('.demand summary').tap();
    const stat=merchant.locator('.demand .stat').filter({hasText:'خطط زيارة تضمنت محلك'});
    assert.equal(await stat.locator('b.n').innerText(),'1');
    assert.equal(await merchant.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await merchant.close();
  });
  await check('Arabic filters',async()=>{
    assert.doesNotMatch(await ask('بدي أكل بدون بيتزا'),/بيتزا كبيرة/);
    await ask('بدي بيتزا لشخصين بميزانية ١٠٠ شيكل');
    assert.match(await ask('بدي قهوة بنفس الميزانية ونفس العدد'),/32/);
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  });
  await check('floor constraints and directory fallback',async()=>{
    await ask('رتبلي زيارة قهوة بالطابق الثاني');
    await p.locator('.bot .agent-run').last().tap();
    await p.locator('.trip .agent-run').tap();
    await p.locator('.trip-summary').waitFor();
    assert.equal(await p.locator('.trip .visit-route').count(),0);
    await p.locator('.trip-stop').getByRole('button',{name:'تصفّح الدليل'}).tap();
    await p.waitForURL(/v-stores/);
  });
  await check('closing time invalidates an active plan without reload',async()=>{
    const next=await browser.newPage({viewport:{width,height:width===320?568:844},hasTouch:true,isMobile:true});
    await next.route(/fonts\./,r=>r.abort());
    next.on('pageerror',e=>errors.push(e.message));
    next.setDefaultTimeout(10000);
    const at=await next.evaluate(()=>new Date(2026,11,29,21,59,30).getTime());
    await next.clock.install({time:at});
    await next.goto(URL0+'#v-chat');
    await next.locator('#cq').fill('رتبلي زيارة قهوة');
    await next.locator('#cq').press('Enter');
    await next.locator('.bot .agent-run').last().tap();
    await next.locator('.trip .agent-run').tap();
    await next.locator('.visit-route').waitFor();
    await next.clock.fastForward(31000);
    await next.locator('.visit-route').waitFor({state:'hidden'});
    assert.match(await next.locator('.trip-summary').innerText(),/جزئي/);
    await next.close();
  });
  await nav(p,'v-home');assert.deepEqual(errors,[]);await c.close();
 }
}finally{await browser.close();server.close()}
if(failures)process.exitCode=1;
