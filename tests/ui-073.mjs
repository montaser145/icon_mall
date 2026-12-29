import { launch, open, serve } from './lib.mjs';
import assert from 'node:assert/strict';
const server=await serve(), browser=await launch();
let failed=0;
async function check(label,run,user=null,path='v-chat',w=375){
  const p=await open(browser,{user,path:'#'+path,w,h:w===320?568:667,extra:{demo:false}});
  p.setDefaultTimeout(3800);
  const el=s=>p.locator(s);
  const ask=async text=>{
    const i=await el('.bot').count();
    await el('#cq').fill(text);
    await el('#cq').press('Enter');
    await el('.bot').nth(i).waitFor();
  };
  try{
    await el(user?'#rc':'#cq').waitFor();
    await run({el,p,ask});
    assert.deepEqual(p.errs,[]);
    console.log('ok',label);
  }catch(e){failed++;console.error(label,e.message.slice(0,320));}
  finally{await p.context().close();}
}
const fits=async loc=>assert.deepEqual(await loc.evaluateAll(es=>es.filter(e=>{
  const r=e.getBoundingClientRect();return r.width>0&&(r.left<-.5||r.right>innerWidth+.5);
}).map(e=>e.textContent)),[]);
try{
  await Promise.all([
    check('plan total, alternative, visited and return from map',async({el,p,ask})=>{
      await ask('عندي 150 شيكل بدي أتغدى وأشرب قهوة وأشتري هدية، رتبلي زيارتي');
      await el('.bot .agent-run').click();
      assert.equal(await el('.trip input').inputValue(),'150');
      await el('.trip .agent-run').click();
      assert.equal(await el('.trip-stop').count(),3);
      const first=el('.trip-stop').first();
      const before=await el('.trip-summary').innerText();
      assert.match(before,/48/);
      await first.locator('select').selectOption({index:1});
      assert.notEqual(await el('.trip-summary').innerText(),before);
      await first.locator('.trip-buttons button').last().click();
      const current=el('.trip-stop[data-current=true]');
      assert.match(await current.innerText(),/قهوة/);
      await current.locator('.visit-route').click();
      await p.waitForURL(/v-(tour|way)-/);
      await el('canvas[data-route],.tour-map,.way-page, main h1').first().waitFor({timeout:15000});
      await p.goBack();
      await el('.agent-actions').click();
      await el('[data-task=plan]').click();
      await current.waitFor();
      assert.match(await current.innerText(),/قهوة/);
      assert.equal(await first.locator('.trip-buttons button').last().getAttribute('aria-pressed'),'true');
    }),
    check('optional saved preferences survive reload and can be deleted',async({el,p,ask})=>{
      await ask('عروض بيتزا لحد ٨٠');
      await el('.agent-memory').click();
      await el('.memory-editor select').first().selectOption('2');
      await el('.memory-editor .pick').filter({hasText:'احفظ تفضيلاتي'}).click();
      await p.keyboard.press('Escape');
      await el('.agent-new').click();
      await el('.saved-pref').waitFor();
      await p.reload();
      await el('.saved-pref button').first().click();
      await el('.bot .tile').waitFor();
      await el('.agent-memory').click();
      assert.equal(await el('.memory-editor select').first().inputValue(),'2');
      await el('.memory-editor .pick').filter({hasText:'احذف التفضيلات'}).click();
      await p.keyboard.press('Escape');
      await el('.agent-new').click();
      await el('.chat-intro').waitFor();
      assert.equal(await el('.saved-pref').count(),0);
    }),
    check('choose, compare, save, claim and route',async({el,p,ask})=>{
      await ask('أكل لشخصين بأقل من 80 شيكل');
      await ask('قارن الأول والثالث');
      assert.equal(await el('.compare-choices button').count(),2);
      await ask('الثالث');
      const reply=el('.bot').last();
      await reply.locator('.tile').waitFor();
      const chosen=await reply.locator('.tile h3').innerText();
      await ask('احفظ هذا بالمفضلة');
      const fav=await p.evaluate(()=>{
        const db=JSON.parse(localStorage['icon-ai.db']);
        const v=db.visitors.find(v=>v.id.startsWith('vtest.'));
        return [...db.offers,...db.products].filter(x=>v.favOffers.includes(x.id)||v.favProducts.includes(x.id)).map(x=>(x.title||x.name).ar);
      });
      assert.ok(fav.includes(chosen));
      await ask('عروض بيتزا');
      await ask('بدي الكوبون تبعه');
      await reply.locator('.agent-claim button').waitFor();
      await el('#cq').fill('خذني للأول');
      await el('#cq').press('Enter');
      await p.waitForURL(/v-(tour|way)-/);
      await p.goBack();
      await el('.agent-route').waitFor();
      await p.reload();
      await el('.agent-route').waitFor();
      assert.match(p.url(),/#v-chat$/);
    }),
    check('expiry removes price action',async({el,p,ask})=>{
      const end=await p.evaluate(()=>JSON.parse(localStorage['icon-ai.db']).offers.find(o=>o.id==='o1').end);
      await p.clock.install({time:new Date(end-30000)});
      await p.reload();
      await ask('عروض بيتزا لحد ٥٠');
      await el('.agent-minimum').waitFor();
      await p.clock.fastForward(31000);
      await el('.agent-minimum').waitFor({state:'hidden'});
      await el('.agent-refresh').waitFor();
    }),
    check('narrow controls and language switch',async({el,p,ask})=>{
      await ask('أكل لشخصين بأقل من 80 شيكل');
      await fits(el('.chips button'));
      await p.getByRole('button',{name:/EN · English/}).click();
      assert.doesNotMatch(await el('.chips').innerText(),/[ء-ي]/);
      await fits(el('.chips button'));
      await el('.more-refine').click();
      await el('[role=dialog] button').filter({hasText:'Nearest'}).click();
      await el('.bot').nth(1).waitFor();
    },null,'v-chat',320),
    check('cashier tools fit',async({el})=>fits(el('.register-tools button')),'u-cash','shop-redeem',320),
    check('search, pin and resume',async({el,ask})=>{
      await ask('بيتزا');
      await el('.agent-new').click();
      await ask('قهوة');
      await el('.agent-history').click();
      await el('.history-search').fill('بيتزا');
      await el('.history-pin').click();
      await el('.history-search').clear();
      assert.match(await el('.history-row').first().innerText(),/بيتزا/);
      await el('.history-row').first().locator('.btn.dark').click();
      await ask('خليها ٥٠');
      await el('.agent-minimum').waitFor();
    })
  ]);
}finally{await browser.close();server.close();}
process.exitCode=failed?1:0;
