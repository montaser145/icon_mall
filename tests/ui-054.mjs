import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import { open,nav,launch,serve,URL0 } from './lib.mjs'
const server=await serve(),browser=await launch()
const btn=(p,name)=>p.getByRole('button',{name,exact:true}).first()
const data=p=>p.evaluate(()=>JSON.parse(localStorage['icon-ai.db']))
const title=p=>p.locator('.dlg input:not([type]), .dlg input[type=text]').first()
let failed=0,passed=0
async function run(name,user,route,fn,w=375,h=740,lang='ar',extra={}){
 const p=await open(browser,{user,path:'#'+route,w,h,lang,extra:{demo:false,...extra}})
 p.setDefaultTimeout(5000)
 try{
  await p.locator('main').first().waitFor()
  await fn(p,label=>btn(p,label).click())
  assert.deepEqual(p.errs,[])
  console.log('ok',name);passed++
 }catch(e){console.error('FAIL',name,e.message.slice(0,220));failed++}
 finally{await p.context().close()}
}
async function tab(p,route,opts={}){
 const k=await p.context().newPage();k.setDefaultTimeout(4600)
 const x=await p.evaluate(()=>JSON.parse(sessionStorage['icon-ai.session']))
 await k.addInitScript(s=>sessionStorage.setItem('icon-ai.session',JSON.stringify(s)),{...x,...opts})
 await k.goto(URL0+'#'+route);await k.locator('main').waitFor();return k
}
async function file(p,name){
 const [f]=await Promise.all([p.waitForEvent('download'),btn(p,name).click()])
 return readFile(await f.path(),'utf8')
}
async function send(p,q){
 await p.locator('#cq').fill(q);await p.locator('#cq').press('Enter')
}
try{
 await run('reply stays with originating question',null,'v-chat',async(p,click)=>{
  await send(p,'بدي حذاء رياضي');await p.locator('.bot .tile').first().waitFor()
  await click('محادثة جديدة');await p.locator('.chat-intro').waitFor()
  const k=await tab(p,'v-history')
  await p.clock.install();await p.clock.pauseAt(new Date(Date.now()+1500))
  await send(p,'عروض بيتزا');await p.locator('.typing').waitFor()
  const resume=k.getByRole('button',{name:/كمّل/})
  await resume.nth(1).waitFor();await resume.last().evaluate(b=>b.click())
  await p.locator('.me').filter({hasText:'حذاء'}).waitFor()
  await p.clock.runFor(1350)
  const chats=(await data(p)).convs.filter(c=>c.visitorId==='vtest')
  assert.deepEqual(chats.map(c=>c.msgs.length),[2,2])
  assert.equal(chats.find(c=>c.msgs[0].text==='عروض بيتزا').msgs[1].cards[0].id,'o1')
 })
 await run('natural English offers',null,'v-chat',async p=>{
  await send(p,'What offers are available today?');await p.locator('.bot>p').first().waitFor()
  assert.equal(await p.locator('.bot .tile').count(),3)
 },390,844,'en')
 await run('show answer from its start',null,'v-chat',async p=>{
  await send(p,'شو في عروض اليوم؟');await p.locator('.swipe-note').waitFor()
  await p.waitForTimeout(400)
  const log=await p.locator('.log').boundingBox(),note=await p.locator('.swipe-note').boundingBox()
  assert.ok(note.y>=log.y && note.y+note.height<=log.y+log.height,'swipe hint not visible')
  const jump=p.locator('.jump-last')
  assert.ok((await jump.boundingBox()).y>=log.y+log.height)
  await jump.click()
  assert.ok(await p.locator('.log').evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight<2))
 },360,640)
 await run('personal export includes expired coupon, chats and favourites',null,'v-offer-o1',async(p,click)=>{
  await click('خذ الكوبون');await p.locator('.ticket').first().waitFor()
  const c=(await data(p)).coupons.find(x=>x.visitorId==='vtest')
  await p.clock.install({time:new Date(c.expiresAt+2200)});await p.reload()
  await p.getByText('خلص العرض',{exact:true}).waitFor()
  await nav(p,'v-settings')
  const x=JSON.parse(await file(p,'نزّل نسخة'))
  assert.equal(x.coupons.find(y=>y.code===c.code).status,'expired')
  assert.ok(Array.isArray(x.conversations)&&Array.isArray(x.favourites))
 })
 await run('lock edits and discard while sending','u-s22','shop-offers',async(p,click)=>{
  await click('عرض بدقيقة');await title(p).fill('اختبار الحفظ البطيء')
  await p.locator('.dlg input[type=number]').first().fill('100')
  await p.locator('.dlg input[type=number]').last().fill('69')
  await click('أرسل للموافقة')
  assert.equal(await title(p).isEditable(),false,'title editable during save')
  assert.equal(await btn(p,'إلغاء').isEnabled(),false)
  await p.keyboard.press('Escape');assert.equal(await p.locator('.dlg').count(),1)
  await p.locator('.dlg').waitFor({state:'hidden'})
  assert.equal((await data(p)).offers.filter(x=>x.title.ar==='اختبار الحفظ البطيء'&&x.mod==='pending').length,1)
 },1180,800,'ar',{slow:true})
 await run('same draft across entry points','u-s22','shop-home',async(p,click)=>{
  await click('انشر عرضًا بدقيقة');await title(p).fill('عرض اختبار مسودة');await click('احفظ مسودة')
  await p.locator('.dlg').waitFor({state:'hidden'})
  await p.locator('.staff-dock [data-key=offers]').click();await click('عرض بدقيقة')
  assert.equal(await title(p).inputValue(),'عرض اختبار مسودة')
 })
 await run('short cashier after next customer','u-cash','shop-redeem',async(p,click)=>{
  await click('وضع الكاشير السريع');await click('امسح QR');await p.locator('.dlg .tile').first().click()
  await p.locator('[data-result=valid]').waitFor();await click('أكّد الاستخدام')
  await p.locator('[data-result=done]').waitFor();await click('الزبون التالي')
  await p.locator('#rc').waitFor();await p.waitForTimeout(350)
  for(const b of await p.locator('.register-actions button').all()){
   const r=await b.boundingBox();assert.ok(r.y>=0&&r.y+r.height<=568,'action cut off')
  }
 },320,568)
 await run('old registration cannot be rejected after approval','u-admin','admin-moderation',async(p,click)=>{
  const k=await tab(p,'admin-moderation',{userId:'u-mod'})
  for(const a of [p,k])await a.locator('tbody tr button').filter({hasText:'ألوان'}).first().click()
  await btn(k,'ارفض').click();await k.locator('.dlg textarea').last().fill('اختبار رفض بعد الاعتماد')
  await click('وافق وانشر');await p.locator('.dlg').waitFor({state:'hidden'})
  await k.locator('.dlg .main').last().click();await k.waitForTimeout(320)
  assert.equal((await data(k)).stores.find(s=>s.name.ar.includes('ألوان')).status,'active')
  assert.match(await k.locator('body').innerText(),/تمت مراجعة|سبق|تغيّر الطلب/)
 },1280,900)
 await run('report export reflects all panels','u-admin','admin-reports',async p=>{
  for(const i of [0,1,2,3,4,5]){
   await p.locator('main [role=tab]').nth(i).click()
   const csv=await file(p,'نزّل هذا التقرير')
   for(const h of await p.locator('main section h2').allInnerTexts())assert.ok(csv.includes(h),h)
   if(i===0)assert.match(csv,/بحثًا في الدليل/)
   if(i===5)assert.match(csv,/دولار/)
  }
 },1366,830)
 await run('projected total is the final point','u-super','platform-usage',async(p,click)=>{
  await p.getByRole('tab',{name:'محاكي التكلفة'}).click();await click('20')
  const chart=p.locator('.projection .days');await chart.press('End')
  const val=(await p.locator('.projection .days-foot b').innerText()).split(': ').at(-1)
  assert.ok((await chart.getAttribute('aria-label')).includes('المجموع '+val+'،'))
 },1280,850)
 for(const lang of ['ar','en']){
  const t=(a,b)=>lang==='ar'?a:b
  for(const kind of ['offer','product']){
   await run('compare '+kind+' '+lang,null,kind==='offer'?'v-offers':'v-product-p1',async(p,click)=>{
    await click(kind==='offer'?t('قارن عرضين','Compare offers'):t('قارن منتجين','Compare products'))
    const pair=p.locator('.compare-pair'),fields=pair.locator('select')
    await fields.first().waitFor()
    assert.notEqual(await fields.first().inputValue(),await fields.last().inputValue())
    assert.equal(await pair.locator('.compare-price').count(),2)
    assert.ok(await pair.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    if(await fields.last().locator('option').count()>1)await fields.last().selectOption({index:1})
    const id=await fields.last().inputValue()
    await pair.getByRole('button',{name:t('التفاصيل','Details')}).last().click()
    await p.waitForURL('**/#v-'+kind+'-'+id)
    await p.locator('.dlg').waitFor({state:'hidden'})
   },360,640,lang)
  }
  await run('scan next without a second redemption '+lang,'u-cash','shop-redeem',async(p,click)=>{
   await click(t('وضع الكاشير السريع','Quick mode'));await click(t('امسح QR','Scan QR'))
   await p.locator('.dlg .tile').first().click()
   await p.locator('[data-result=valid]').waitFor()
   await click(t('أكّد الاستخدام','Confirm redemption'));await p.locator('[data-result=done]').waitFor()
   const before=(await data(p)).coupons.filter(c=>c.status==='redeemed').length
   await click(t('امسح التالي','Scan next'));await p.locator('.dlg .tile').first().waitFor()
   assert.equal((await data(p)).coupons.filter(c=>c.status==='redeemed').length,before)
  },360,640,lang)
  await run('draft centre reopens typed values '+lang,'u-s22','shop-home',async(p,click)=>{
   await click(t('انشر عرضًا بدقيقة','Quick offer'));await title(p).fill('QA offer')
   await click(t('احفظ مسودة','Save draft'));await p.locator('.dlg').waitFor({state:'hidden'})
   await nav(p,'shop-offers');await click(t('المسودات','Drafts'))
   await p.locator('.dlg .lines > div').filter({hasText:'QA offer'}).getByRole('button').click()
   assert.equal(await title(p).inputValue(),'QA offer')
  },375,740,lang)
  await run('store visibility cancel and apply '+lang,'u-admin','admin-stores',async(p,click)=>{
   const original=await data(p)
   await click(t('إدارة ظهور عدة محلات','Manage store visibility'))
   const list=p.locator('.store-batch')
   await list.locator('input[type=checkbox]').first().check()
   await list.locator('input[type=checkbox]').nth(1).check()
   await list.locator('.main').click()
   await p.keyboard.press('Escape')
   assert.deepEqual((await data(p)).stores,original.stores)
   await list.locator('.main').click()
   await p.locator('.dlg textarea').last().fill('Temporary closure')
   await p.locator('.dlg .main').last().click()
   await p.locator('.store-batch').waitFor({state:'hidden'})
   const after=await data(p)
   const changed=after.stores.filter(s=>original.stores.find(x=>x.id===s.id).status!==s.status)
   assert.equal(changed.length,2);assert.ok(changed.every(s=>s.mallId==='m1'&&s.status==='suspended'))
   assert.deepEqual(after.subs,original.subs)
  },390,844,lang)
  await run('report metric supports keyboard scrolling '+lang,'u-admin','admin-reports',async p=>{
   await p.locator('main .stat').first().click()
   const panel=p.locator('.dlg .in')
   await panel.waitFor()
   assert.equal(await panel.getAttribute('tabindex'),'0')
   await panel.focus();await p.keyboard.press('End')
   await p.waitForFunction(()=>{const el=document.querySelector('.dlg .in');return el.scrollTop>0||el.scrollHeight<=el.clientHeight})
   await p.keyboard.press('Escape');await panel.waitFor({state:'hidden'})
  },360,568,lang)
  await run('budget per mall and limit action '+lang,'u-super','platform-usage',async p=>{
   await p.locator('#cm').selectOption('m1')
   const budget=p.locator('.month-budget')
   await budget.locator('.budget-values').waitFor()
   assert.equal(await budget.locator('.budget-values bdi').count(),3)
   assert.ok((await budget.innerText()).includes(await p.locator('#cm option:checked').innerText()))
   await budget.locator('button').click()
   assert.equal(await p.getByRole('tab',{name:t('الحدود والتنبيهات','Limits & alerts')}).getAttribute('aria-selected'),'true')
  },360,640,lang)
 }
}finally{await browser.close();server.close()}
console.log({passed,failed});if(failed)process.exitCode=1
