import { useId } from 'react';

/** The ClaimPilot mark: a shield cut by a forward-pointing chevron (cover, and the direction a claim travels). */
export function LogoMark({ size = 30 }: { size?: number }) {
  const id = useId();
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}g`} x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ff8a3d" /><stop offset=".55" stopColor="#ff4f5e" /><stop offset="1" stopColor="#d6397f" />
        </linearGradient>
      </defs>
      <path d="M16 2 4.5 6.4v8.2c0 7 4.8 12.6 11.5 15.4 6.7-2.8 11.5-8.4 11.5-15.4V6.4L16 2Z" fill={`url(#${id}g)`} />
      <path d="M10.2 17.2 16 10.6l5.8 6.6M10.2 22.2 16 15.6l5.8 6.6" fill="none" stroke="#0a0b0e" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" opacity=".92" />
    </svg>
  );
}

export function Logo({ size = 30, word = true }: { size?: number; word?: boolean }) {
  return (
    <span className="logo">
      <LogoMark size={size} />
      {word && <span className="logo-word">Claim<b>Pilot</b></span>}
    </span>
  );
}
