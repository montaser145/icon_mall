import { useEffect, useState } from 'react';
import { api } from './api';

export function useUnread(base: string, context?: string) {
  const [unread, count] = useState(0);
  useEffect(() => {
    if (!base) return;
    let c: AbortController | undefined;
    const refresh = async () => {
      if (document.hidden) return;
      c?.abort();
      const controller = new AbortController();
      c = controller;
      try {
        const result = await api<{ unread: number }>(base + '/inbox?count=1', {
          context,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) count(result.unread);
      } catch {
        // A dropped connection does not make anything read.
      }
    };
    void refresh();
    const timer = setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('icon-inbox', refresh);
    return () => {
      c?.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('icon-inbox', refresh);
    };
  }, [base, context]);
  return unread;
}
