import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { repository } from './data/store';
import { getLang, t } from './i18n';
import './styles.css';
import './portals/agent.css';

function Recover({ original }: { original: string }) {
  const [checked, setChecked] = useState(false);
  const [url, setUrl] = useState('');
  useEffect(() => {
    const link = URL.createObjectURL(new Blob([original], { type: 'application/json' }));
    setUrl(link);
    return () => URL.revokeObjectURL(link);
  }, [original]);
  const en = getLang() === 'en';
  return <main className="vw col" dir={en ? 'ltr' : 'rtl'} lang={getLang()} style={{ maxWidth: 580, margin: '10vh auto', gap: 20 }}>
    <h1>{t('بيانات التجربة محفوظة', 'Your demo data is preserved')}</h1>
    <p>{t('تعذّر فتح البيانات بهذا الإصدار. يمكنك تنزيل نسخة أو إغلاق الصفحة للاحتفاظ بها. البدء من جديد سيحذف بيانات التجربة على هذا الجهاز.', 'This version cannot open the saved data. Download a copy or close this page to keep it. Starting over will delete the local demo data.')}</p>
    {url && <a className="btn" href={url} download="icon-mall-backup.json">{t('نزّل نسخة من البيانات', 'Export saved data')}</a>}
    <label className="chk"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />{t('أوافق على حذف البيانات القديمة', 'I agree to delete the old data')}</label>
    <button className="btn main" disabled={!checked} onClick={() => {
      if (checked && repository?.confirmReset(original)) location.replace(location.pathname);
      else location.reload();
    }}>{t('ابدأ ببيانات جديدة', 'Start with new data')}</button>
  </main>;
}
const recovery = repository?.recovery;
createRoot(document.getElementById('root')!).render(recovery == null ? <App /> : <Recover original={recovery} />);
