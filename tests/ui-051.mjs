import assert from 'node:assert/strict';
import { launch, nav, open, serve } from './lib.mjs';
const server = await serve(), browser = await launch();
let passed = 0, failed = 0;
async function test(name, user, route, run, lang = 'ar') {
  const p = await open(browser, {user, path: '#' + route, lang, w: 390, h: 844});
  p.setDefaultTimeout(4500);
  try {
    await p.locator('main').first().waitFor();
    await run(p, name => p.getByRole('button', { name, exact: true }).first().click());
    assert.deepEqual(p.errs, []);
    console.log('ok', name); passed++;
  } catch (e) {
    console.log('FAIL', name, e.message.slice(0, 180), e.stack.split('\n').find(s => s.includes('ui-051.mjs')));
    failed++;
  } finally { await p.context().close(); }
}
const title = p => p.locator('.dlg input[type=text],.dlg input:not([type])').first();
const nums = p => p.locator('.dlg input[type=number]');
const full = async (p, click) => {
  await click('عرض مفصّل');
  await p.locator('.dlg select').first().selectOption({index:1});
  await nums(p).nth(1).fill('64.5');
};
try {
  await test('scoped drafts', 'u-s22', 'shop-offers', async (p, click) => {
    await click('عرض بدقيقة');
    await title(p).fill('صنف خاص');
    await nav(p,'shop-home');
    const switchTo = async id => {
      await click('أدوات التجربة');
      await p.locator('#dv-u').selectOption(id);
      await p.locator('.dlg').waitFor({state:'hidden'});
      await nav(p,'shop-offers');
      await click('عرض بدقيقة');
    };
    for (const id of ['u-emp','u-z01','u-s22']) {
      await switchTo(id);
      assert.equal(await title(p).inputValue(),id==='u-s22'?'صنف خاص':'');
      await nav(p,'shop-home');
    }
  });
  await test('product changes', 'u-s22','shop-offers', async (p,click) => {
    await click('عرض بدقيقة');
    const product = p.locator('.dlg select').first();
    await product.selectOption({index:1});
    await product.selectOption({index:2});
    assert.match(await title(p).inputValue(),/مناقيش/);
    assert.equal(await nums(p).first().inputValue(),'18');
    await product.selectOption({index:0});
    assert.equal(await title(p).inputValue(),'');
    await title(p).fill('عنوان خاص');
    await product.selectOption({index:1});
    assert.equal(await title(p).inputValue(),'عنوان خاص');
  });
  for (const idx of [2,3]) await test('whole coupons '+idx, 'u-s22','shop-offers', async (p,click)=>{
    await full(p,click);
    await nums(p).nth(idx).fill('1.5'); await click('أرسل للموافقة');
    await p.waitForTimeout(500);
    assert.equal(await nums(p).nth(idx).getAttribute('aria-invalid',{timeout:700}),'true');
    await nums(p).nth(idx).fill('3'); await click('أرسل للموافقة');
    await p.locator('.dlg').waitFor({state:'hidden'});
    assert.match(await p.locator('.grid').innerText(),/64.5/);
  });
  await test('coupon terms', 'u-s22','shop-offers', async (p,click)=>{
    await full(p,click);
    await nums(p).last().fill('3');
    const terms=p.locator('.dlg textarea');
    for (const field of await terms.all()) assert.match(await field.inputValue(),/3/);
    await terms.first().fill('عدا الجمعة');
    await nums(p).last().fill('4');
    assert.equal(await terms.first().inputValue(),'عدا الجمعة');
    assert.match(await terms.last().inputValue(),/4/);
  });
  await test('moderator dashboard','u-mod','admin-home',async p=>{
    assert.doesNotMatch(await p.locator('main').innerText(),/شيكل|صرف المساعد|آخر التغييرات/);
    assert.equal(await p.locator('.queue').count(),1);
  });
  await test('long code','u-cash','shop-redeem',async(p,click)=>{
    await click('امسح QR');
    const code=(await p.locator('.dlg .tiles button').first().innerText()).slice(0,6);
    await p.keyboard.press('Escape');
    const input=p.locator('#rc');
    await input.fill(code+'7');
    assert.equal(await input.getAttribute('aria-invalid'),'true');
    await input.press('Enter');
    assert.equal(await p.locator('.check-result').count(),0);
    await input.fill(code); await click('تحقق'); await p.locator('[data-result=valid]').waitFor();
  });
  await test('cashier deep link',null,'shop-home',async(p,click)=>{
    await click('كاشير'); await p.locator('main.login').waitFor({state:'hidden'});
    await p.waitForURL(/#shop-redeem$/,{timeout:1200}); await p.locator('#rc').waitFor();
  });
  await test('merchant period','u-s22','shop-home',async(p,click)=>{
    await p.locator('.period-switch button').last().click();
    const sum=await p.locator('.views-total').innerText();
    await click('التقرير المفصّل'); await p.waitForURL(/#shop-reports/);
    assert.equal(await p.locator('.head .picks [aria-pressed=true]').innerText(),'30 يومًا');
    assert.equal(await p.locator('.stats b').first().innerText(),sum);
  });
  await test('platform period','u-super','platform-home',async(p,click)=>{
    const spend=await p.locator('.budget-amount bdi').first().innerText();
    await click('تفاصيل الاستهلاك');
    await p.locator('#cm').waitFor();
    assert.equal(await p.locator('main .picks').first().locator('[aria-pressed=true]').innerText(),'هذا الشهر');
    assert.ok(spend.startsWith(await p.locator('.stats b').first().innerText()));
  });
  await test('monthly chart scope','u-super','platform-usage',async(p,click)=>{
    await click('Monthly');await click('Today');
    const bars=p.locator('section:has(.picks) .bar');
    assert.equal(await bars.count(),1);
    assert.ok((await bars.innerText()).includes(await p.locator('.stats b').first().innerText()));
    await click('30 days');await p.locator('#cm').selectOption('m1');
    await p.locator('main [role=tab]').nth(1).click();await p.locator('main [role=tab]').first().click();
    assert.equal(await p.locator('#cm').inputValue(),'m1');
    assert.equal(await p.locator('.picks').first().locator('[aria-pressed=true]').innerText(),'30 days');
  },'en');
  await test('invalid dates','u-super','platform-usage',async(p,click)=>{
    await click('من وإلى');
    const dates=p.locator('input[type=date]');
    await dates.first().fill('2035-01-01');
    assert.equal(await p.locator('main [role=alert]').count(),1);
    assert.equal(await p.locator('main .stats').count(),0);
    await dates.first().fill(await dates.last().inputValue());
    assert.equal(await p.locator('main .days i').count(),1);
  });
  await test('offer phrases',null,'v-offers',async p=>{
    for(const q of ['عروض بيتزا','pizza offers','شو في عروض على بيتزا؟','عروض لابتوب']){
      await p.locator('#offer-search').fill(q);
      assert.equal(await p.locator('main .tile').count(),q.includes('لابتوب')?0:1);
    }
  });
  await test('directory relevance',null,'v-stores',async p=>{
    await p.locator('#dq').fill('نظارات');
    // The directory also lists matching map landmarks separately since UI-06.
    const stores=p.locator('main div.lines button');
    assert.equal(await stores.count(),1);
    assert.match(await stores.innerText(),/نظارات رؤيا/);
    assert.deepEqual((await p.locator('main section.lines button bdi').allTextContents()).sort(),['Tarifi Optics','Titi Optics']);
  });
  await test('mobile sort','u-admin','admin-stores',async p=>{
    const sort=p.locator('main .mobile-sort select');
    assert.equal(await sort.count(),1);
    await sort.selectOption({index:1});
    const first=await p.locator('tbody tr button').first().innerText();
    await p.locator('main .mobile-sort button').click();
    assert.notEqual(await p.locator('tbody tr button').first().innerText(),first);
    await p.setViewportSize({width:1280,height:760});
    assert.equal(await sort.isVisible(),false);
    assert.equal(await p.locator('th[aria-sort]').first().getAttribute('aria-sort'),'descending');
  });
  await test('page focus','u-admin','admin-stores',async(p,click)=>{
    await click('التالي');await p.waitForTimeout(250);
    const rect=await p.locator('.grid tr:visible').first().boundingBox();
    assert.ok(rect.y>=0 && rect.y<400,String(rect.y));
  });
  await test('unsent chat',null,'v-chat',async p=>{
    await p.locator('#cq').fill('بدي محل');
    await p.locator('.vn button').nth(1).click();await p.locator('#offer-search').waitFor();
    await p.goBack();assert.equal(await p.locator('#cq').inputValue(),'بدي محل');
    await p.locator('#cq').press('Enter');await p.locator('.log .bot').first().waitFor();
    assert.equal(await p.locator('#cq').inputValue(),'');
  });
  await test('small offer viewport', null, 'v-offer-o1', async p=>{
    for (const [width,height] of [[375,667],[360,640]]) {
      await p.setViewportSize({width,height});
      const claim = await p.getByRole('button',{name:'خذ الكوبون'}).boundingBox();
      const nav = await p.locator('.vn').boundingBox();
      assert.ok(claim.y + claim.height <= nav.y);
    }
  });
  await test('short chat viewport',null,'v-chat',async p=>{
    await p.locator('#cq').fill('عروض بيتزا'); await p.locator('#cq').press('Enter');
    await p.locator('.bot .tile').waitFor();
    assert.equal(await p.locator('.chat .chips').count(), 1);
    for (const [width,height] of [[375,360],[844,390]]) {
      await p.setViewportSize({width,height});
      await p.locator('.log .chips').waitFor({state:'visible'});
      assert.ok((await p.locator('.log').boundingBox()).height >= 100);
    }
  });
  await test('quota after clearing numeric field','u-s22','shop-offers',async (p,click)=>{
    await full(p,click);
    await nums(p).last().fill(''); await nums(p).last().fill('2');
    assert.match(await p.locator('textarea').first().inputValue(),/2/);
  });
  await test('offer totals after filtering', 'u-admin','admin-content-is-visible', async p=>{
    const count = await p.locator('main tbody tr').count();
    assert.match(await p.locator('main [role=tab]').first().innerText(),/العروض المعتمدة/);
    assert.equal(await p.locator('main [role=status]').first().innerText(),`النتائج: ${count} من 12`);
  });
} finally { await browser.close(); server.close(); }
console.log({passed,failed}); if(failed) process.exitCode=1;
