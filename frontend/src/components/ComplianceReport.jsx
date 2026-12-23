import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Blocks,
  Bug,
  Check,
  CheckCircle2,
  Copy,
  FileCode2,
  FileDown,
  FileJson,
  GitCompare,
  Loader2,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import { endpoints } from '../lib/api';
import { copyToClipboard } from '../lib/utils';
import { FindingTable } from './FindingTable';

function triggerDownload(blobOrData, filename, mimeType = 'application/octet-stream') {
  const blob =
    blobOrData instanceof Blob
      ? blobOrData
      : new Blob(
          [typeof blobOrData === 'string' ? blobOrData : JSON.stringify(blobOrData, null, 2)],
          { type: mimeType }
        );
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function ComplianceReport({
  auditData,
  onBack,
  onVerifyBlockchain,
  onInspectDrift,
}) {
  const [copiedId, setCopiedId] = useState(false);
  const [exporting, setExporting] = useState(null);
  const [toast, setToast] = useState(null);
  const [proofMeta, setProofMeta] = useState(null);

  const auditId = auditData?.id;

  useEffect(() => {
    if (!auditId) return;
    let active = true;
    endpoints
      .exportProofBundle(auditId)
      .then((res) => {
        if (active && res?.data) setProofMeta(res.data);
      })
      .catch(() => {
        // Optional enrichment; falls back gracefully to auditData fields
      });
    return () => {
      active = false;
    };
  }, [auditId]);

  const unverifiedAbstainCount = useMemo(() => {
    const list = auditData?.findings || [];
    return list.filter((f) => {
      const sec = String(f.citation_section || '').toUpperCase();
      const vs = String(f.verification_status || '').toUpperCase();
      const title = String(f.finding_title || '').toUpperCase();
      return (
        vs === 'UNVERIFIED_ABSTAIN' ||
        sec.includes('UNVERIFIED_ABSTAIN') ||
        title.includes('UNVERIFIED_ABSTAIN') ||
        f.confidence_score === 0
      );
    }).length;
  }, [auditData]);

  if (!auditData) {
    return (
      <div className="aegis-surface rounded-xl border p-16 text-center">
        <ShieldCheck className="mx-auto h-11 w-11 mb-3 opacity-50" />
        <h3 className="text-lg font-semibold">No Compliance Report Selected</h3>
        <p className="aegis-muted text-xs mt-1 max-w-sm mx-auto mb-5">
          Select a past audit run from the archive or execute a new audit in the workbench.
        </p>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-600 text-white text-xs font-semibold cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Return to Archive
        </button>
      </div>
    );
  }

  const {
    id,
    status = 'COMPLETED',
    started_at,
    total_findings = 0,
    critical_count = 0,
    high_count = 0,
    medium_count = 0,
    compliance_score_percent = 0,
    device_name,
    vendor = 'Multi-Vendor',
    device_config_id,
    blockchain_anchored = false,
    blockchain_merkle_root,
    findings = [],
  } = auditData;

  const passCount = Math.max(0, (findings.length || total_findings) - (critical_count + high_count + medium_count));
  const scoreColor =
    compliance_score_percent >= 80
      ? '#10b981'
      : compliance_score_percent >= 60
      ? '#f59e0b'
      : '#ef4444';
  const ringOffset = 251.2 - (251.2 * Math.min(100, Math.max(0, compliance_score_percent))) / 100;
  const utcStamp = started_at ? new Date(started_at).toISOString() : new Date().toISOString();

  const merkleRoot = proofMeta?.merkle_root || blockchain_merkle_root || 'Pending anchor';
  const keyFingerprint = proofMeta?.key_fingerprint || 'Local verification pending';
  const isEphemeralDevKey = Boolean(proofMeta?.audit_metadata?.is_ephemeral_dev_key);

  const showToast = (type, message) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4000);
  };

  const handleCopyId = async () => {
    if (await copyToClipboard(id)) {
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    }
  };

  const handleExport = async (kind) => {
    setExporting(kind);
    const shortId = String(id).slice(0, 8);
    try {
      if (kind === 'pdf') {
        const res = await endpoints.exportPdf(id);
        triggerDownload(res.data, `aegis-audit-${shortId}.pdf`, 'application/pdf');
        showToast('ok', 'Signed PDF report downloaded.');
      } else if (kind === 'proof') {
        const res = await endpoints.exportProofBundle(id);
        triggerDownload(res.data, `aegis-proof-bundle-${shortId}.json`, 'application/json');
        showToast('ok', 'Offline Ed25519 proof bundle (.json) downloaded.');
      } else if (kind === 'ckl') {
        const res = await endpoints.exportCkl(id);
        triggerDownload(res.data, `aegis-stig-${shortId}.ckl`, 'application/xml');
        showToast('ok', 'DISA STIG checklist (.ckl) downloaded.');
      } else if (kind === 'oscal') {
        const res = await endpoints.exportOscal(id);
        triggerDownload(res.data, `aegis-oscal-${shortId}.json`, 'application/json');
        showToast('ok', 'NIST OSCAL assessment-results JSON downloaded.');
      } else if (kind === 'sarif') {
        const res = await endpoints.exportSarif(id);
        triggerDownload(res.data, `aegis-sarif-${shortId}.sarif.json`, 'application/sarif+json');
        showToast('ok', 'SARIF v2.1.0 report downloaded.');
      }
    } catch (err) {
      const code = err?.response?.status;
      if (code === 401 || code === 403) {
        showToast('err', `Export blocked (${code}): Sign in with an Auditor or Admin token.`);
      } else {
        showToast('err', `Export failed: backend unreachable or audit job '${shortId}' not persisted on server.`);
      }
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* ── Top Navigation & Export Toolbar ── */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4 pb-4 border-b border-current/10">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="no-print aegis-surface border rounded-lg p-2 shrink-0 cursor-pointer"
            aria-label="Back to archive"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold tracking-tight">
                Compliance Assessment Report
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30">
                {status}
              </span>
            </div>
            <div className="aegis-muted text-[11px] font-mono flex flex-wrap items-center gap-2 mt-0.5">
              <span className="truncate">Audit ID: {id}</span>
              <button
                type="button"
                onClick={handleCopyId}
                className="no-print hover:opacity-100 opacity-75 cursor-pointer"
                title="Copy audit ID"
              >
                {copiedId ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
              <span>•</span>
              <span>UTC: {utcStamp}</span>
            </div>
          </div>
        </div>

        {/* Grouped Export Toolbar */}
        <div className="no-print flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleExport('pdf')}
            disabled={exporting !== null}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand-600 hover:bg-brand-500 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer disabled:opacity-50"
          >
            {exporting === 'pdf' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
            Signed PDF
          </button>

          <button
            type="button"
            onClick={() => handleExport('proof')}
            disabled={exporting !== null}
            className="aegis-surface inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold hover:opacity-90 cursor-pointer disabled:opacity-50"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" /> Proof Bundle .json
          </button>

          <button
            type="button"
            onClick={() => handleExport('ckl')}
            disabled={exporting !== null}
            className="aegis-surface inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold hover:opacity-90 cursor-pointer disabled:opacity-50"
          >
            <FileCode2 className="w-3.5 h-3.5 text-sky-500" /> DISA STIG .ckl
          </button>

          <button
            type="button"
            onClick={() => handleExport('oscal')}
            disabled={exporting !== null}
            className="aegis-surface inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold hover:opacity-90 cursor-pointer disabled:opacity-50"
          >
            <FileJson className="w-3.5 h-3.5 text-indigo-500" /> NIST OSCAL
          </button>

          <button
            type="button"
            onClick={() => handleExport('sarif')}
            disabled={exporting !== null}
            className="aegis-surface inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold hover:opacity-90 cursor-pointer disabled:opacity-50"
          >
            <Bug className="w-3.5 h-3.5 text-amber-500" /> SARIF v2.1.0
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="aegis-surface inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold hover:opacity-90 cursor-pointer"
            title="Print clean report"
          >
            <Printer className="w-3.5 h-3.5" /> Print
          </button>
        </div>
      </div>

      {/* Export Feedback Toast */}
      {toast && (
        <div
          className={`no-print rounded-xl border px-4 py-2.5 text-xs font-medium flex items-center justify-between ${
            toast.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{toast.message}</span>
        </div>
      )}

      {/* ── Executive Summary Header Strip ── */}
      <div className="aegis-surface rounded-xl border p-5 space-y-4 shadow-sm">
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
                  strokeOpacity="0.14"
                  strokeWidth="8"
                  fill="none"
                />
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  stroke={scoreColor}
                  strokeWidth="8"
                  strokeDasharray="251.2"
                  strokeDashoffset={ringOffset}
                  strokeLinecap="round"
                  fill="none"
                />
              </svg>
              <span className="absolute text-lg font-bold font-mono">
                {compliance_score_percent}%
              </span>
            </div>

            <div>
              <div className="aegis-muted text-[10.5px] font-mono uppercase tracking-wider">
                {device_name || (device_config_id ? String(device_config_id).slice(0, 14) : 'Target Device')} ({vendor})
              </div>
              <div className="text-lg font-bold mt-0.5" style={{ color: scoreColor }}>
                {compliance_score_percent >= 80
                  ? 'Compliant Posture'
                  : compliance_score_percent >= 60
                  ? 'Remediation Required'
                  : 'Critical Exposure'}
              </div>
              <div className="aegis-muted text-xs mt-0.5">
                {total_findings} total finding(s) evaluated
              </div>
            </div>
          </div>

          {/* Severity Breakdown + UNVERIFIED_ABSTAIN Honesty Metric */}
          <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
            {[
              { label: 'P0_CRITICAL', count: critical_count, cls: 'text-red-500' },
              { label: 'P1_HIGH',     count: high_count,     cls: 'text-orange-500' },
              { label: 'P2_MEDIUM',   count: medium_count,   cls: 'text-amber-500' },
              { label: 'PASS',        count: passCount,      cls: 'text-emerald-500' },
              { label: 'UNVERIFIED_ABSTAIN', count: unverifiedAbstainCount, cls: 'text-amber-500' },
            ].map((item) => (
              <div key={item.label} className="aegis-subsurface rounded-lg border p-3">
                <span className="aegis-muted text-[9.5px] font-mono uppercase block truncate">
                  {item.label}
                </span>
                <span className={`text-xl font-bold font-mono mt-1 block ${item.cls}`}>
                  {item.count}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Cryptographic Integrity Pill */}
        <div className="aegis-subsurface rounded-lg border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <span className="inline-flex items-center gap-1.5 font-bold text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              Ed25519 + SHA-256 Merkle Proof
            </span>
            <span className="aegis-muted truncate">
              merkle_root: <strong className="text-current">{String(merkleRoot).slice(0, 18)}…</strong>
            </span>
            <span className="aegis-muted truncate">
              key_fingerprint: <strong className="text-current">{String(keyFingerprint).slice(0, 16)}…</strong>
            </span>
            {isEphemeralDevKey && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-semibold">
                <AlertTriangle className="w-3 h-3" /> Ephemeral Dev Key
              </span>
            )}
          </div>

          <div className="no-print flex items-center gap-2 shrink-0">
            {onInspectDrift && (
              <button
                type="button"
                onClick={() => onInspectDrift(device_config_id)}
                className="aegis-surface inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer"
              >
                <GitCompare className="w-3 h-3" /> Drift
              </button>
            )}
            {onVerifyBlockchain && (
              <button
                type="button"
                onClick={() => onVerifyBlockchain(id)}
                className="aegis-surface inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer"
              >
                <Blocks className="w-3 h-3" /> {blockchain_anchored ? 'Verify Ledger' : 'Anchor'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── Findings Table ── */}
      <FindingTable findings={findings} />
    </div>
  );
}
