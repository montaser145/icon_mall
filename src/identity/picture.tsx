import { Art } from '../ui/art';
import type { Label } from './directoryTypes';

// Drawings decorate a card that has no photo. The words come from the store; nothing here is data.
const drawings: [RegExp, string][] = [
  [/بيتزا|pizza/i, 'pizza'],
  [/فلافل|حمص|falafel|hummus/i, 'falafel'],
  [/برجر|برغر|ساندويش|شاورما|burger|sandwich|shawarma/i, 'burger'],
  [/رز|أرز|مندي|منسف|دجاج|وجبة|rice|chicken|meal/i, 'rice'],
  [/قهو|كوفي|لاتيه|شاي|عصير|coffee|latte|espresso|tea\b|juice/i, 'coffee'],
  [/حذاء|أحذية|شوز|shoe|sneaker|boots/i, 'shoes'],
  [/كنافة|حلو|كيك|آيس|بوظة|وافل|sweet|cake|ice cream|donut|waffle|dessert/i, 'sweet'],
  [/عطر|عطور|مكياج|تجميل|perfume|beauty|makeup/i, 'perfume'],
  [/طفل|أطفال|أولاد|ألعاب|لعبة|ترفيه|سينما|kids|child|toy|game|entertain|cinema/i, 'kids'],
  [/معطف|جاكيت|قميص|فستان|بنطال|ملابس|أزياء|متاجر|coat|jacket|dress|shirt|fashion|clothes|shopping/i, 'coat'],
  [/مطاعم|مقاه|مأكول|طعام|food|restaurant|cafe/i, 'burger'],
  [/خدم|صراف|بنك|service|bank|atm/i, 'service'],
];
export const drawing = (...names: (Label | undefined)[]) => {
  for (const x of names) {
    const found = x && drawings.find(([words]) => words.test(x.ar + ' ' + x.en));
    if (found) return found[1];
  }
  return 'gift';
};
export function Picture({
  image,
  names,
  w = 150,
}: {
  image?: string;
  names: (Label | undefined)[];
  w?: number;
}) {
  return image ? <img loading="lazy" alt="" src={image} /> : <Art k={drawing(...names)} w={w} />;
}
