import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

export const Qr = ({ text, size = 160, label }: { text: string; size?: number; label?: string }) => {
  const d = useMemo(() => {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    const c = q.getModuleCount();
    let p = '';
    for (let y = 0; y < c; y++) for (let x = 0; x < c; x++) if (q.isDark(y, x)) p += `M${x} ${y}h1v1h-1z`;
    return { p, c };
  }, [text]);
  return (
    <svg
      width={size}
      height={size}
      viewBox={`-4 -4 ${d.c + 8} ${d.c + 8}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label ?? `QR ${text}`}
      style={{ background: '#fff', display: 'block', maxWidth: '100%' }}
    >
      <rect x="-4" y="-4" width={d.c + 8} height={d.c + 8} fill="#fff" />
      <path d={d.p} fill="#1E0309" />
    </svg>
  );
};
