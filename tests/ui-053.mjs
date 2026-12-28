import assert from 'node:assert/strict';
import { launch, open, serve, URL0 } from './lib.mjs';

const server=await serve(), browser=await launch();
let failed=0, passed=0;
async function check(name,user,route,fn,w=375,h=740,lang='ar') {
  const p=await open(browser,{user,path:'#'+route,w,h,lang,extra:{demo:false}});
  const click=name=>p.getByRole('button',{name,exact:true}).first().click();
  p.setDefaultTimeout(5000);
  try {
    await p.locator('main').first().waitFor();
    await fn(p,click);
    assert.deepEqual(p.errs,[]);
    console.log('ok',name);passed++;
  } catch(e) { console.log('FAIL',name,e.message.slice(0,180));failed++; }
  finally { await p.context().close(); }
}
try {
  await check('revalidate open coupon','u-cash','shop-redeem',async(p,click)=>{
    const other=await p.context().newPage();other.setDefaultTimeout(5000);
    await other.addInitScript(x=>sessionStorage.setItem('icon-ai.session',x),await p.evaluate(()=>sessionStorage['icon-ai.session']));
    await other.goto(URL0+'#shop-redeem');
    for (const tab of [p,other]) {
      await tab.getByRole('button',{name:'امسح QR',exact:true}).click();
      await tab.locator('.dlg .tile').first().click();
      await tab.locator('[data-result=valid]').waitFor();
    }
    await other.getByRole('button',{name:'أكّد الاستخدام'}).click();
    await other.locator('[data-result=done]').waitFor();await p.bringToFront();
    await p.locator('.attempt-log .lines').waitFor();
    await p.waitForFunction(()=>document.querySelector('.check-result')?.dataset.result==='used',null,{timeout:2000});
    assert.equal(await p.getByRole('button',{name:'أكّد الاستخدام'}).count(),0);
    await click('الزبون التالي');
  });
  await check('filtered approval boundary','u-admin','admin-moderation',async(p,click)=>{
    await p.locator('main select').first().selectOption('offers');
    await p.locator('tbody tr button').first().click();
    await click('وافق وانتقل للتالي');
    await p.locator('.dlg').filter({hasText:'صحن فلافل'}).waitFor();
    const next=p.getByRole('button',{name:'وافق وانتقل للتالي',exact:true});
    if(await next.isVisible())await next.click(); else await click('وافق وانشر');
    await p.locator('main').getByText('لا نتائج',{exact:true}).waitFor();
    assert.equal(await p.locator('.dlg').count(),0);
    assert.match(await p.locator('main').innerText(),/0 من 2/);
  },1280,800);
  for(const [u,r] of [['u-s22','shop-reports'],['u-admin','admin-reports']])await check('full period '+r,u,r,async(p,click)=>{
    await click('من وإلى');
    const d=p.locator('input[type=date]');
    await d.first().fill('2026-01-01');await d.last().fill('2026-12-28');
    assert.match(await p.locator('.days-foot').first().innerText(),/ديسمبر/);
    assert.equal(await p.locator('.days').first().locator('i').count(),12);
  });
  await check('new location restarts route',null,'v-way-s22',async(p,click)=>{
    await click('وصلت المصعد، التالي'); await click('حدد مكانك');
    await p.locator('.dlg .lines button').last().click();
    await p.locator('.dlg').waitFor({state:'hidden'});
    assert.match(await p.locator('main').innerText(),/الخطوة 1 من 2/);
    await click('وصلت المصعد، التالي');await click('ابدأ الطريق من جديد');
    assert.match(await p.locator('main').innerText(),/الخطوة 1 من 2/);
  });
  await check('clear nearby sort',null,'v-offers',async(p,click)=>{
    const names=p.locator('.tiles .tile h3');await names.first().waitFor();const initial=await names.allTextContents();
    await click('بالقرب مني');await p.locator('.dlg .lines button').first().click();
    await p.locator('.nearby .mute').click();await click('امسح مكاني');
    await p.locator('.dlg').waitFor({state:'hidden'});
    assert.deepEqual(await names.allTextContents(),initial);
    assert.equal(await p.locator('.reset-offers').count(),0);
  });
  await check('usage period','u-super','platform-usage',async(p,click)=>{
    await click('اليوم');await p.locator('#cm').selectOption('m1');
    const questions=(await p.locator('main .stat').nth(1).innerText()).match(/[0-9,]+/)[0].replaceAll(',','');
    await p.getByRole('tab',{name:'كل مول',exact:true}).click();
    assert.equal((await p.locator('tbody tr td').nth(1).innerText()).replaceAll(',',''),questions);
    assert.equal(await p.locator('tbody tr').count(),1);
  });
  await check('partial draft restores without publishing','u-s22','shop-offers',async(p,click)=>{
    const title=p.locator('.dlg input:not([type]), .dlg input[type=text]').first();
    await click('عرض بدقيقة');await title.fill('مسودة تجريبية');await click('احفظ مسودة');
    await p.locator('.dlg').waitFor({state:'hidden',timeout:1800});await p.reload();
    await click('عرض بدقيقة');assert.equal(await title.inputValue(),'مسودة تجريبية');
    await click('أرسل للموافقة');await p.locator('.dlg [role=alert]').waitFor();
    assert.equal(await p.evaluate(()=>JSON.parse(localStorage['icon-ai.db']).offers.some(o=>o.title.ar==='مسودة تجريبية')),false);
  });
  await check('calendar return','u-s22','shop-offers',async(p)=>{
    await p.locator('.calendar summary').click();
    const day=p.locator('.calendar .dates button[aria-current=date]');await day.click();
    await p.locator('.calendar .lines button').first().click();await p.waitForURL(/#shop-offer-/);
    await p.locator('.calendar').waitFor({state:'detached'});await p.goBack();
    await p.locator('.calendar summary').waitFor();
    assert.ok(await p.locator('.calendar').evaluate(e=>e.open));
    assert.equal(await day.getAttribute('aria-pressed'),'true');
  });
  await check('directory synonyms',null,'v-stores',async(p)=>{
    const q=p.locator('#dq');await q.fill('نظارات');
    const expected=await p.locator('main .lines').allTextContents();assert.ok(expected.join('').includes('رؤيا'));
    await q.fill('glasses');assert.deepEqual(await p.locator('main .lines').allTextContents(),expected);
  });
  await check('quick register keyboard boundary','u-cash','shop-redeem',async(p,click)=>{
    await click('وضع الكاشير السريع');await p.locator('#rc').focus();
    for(const key of [...Array(9).fill('Shift+Tab'),...Array(12).fill('Tab')]){
      await p.keyboard.press(key);assert.ok(await p.evaluate(()=>!!document.activeElement.closest('.fast-register')));
    }
    await p.keyboard.press('Escape');await p.locator('.fast-register').waitFor({state:'detached'});
  });
  for (const lang of ['ar','en']) {
    const t=(ar,en)=>lang==='ar'?ar:en;
    await check('offer sheet and undo '+lang,null,'v-offers',async(p,click)=>{
      const price=p.locator('.tiles .price').first();
      await price.waitFor();
      const rect=await price.boundingBox();
      assert.ok(rect.y+rect.height<(await p.locator('.vn').boundingBox()).y);
      const total=await p.locator('.tiles .tile').count();
      await p.locator('.open-filters').click();
      await p.locator('#op').selectOption('30');
      await p.locator('.sheet-actions .main').click();
      assert.ok(await p.locator('.tiles .tile').count()<total);
      assert.match(await p.locator('.open-filters').innerText(),/1/);
      const save=p.locator('.quick-save').first();
      await save.click();await p.locator('.quick-save[aria-pressed=true]').waitFor();
      await save.click();await click(t('تراجع','Undo'));
      await p.locator('.quick-save[aria-pressed=true]').waitFor();
    },375,740,lang);
    await check('offer shortcuts '+lang,'u-s22','shop-offers',async(p,click)=>{
      const first=p.locator('tbody tr').first();await first.waitFor();
      assert.ok((await first.boundingBox()).y<(await p.locator('.staff-dock').boundingBox()).y);
      await p.locator('.filter-toggle').click();
      await p.locator('main input[type=search]').fill('zzz');
      assert.equal(await p.locator('tbody tr').count(),0);
      await p.locator('.float-offer').click();
      await p.locator('.dlg').waitFor();await p.keyboard.press('Escape');
      await p.locator('main input[type=search]').fill('');
      const count=await p.evaluate(()=>JSON.parse(localStorage['icon-ai.db']).offers.filter(x=>x.storeId==='s22'&&x.mod==='draft').length);
      await first.getByRole('button',{name:t('كرّر العرض','Duplicate offer')}).click();
      await p.waitForFunction(n=>JSON.parse(localStorage['icon-ai.db']).offers.filter(x=>x.storeId==='s22'&&x.mod==='draft').length===n+1,count);
    },375,740,lang);
    await check('one hand '+lang,'u-cash','shop-redeem',async(p,click)=>{
      await click(t('وضع الكاشير السريع','Quick mode'));
      await click(t('يد واحدة','One hand'));await p.locator('[data-hand=right]').waitFor();
      await click(t('يد يمنى','Right hand'));await p.locator('[data-hand=left]').waitFor();
      await click(t('امسح QR','Scan QR'));await p.locator('.dlg .tile').first().click();
      const confirm=p.locator('.result-actions .main');await confirm.waitFor();
      const rect=await confirm.boundingBox();assert.ok(rect.y>=0&&rect.y+rect.height<=640);
    },360,640,lang);
    await check('assistant live preview '+lang,'u-admin','admin-ai',async p=>{
      const before=await p.evaluate(()=>localStorage['icon-ai.db']);
      const q=p.locator('#aq'); await q.fill(t('شو في عروض اليوم','offers today')); await q.press('Enter');
      const limit=p.locator('main form input[type=number]').first();
      await limit.fill('6');assert.ok(await p.locator('.live-answer li').count()>1);
      await limit.fill('1');assert.equal(await p.locator('.live-answer li').count(),1);
      assert.equal(await p.evaluate(()=>localStorage['icon-ai.db']),before);
    },375,740,lang);
    await check('threshold preview '+lang,'u-super','platform-usage',async p=>{
      const before=await p.evaluate(()=>localStorage['icon-ai.db']);
      for(const tab of await p.locator('main [role=tab]').all()){
        const rect=await tab.boundingBox();assert.ok(rect.x>=0&&rect.x+rect.width<=375);
      }
      await p.getByRole('tab',{name:t('الحدود والتنبيهات','Limits & alerts')}).click();
      const money=p.locator('main .cols[role=status] bdi').first();
      await p.getByRole('button',{name:/100%/}).click();
      assert.match(await money.innerText(),/0/);
      await p.getByRole('button',{name:/50%/}).click();
      assert.match(await money.innerText(),/75/);
      assert.equal(await p.evaluate(()=>localStorage['icon-ai.db']),before);
    },375,740,lang);
  }
  await check('saved filters and scoped search','u-admin','admin-moderation',async(p,click)=>{
    const input=p.locator('main input[type=search]');await input.fill('فلافل');
    await click('احفظ التصفية');await p.locator('.dlg input').fill('طعام');
    await p.locator('.dlg .main').click();await p.locator('.dlg').waitFor({state:'hidden'});
    await click('امسح التصفية');assert.ok(await p.locator('tbody tr').count()>1);
    await click('طعام');assert.equal(await input.inputValue(),'فلافل');
    await p.locator('tbody tr button').first().click();
    assert.equal(await p.getByRole('button',{name:'وافق وانتقل للتالي'}).count(),0);
  });
  await check('bulk selection confirmation and scope','u-admin','admin-content',async(p,click)=>{
    const holds=()=>p.evaluate(()=>JSON.parse(localStorage['icon-ai.db']).offers.filter(x=>x.hold).length);
    const before=await holds();await click('إيقاف عدة عناصر');
    const boxes=p.locator('.dlg input[type=checkbox]');
    await boxes.first().check();await boxes.nth(1).check();await click('راجع المحدد (2)');
    await click('رجوع');assert.equal(await holds(),before);
    await click('راجع المحدد (2)');await p.locator('.dlg textarea').fill('تعديل العروض');await click('أكّد الإيقاف');
    await p.locator('.dlg').waitFor({state:'hidden'});
    assert.equal(await holds(),before+2);
  });
  await check('mall follow-up','u-super','platform-home',async p=>{
    assert.match(await p.locator('.capacity').innerText(),/سؤال/);
    await p.getByRole('button',{name:/مولات تحتاج متابعة/}).click();
    await p.locator('.attention-list').waitFor();
    if(await p.locator('.attention-list button').count()){
      await p.locator('.attention-list button').first().click();await p.waitForURL(/#platform-mall-/);
    }
  });
  await check('expiry while awaiting cashier confirmation','u-cash','shop-redeem',async(p,click)=>{
    await p.clock.install();
    await p.reload();
    await click('امسح QR');
    const tile=p.locator('.dlg .tile').first(),code=await tile.locator('b').innerText();
    await tile.click();
    await p.locator('[data-result=valid]').waitFor();
    const ms=await p.evaluate(key=>{
      const db=JSON.parse(localStorage['icon-ai.db']);
      return db.coupons.find(x=>x.code===key).expiresAt-Date.now()-db.offset;
    },code);
    await p.clock.fastForward(ms+1000);
    await p.locator('[data-result=expired]').waitFor();
    assert.equal(await p.getByRole('button',{name:'أكّد الاستخدام'}).count(),0);
  });
  await check('clear suggestions keeps chat',null,'v-home',async(p,click)=>{
    const input=p.locator('#hq');await input.fill('عروض بيتزا');await input.press('Enter');
    await p.locator('.bot .tile').first().waitFor();
    await p.goBack();await input.focus();await click('امسح البحث');
    await p.locator('.hints').waitFor({state:'hidden'});
    await p.reload();await input.focus();
    assert.equal(await p.locator('.hints').count(),0);
    assert.ok(await p.evaluate(()=>JSON.parse(localStorage['icon-ai.db']).convs.some(c=>c.visitorId==='vtest'&&c.msgs.some(m=>m.text==='عروض بيتزا'))));
  });
  await check('clear recent views',null,'v-home',async(p,click)=>{
    await p.locator('.rail .tile').first().click();await p.waitForURL(/#v-offer-/);
    await p.waitForFunction(()=>JSON.parse(localStorage['icon-ai.db']).visitors.some(v=>v.id==='vtest.m1'&&v.recent.length));
    await p.goBack();await click('مسح المشاهدات');
    await p.waitForFunction(()=>JSON.parse(localStorage['icon-ai.db']).visitors.some(v=>v.id==='vtest.m1'&&!v.recent.length));
    assert.equal(await p.getByRole('button',{name:'مسح المشاهدات'}).count(),0);
  });
}finally{await browser.close();server.close();}
console.log({passed,failed});
process.exitCode=failed?1:0;
