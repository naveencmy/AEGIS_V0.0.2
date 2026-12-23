import React from 'react';
import { cn } from '../lib/utils';

const SEVERITY_CONFIG = {
  CRITICAL: {
    label: 'Critical',
    color: 'var(--cmd-crit)',
    bg: 'rgba(239, 68, 68, 0.14)',
    border: 'rgba(248, 113, 113, 0.35)',
  },
  HIGH: {
    label: 'High',
    color: 'var(--cmd-high)',
    bg: 'rgba(249, 115, 22, 0.14)',
    border: 'rgba(251, 146, 60, 0.35)',
  },
  MEDIUM: {
    label: 'Medium',
    color: 'var(--cmd-warn)',
    bg: 'rgba(245, 158, 11, 0.14)',
    border: 'rgba(251, 191, 36, 0.35)',
  },
  LOW: {
    label: 'Low',
    color: 'var(--cmd-ok)',
    bg: 'rgba(16, 185, 129, 0.14)',
    border: 'rgba(52, 211, 153, 0.35)',
  },
};

export default function SeverityBadge({ severity = 'LOW', showDot = true, className }) {
  const key = (severity || '').toUpperCase();
  const config = SEVERITY_CONFIG[key] || SEVERITY_CONFIG.LOW;

  return (
    <span
      role="status"
      aria-label={`Severity: ${config.label}`}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-mono font-semibold tracking-wide shrink-0',
        className
      )}
      style={{
        background: config.bg,
        color: config.color,
        borderColor: config.border,
      }}
    >
      {showDot && (
        <span
          className="h-1.5 w-1.5 rounded-full shrink-0"
          style={{ background: config.color }}
          aria-hidden="true"
        />
      )}
      {config.label}
    </span>
  );
}

export { SEVERITY_CONFIG };
