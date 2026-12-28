import { Component, Suspense, type ReactNode } from 'react';
import { t } from '../i18n';
import { Btn } from './kit';

export class Deferred extends Component<{ children: ReactNode }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return <div className="vw col" style={{ paddingBlock: 48 }} role="alert">
        <p>{t('تعذّر فتح الصفحة. تحقّق من الاتصال وحاول مرة أخرى.', 'Could not open this page. Check your connection and try again.')}</p>
        <Btn kind="main" onClick={() => location.reload()}>{t('إعادة التحميل', 'Reload page')}</Btn>
      </div>;
    }
    const loading = <div data-loading-route className="vw mute" style={{ paddingBlock: 48 }} role="status">
      {t('جارٍ فتح الصفحة…', 'Loading page…')}<div className="sk" style={{height:96,marginBlock:16}}/><div className="sk" style={{height:40,width:'68%'}}/>
    </div>;
    return <Suspense fallback={loading}>{this.props.children}</Suspense>;
  }
}
