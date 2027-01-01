import { useLayoutEffect, useState } from 'react';

export function useChatViewport() {
  const [compact, set] = useState(innerHeight <= 500);
  useLayoutEffect(() => {
    const viewport = window.visualViewport,
      root = document.querySelector<HTMLElement>('.v:has(.agent)')!;
    const resize = () => {
      const height = viewport && viewport.scale === 1 ? viewport.height : innerHeight;
      root.style.setProperty('--agent-height', height + 'px');
      root.style.setProperty('--agent-y', (viewport && viewport.scale === 1 ? viewport.offsetTop : 0) + 'px');
      set(height <= 500);
    };
    resize();
    viewport?.addEventListener('resize', resize);
    viewport?.addEventListener('scroll', resize);
    window.addEventListener('resize', resize);
    return () => {
      viewport?.removeEventListener('resize', resize);
      viewport?.removeEventListener('scroll', resize);
      window.removeEventListener('resize', resize);
      root.style.removeProperty('--agent-height');
      root.style.removeProperty('--agent-y');
    };
  }, []);
  return compact;
}
