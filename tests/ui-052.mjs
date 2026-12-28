import assert from 'node:assert/strict';
import { launch, nav, open, serve } from './lib.mjs';
const server=await serve(), browser=await launch();
let passed=0,failed=0;
try{
  for(const lang of ['ar','en']){
    const t=(ar,en)=>lang==='ar'?ar:en;
    async function check(user,route,fn){
      const p=await open(browser,{user,path:'#'+route,w:375,h:730,lang});
      const click=name=>p.getByRole('button',{name,exact:true}).first().click();
      const db=()=>p.evaluate(()=>JSON.parse(localStorage['icon-ai.db']));
      p.setDefaultTimeout(6500);
      try{
        await p.locator('main').first().waitFor();
        await fn(p,click,db);
        assert.deepEqual(p.errs,[]);
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
        console.log('ok',lang,route);passed++;
      }catch(e){console.log('FAIL',lang,route,e.message.slice(0,260),e.stack.split('\n').find(x=>x.includes('ui-052')));failed++;}
      finally{await p.context().close();}
    }
    await check(null,'v-home',async(p,click,db)=>{
      const input=p.locator('#hq');
      await input.fill(t('بيتزا','pizza'));
      const hint=p.locator('.hints button').first();
      const text=await hint.innerText();await hint.click();assert.equal(await input.inputValue(),text);
      await input.fill(t('عروض بيتزا','pizza offers'));await input.press('Enter');
      await p.locator('.bot .tile').first().waitFor();
      const stats=(await db()).stats;
      assert.ok(stats.some(x=>x.type==='eligible'&&x.ref==='s22'));
      assert.ok(stats.some(x=>x.type==='selected'&&x.ref==='s22'));
      await nav(p,'v-home');await input.focus();assert.ok((await p.locator('.hints').innerText()).includes(t('عروض بيتزا','pizza offers')));
    });
    await check(null,'v-offers',async(p,click)=>{
      const cards=p.locator('.tiles .tile');await cards.first().waitFor();
      const total=await cards.count();await p.locator('.open-filters').click();await p.locator('#floor-filter').selectOption({index:1});await p.locator('.sheet-actions .main').click();
      assert.ok(await cards.count()<total);await p.locator('.nearby button').first().click();
      assert.equal(await p.locator('.nearby button').first().getAttribute('aria-pressed'),'true');
      await p.locator('.reset-offers').click();assert.equal(await cards.count(),total);
      await p.locator('.nearby button').nth(1).click();await p.locator('.dlg .lines button').first().click();
      await p.waitForFunction(()=>document.querySelector('#os').value==='near');
      assert.equal(await cards.count(),total);
    });
    await check(null,'v-way-s22',async(p,click)=>{
      await click(t('ملء الشاشة','Full screen'));const dlg=p.locator('dialog[open]');
      await dlg.getByRole('button',{name:t('تكبير','Zoom in'),exact:true}).click();
      assert.ok(await dlg.locator('.map-window').evaluate(e=>e.scrollWidth>e.clientWidth));
      await p.keyboard.press('Escape');await dlg.waitFor({state:'hidden'});
      await p.locator('.plan').first().waitFor();
    });
    await check(null,'v-offer-o1',async(p,click,db)=>{
      await click(t('خذ الكوبون','Get the coupon'));await p.locator('.qr-zoom').click();
      const code=await p.locator('.qr-big bdi').innerText();
      assert.ok((await db()).coupons.some(x=>x.code===code&&x.visitorId==='vtest'));
      await p.keyboard.press('Escape');await p.locator('.qr-big').waitFor({state:'hidden'});
    });
    await check('u-s22','shop-offers',async(p,click)=>{
      await p.locator('.calendar summary').click();
      const before=await p.locator('.calendar .between b').first().innerText();
      await click(t('الشهر التالي','Next month'));assert.notEqual(await p.locator('.calendar .between b').first().innerText(),before);
      await click(t('خصم اليوم 15%','Today 15% off'));
      assert.equal(await p.locator('.dlg input[type=number]').nth(1).inputValue(),'15');
      assert.equal(await p.locator('.dlg select').nth(1).inputValue(),'percent');
      await p.locator('.dlg select').first().selectOption({index:1});
      await p.locator('.phone-shot').waitFor();
      await p.locator('.dlg details summary').click();assert.equal(await p.locator('.dlg textarea').first().isVisible(),false);
    });
    await check('u-s22','shop-home',async p=>{
      const range=p.locator('.offer-performance .days');await range.focus();await range.press('Home');
      const start=await p.locator('.days-foot b').first().innerText();assert.ok(start);
      await range.press(t('ArrowLeft','ArrowRight'));assert.notEqual(await p.locator('.days-foot b').first().innerText(),start);
      await p.locator('.progress-profile').waitFor();
      await nav(p,'shop-reports');await p.locator('.demand summary').click();assert.equal(await p.locator('.demand .stat').count(),4);
    });
    await check('u-cash','shop-redeem',async(p,click,db)=>{
      await click(t('وضع الكاشير السريع','Quick mode'));await p.locator('.fast-register').waitFor();
      await click(t('امسح QR','Scan QR'));
      const camera=p.locator('.dlg select');await camera.selectOption('denied');
      await p.locator('.dlg [role=alert]').waitFor();
      await camera.selectOption('failed');await click(t('أدخل الرمز يدويًا','Enter manually'));
      await click(t('امسح QR','Scan QR'));await p.locator('.dlg .tile').first().click();
      await p.locator('[data-result=valid]').waitFor();
      const count=(await db()).coupons.filter(c=>c.redeemedBy==='u-cash').length;
      await click(t('أكّد الاستخدام','Confirm redemption'));await p.locator('[data-result=done]').waitFor();
      assert.equal((await db()).coupons.filter(c=>c.redeemedBy==='u-cash').length,count+1);
      await click(t('الزبون التالي','Next customer'));assert.equal(await p.locator('#rc').inputValue(),'');
      await p.keyboard.press('Escape');await p.locator('.fast-register').waitFor({state:'detached'});
    });
    await check('u-admin','admin-stores',async(p,click)=>{
      await click(t('بطاقات','Cards'));await p.locator('.record-cards h3 button').first().click();
      await p.waitForURL(/#admin-store-/);
    });
    await check('u-admin','admin-home',async(p,click)=>{
      await p.locator('.task-center summary').click();
      const item=await p.locator('.queue-item h3').innerText();
      await p.locator('.queue-item .btn.main').click();
      await click(t('وافق وانتقل للتالي','Approve and review next'));
      await p.waitForFunction(x=>document.querySelector('.dlg')&&!document.querySelector('.dlg').innerText.includes(x),item);
      await p.keyboard.press('Escape');await nav(p,'admin-subs');
      await p.locator('.calendar summary').click();assert.ok(await p.locator('.dates button').count()>=28);
    });
    await check('u-admin','admin-convs',async p=>{
      await p.locator('.topics summary').click();await p.locator('.topics .reading').first().waitFor();
      await nav(p,'admin-reports');await p.locator('.comparison summary').click();assert.equal(await p.locator('.comparison .reading').count(),4);
    });
    await check('u-super','platform-usage',async(p,click)=>{
      await p.getByRole('tab',{name:t('محاكي التكلفة','Cost simulator')}).click();
      await p.locator('#sq').fill('-3');
      await p.locator('main [role=alert]').waitFor();
      assert.equal(await p.locator('.projection').count(),0);
      await p.locator('#sq').fill('4');
      await p.locator('.projection').waitFor();
    });
    await check('u-cash','shop-redeem',async(p,click)=>{
      await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{readText:async()=>' a١٢٣٤٥ '}}));
      await click(t('الصق الرمز','Paste code'));
      await p.waitForFunction(()=>document.getElementById('rc').value==='A12345');
      await click(t('فعّل الصوت','Enable sound'));
      await click(t('أوقف الصوت','Mute'));
      await click(t('وردية جديدة','New shift'));
      await p.locator('.dlg .btn.main').click();
      await p.locator('.dlg').waitFor({state:'hidden'});
      assert.match(await p.locator('.shift-summary b').innerText(),/0$/);
    });
    await check('u-super','platform-home',async(p,click,db)=>{
      await p.locator('.portfolio').waitFor();assert.equal(await p.locator('.portfolio article').count(),(await db()).malls.length);
      await p.locator('.portfolio article button').first().click();await p.locator('#cm').waitFor();assert.equal(await p.locator('#cm').inputValue(),(await db()).malls[0].id);
      await p.getByRole('tab',{name:t('محاكي التكلفة','Cost simulator')}).click();
      await click('20');await p.locator('.projection .days').press('End');const amount=await p.locator('.projection .days-foot b').innerText();assert.ok(amount);
      await click('100');await p.locator('.projection .days').press('End');assert.notEqual(await p.locator('.projection .days-foot b').innerText(),amount);
    });
  }
}finally{await browser.close();server.close();}
console.log({passed,failed});process.exitCode=failed?1:0;
