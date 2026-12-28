/** ترجمة نصوص البيانات التجريبية. تُحذف مع البيانات التجريبية عند ربط الخادم */
const W: Record<string, string> = {
  'مالك المنصة': 'Platform owner', 'ليان مدير': 'Layan (manager)', 'سامر مالية': 'Samer (finance)', 'هبة محتوى': 'Hiba (content)', 'أبو كريم': 'Abu Karim', 'رنا': 'Rana', 'يزن': 'Yazan', 'عمر': 'Omar', 'مدير الكرمل': 'Karmel manager', 'زائر': 'Visitor',
  'تفعيل': 'Activated', 'تجربة': 'Trial', 'تجديد': 'Renewed', 'إيقاف': 'Suspended', 'استئناف': 'Resumed', 'إلغاء': 'Cancelled', 'اشتراك 3 أشهر': '3-month subscription', 'تجديد 3 أشهر': '3-month renewal',
  'نموذج سريع أ': 'Fast model A', 'نموذج أقوى أ': 'Stronger model A', 'نموذج سريع ب': 'Fast model B', 'نموذج سريع ج': 'Fast model C', 'تجريبي': 'Mock',
  'الصورة غير واضحة. أرسل صورة بإضاءة أفضل.': 'The photo is unclear. Send one with better lighting.', 'السعر قبل الخصم لا يطابق سعر المنتج في القائمة.': 'The original price does not match the menu price.', 'نريد الظهور صباحًا': 'We would like to appear in the morning',
  'لأي ساعة فاتحين ليلة العيد؟': 'How late are you open on Eid eve?', 'في موقف قريب لكرسي متحرك؟': 'Is there wheelchair parking nearby?', 'كيف أرجّع بضاعة؟': 'How do I return an item?', 'شو كلمة سر الواي فاي؟': 'What is the Wi-Fi password?',
  'متى يفتح المول؟': 'When does the mall open?', 'المواقف بفلوس؟': 'Is parking paid?', 'كيف أستخدم الكوبون؟': 'How do I use a coupon?',
  'المصعد بطيء': 'The elevator is slow', 'انتظرنا 5 دقائق مساء الخميس.': 'We waited 5 minutes on Thursday evening.', 'إضافة طابق ثالث': 'Adding a third floor', 'نحتاج مساعدة في إضافة الطابق الجديد.': 'We need help adding the new floor.', 'اللافتة تقول عند المصعد': 'The sign says it is by the elevator',
  'المصلى وين؟': 'Where is the prayer room?', 'مصلى: الطابق الثالث، آخر الممر.': 'Prayer room: third floor, end of the corridor.', 'غدا لشخصين بأقل من 80 شيكل': 'Lunch for two under 80 ILS', 'لقيت لك 3 خيارات، ضمن 80 شيكل.': 'I found 3 options within ₪80.', 'في صيدلية بالمول؟': 'Is there a pharmacy?', 'ما عندي معلومة مؤكدة عن هذا، وما بدي أخمّن.': 'I have no confirmed information on that and I will not guess.', 'معي 200، بدي حذاء رياضي': 'I have 200, need running shoes', 'لقيت لك خيارين، ضمن 200 شيكل.': 'I found 2 options within ₪200.', 'قهوة قريبة': 'Coffee nearby', 'لقيت لك خيارًا واحدًا.': 'I found 1 option.', 'معطف شتوي رخيص': 'Cheap winter coat',
  'محل ألعاب إلكترونية': 'Video game store', 'صيدلية': 'Pharmacy', 'تصليح موبايل': 'Phone repair', 'مطعم نباتي': 'Vegetarian restaurant', 'بيتزا': 'Pizza', 'قهوة': 'Coffee', 'أحذية': 'Shoes', 'كنافة': 'Knafeh', 'ألعاب': 'Toys', 'عطر': 'Perfume', 'موبايل': 'Phones',
  'طلب تجديد الاشتراك': 'Subscription renewal request',
  'برجر الركن': 'Corner Burger', 'عطور مسك': 'Musk Perfumes', 'محمصة رُكن': 'Rukn Roastery', 'خطوة': 'Khatwa Shoes', 'دار نسيج': 'Dar Naseej', 'بيت القطن': 'Cotton House', 'فرن الحارة': 'Furn Al-Hara', 'حلويات ورد': 'Ward Sweets', 'مطبخ ستّي': "Sitti's Kitchen", 'ساحة اللعب': 'Play Yard', 'زيت وزعتر': 'Zeit & Zaatar', 'بيتزا الكرمل': 'Karmel Pizza', 'برو': 'Pro', 'أساسي': 'Basic',
};
const word = (s: string) => W[s] ?? s;
export const demoEn = (s: string): string => {
  if (W[s]) return W[s];
  let m = s.match(/^صاحب (.+)$/); if (m) return `Owner of ${word(m[1])}`;
  m = s.match(/^(.+)، (.+)$/); if (m && (W[m[1]] || W[m[2]] || /^صاحب /.test(m[1]))) return `${demoEn(m[1])}, ${demoEn(m[2])}`;
  m = s.match(/^اشتراك (.+)، (\d+) أشهر$/); if (m) return `${word(m[1])} subscription, ${m[2]} months`;
  m = s.match(/^تجديد (.+)، (\d+) أشهر$/); if (m) return `${word(m[1])} renewal, ${m[2]} months`;
  m = s.match(/^تمديد (\d+) يومًا$/); if (m) return `Extended ${m[1]} days`;
  m = s.match(/^طلب اشتراك (.+)$/); if (m) return `${word(m[1])} plan request`;
  m = s.match(/^تبديل مع (.+)$/); if (m) return `Swapped with ${word(m[1])}`;
  return s;
};
