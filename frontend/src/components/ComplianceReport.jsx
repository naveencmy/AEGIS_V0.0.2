import React, { useState } from 'react';
import {
  Download,
  ShieldCheck,
  ArrowLeft,
  Blocks,
  GitCompare,
  CheckCircle2,
  Copy,
  Check,
  FileBadge2,
  Clock,
} from 'lucide-react';
import { FindingTable } from './FindingTable';
import { formatDate, cn, copyToClipboard } from '../lib/utils';

export function ComplianceReport({
  auditData,
  onBack,
  onVerifyBlockchain,
  onInspectDrift,
}) {
  const [copiedId, setCopiedId] = useState(false);

  if (!auditData) {
    return (
      <div className="cmd-glass p-16 text-center">
        <ShieldCheck className="mx-auto h-11 w-11 mb-3" style={{ color: 'var(--cmd-subtle)' }} />
        <h3 className="cmd-serif text-lg" style={{ color: 'var(--cmd-ink-strong)' }}>
          No Compliance Report Selected
        </h3>
        <p className="text-xs mt-1 max-w-sm mx-auto mb-5" style={{ color: 'var(--cmd-muted)' }}>
          Select a past audit run from the archive or execute a new audit in the workbench.
        </p>
        <button onClick={onBack} className="cmd-btn-primary px-4 py-2 text-xs">
          <ArrowLeft className="w-3.5 h-3.5" /> Return to Archive
        </button>
      </div>
    );
  }

  const {
    id,
    status = 'completed',
    started_at,
    total_findings = 0,
    critical_count = 0,
    high_count = 0,
    medium_count = 0,
    low_count = 0,
    compliance_score_percent = 0,
    framework_filter = [],
    device_config_id,
    blockchain_anchored = false,
    blockchain_block_height,
    findings = [],
  } = auditData;

  const scoreColor =
    compliance_score_percent >= 80
      ? 'var(--cmd-ok)'
      : compliance_score_percent >= 60
      ? 'var(--cmd-warn)'
      : 'var(--cmd-crit)';

  const scoreLabel =
    compliance_score_percent >= 80
      ? 'Compliant'
      : compliance_score_percent >= 60
      ? 'Remediation Required'
      : 'Non-Compliant';

  const ringOffset = 251.2 - (251.2 * Math.min(100, Math.max(0, compliance_score_percent))) / 100;

  const handleCopyId = async () => {
    const ok = await copyToClipboard(id);
    if (ok) {
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    }
  };

  const handleExportJSON = () => {
    const blob = new Blob([JSON.stringify(auditData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), {
      href: url,
      download: `AEGIS_Audit_${String(id).slice(0, 8)}.json`,
    });
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const apiBase = import.meta.env.VITE_API_URL || '/api/v1';
  const certificateUrl = `${apiBase}/compliance/certificate/${id}`;

  return (
    <div className="space-y-5">
      {/* ── Header Bar ── */}
      <div
        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b"
        style={{ borderColor: 'var(--cmd-border)' }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="cmd-btn-secondary p-2 shrink-0"
            aria-label="Back to archive"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="cmd-serif text-xl" style={{ color: 'var(--cmd-ink-strong)' }}>
                Assessment Report
              </h2>
              <span
                className="cmd-pill px-2.5 py-0.5 text-[10px] font-mono uppercase inline-flex items-center gap-1.5"
                style={{ color: 'var(--cmd-ok)' }}
              >
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--cmd-ok)' }} />
                {status}
              </span>
            </div>
            <div className="text-[11px] font-mono flex items-center gap-2 mt-0.5" style={{ color: 'var(--cmd-subtle)' }}>
              <span className="truncate">ID: {id}</span>
              <button
                type="button"
                onClick={handleCopyId}
                className="hover:opacity-100 opacity-75 shrink-0"
                title="Copy audit ID"
              >
                {copiedId ? <Check className="w-3.5 h-3.5" style={{ color: 'var(--cmd-ok)' }} /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onInspectDrift && (
            <button
              type="button"
              onClick={() => onInspectDrift(device_config_id)}
              className="cmd-btn-secondary px-3 py-1.5 text-xs font-medium"
            >
              <GitCompare className="w-3.5 h-3.5" /> Drift
            </button>
          )}
          {onVerifyBlockchain && (
            <button
              type="button"
              onClick={() => onVerifyBlockchain(id)}
              className="cmd-btn-secondary px-3 py-1.5 text-xs font-medium"
            >
              <Blocks className="w-3.5 h-3.5" /> {blockchain_anchored ? 'Verify Ledger' : 'Anchor'}
            </button>
          )}
          <a
            href={certificateUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="cmd-btn-secondary px-3 py-1.5 text-xs font-medium"
          >
            <FileBadge2 className="w-3.5 h-3.5" /> Certificate
          </a>
          <button
            type="button"
            onClick={handleExportJSON}
            className="cmd-btn-primary px-3.5 py-1.5 text-xs"
          >
            <Download className="w-3.5 h-3.5" /> Export JSON
          </button>
        </div>
      </div>

      {/* ── Summary Card ── */}
      <div className="cmd-glass p-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          {/* Score Ring */}
          <div className="lg:col-span-4 flex items-center gap-4">
            <div className="relative w-24 h-24 shrink-0 flex items-center justify-center">
              <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  stroke="currentColor"
                  strokeOpacity="0.12"
                  strokeWidth="7"
                  fill="none"
                  style={{ color: 'var(--cmd-ink-strong)' }}
                />
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  stroke={scoreColor}
                  strokeWidth="7"
                  strokeDasharray="251.2"
                  strokeDashoffset={ringOffset}
                  strokeLinecap="round"
                  fill="none"
                  className="transition-all duration-700"
                />
              </svg>
              <span className="absolute cmd-serif text-xl" style={{ color: 'var(--cmd-ink-strong)' }}>
                {compliance_score_percent}%
              </span>
            </div>

            <div>
              <div className="text-[10.5px] font-mono uppercase tracking-[0.12em]" style={{ color: 'var(--cmd-subtle)' }}>
                Posture Score
              </div>
              <div className="text-lg font-semibold mt-0.5" style={{ color: scoreColor }}>
                {scoreLabel}
              </div>
              <div className="text-xs mt-0.5" style={{ color: 'var(--cmd-muted)' }}>
                {total_findings} total {total_findings === 1 ? 'violation' : 'violations'}
              </div>
            </div>
          </div>

          {/* Metadata */}
          <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-lg" style={{ background: 'var(--cmd-active-bg)' }}>
              <span className="text-[10px] font-mono uppercase block" style={{ color: 'var(--cmd-subtle)' }}>
                Appliance
              </span>
              <span className="font-mono font-semibold mt-1 block truncate" style={{ color: 'var(--cmd-ink-strong)' }}>
                {device_config_id ? String(device_config_id).slice(0, 12) : 'Unknown'}
              </span>
            </div>

            <div className="p-3 rounded-lg" style={{ background: 'var(--cmd-active-bg)' }}>
              <span className="text-[10px] font-mono uppercase block" style={{ color: 'var(--cmd-subtle)' }}>
                Evaluated
              </span>
              <span className="font-medium mt-1 block truncate" style={{ color: 'var(--cmd-ink-strong)' }}>
                {formatDate(started_at) || '—'}
              </span>
            </div>

            <div className="p-3 rounded-lg" style={{ background: 'var(--cmd-active-bg)' }}>
              <span className="text-[10px] font-mono uppercase block" style={{ color: 'var(--cmd-subtle)' }}>
                Frameworks
              </span>
              <span className="font-semibold mt-1 block truncate" style={{ color: 'var(--cmd-ink-strong)' }}>
                {framework_filter.length || 0} selected
              </span>
            </div>

            <div className="p-3 rounded-lg" style={{ background: 'var(--cmd-active-bg)' }}>
              <span className="text-[10px] font-mono uppercase block" style={{ color: 'var(--cmd-subtle)' }}>
                Ledger Proof
              </span>
              <span
                className="font-semibold mt-1 flex items-center gap-1 truncate"
                style={{ color: blockchain_anchored ? 'var(--cmd-ok)' : 'var(--cmd-warn)' }}
              >
                {blockchain_anchored ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    {blockchain_block_height != null ? `Block #${blockchain_block_height}` : 'Anchored'}
                  </>
                ) : (
                  <>
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    Pending
                  </>
                )}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ── Severity Strip ── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Critical', count: critical_count, color: 'var(--cmd-crit)' },
          { label: 'High',     count: high_count,     color: 'var(--cmd-high)' },
          { label: 'Medium',   count: medium_count,   color: 'var(--cmd-warn)' },
          { label: 'Low',      count: low_count,      color: 'var(--cmd-ok)' },
        ].map((s) => (
          <div key={s.label} className="cmd-glass px-4 py-3.5 flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase tracking-wider" style={{ color: 'var(--cmd-muted)' }}>
              {s.label}
            </span>
            <span className={cn('cmd-serif text-2xl leading-none')} style={{ color: s.color }}>
              {s.count}
            </span>
          </div>
        ))}
      </div>

      {/* ── Findings Table ── */}
      <FindingTable findings={findings} />
    </div>
  );
}
