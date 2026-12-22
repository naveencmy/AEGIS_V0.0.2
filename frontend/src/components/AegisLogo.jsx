import React from 'react';
import { cn } from '../lib/utils';

/**
 * AegisLogo — Geometric triangular shield emblem matching the AEGIS seal.
 */
export function AegisLogo({ className, size = 24 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn('shrink-0', className)}
      aria-label="AEGIS Logo"
    >
      <circle cx="32" cy="32" r="30" fill="#071330" stroke="#E0F2FE" strokeWidth="2.5" />
      <path
        d="M16 20H48L32 48L16 20Z"
        fill="#E0F2FE"
        stroke="#071330"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Inner 3-way geometric split */}
      <path
        d="M32 20V31M32 31L21.5 23.5M32 31L42.5 23.5M32 31V46"
        stroke="#071330"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M24 34L32 31L40 34"
        stroke="#071330"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default AegisLogo;
