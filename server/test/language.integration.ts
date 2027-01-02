import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grounded, needsInterpretation, parse } from '../src/agentTools.ts';
import { continuation, remember } from '../src/agentContext.ts';
import type { Intent } from '../src/agentProvider.ts';
const read = (text: string) => parse(text, [], { faq: [] });

// Synthetic dialect fixtures, not a sample of real visitor conversations.
test('P16.3 100 spelling and budget combinations preserve the exact product and price boundary', () => {
  const products = [
    ['بيتسا', 'بيتزا'],
    ['قهوة', 'قهوه'],
    ['شوز رياضي', 'احذيه رياضي'],
    ['كندرة رياضة', 'احذيه رياضي'],
    ['برغر', 'برجر'],
    ['نضارات', 'نظارات'],
    ['ورد', 'ورد'],
    ['لاب توب', 'لابتوب'],
    ['شاحن موبايل', 'شاحن تلفون'],
    ['pizza', 'بيتزا'],
  ];
  const questions: [string, number][] = [
    ['يعطيك العافية، وين بقدر ألاقي _ بعشرين شيكل؟', 2000],
    ['في عندكو _ بأقل من ٣٠؟', 2999],
    ['بدّي _ بحدود خمسة وعشرين شيكل', 2500],
    ['معاي ميتين شيكل شو في _', 20000],
    ['لو سمحت، شوفلي _ ما يتجاوز ٥٠ شيكل', 5000],
    ['بدي _ ب١٢٫٥٠ شيكل', 1250],
    ['بدي _ ميزانيتي ۱۲ ونص', 1250],
    ['ورجيني _ تحت مية شيكل', 9999],
    ['وين بلاقي _ ب ١٥ شواكل؟', 1500],
    ['بدي _ مش أكتر من ٤٠ ₪', 4000],
  ];
  const errors: string[] = [];
  for (const [item, expected] of products)
    for (const [template, amount] of questions) {
      const q = template.replace('_', item),
        r = read(q);
      if (r.tool !== 'recommend' || r.query !== expected || r.maxMinor !== amount)
        errors.push(q + ' -> ' + r.query + ' / ' + r.maxMinor);
    }
  assert.deepEqual(errors, []);
});
test('P16.3 floors, counts, exclusions, groups, current offers and mixed queries', () => {
  const examples: [string, Partial<Intent>][] = [
    ['وين أقرب مطعم بيتزا بالطابق التاني؟', { floor: 2, near: true, query: 'بيتزا' }],
    ['أنا عند Nike، شو أقرب قهوة؟', { near: true, query: 'قهوه', anchor: 'nike' }],
    ['بدي أصنصير عالتالت', { tool: 'facilities', floor: 3, query: 'مصعد' }],
    ['وين الحمامات بالأرضي؟', { tool: 'facilities', floor: 0, query: 'حمام' }],
    ['بدي مطعم برغر الطابق التاني', { floor: 2, query: 'برجر' }],
    ['اقترحلي تلات محلات بيتزا', { limit: 3, query: 'بيتزا', people: null, maxMinor: null }],
    ['ورجيني خيارين قهوة', { limit: 2, query: 'قهوه' }],
    ['احنا تلاتة بدنا بيتزا بأربعين شيكل', { people: 3, maxMinor: 4000, query: 'بيتزا' }],
    ['بيتزا ل٤ أشخاص بحدود خمسين', { people: 4, maxMinor: 5000, query: 'بيتزا' }],
    ['بدي عرض قهوة لشخصين', { people: 2, offersOnly: true, query: 'قهوه' }],
    ['بدي قهوة بس مش لاتيه', { query: 'قهوه', exclude: ['لاتيه'] }],
    ['شو في عروض عالبيتزا؟', { query: 'بيتزا', offersOnly: true }],
    ['إيش في تنزيلات هسا؟', { query: '', offersOnly: true }],
    ['شو في عروض ع شاحن؟', { query: 'شاحن', offersOnly: true }],
    ['دليل محلات الأحذية', { query: 'احذيه', tool: 'directory' }],
    ['أرخص قهوة بالطابق الأول', { cheapest: true, query: 'قهوه', floor: 1 }],
    ['وين أقرب بوابة؟', { tool: 'facilities', near: true, query: 'مدخل' }],
    ['شوفلي اشي دافي', { query: 'اشي دافي' }],
    ['عروض تليفونات', { query: 'تلفون', offersOnly: true }],
    ['قهوة تحت 12.50 شيكل', { maxMinor: 1249 }],
    ['بدي عرضين بيتزا مش برغر', { limit: 2, offersOnly: true, query: 'بيتزا', exclude: ['برغر'] }],
    ['بدي لابتوب iPhone 15', { query: 'لابتوب iphone 15' }],
    ['بدي بيتزا لثلاث أشخاص بدون فطر', { people: 3, query: 'بيتزا', exclude: ['فطر'] }],
  ];
  const errors: string[] = [];
  for (const [q, expected] of examples) {
    const r = read(q);
    for (const [k, v] of Object.entries(expected))
      if (JSON.stringify(r[k as keyof Intent]) !== JSON.stringify(v))
        errors.push(q + ' -> ' + k + ': ' + JSON.stringify(r[k as keyof Intent]));
  }
  assert.deepEqual(errors, []);
});
test('P16.3 follow-ups change one constraint without accidentally carrying a different subject', () => {
  const prev = remember(null, { call: read('بيتزا لشخصين بميزانية ٧٠ شيكل'), skip: [] }, [
    { storeId: 'a' },
    { storeId: 'b' },
  ]);
  for (const [q, k, v] of [
    ['بس بالطابق التاني', 'floor', 2],
    ['لا خلينا أربعة أشخاص', 'people', 4],
    ['بدي الأرخص', 'cheapest', true],
    ['طب شو الأقرب؟', 'near', true],
    ['مش مهم السعر', 'maxMinor', null],
    ['طيب خليها ٣٥', 'maxMinor', 3500],
    ['إحنا اتنين', 'people', 2],
    ['في اشي أرخص؟', 'cheapest', true],
    ['خليهم خيارين', 'limit', 2],
    ['بدون برغر', 'exclude', ['برغر']],
    ['بس عروض', 'offersOnly', true],
  ] as const) {
    const next = continuation(q, read(q), prev);
    assert.equal(next?.call.query, 'بيتزا', q);
    assert.deepEqual(next?.call[k], v, q);
  }
});

test('P16.4 changing the product beats filter removal, pure edits retain the product', () => {
  for (const [question, expected] of [
    ['بدي بيتزا لحالي', 'بيتزا'],
    ['بدي بيتزا بدون ميزانية', 'بيتزا'],
    ['بدي لابتوب بأي طابق', 'لابتوب'],
    ['لحالي', 'قهوه'],
    ['بأي طابق', 'قهوه'],
    ['بدون ميزانية', 'قهوه'],
  ]) {
    const prev = remember(null, { call: read('بدي قهوة لشخصين بعشرين شيكل'), skip: ['old'] }, []);
    const current = read(question);
    const result = continuation(question, current, prev);
    assert.equal((result?.call ?? current).query, expected, question);
    if (expected !== 'قهوه') assert.deepEqual(result?.skip ?? [], []);
  }
});

test('a model may explain a wish, never add a limit the visitor did not state', () => {
  const base = { ...read('هدية'), limit: 3 };
  const wild = {
    ...base,
    query: 'ورد',
    maxMinor: 3000,
    people: 2,
    floor: 1,
    near: true,
    offersOnly: true,
    anchor: 'nike',
    exclude: ['شوكولاته'],
    limit: 1,
  };
  assert.deepEqual(grounded(wild, 'بدي إشي لأمي'), {
    ...base,
    query: 'ورد',
    maxMinor: null,
    minMinor: null,
    people: null,
    floor: null,
    near: false,
    offersOnly: false,
    anchor: '',
    exclude: [],
    limit: 3,
  });
  // Said in words, in digits or in the search in progress.
  assert.equal(grounded(wild, 'إشي لأمي بتلاتين').maxMinor, 3000);
  assert.equal(grounded(wild, 'إشي لأمي ٣٠').maxMinor, 3000);
  const before = {
    query: 'ورد',
    maxMinor: 8000,
    minMinor: null,
    people: null,
    floor: null,
    offersOnly: false,
    near: false,
    exclude: [],
  };
  assert.equal(grounded(wild, 'جيبتي ما بتسمح', before).maxMinor, 8000);
  assert.equal(grounded({ ...wild, maxMinor: null }, 'ما بهم المصاري', before).maxMinor, null);
});
test('the paid model is asked only when the words are not understood', () => {
  const mall = new Set(['قهو', 'بيتزا', 'ورد']);
  const asks = (text: string) => needsInterpretation(read(text), mall, text);
  for (const text of [
    'بدي قهوة',
    'بدي بيتزا لشخصين',
    'بدي لابتوب',
    'بدي ساعة ذكية',
    'شو في عروض؟',
    'وين المصعد؟',
  ])
    assert.equal(asks(text), false, text);
  for (const text of ['بدي إشي يدفيني', 'بدي هدية لأمي', 'وين بصف سيارتي', 'معزوم على عرس ومش عارف شو ألبس'])
    assert.equal(asks(text), true, text);
});

test('P16.4.4 price direction and spoken ceilings', () => {
  for (const [q, min, max] of [
    ['قهوة ما تزيد عن ١٠', null, 1000],
    ['قهوة فوق ٢٠ شيكل', 2001, null],
    ['قهوة أغلى من ٢٠ شيكل', 2001, null],
    ['قهوة من 20 شيكل وطالع', 2000, null],
    ['قهوة ما بتزيد عن عشرة', null, 1000],
    ['قهوة فوق ١٥٫٥', 1551, null],
    ['قهوة مش أغلى من ١٠', null, 1000],
    ['قهوة ما تقل عن ٢٠', 2000, null],
    ['coffee over 20', 2001, null],
  ] as const) {
    const c = read(q);
    assert.deepEqual([c.minMinor, c.maxMinor], [min, max], q);
  }
});
test('P16.4.4 floors, groups and option counts cannot become model budgets', () => {
  const model = { ...read('قهوة'), floor: 2, people: 2, maxMinor: 200 };
  for (const phrase of ['بالطابق ٢', 'لـ ٢ أشخاص', '٢ خيارات', 'floor 2', 'for 2 people', 'عند البوابة ٢']) {
    const c = grounded(model, 'بدي إشي يدفيني ' + phrase);
    assert.equal(c.maxMinor, null, phrase);
  }
  assert.equal(grounded(model, 'بالطابق ٢').people, null);
  assert.equal(grounded(model, '٢ أشخاص').floor, null);
  assert.equal(grounded(model, 'بالطابق ٢ بسعر ٢ شيكل').maxMinor, 200);
});
