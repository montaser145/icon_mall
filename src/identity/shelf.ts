import { useEffect, useRef, useState, type RefObject } from 'react';
import { api, ApiFault, errorText } from './api';
import type { Data, Kind } from './catalogView';
import type { Label } from './directoryTypes';

export type ShelfItem = { id: string; kind: Kind; storeId: string; storeName: Label; data: Data };
export type ShelfPage = {
  asOf: number;
  nextAt: number | null;
  timezone: string;
  after: string | null;
  items: ShelfItem[];
};
// What is on sale now. The page follows the server's clock, so an offer leaves the screen when it ends.
export function useShelf(url: string, expired: () => void) {
  const [version, reload] = useState(0);
  const [result, set] = useState<{ url: string; page: ShelfPage }>();
  const [failure, fail] = useState('');
  useEffect(() => {
    let controller: AbortController | undefined, timer: number;
    let ends = Infinity;
    function update(clear = false) {
      window.clearTimeout(timer);
      controller?.abort();
      if (clear) set(undefined);
      if (document.hidden) return;
      controller = new AbortController();
      const { signal } = controller;
      const start = performance.now();
      api<ShelfPage>(url, { signal })
        .then((page) => {
          if (signal.aborted) return;
          const due = page.nextAt === null ? Infinity : page.nextAt - page.asOf - (performance.now() - start);
          fail('');
          ends = performance.now() + due;
          if (due > 0) set({ url, page });
          else set(undefined);
          timer = window.setTimeout(() => update(due <= 60000), Math.max(75, Math.min(60000, due + 10)));
        })
        .catch((e) => {
          if (signal.aborted) return;
          if (e instanceof ApiFault && e.status === 401) expired();
          else {
            // Keep what is on screen through a dropped connection, but never past the end of an offer.
            fail(errorText(e));
            const left = ends - performance.now();
            timer = window.setTimeout(() => update(left <= 15000), Math.max(1000, Math.min(15000, left)));
          }
        });
    }
    const resume = () => update(performance.now() >= ends);
    update();
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', resume);
    window.addEventListener('online', resume);
    window.addEventListener('pageshow', resume);
    return () => {
      controller?.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('focus', resume);
      window.removeEventListener('online', resume);
      window.removeEventListener('pageshow', resume);
    };
  }, [url, version, expired]);
  return { page: result?.url === url ? result.page : undefined, failure, reload: () => reload((v) => v + 1) };
}
export function useImpressions(
  base: string,
  page: ShelfPage | undefined,
  grid: RefObject<HTMLElement | null>,
) {
  // The page looks again by itself. A card is reported once while it stays open.
  const told = useRef(new Set<string>());
  // Record visible cards only. Analytics delivery is best effort and never blocks shopping.
  useEffect(() => {
    if (!page || !grid.current || document.hidden || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (document.hidden) return;
        const items: string[] = [];
        for (const e of entries) {
          const id = e.target.getAttribute('data-item');
          if (id && !told.current.has(id) && e.isIntersecting && e.intersectionRatio >= 0.25) {
            told.current.add(id);
            items.push(id);
            observer.unobserve(e.target);
          }
        }
        for (let i = 0; i < items.length; i += 30)
          void api(base + '/impressions', { body: { items: items.slice(i, i + 30) } }).catch(() => {});
      },
      { threshold: 0.25 },
    );
    grid.current.querySelectorAll('[data-item]').forEach((e) => observer.observe(e));
    return () => observer.disconnect();
  }, [page, base, grid]);
}
