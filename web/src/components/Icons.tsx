import type { ReactNode } from 'react';

const ThumbUpPath = (
  <>
    <path d="M7 10v12" />
    <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
  </>
);

const ThumbDownPath = (
  <>
    <path d="M17 14V2" />
    <path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z" />
  </>
);

type IconProps = { size?: number };

const svg = (children: ReactNode, size = 20, filled = false) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className="icon" style={{ width: size, height: size, ...(filled ? { fill: 'currentColor', stroke: 'none' } : {}) }}>
    {children}
  </svg>
);

export const ThumbUp = ({ size }: IconProps) => svg(ThumbUpPath, size);
export const ThumbDown = ({ size }: IconProps) => svg(ThumbDownPath, size);
export const Note = ({ size }: IconProps) => svg(<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />, size);
export const Back = ({ size = 24 }: IconProps) => svg(<path d="m15 18-6-6 6-6" />, size);
export const Next = ({ size = 22 }: IconProps) =>
  svg(
    <>
      <path d="M5 4l10 8-10 8z" />
      <path d="M19 5v14" />
    </>,
    size,
  );
export const Play = ({ size = 22 }: IconProps) => svg(<path d="M7 4v16l13-8z" />, size, true);
export const Pause = ({ size = 22 }: IconProps) =>
  svg(
    <>
      <rect x="6" y="4" width="4" height="16" rx="1" />
      <rect x="14" y="4" width="4" height="16" rx="1" />
    </>,
    size,
    true,
  );
export const Mic = ({ size = 22 }: IconProps) =>
  svg(
    <>
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <path d="M12 19v3" />
    </>,
    size,
  );
export const Close = ({ size = 18 }: IconProps) =>
  svg(
    <>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </>,
    size,
  );
