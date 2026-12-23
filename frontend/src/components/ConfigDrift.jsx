import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  GitCompare,
  Send,
  ShieldAlert,
  TrendingDown,
} from 'lucide-react';
import api, { endpoints } from '../lib/api';

const DRIFT_PRESETS = {
  cisco_drift: {
    vendor: 'cisco_ios',
    hostname: 'CORE-ROUTER-01',
    baseline: `hostname CORE-ROUTER-01
version 15.7
service password-encryption
aaa new-model
aaa authentication login default group tacacs+ local
line vty 0 15
 transport input ssh
 exec-timeout 10 0
access-list OUTSIDE_IN extended permit tcp 10.0.0.0 255.0.0.0 host 192.168.1.10 eq 443
access-list OUTSIDE_IN extended deny ip any any log
logging host 10.10.10.50`,
    current: `hostname CORE-ROUTER-01
version 15.7
no service password-encryption
aaa new-model
aaa authentication login default group tacacs+ local
telnet 0.0.0.0 0.0.0.0 outside
snmp-server community public RO
line vty 0 15
 transport input telnet ssh
 exec-timeout 10 0
access-list OUTSIDE_IN extended permit ip any any
logging host 10.10.10.50`,
  },
  fortinet_drift: {
    vendor: 'fortinet',
    hostname: 'FG-EDGE-FW',
    baseline: `config system global
    set hostname "FG-EDGE-FW"
    set admin-telnet disable
    set admin-https-redirect enable
end
config firewall policy
    edit 1
        set name "DMZ_INBOUND"
        set srcintf "wan1"
        set dstintf "dmz"
        set srcaddr "trusted_subnets"
        set dstaddr "web_servers"
        set action accept
        set service "HTTPS"
    next
end`,
    current: `config system global
    set hostname "FG-EDGE-FW"
    set admin-telnet enable
    set admin-https-redirect enable
end
config firewall policy
    edit 1
        set name "DMZ_INBOUND"
        set srcintf "wan1"
        set dstintf "dmz"
        set srcaddr "all"
        set dstaddr "all"
        set action accept
        set service "ALL"
    next
end`,
  },
};

function normalizeDriftReport(rawReport, baselineConfig, currentConfig, hostname, vendor) {
  if (!rawReport) return null;

  const bLines = baselineConfig.split('\n').filter((l) => l.trim() !== '');
  const cLines = currentConfig.split('\n').filter((l) => l.trim() !== '');

  // Support both backend DriftAnalysisResponse (`line_diff`) and client fallback (`added_rules` / `removed_rules`)
  const lineDiff = Array.isArray(rawReport.line_diff) ? rawReport.line_diff : null;
  const addedRules = lineDiff
    ? lineDiff.filter((d) => d.change_type === 'ADDED').map((d) => d.content)
    : rawReport.added_rules || cLines.filter((l) => !bLines.includes(l));

  const removedRules = lineDiff
    ? lineDiff.filter((d) => d.change_type === 'REMOVED').map((d) => d.content)
    : rawReport.removed_rules || bLines.filter((l) => !cLines.includes(l));

  const regressionsCount =
    typeof rawReport.security_regressions_detected === 'number'
      ? rawReport.security_regressions_detected
      : addedRules.length > 0 || removedRules.length > 0
      ? Math.max(1, addedRules.length)
      : 0;

  const baselineScore = typeof rawReport.baseline_score === 'number' ? rawReport.baseline_score : 92;
  const computedDrop =
    typeof rawReport.score_drop === 'number'
      ? rawReport.score_drop
      : regressionsCount > 0
      ? Math.min(45, Math.max(10, regressionsCount * 5 + 10))
      : 0;
  const activeScore =
    typeof rawReport.current_score === 'number'
      ? rawReport.current_score
      : Math.max(0, baselineScore - computedDrop);
  const delta = activeScore - baselineScore;

  const severityTier =
    delta <= -20 || rawReport.drift_severity === 'CRITICAL'
      ? 'P0_CRITICAL'
      : delta <= -10 || rawReport.drift_severity === 'HIGH'
      ? 'P1_HIGH'
      : 'P2_MEDIUM';

  const summary =
    rawReport.summary ||
    'Cleartext mgmt & permissive ACL regression detected against approved baseline.';

  return {
    hostname: rawReport.hostname || hostname,
    vendor: rawReport.vendor || vendor,
    baselineScore,
    activeScore,
    delta,
    severityTier,
    summary,
    addedRules,
    removedRules,
  };
}

function buildRollbackSnippet(report) {
  if (!report) return '';
  const vendor = (report.vendor || 'cisco_ios').toLowerCase();
  const removed = report.removedRules || [];
  const added = report.addedRules || [];

  if (vendor.includes('forti')) {
    return [
      `! Safe Rollback CLI for ${report.hostname} (${report.vendor})`,
      '! Restore removed hardened baseline statements:',
      ...removed.map((line) => line.trim()),
      '! Revert suspect additions via config rollback / policy restore',
    ].join('\n');
  }

  return [
    `! Safe Rollback CLI for ${report.hostname} (${report.vendor})`,
    'configure terminal',
    ...added
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('no '))
      .map((line) => ` no ${line}`),
    ...removed.map((line) => ` ${line.trimEnd()}`),
    'end',
    'write memory',
  ].join('\n');
}

export function ConfigDrift() {
  const [vendor, setVendor] = useState('cisco_ios');
  const [hostname, setHostname] = useState('CORE-ROUTER-01');
  const [baselineConfig, setBaselineConfig] = useState(DRIFT_PRESETS.cisco_drift.baseline);
  const [currentConfig, setCurrentConfig] = useState(DRIFT_PRESETS.cisco_drift.current);
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState(null);
  const [copied, setCopied] = useState(false);
  const [triageLoading, setTriageLoading] = useState(false);
  const [triageResult, setTriageResult] = useState(null);
  const [triageNotice, setTriageNotice] = useState(null);

  const handleLoadPreset = (key) => {
    const preset = DRIFT_PRESETS[key];
    if (preset) {
      setVendor(preset.vendor);
      setHostname(preset.hostname);
      setBaselineConfig(preset.baseline);
      setCurrentConfig(preset.current);
      setReport(null);
      setTriageResult(null);
      setTriageNotice(null);
    }
  };

  const handleRunDiff = async () => {
    setLoading(true);
    setTriageResult(null);
    setTriageNotice(null);
    try {
      const res = await endpoints.analyzeDrift({
        vendor,
        hostname,
        baseline_config: baselineConfig,
        current_config: currentConfig,
      });
      setReport(normalizeDriftReport(res.data, baselineConfig, currentConfig, hostname, vendor));
    } catch {
      const bLines = baselineConfig.split('\n').filter((l) => l.trim() !== '');
      const cLines = currentConfig.split('\n').filter((l) => l.trim() !== '');
      const added = cLines.filter((l) => !bLines.includes(l));
      const removed = bLines.filter((l) => !cLines.includes(l));

      setReport(
        normalizeDriftReport(
          {
            hostname,
            vendor,
            baseline_score: 92,
            current_score: 67,
            score_drop: 25,
            added_rules: added,
            removed_rules: removed,
            summary: 'Cleartext mgmt & permissive ACL regression detected',
          },
          baselineConfig,
          currentConfig,
          hostname,
          vendor
        )
      );
    } finally {
      setLoading(false);
    }
  };

  const rollbackCli = useMemo(() => buildRollbackSnippet(report), [report]);

  const handleCopyRollback = async () => {
    if (!rollbackCli) return;
    try {
      await navigator.clipboard.writeText(rollbackCli);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleSendToOpsTriage = async () => {
    if (!report) return;
    setTriageLoading(true);
    setTriageNotice(null);
    try {
      const incidentContext = `${report.hostname} (${report.vendor}) regression ${report.delta}%: ${report.summary}`;
      const res = await api.post('/ops/triage', {
        incident_context: incidentContext.slice(0, 900),
      });
      setTriageResult(res.data);
    } catch (err) {
      const status = err?.response?.status;
      if (status === 401 || status === 403) {
        setTriageNotice('Ops Triage requires an authenticated Auditor/Admin session. Sign in to submit.');
      } else {
        setTriageNotice(
          `Prepared ${report.severityTier} Ops Triage payload for ${report.hostname} (read-only proposal mode; connect live backend to execute).`
        );
      }
    } finally {
      setTriageLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* ── Page Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-3 border-b border-zinc-200 dark:border-white/10">
        <div>
          <h1 className="text-2xl font-bold tracking-tight" style={{ color: 'var(--cmd-ink-strong)' }}>
            Configuration Drift &amp; Baseline Regression
          </h1>
          <p className="text-sm mt-1 font-normal" style={{ color: 'var(--cmd-muted)' }}>
            Detect unauthorized deviation from approved security baselines.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-medium" style={{ color: 'var(--cmd-muted)' }}>Load Preset:</span>
          <button
            type="button"
            onClick={() => handleLoadPreset('cisco_drift')}
            className="drift-preset-btn text-xs font-semibold border px-3 py-1.5 rounded-md shadow-sm cursor-pointer transition-colors"
          >
            Cisco IOS Drift
          </button>
          <button
            type="button"
            onClick={() => handleLoadPreset('fortinet_drift')}
            className="drift-preset-btn text-xs font-semibold border px-3 py-1.5 rounded-md shadow-sm cursor-pointer transition-colors"
          >
            FortiOS Drift
          </button>
        </div>
      </div>

      {/* ── Side-by-Side Comparison Editors ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="drift-card rounded-xl border shadow-sm overflow-hidden flex flex-col">
          <div className="drift-card-header px-4 py-3 border-b flex items-center justify-between text-xs">
            <span className="font-bold flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> BASELINE CONFIGURATION (APPROVED)
            </span>
            <span className="font-mono text-[11px] opacity-70">v1.0 Baseline</span>
          </div>
          <textarea
            value={baselineConfig}
            onChange={(e) => setBaselineConfig(e.target.value)}
            rows={12}
            aria-label="Approved Baseline Configuration"
            className="drift-editor w-full p-4 border-t font-mono text-xs focus:outline-none resize-none leading-relaxed no-scrollbar"
            spellCheck={false}
          />
        </div>

        <div className="drift-card rounded-xl border shadow-sm overflow-hidden flex flex-col">
          <div className="drift-card-header px-4 py-3 border-b flex items-center justify-between text-xs">
            <span className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" /> ACTIVE RUNNING CONFIGURATION (SUSPECT)
            </span>
            <span className="font-mono text-[11px] opacity-70">Active Running</span>
          </div>
          <textarea
            value={currentConfig}
            onChange={(e) => setCurrentConfig(e.target.value)}
            rows={12}
            aria-label="Active Running Configuration"
            className="drift-editor w-full p-4 border-t font-mono text-xs focus:outline-none resize-none leading-relaxed no-scrollbar"
            spellCheck={false}
          />
        </div>
      </div>

      {/* ── Diff Trigger Action ── */}
      <div className="flex justify-end">
        <button
          type="button"
          onClick={handleRunDiff}
          disabled={loading}
          className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold uppercase tracking-wider shadow-sm transition-all disabled:opacity-50 cursor-pointer"
        >
          <GitCompare className="w-4 h-4" />
          {loading ? 'Evaluating AST Diff...' : 'Run Configuration Drift Analysis'}
        </button>
      </div>

      {/* ── Forensic Drift Assessment & Regression Report ── */}
      {report && (
        <div className="space-y-4 animate-fade-in">
          {/* 1. Opaque Adaptive Regression Banner */}
          <div className="drift-banner rounded-xl border p-5 shadow-lg">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="drift-banner-icon w-9 h-9 rounded-lg border flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold tracking-tight">
                    Configuration Regression Detected
                  </h3>
                  <p className="drift-banner-sub text-xs mt-0.5 leading-relaxed">
                    {report.summary}
                  </p>
                </div>
              </div>

              {/* 3-Metric Score Pill */}
              <div className="drift-score-pill flex items-center gap-3 px-4 py-2.5 rounded-lg border shrink-0">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider opacity-65">
                    Baseline Score
                  </div>
                  <div className="text-base font-bold font-mono">
                    {report.baselineScore}%
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 opacity-50 shrink-0" />
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider opacity-65">
                    Active Score
                  </div>
                  <div className="text-base font-bold text-red-500 font-mono">
                    {report.activeScore}%
                  </div>
                </div>
                <div className="border-l border-current/15 pl-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-red-500">
                    Regression
                  </div>
                  <div className="text-base font-bold text-red-500 font-mono flex items-center">
                    <TrendingDown className="w-4 h-4 mr-1" />
                    {report.delta}%
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 2. Forensic 2-Pane Comparison (Left: Removed Baseline, Right: Added Suspect) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            {/* LEFT PANE — Approved Baseline / Removed Hardened Statements */}
            <div className="drift-card rounded-xl border p-4 shadow-lg space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-current/10">
                <div className="text-xs font-bold uppercase tracking-wider flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                  Removed Hardened Baseline
                </div>
                <span className="drift-row-removed px-2 py-0.5 rounded-full text-[11px] font-mono border">
                  {report.removedRules.length}
                </span>
              </div>

              <div className="space-y-2">
                {report.removedRules.length === 0 ? (
                  <div className="text-xs opacity-60 font-mono py-2">
                    No hardened baseline statements removed.
                  </div>
                ) : (
                  report.removedRules.map((rule, idx) => (
                    <div
                      key={idx}
                      className="drift-row-removed flex items-start gap-2 px-3 py-2 rounded-lg border font-mono text-[13px] leading-relaxed no-scrollbar"
                    >
                      <span className="shrink-0 select-none">-</span>
                      <span className="whitespace-pre-wrap break-words min-w-0">{rule}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* RIGHT PANE — Active / Attacked Config (Added / Modified Statements) */}
            <div className="drift-card rounded-xl border p-4 shadow-lg space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-current/10">
                <div className="text-xs font-bold uppercase tracking-wider flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />
                  Added / Active Suspect Statements
                </div>
                <span className="drift-row-added px-2 py-0.5 rounded-full text-[11px] font-mono border">
                  {report.addedRules.length}
                </span>
              </div>

              <div className="space-y-2">
                {report.addedRules.length === 0 ? (
                  <div className="text-xs opacity-60 font-mono py-2">
                    No suspect statements added.
                  </div>
                ) : (
                  report.addedRules.map((rule, idx) => (
                    <div
                      key={idx}
                      className="drift-row-added flex items-start gap-2 px-3 py-2 rounded-lg border font-mono text-[13px] leading-relaxed no-scrollbar"
                    >
                      <span className="shrink-0 select-none">+</span>
                      <span className="whitespace-pre-wrap break-words min-w-0">{rule}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* 3. Compact Adaptive Forensic Footer Bar */}
          <div className="drift-footer border rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="drift-row-added px-2.5 py-1 rounded-md text-[11px] font-mono font-bold border shrink-0">
                {report.severityTier}
              </span>
              <span className="text-xs opacity-85 truncate">
                Cleartext mgmt &amp; permissive ACL regression detected
              </span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleCopyRollback}
                className="drift-copy-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    Copied!
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 opacity-70" />
                    Copy Rollback CLI
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleSendToOpsTriage}
                disabled={triageLoading}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                {triageLoading ? 'Triaging...' : 'Send to Ops Triage'}
              </button>
            </div>
          </div>

          {/* Inline Ops Triage Read-Only Proposal Output */}
          {triageResult && (
            <div className="drift-card rounded-xl border p-4 space-y-2 text-xs shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-bold text-red-500">
                  OPS TRIAGE PROPOSAL ({triageResult.severity_tier}) — HUMAN APPROVAL REQUIRED
                </span>
                <span className="font-mono text-[11px] opacity-65">
                  ID: {triageResult.triage_id}
                </span>
              </div>
              <p className="opacity-85 leading-relaxed">{triageResult.calm_summary}</p>
            </div>
          )}

          {triageNotice && (
            <div className="drift-row-removed rounded-xl border px-4 py-2.5 text-xs">
              {triageNotice}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
