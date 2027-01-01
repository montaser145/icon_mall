import type { ReactNode } from 'react';
import { useId } from 'react';
import { t } from '../i18n';

const Cover = ({ open, children }: { open?: () => void; children: ReactNode }) =>
  open ? (
    <button type="button" className="tour-cover" onClick={open}>
      {children}
    </button>
  ) : (
    <div className="tour-cover">{children}</div>
  );
// A lightweight poster; the renderer is loaded only after the visitor opens the tour.
export function TourCover({ floor = 2, open }: { floor?: number; open?: () => void }) {
  const id = useId(),
    active = Math.max(0, Math.min(5, floor));
  const cab = 311 - active * 43;
  return (
    <Cover open={open}>
      <svg viewBox="0 -27 340 369" aria-hidden="true" direction="ltr">
        <defs>
          <linearGradient id={id + 'glass'} x2="1" y2=".8">
            <stop stopColor="#255861" />
            <stop offset=".6" stopColor="#8ad2ca" />
            <stop offset="1" stopColor="#effff5" />
          </linearGradient>
          <g id={id + 'front'}>
            <path d="M0 0H53V34H0Z" fill="currentColor" />
            <path d="M3 11H50V34H3Z" fill={'url(#' + id + 'glass)'} />
            <path d="M19 11V34M35 11V34" stroke="#fff7de" strokeWidth="2" />
            <path d="M0 7H53L48 17H-5Z" fill="#fff8ee" />
            <path d="M0 7H9L4 17H-5ZM18 7H27L22 17H13ZM36 7H45L40 17H31Z" fill="#961f3a" />
          </g>
        </defs>
        <ellipse cx="177" cy="303" rx="145" ry="33" fill="#c98131" opacity=".29" />
        {[0, 1, 2, 3, 4, 5].map((k) => {
          const bright = k === active;
          return (
            <g
              key={k}
              data-deck={k}
              transform={'translate(0 ' + (259 - k * 43 - (k > active ? 19 : 0)) + ')'}
            >
              <path d="M31 13L177 66L321 13V22L177 76L31 22Z" fill="#561127" />
              <path d="M31 13L177 -40L321 13L177 66Z" fill={bright ? '#fff9d7' : '#fff3ea'} />
              <path d="M81 13L177 -22L272 13L177 49Z" fill={bright ? '#ffce50' : '#f7d5d2'} />
              {[-1, 1].map((side) => (
                <g key={side} transform={'translate(177 -6) scale(' + side + ' 1) skewY(20)'}>
                  {[0, 1, 2].map((i) => (
                    <g key={i} transform={'translate(' + i * 46 + ' -35) scale(.85 1)'}>
                      <path d="M0 0L9 -10H62L53 0Z" fill={bright ? '#ff9353' : '#ef999f'} />
                      <path d="M53 0L62 -10V24L53 34Z" fill="#8e2e44" />
                      <use
                        href={'#' + id + 'front'}
                        color={bright ? '#e44323' : (i + k) % 3 ? '#b95669' : '#ec5b38'}
                      />
                    </g>
                  ))}
                  <g transform="translate(2 28) skewY(-36)">
                    <path d="M37 33H115V43H37Z" fill="#aedbd9" opacity=".73" />
                    <path d="M37 33H115" stroke="#854837" strokeWidth="2" />
                    <path d="M87 21v14" stroke="#672935" strokeWidth="3" />
                    <ellipse cx="87" cy="18" rx="6" ry="9" fill="#196253" />
                  </g>
                </g>
              ))}
              <circle cx="17" cy="12" r="12" fill={bright ? '#4b0d22' : '#fff5d2'} />
              <text
                x="17"
                y="18"
                fontSize="17"
                fontWeight="bold"
                textAnchor="middle"
                fill={bright ? 'white' : '#55102b'}
              >
                {k || 'G'}
              </text>
            </g>
          );
        })}
        <rect x="167" y="90" width="20" height="245" rx="3" fill="#fff5d4" stroke="#66152d" strokeWidth="2" />
        <path d="M177 91V334" stroke="#cf9568" strokeWidth="2" />
        <rect
          className="tour-lift"
          style={{ '--cab': cab + 'px' } as React.CSSProperties}
          x="169"
          y={cab}
          width="16"
          height="21"
          rx="2"
          fill="#ed4221"
        />
      </svg>
      {open && (
        <span>
          {t('استكشف المول', 'Explore mall')} <bdi>3D</bdi>
        </span>
      )}
    </Cover>
  );
}
