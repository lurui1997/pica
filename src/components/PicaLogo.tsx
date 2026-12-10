import React from 'react';

interface PicaLogoProps {
  size?: number;
}

export const PicaLogo: React.FC<PicaLogoProps> = ({ size = 30 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-label="灵鹊 Pica"
    style={{ flexShrink: 0 }}
  >
    <rect width="64" height="64" rx="15" fill="var(--ink-primary)" />
    <path
      d="M15 44.5C22.5 31 32 21.5 48.5 15.5C44 26 39 34 29 41.2L15 44.5Z"
      fill="var(--ink-inverse)"
    />
    <path
      d="M29 41.2C38.5 34.8 45.2 27 50 18C47 32.5 38.8 43.2 23.5 49.5L29 41.2Z"
      fill="var(--accent)"
    />
    <circle cx="43.5" cy="21.5" r="2.2" fill="var(--ink-primary)" />
  </svg>
);
