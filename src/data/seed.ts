/** بيانات تجريبية ثابتة المعرّفات. كل التواريخ نسبية ليوم التشغيل. */
import { addMonths, DAY, dayKey, startOfDay } from '../domain/rules';
import type { Category, DB, Facility, Feature, Floor, Hours, ID, Mall, Offer, Product, Stat, Store, Txt, User } from '../domain/types';

const T = (ar: string, en: string): Txt => ({ ar, en });
/** متوسط رموز السؤال الواحد في البيانات التجريبية */
export const TOK = { in: 900, out: 620 };
export const DB_VERSION = 7;
export const upperFloors: Floor[] = [
  { id: 'f4', mallId: 'm1', level: 4, name: T('الطابق الرابع', 'Fourth floor') },
  { id: 'f5', mallId: 'm1', level: 5, name: T('الطابق الخامس', 'Fifth floor') },
];
const HOURS: Hours = { open: '10:00', close: '22:00', friOpen: '14:00', friClose: '23:00' };
const ALL: Feature[] = ['profile', 'products', 'offers', 'coupons', 'ai', 'analytics'];

type S = [id: ID, floor: number, unit: number, ar: string, en: string, cat: string, sub: number | null, color: string, way: Txt, desc: Txt];
const W = { l1: T('يسار المدخل، أول محل', 'Left of the entrance, first shop'), r1: T('يمين المصعد، أول محل', 'Right of the elevator, first shop'), r2: T('يمين المصعد، ثاني محل', 'Right of the elevator, second shop'), r3: T('يمين المصعد، آخر محل', 'Right of the elevator, last shop'), l: T('يسار المصعد، أول محل', 'Left of the elevator, first shop'), e: T('يسار المصعد، آخر الممر', 'Left of the elevator, end of the corridor'), m: T('مقابل المدخل الرئيسي', 'Opposite the main entrance') };
const no = T('', '');
// sub = عدد الأيام حتى نهاية الاشتراك، سالب = انتهى، null = لم يشترك
const SHOPS: S[] = [
  ['s01', 0, 1, 'برجر الركن', 'Corner Burger', 'food', 16, '#F0381B', W.m, T('برجر طازج على الفحم وبطاطا مقرمشة.', 'Charcoal burgers and crisp fries.')],
  ['s02', 0, 2, 'صرافة السوق', 'Market Exchange', 'services', null, '#5E4A55', W.r1, no],
  ['s03', 0, 3, 'زهور ليلك', 'Lilac Flowers', 'gifts', null, '#5E4A55', W.r2, no],
  ['s04', 0, 4, 'عطور مسك', 'Musk Perfumes', 'beauty', 38, '#8A2645', W.l, T('عطور شرقية وفرنسية بأحجام مختلفة.', 'Oriental and French perfumes in several sizes.')],
  ['s05', 0, 5, 'محمصة رُكن', 'Rukn Roastery', 'coffee', 83, '#C9761C', W.l1, T('قهوة مختصة تُحمّص يوميًا.', 'Specialty coffee, roasted daily.')],
  ['s11', 1, 1, 'نظارات رؤيا', 'Roya Optics', 'services', null, '#5E4A55', W.r1, no],
  ['s12', 1, 2, 'ساعات تِك', 'Tick Watches', 'gifts', null, '#5E4A55', W.r2, no],
  ['s13', 1, 3, 'خطوة', 'Khatwa Shoes', 'shoes', 63, '#1F6B57', W.r3, T('أحذية رياضية ويومية لكل العائلة.', 'Sport and everyday shoes for the family.')],
  ['s14', 1, 4, 'دار نسيج', 'Dar Naseej', 'fashion', 9, '#275D8C', W.l, T('ملابس شتوية ومعاطف.', 'Winter wear and coats.')],
  ['s15', 1, 5, 'بيت القطن', 'Cotton House', 'fashion', -12, '#275D8C', W.e, T('ملابس قطنية ومنزلية.', 'Cotton clothing and homewear.')],
  ['s21', 2, 1, 'عصير ومزاج', 'Juice & Mood', 'coffee', null, '#5E4A55', W.r1, no],
  ['s22', 2, 2, 'فرن الحارة', 'Furn Al-Hara', 'food', 85, '#F0381B', W.r2, T('بيتزا ومناقيش من فرن الحطب.', 'Pizza and manaqish from a wood-fired oven.')],
  ['s23', 2, 3, 'حلويات ورد', 'Ward Sweets', 'coffee', 6, '#B64A66', W.r3, T('كنافة وكيك طازج.', 'Fresh knafeh and cakes.')],
  ['s24', 2, 4, 'كتب وقهوة', 'Books & Coffee', 'gifts', null, '#5E4A55', W.l, no],
  ['s25', 2, 5, 'مطبخ ستّي', "Sitti's Kitchen", 'food', 41, '#C9761C', W.e, T('أكل بيتي يومي.', 'Daily home cooking.')],
  ['s31', 3, 1, 'سينما الضوء', 'Light Cinema', 'kids', null, '#5E4A55', W.r1, no],
  ['s32', 3, 2, 'ساحة اللعب', 'Play Yard', 'kids', 50, '#C9761C', W.r2, T('ألعاب وورش للأطفال من 3 إلى 12 سنة.', 'Games and workshops for ages 3 to 12.')],
  ['s33', 3, 3, 'نادي نَفَس', 'Nafas Gym', 'services', null, '#5E4A55', W.r3, no],
  ['s34', 3, 4, 'زيت وزعتر', 'Zeit & Zaatar', 'food', 27, '#1F6B57', W.l, T('فلافل وحمص وفطور فلسطيني.', 'Falafel, hummus and Palestinian breakfast.')],
];
const CATS: [string, string, string, string, string, string | null][] = [
  ['food', 'أكل', 'Food', 'pizza', 'اكل غدا عشا فطور جوعان مطعم بيتزا برجر فلافل food lunch dinner hungry eat pizza burger', null],
  ['coffee', 'قهوة وحلويات', 'Coffee & sweets', 'coffee', 'قهوه كافي كوفي كيك حلويات كنافه coffee cake sweets dessert', null],
  ['shoes', 'أحذية', 'Shoes', 'shoes', 'حذاء احذيه كوتشي بوط shoes sneakers boots', null],
  ['fashion', 'ملابس', 'Fashion', 'coat', 'ملابس اواعي معطف جاكيت قميص clothes coat jacket fashion', null],
  ['kids', 'أطفال وترفيه', 'Kids & fun', 'kids', 'اطفال ولاد طفل العاب ورشه سينما ابني بنتي kids children cinema play', null],
  ['beauty', 'عطور وجمال', 'Beauty', 'perfume', 'عطر عطور برفان مكياج perfume beauty makeup', null],
  ['gifts', 'هدايا وكتب', 'Gifts & books', 'gift', 'هديه هدايا ورد زهور ساعه كتاب gift flowers watch book', null],
  ['services', 'خدمات', 'Services', 'service', 'صرافه نظارات نادي جيم خدمات exchange glasses gym services', null],
];
type P = [id: ID, store: ID, ar: string, en: string, price: number, img: string, kw: string, stock?: 'out', mod?: 'pending' | 'rejected'];
const PRODUCTS: P[] = [
  ['p1', 's22', 'بيتزا كبيرة ومشروبان', 'Large pizza & 2 drinks', 100, 'pizza', 'بيتزا pizza غدا عشا'], ['p2', 's22', 'مناقيش جبنة، حبتان', 'Two cheese manaqish', 18, 'pizza', 'مناقيش فطور جبنه manaqish breakfast'],
  ['p3', 's22', 'سلطة خضراء', 'Green salad', 15, 'falafel', 'سلطه خفيف salad', 'out'], ['p4', 's22', 'بيتزا خضار', 'Veggie pizza', 55, 'pizza', 'بيتزا نباتي pizza vegetarian', undefined, 'rejected'],
  ['p5', 's01', 'وجبتا برجر', 'Two burger meals', 78, 'burger', 'برجر burger غدا عشا'], ['p6', 's01', 'برجر دجاج', 'Chicken burger', 34, 'burger', 'برجر دجاج chicken burger'],
  ['p7', 's34', 'صحن فلافل وحمص', 'Falafel & hummus plate', 45, 'falafel', 'فلافل حمص falafel hummus غدا فطور'], ['p8', 's25', 'مقلوبة دجاج لشخصين', 'Chicken maqluba for two', 75, 'rice', 'مقلوبه دجاج maqluba rice غدا'],
  ['p9', 's05', 'قهوة وقطعة كيك', 'Coffee & cake', 28, 'coffee', 'قهوه كيك coffee cake'], ['p10', 's05', 'لاتيه مثلج', 'Iced latte', 16, 'coffee', 'قهوه لاتيه latte iced'],
  ['p11', 's13', 'حذاء جري خفيف', 'Light running shoe', 260, 'shoes', 'حذاء رياضي جري running shoe'], ['p12', 's13', 'حذاء مدرسي', 'School shoe', 120, 'shoes', 'حذاء مدرسه اطفال school shoe'],
  ['p13', 's14', 'معطف شتوي', 'Winter coat', 240, 'coat', 'معطف جاكيت coat winter'], ['p14', 's32', 'ورشة رسم للأطفال', 'Kids drawing workshop', 40, 'kids', 'ورشه رسم drawing workshop'],
  ['p15', 's04', 'عطر مسك 50 مل', 'Musk perfume 50 ml', 150, 'perfume', 'عطر مسك perfume musk'], ['p16', 's23', 'كنافة نابلسية', 'Nablus knafeh', 14, 'sweet', 'كنافه حلو knafeh sweet'],
  ['p17', 's15', 'بيجاما قطن', 'Cotton pyjamas', 90, 'coat', 'بيجاما قطن pyjamas cotton'], ['p18', 's34', 'فطور فلسطيني', 'Palestinian breakfast', 38, 'falafel', 'فطور breakfast', undefined, 'pending'],
];
type O = [id: ID, store: ID, product: ID, type: Offer['type'], value: number, from: number, to: number, qty: number, mod?: 'pending' | 'rejected' | 'draft', pub?: 'paused', ar?: string, en?: string];
const OFFERS: O[] = [
  ['o1', 's22', 'p1', 'price', 69, -4, 3, 80], ['o2', 's01', 'p5', 'price', 62, -6, 5, 60], ['o3', 's05', 'p9', 'price', 19, -2, 9, 120], ['o4', 's13', 'p11', 'price', 189, -8, 1, 25],
  ['o5', 's14', 'p13', 'percent', 50, -3, 6, 30], ['o6', 's32', 'p14', 'price', 25, -1, 2, 20], ['o7', 's04', 'p15', 'amount', 40, -5, 12, 40], ['o8', 's23', 'p16', 'bogo', 0, -1, 4, 50, undefined, undefined, 'كنافة: اشترِ واحدة وخذ الثانية', 'Knafeh: buy one get one'],
  ['o9', 's22', 'p2', 'percent', 20, 0, 7, 100, 'pending'], ['o10', 's34', 'p7', 'price', 39, 0, 5, 40, 'pending'], ['o11', 's13', 'p12', 'percent', 25, 2, 12, 40], ['o12', 's22', 'p1', 'price', 75, -30, -9, 60, undefined, undefined, 'بيتزا عائلية', 'Family pizza'],
  ['o13', 's15', 'p17', 'percent', 30, -20, 20, 30], ['o14', 's25', 'p8', 'price', 60, 0, 6, 30, 'rejected'], ['o15', 's05', 'p10', 'price', 12, -3, 8, 90, undefined, 'paused'],
];

export function seed(now = Date.now()): DB {
  const today = startOfDay(now), d = (x: number) => today + x * DAY;
  const mall = (id: ID, name: Txt, city: Txt, color: string, start: number, fee: number): Mall => ({
    id, name, city, status: 'active', color, logo: '', hours: { ...HOURS }, currency: 'ILS', timezone: 'Asia/Hebron', langs: ['ar', 'en'], parking: T('مواقف مجانية تحت المبنى، 200 سيارة', 'Free underground parking, 200 cars'), phone: '02 000 0000', email: `info@${id}.example`,
    saasStart: d(start), saasEnd: addMonths(d(start), 12), annualFee: fee, platformCap: 60, flags: { events: true, favorites: true, trials: true, sponsored: true, english: true }, whiteLabel: { appName: 'ICON AI', hideBrand: false },
    notify: { approvals: true, payments: true, budget: true, complaints: true }, privacy: { keepDays: 90, anonymize: true },
  });
  const malls = [mall('m1', T('آيكون مول', 'ICON Mall'), T('رام الله', 'Ramallah'), '#4B0D22', -200, 1500), mall('m2', T('سوق الكرمل', 'Karmel Market'), T('نابلس', 'Nablus'), '#1F6B57', -340, 1500)];
  const FN = [T('الطابق الأرضي', 'Ground floor'), T('الطابق الأول', 'First floor'), T('الطابق الثاني', 'Second floor'), T('الطابق الثالث', 'Third floor')];
  const floors: Floor[] = [...FN.map((name, i) => ({ id: `f${i}`, mallId: 'm1', level: i, name })), ...upperFloors, ...FN.slice(0, 2).map((name, i) => ({ id: `g${i}`, mallId: 'm2', level: i, name }))];
  const categories: Category[] = ['m1', 'm2'].flatMap((m) => CATS.slice(0, m === 'm1' ? 8 : 4).map(([id, ar, en, icon, keywords, parentId], i) => ({ id: m === 'm1' ? id : `k${id}`, mallId: m, name: T(ar, en), icon, keywords, parentId, order: i, active: true })));
  const base = { hours: HOURS, holidays: [], closedUntil: null, closedNote: '', patch: null, move: null, logo: '', cover: '' };
  const stores: Store[] = SHOPS.map(([id, f, unit, ar, en, cat, sub, color, way, desc], i) => ({ ...base, hours: { ...HOURS }, holidays: [], id, mallId: 'm1', name: T(ar, en), desc, phone: sub === null ? '' : `02 000 00${10 + i}`, color, catId: cat, floorId: `f${f}`, unit, way, status: 'active', ownerId: sub === null ? null : `u-${id}`, createdAt: d(-180 + i * 4) }));
  stores.push({ ...base, holidays: [], id: 's90', mallId: 'm1', name: T('ألوان للألعاب', 'Alwan Toys'), desc: T('ألعاب تعليمية.', 'Educational toys.'), phone: '02 000 0090', color: '#275D8C', catId: 'kids', floorId: 'f3', unit: 5, way: W.e, status: 'pending', ownerId: null, createdAt: d(-1) });
  stores.push({ ...base, holidays: [], id: 'z01', mallId: 'm2', name: T('بيتزا الكرمل', 'Karmel Pizza'), desc: T('بيتزا على الطريقة الإيطالية.', 'Italian-style pizza.'), phone: '09 000 0001', color: '#1F6B57', catId: 'kfood', floorId: 'g0', unit: 1, way: W.m, status: 'active', ownerId: 'u-z01', createdAt: d(-90) });
  stores.push({ ...base, holidays: [], id: 'z02', mallId: 'm2', name: T('أحذية المدينة', 'City Shoes'), desc: no, phone: '', color: '#5E4A55', catId: 'kshoes', floorId: 'g1', unit: 3, way: W.r3, status: 'active', ownerId: null, createdAt: d(-80) });

  const user = (id: ID, name: string, phone: string, role: User['role'], mallId: ID | null, storeId: ID | null = null): User => ({ id, name, phone, email: '', role, mallId, storeId, active: true, perms: null, createdAt: d(-150), notify: { offers: true, billing: true, coupons: true } });
  const users: User[] = [
    user('u-super', 'مالك المنصة', '0590000001', 'super', null), user('u-admin', 'ليان مدير', '0590000002', 'admin', 'm1'), user('u-fin', 'سامر مالية', '0590000003', 'finance', 'm1'), user('u-mod', 'هبة محتوى', '0590000004', 'moderator', 'm1'),
    ...stores.filter((s) => s.ownerId).map((s, i) => user(s.ownerId!, s.id === 's22' ? 'أبو كريم' : `صاحب ${s.name.ar}`, s.id === 's22' ? '0590000005' : `05900001${String(i).padStart(2, '0')}`, 'owner', s.mallId, s.id)),
    user('u-emp', 'رنا', '0590000006', 'employee', 'm1', 's22'), user('u-cash', 'يزن', '0590000007', 'cashier', 'm1', 's22'), user('u-cash2', 'عمر', '0590000008', 'cashier', 'm1', 's01'), user('u-admin2', 'مدير الكرمل', '0590000009', 'admin', 'm2'),
  ];
  const mod = { reason: '', patch: null, versions: [] };
  const products: Product[] = PRODUCTS.map(([id, storeId, ar, en, price, image, keywords, stock, m]) => ({ ...mod, versions: [], id, mallId: 'm1', storeId, name: T(ar, en), serves: ['p1','p5','p8'].includes(id) ? 2 : undefined, catId: stores.find((s) => s.id === storeId)!.catId, price, image, keywords, stock: stock ?? 'in', mod: m ?? 'approved', pub: 'active', reason: m === 'rejected' ? 'الصورة غير واضحة. أرسل صورة بإضاءة أفضل.' : '', updatedAt: d(-20) }));
  products.push({ ...mod, versions: [], id: 'zp1', mallId: 'm2', storeId: 'z01', name: T('بيتزا مارغريتا', 'Margherita pizza'), catId: 'kfood', price: 50, image: 'pizza', keywords: 'بيتزا pizza', stock: 'in', mod: 'approved', pub: 'active', updatedAt: d(-20) });
  const offers: Offer[] = OFFERS.map(([id, storeId, productId, type, value, from, to, qty, m, pub, ar, en]) => {
    const p = products.find((x) => x.id === productId)!, after = type === 'percent' ? p.price * (1 - value / 100) : type === 'amount' ? p.price - value : type === 'bogo' ? p.price : value;
    return { ...mod, versions: [], id, mallId: 'm1', storeId, productId, title: ar ? T(ar, en!) : p.name, type, value, before: p.price, after, start: d(from) + 10 * 36e5, end: d(to) + 22 * 36e5, terms: T('كوبون واحد لكل زائر. لا يُجمع مع عرض آخر.', 'One coupon per visitor. Cannot be combined with other offers.'), qty, perVisitor: 1, image: p.image, mod: m ?? 'approved', pub: pub ?? 'active', reason: m === 'rejected' ? 'السعر قبل الخصم لا يطابق سعر المنتج في القائمة.' : '', updatedAt: d(from) };
  });
  offers.push({ ...mod, versions: [], id: 'zo1', mallId: 'm2', storeId: 'z01', productId: 'zp1', title: T('بيتزا مارغريتا', 'Margherita pizza'), type: 'price', value: 35, before: 50, after: 35, start: d(-3), end: d(8), terms: T('كوبون واحد لكل زائر.', 'One coupon per visitor.'), qty: 40, perVisitor: 1, image: 'pizza', mod: 'approved', pub: 'active', updatedAt: d(-3) });

  const plans = ['m1', 'm2'].map((m) => ({ id: `pl-${m}`, mallId: m, name: T('برو', 'Pro'), price: 150, months: 3, features: [...ALL], active: true, trialDays: 14, remindDays: 10 }));
  plans.push({ id: 'pl-lite', mallId: 'm1', name: T('أساسي', 'Basic'), price: 80, months: 3, features: ['profile', 'products', 'ai'], active: true, trialDays: 0, remindDays: 7 });
  const db: DB = {
    v: DB_VERSION, seq: 100, offset: 0, malls, floors, categories, stores, users, products, offers, plans, coupons: [], attempts: [], subs: [], invoices: [], payments: [], receipts: [], convs: [], reports: [], usage: [], logs: [], campaigns: [], notices: [], stats: [], audit: [], tickets: [], visitors: [], saas: [],
    ai: malls.map((m) => ({ mallId: m.id, enabled: true, langs: ['ar', 'en'], style: 'dialect', max: 3, preferNear: true, fairRotation: true, suggestDirectory: true, sponsored: false, hidden: [], monthly: 60, daily: 5, perSession: 0.25, warnAt: 80 })),
    zones: [{ id: 'zn1', mallId: 'm1', floorId: 'f0', name: T('البهو الرئيسي', 'Main lobby') }, { id: 'zn2', mallId: 'm1', floorId: 'f2', name: T('ساحة المطاعم', 'Food court') }, { id: 'zn3', mallId: 'm2', floorId: 'g0', name: T('الساحة', 'Plaza') }],
    entrances: [{ id: 'en1', mallId: 'm1', floorId: 'f0', name: T('المدخل الرئيسي', 'Main entrance'), open: true }, { id: 'en2', mallId: 'm1', floorId: 'f0', name: T('مدخل المواقف', 'Parking entrance'), open: true }, { id: 'en3', mallId: 'm2', floorId: 'g0', name: T('المدخل الشمالي', 'North entrance'), open: true }],
    facilities: ([['f0', 'wc', 'حمامات', 'Restrooms', 'خلف خدمة الزبائن', 'Behind customer service'], ['f0', 'atm', 'صراف آلي', 'ATM', 'عند المدخل الرئيسي', 'By the main entrance'], ['f0', 'service', 'خدمة الزبائن', 'Customer service', '', ''], ['f0', 'parking', 'المواقف', 'Parking', 'مجانية، والدخول من الشارع الخلفي', 'Free, enter from the back street'], ['f0', 'elevator', 'المصعد', 'Elevator', 'وسط المبنى', 'Centre of the building'], ['f0', 'wheelchair', 'مدخل كرسي متحرك', 'Wheelchair entrance', 'المدخل الرئيسي', 'Main entrance'], ['f1', 'nursing', 'غرفة رضاعة', 'Nursing room', '', ''], ['f2', 'wc', 'حمامات', 'Restrooms', 'بجانب ساحة المطاعم', 'Next to the food court'], ['f3', 'prayer', 'مصلى', 'Prayer room', 'آخر الممر', 'End of the corridor'], ['f3', 'wc', 'حمامات', 'Restrooms', '', '']] as [ID, Facility['type'], string, string, string, string][]).map(([floorId, type, ar, en, na, ne], i) => ({ id: `fa${i}`, mallId: 'm1', floorId, type, name: T(ar, en), note: T(na, ne), active: true })),
    qrs: [['q1', 'f0', 'المدخل الرئيسي', 'Main entrance', 'main-gate'], ['q2', 'f0', 'خدمة الزبائن', 'Customer service', 'service'], ['q3', 'f1', 'مصعد الأول', 'First floor elevator', 'floor-1-lift'], ['q4', 'f2', 'بوابة أ، الثاني', 'Second floor gate A', 'floor-2-gate-a'], ['q5', 'f3', 'مصعد الثالث', 'Third floor elevator', 'floor-3-lift']].map(([id, floorId, ar, en, zone]) => ({ id, mallId: 'm1', floorId, name: T(ar, en), zone, enabled: true })),
    unanswered: [['لأي ساعة فاتحين ليلة العيد؟', 11], ['في موقف قريب لكرسي متحرك؟', 7], ['كيف أرجّع بضاعة؟', 5], ['شو كلمة سر الواي فاي؟', 4]].map(([q, count], i) => ({ id: `un${i}`, mallId: 'm1', q: String(q), count: Number(count), status: 'open', at: d(-i) })),
    knowledge: ([['mall', 'متى يفتح المول؟', 'المول مفتوح يوميًا من 10 صباحًا إلى 10 مساءً، والجمعة من 2 ظهرًا إلى 11 ليلًا.', 'Open daily 10am to 10pm, Fridays 2pm to 11pm.', 'ساعه تفتح دوام المول الجمعه فاتحين مفتوح open hours mall friday'], ['faq', 'المواقف بفلوس؟', 'المواقف مجانية لكل الزوار، والدخول من الشارع الخلفي.', 'Parking is free. Enter from the back street.', 'مواقف موقف سياره كراج مجاني فلوس parking free car'], ['faq', 'كيف أستخدم الكوبون؟', 'افتح "كوبوناتي" وأرِ الكاشير الرقم أو الرمز قبل الدفع.', 'Open My Coupons and show the cashier the code before paying.', 'كوبون استخدم استعمل كيف coupon use how']] as ['mall' | 'faq', string, string, string, string][]).map(([type, q, ar, en, keywords], i) => ({ id: `kn${i}`, mallId: 'm1', type, q, a: T(ar, en), keywords, status: 'published', versions: [], updatedAt: d(-30) })),
    events: [{ id: 'ev1', mallId: 'm1', floorId: 'f0', title: T('موسيقى حيّة في البهو', 'Live music in the lobby'), desc: T('عزف عود مباشر، والدخول مجاني.', 'Live oud, free entry.'), start: d(2) + 18 * 36e5, end: d(2) + 20 * 36e5, active: true }, { id: 'ev2', mallId: 'm1', floorId: 'f3', title: T('ورشة رسم للأطفال', 'Kids drawing workshop'), desc: T('من 5 إلى 10 سنوات، والمقاعد محدودة.', 'Ages 5 to 10, limited seats.'), start: d(4) + 17 * 36e5, end: d(4) + 19 * 36e5, active: true }],
    providers: [{ id: 'anthropic', name: 'Anthropic', label: 'تجريبي', keyMask: 'mock-••••-7F2A', conn: 'ok', testedAt: d(-1), enabled: true, simulate: 'ok' }, { id: 'openai', name: 'OpenAI', label: 'تجريبي', keyMask: 'mock-••••-19C4', conn: 'untested', testedAt: null, enabled: true, simulate: 'unavailable' }, { id: 'google', name: 'Google', label: 'تجريبي', keyMask: '', conn: 'untested', testedAt: null, enabled: false, simulate: 'failed' }],
    models: [{ id: 'fast-a', providerId: 'anthropic', name: 'نموذج سريع أ', inPrice: 1, outPrice: 5, speed: 5 }, { id: 'smart-a', providerId: 'anthropic', name: 'نموذج أقوى أ', inPrice: 3, outPrice: 15, speed: 3 }, { id: 'fast-b', providerId: 'openai', name: 'نموذج سريع ب', inPrice: 1, outPrice: 6, speed: 4 }, { id: 'fast-c', providerId: 'google', name: 'نموذج سريع ج', inPrice: 0.5, outPrice: 3, speed: 4 }],
    platform: { primary: 'fast-a', fallback: 'fast-b', ceiling: 150, autoFallback: true, services: [['api', 'الخادم', 'API server', 'up', 42], ['db', 'قاعدة البيانات', 'Database', 'up', 8], ['ai', 'مزود الذكاء', 'AI provider', 'up', 610], ['sms', 'رسائل الرموز', 'SMS codes', 'slow', 2900], ['files', 'الصور', 'Image storage', 'up', 65]].map(([id, ar, en, status, ms]) => ({ id: String(id), name: T(String(ar), String(en)), status: status as 'up' | 'slow', ms: Number(ms) })) },
  };
  // الاشتراكات والفواتير والسندات
  let inv = 1030, rc = 1030;
  const bill = (storeId: ID, mallId: ID, left: number, plan: string) => {
    const end = d(left), start = addMonths(end, -3), id = `sub-${storeId}`;
    db.subs.push({ id, mallId, storeId, planId: plan, start, end, status: 'active', log: [{ at: start, by: 'ليان مدير', what: 'تفعيل' }] });
    const i = { id: `inv-${storeId}`, no: `INV-${++inv}`, mallId, storeId, subId: id, desc: 'اشتراك 3 أشهر', amount: 150, issued: start, due: start + 7 * DAY, void: false };
    db.invoices.push(i);
    const bank = inv % 2 === 0;
    const p = { id: `pay-${storeId}`, mallId, storeId, invoiceId: i.id, amount: 150, method: bank ? 'bank' as const : 'cash' as const, ref: bank ? `TR-${inv}77` : '', at: start + DAY, by: 'u-fin', reversedBy: null, reverses: null, reason: '' };
    db.payments.push(p);
    db.receipts.push({ id: `rc-${storeId}`, no: `RC-${++rc}`, mallId, storeId, paymentId: p.id, invoiceNo: i.no, amount: 150, method: p.method, ref: p.ref, at: p.at, by: 'سامر مالية', kind: 'receipt' });
    if (left < 10) db.invoices.push({ id: `inv2-${storeId}`, no: `INV-${++inv}`, mallId, storeId, subId: id, desc: 'تجديد 3 أشهر', amount: 150, issued: d(left - 7) < now ? d(left - 7) : d(-1), due: end, void: false });
  };
  SHOPS.forEach(([id, , , , , , left]) => left !== null && bill(id, 'm1', left, 'pl-m1'));
  bill('z01', 'm2', 40, 'pl-m2');
  // حركة 60 يومًا، بنمط ثابت لا عشوائي
  const wave = (i: number, k: number) => 1 + ((i * 7 + k * 13) % 5) / 5, push = (i: number, mallId: ID, type: Stat['type'], ref: ID, v: number) => { if (v > 0) db.stats.push({ d: dayKey(d(-i)), mallId, type, ref, n: Math.round(v) }); };
  for (let i = 59; i >= 0; i--) {
    const trend = 1 + (59 - i) / 90;
    offers.forEach((o, k) => { if (o.mod !== 'approved' || d(-i) < startOfDay(o.start) || d(-i) > o.end) return; const v = 14 * wave(i, k) * trend; push(i, o.mallId, 'view', o.id, v); });
    stores.filter((s) => s.ownerId).forEach((s, k) => { push(i, s.mallId, 'visit', s.id, 6 * wave(i, k) * trend); push(i, s.mallId, 'ai', s.id, 4 * wave(i, k + 2) * trend); });
    categories.filter((c) => c.mallId === 'm1').forEach((c, k) => push(i, 'm1', 'ask', c.id, (30 - k * 3) * wave(i, k) * trend / 2));
    db.qrs.forEach((q, k) => push(i, 'm1', 'scan', q.id, (34 - k * 6) * wave(i, k) * trend));
    ['محل ألعاب إلكترونية', 'صيدلية', 'تصليح موبايل', 'مطعم نباتي'].forEach((w, k) => push(i, 'm1', 'miss', w, (i + k) % (k + 2) === 0 ? 2 : 0));
    ['m1', 'm2'].forEach((m) => { const c = m === 'm1' ? Math.round(110 * wave(i, 1) * trend) : 20; db.usage.push({ id: `us-${m}-${i}`, mallId: m, at: Math.min(d(-i) + 20 * 36e5, now - 6e4), n: c, inTok: c * TOK.in, outTok: c * TOK.out, cost: Math.round(c * (TOK.in + TOK.out * 5)) / 1e6, convs: Math.ceil(c / 3), visitors: Math.ceil(c / 4), blocked: 0, model: 'fast-a' }); push(i, m, 'search', 'all', c / 3); });
  }
  // كلمات بحث، وحملات، وآخر طلبات الذكاء: نمط ثابت
  ['بيتزا', 'قهوة', 'أحذية', 'كنافة', 'ألعاب', 'عطر', 'صيدلية', 'موبايل'].forEach((w, k) => { for (let i = 0; i < 30; i++) push(i, 'm1', 'term', w, (9 - k) * wave(i, k) / 1.5); });
  db.campaigns.push(
    { id: 'cp1', mallId: 'm1', storeId: 's05', offerId: 'o3', start: d(0), end: d(7) + 22 * 36e5, mod: 'pending', paused: false, reason: '', note: 'نريد الظهور صباحًا', by: 'صاحب محمصة رُكن', createdAt: now - 5 * 36e5 },
    { id: 'cp2', mallId: 'm1', storeId: 's01', offerId: 'o2', start: d(-14), end: d(-4), mod: 'approved', paused: false, reason: '', note: '', by: 'صاحب برجر الركن', createdAt: d(-15) },
  );
  for (let i = 4; i < 14; i++) push(i, 'm1', 'spon', 'cp2', 12 * wave(i, 2));
  for (let i = 0; i < 60; i++) { const blocked = i % 17 === 9, failed = i % 23 === 7, back = !blocked && !failed && i % 11 === 5, inTok = blocked ? 0 : 780 + (i * 37) % 260, outTok = blocked || failed ? 0 : 480 + (i * 53) % 300; db.logs.push({ id: `lg${i}`, mallId: i % 6 === 4 ? 'm2' : 'm1', at: now - (i + 1) * 43 * 6e4, model: blocked ? '' : back ? 'fast-b' : 'fast-a', inTok, outTok, cost: failed ? 0 : (inTok + outTok * (back ? 6 : 5)) / 1e6, ms: blocked ? 0 : 520 + (i * 71) % 700, status: blocked ? 'blocked' : failed ? 'failed' : back ? 'fallback' : 'ok' }); }
  // كوبونات سابقة
  let cn = 0;
  offers.filter((o) => o.mod === 'approved').forEach((o, k) => {
    const many = Math.min(o.qty - 5, 8 + (k * 5) % 11);
    for (let i = 0; i < many; i++) {
      const at = Math.min(now - 36e5, Math.max(o.start, d(-10)) + i * 5 * 36e5), used = i % 3 !== 2, id = `c${++cn}`;
      if (at < o.start) continue;
      db.coupons.push({ id, code: `${String.fromCharCode(65 + (k % 24))}${(7919 * cn % 90000 + 10000)}`, mallId: o.mallId, storeId: o.storeId, offerId: o.id, visitorId: `old${cn}`, issuedAt: at, expiresAt: o.end, status: used ? 'redeemed' : 'issued', redeemedAt: used ? Math.min(now - 6e5, at + 36e5) : null, redeemedBy: used ? 'u-cash' : null, price: o.after });
      db.stats.push({ d: dayKey(at), mallId: o.mallId, type: 'claim', ref: o.id, n: 1 });
      if (used) db.stats.push({ d: dayKey(at), mallId: o.mallId, type: 'redeem', ref: o.id, n: 1 });
    }
  });
  // محادثات مجهولة الهوية
  const conv = (id: ID, days: number, cat: ID | null, me: string, bot: string) => db.convs.push({ id, mallId: 'm1', visitorId: `old-${id}`, at: d(-days) + 15 * 36e5 > now ? now - 36e5 : d(-days) + 15 * 36e5, catId: cat, qrId: 'q1', lang: 'ar', msgs: [{ id: `${id}a`, me: true, text: me, at: d(-days), cards: [], steps: [], chips: [], cost: 0 }, { id: `${id}b`, me: false, text: bot, at: d(-days), cards: [], steps: [], chips: [], cost: 0.004 }] });
  conv('cv1', 0, 'food', 'غدا لشخصين بأقل من 80 شيكل', 'لقيت لك 3 خيارات، ضمن 80 شيكل.'); conv('cv2', 0, 'services', 'في صيدلية بالمول؟', 'ما عندي معلومة مؤكدة عن هذا، وما بدي أخمّن.'); conv('cv3', 1, 'shoes', 'معي 200، بدي حذاء رياضي', 'لقيت لك خيارين، ضمن 200 شيكل.');
  conv('cv4', 2, 'coffee', 'قهوة قريبة', 'لقيت لك خيارًا واحدًا.'); conv('cv5', 3, null, 'المصلى وين؟', 'مصلى: الطابق الثالث، آخر الممر.'); conv('cv6', 5, 'fashion', 'معطف شتوي رخيص', 'لقيت لك خيارًا واحدًا.');
  db.reports.push({ id: 'rp1', mallId: 'm1', convId: 'cv5', question: 'المصلى وين؟', answer: 'مصلى: الطابق الثالث، آخر الممر.', note: 'اللافتة تقول عند المصعد', status: 'open', at: d(-3), correction: '' });
  db.saas.push({ id: 'sa1', no: 'SaaS-201', mallId: 'm1', amount: 1500, issued: d(-200), due: d(-186), paidAt: d(-190), method: 'bank', ref: 'WT-5521' }, { id: 'sa2', no: 'SaaS-202', mallId: 'm2', amount: 1500, issued: d(-12), due: d(18), paidAt: null, method: '', ref: '' });
  db.notices.push({ id: 'nt1', mallId: 'm1', to: 'admin', type: 'approval', text: T('عرض جديد بانتظار الموافقة: مناقيش جبنة، حبتان', 'New offer awaiting approval: Two cheese manaqish'), at: now - 72e5, read: false, link: 'admin-moderation' }, { id: 'nt2', mallId: 'm1', to: 'u-s22', type: 'rejected', text: T('رُفض منتج: بيتزا خضار. الصورة غير واضحة.', 'Product rejected: Veggie pizza. The photo is unclear.'), at: now - 864e5, read: false, link: 'shop-products' });
  db.audit.push({ id: 'au1', mallId: 'm1', by: 'ليان مدير', role: 'admin', action: 'approve', entity: 'offer', entityId: 'o1', before: 'pending', after: 'approved', reason: '', at: d(-4) }, { id: 'au2', mallId: 'm1', by: 'سامر مالية', role: 'finance', action: 'payment', entity: 'invoice', entityId: 'inv-s22', before: '0', after: '150', reason: '', at: d(-3) });
  db.tickets.push({ id: 'tk1', mallId: 'm1', storeId: null, from: 'زائر', to: 'admin', kind: 'complaint', subject: 'المصعد بطيء', body: 'انتظرنا 5 دقائق مساء الخميس.', status: 'open', at: d(-1), replies: [] }, { id: 'tk2', mallId: 'm2', storeId: null, from: 'مدير الكرمل', to: 'platform', kind: 'support', subject: 'إضافة طابق ثالث', body: 'نحتاج مساعدة في إضافة الطابق الجديد.', status: 'open', at: d(-2), replies: [] });
  return db;
}
