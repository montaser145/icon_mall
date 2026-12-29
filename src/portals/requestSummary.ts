import {exclusionLabel} from '../domain/intent';
import type { ChatCtx } from '../domain/types';
import { topicWords } from '../domain/assistant';
import { t } from '../i18n';

export const subjectOf = (c:ChatCtx) => topicWords(c.q).join(' ')
  .replace(/^اكل$/, 'أكل').replace(/قهوه/g,'قهوة').replace(/احذيه/g,'أحذية');
export function queryFor(c:ChatCtx) {
  const amount = c.minPrice ? t('بين ','between ')+c.minPrice+t(' و ',' and ') :
    c.strict ? t('أقل من ','under ') : t('لحد ','max ');
  return [
    subjectOf(c),...(c.excluded??[]).map(exclusionLabel),c.offersOnly && t('عروض','offers'),
    c.people && t(c.people===2?'لشخصين':c.people+' أشخاص','for '+c.people+' people'),
    c.floor!==undefined && (c.floor===0?t('الطابق الأرضي','ground floor'):t('طابق ','floor ')+c.floor),
    c.budget>0 && amount+c.budget+t(' شيكل',' ILS')
  ].filter(Boolean).join(' ');
}
