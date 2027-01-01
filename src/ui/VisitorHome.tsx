import { type ReactNode } from 'react';
import { t } from '../i18n';
import { Art, Icon } from './art';

export const NAV = (): [string, string, string][] => [
  ['home', t('الرئيسية', 'Home'), 'home'],
  ['offers', t('العروض', 'Offers'), 'tag'],
  ['chat', t('المساعد', 'Assistant'), 'chat'],
  ['stores', t('الدليل', 'Directory'), 'map'],
  ['coupons', t('كوبوناتي', 'Coupons'), 'ticket'],
];
const SUGG = () => [
  t('أكل لشخصين بأقل من 80 شيكل', 'Lunch for two under 80 ILS'),
  t('معي 200، بدي حذاء رياضي', 'Running shoes under 200 ILS'),
  t('شو في للأولاد اليوم؟', 'What is there for kids today?'),
];

function Suggestions({ onChoose }: { onChoose: (question: string) => void }) {
  return (
    <div className="sugg">
      {SUGG().map((question, i) => (
        <button type="button" key={question} onClick={() => onChoose(question)}>
          <Art k={['pizza', 'shoes', 'kids'][i]} w={40} />
          <span>{question}</span>
        </button>
      ))}
    </div>
  );
}

export function VisitorHero({
  place,
  location,
  cover,
  question,
  onChoose,
}: {
  place: string;
  location: ReactNode;
  cover: ReactNode;
  question: ReactNode;
  onChoose: (question: string) => void;
}) {
  return (
    <section className="vw hero">
      <div className="hero-place">
        <span>
          <Icon k="map" s={18} />
          {place}
        </span>
        {location}
      </div>
      <h1>{t('شو بدك اليوم؟', 'What do you need?')}</h1>
      <div className="m">{cover}</div>
      {question}
      <Suggestions onChoose={onChoose} />
    </section>
  );
}
