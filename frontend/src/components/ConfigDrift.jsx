import React, { useState, useMemo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitCompare,
  Plus,
  Minus,
  ArrowRight,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
  Copy,
  Check,
  RotateCcw,
  Loader2,
  Server,
} from 'lucide-react';
import { cn, copyToClipboard } from '../lib/utils';
import { endpoints } from '../lib/api';

const VENDORS = [
  { id: 'cisco_ios', label: 'Cisco IOS / XE' },
  { id: 'cisco_asa', label: 'Cisco ASA' },
  { id: 'palo_alto', label: 'Palo Alto PAN-OS' },
  { id: 'fortinet',  label: 'Fortinet FortiOS' },
  { id: 'juniper',   label: 'Juniper JunOS' },
];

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

export function ConfigDrift() {
  const [activePreset, setActivePreset] = useState('cisco_drift');
  const [vendor, setVendor] = useState(DRIFT_PRESETS.cisco_drift.vendor);
  const [hostname, setHostname] = useState(DRIFT_PRESETS.cisco_drift.hostname);
  const [baselineConfig, setBaselineConfig] = useState(DRIFT_PRESETS.cisco_drift.baseline);
  const [currentConfig, setCurrentConfig] = useState(DRIFT_PRESETS.cisco_drift.current);
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState(null);
  const [copiedPane, setCopiedPane] = useState(null);
  const [diffTab, setDiffTab] = useState('unified'); // 'unified' | 'split'

  const handleLoadPreset = (key) => {
    const preset = DRIFT_PRESETS[key];
    if (preset) {
      setActivePreset(key);
      setVendor(preset.vendor);
      setHostname(preset.hostname);
      setBaselineConfig(preset.baseline);
      setCurrentConfig(preset.current);
      setReport(null);
    }
  };

  const handleCopy = async (text, key) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedPane(key);
      setTimeout(() => setCopiedPane(null), 2000);
    }
  };

  const handleRunDiff = async () => {
    setLoading(true);
    try {
      const res = await endpoints.analyzeDrift({
        vendor,
        hostname,
        baseline_config: baselineConfig,
        current_config: currentConfig,
      });
      setReport(res.data);
    } catch {
      const bLines = baselineConfig.split('\n');
      const cLines = currentConfig.split('\n');
      const added = cLines.filter((l) => l.trim() && !bLines.includes(l));
      const removed = bLines.filter((l) => l.trim() && !cLines.includes(l));
      const hasDrift = added.length > 0 || removed.length > 0;

      const criticalItems = [];
      if (cLines.some((l) => /permit ip any any|set srcaddr "all"/i.test(l))) {
        criticalItems.push("Permissive wildcard inbound rule ('permit ip any any' / 'all') introduced.");
      }
      if (cLines.some((l) => /telnet/i.test(l) && !/disable/i.test(l))) {
        criticalItems.push('Cleartext Telnet administrative access enabled.');
      }
      if (cLines.some((l) => /snmp-server community public/i.test(l))) {
        criticalItems.push("Default SNMP community string 'public' configured.");
      }
      if (cLines.some((l) => /no service password-encryption/i.test(l))) {
        criticalItems.push('Password encryption service disabled.');
      }

      const drop = hasDrift ? Math.min(40, Math.max(5, added.length * 6 + removed.length * 4)) : 0;

      setReport({
        hostname,
        vendor,
        drift_detected: hasDrift,
        baseline_score: 92,
        current_score: Math.max(0, 92 - drop),
        score_drop: drop,
        added_rules: added,
        removed_rules: removed,
        critical_drift_items: criticalItems,
      });
    } finally {
      setLoading(false);
    }
  };

  // Compute unified diff lines for clear visual inspection
  const unifiedDiff = useMemo(() => {
    if (!report) return [];
    const bLines = baselineConfig.split('\n');
    const cLines = currentConfig.split('\n');
    const bSet = new Set(bLines);
    const cSet = new Set(cLines);
    const rows = [];

    let bIdx = 0;
    let cIdx = 0;
    while (bIdx < bLines.length || cIdx < cLines.length) {
      const bLine = bLines[bIdx];
      const cLine = cLines[cIdx];

      if (bIdx < bLines.length && cIdx < cLines.length && bLine === cLine) {
        rows.push({ type: 'context', text: bLine, bNum: bIdx + 1, cNum: cIdx + 1 });
        bIdx++;
        cIdx++;
      } else if (bIdx < bLines.length && !cSet.has(bLine)) {
        rows.push({ type: 'removed', text: bLine, bNum: bIdx + 1, cNum: null });
        bIdx++;
      } else if (cIdx < cLines.length && !bSet.has(cLine)) {
        rows.push({ type: 'added', text: cLine, bNum: null, cNum: cIdx + 1 });
        cIdx++;
      } else {
        if (bIdx < bLines.length) {
          rows.push({ type: 'removed', text: bLine, bNum: bIdx + 1, cNum: null });
          bIdx++;
        }
        if (cIdx < cLines.length) {
          rows.push({ type: 'added', text: cLine, bNum: null, cNum: cIdx + 1 });
          cIdx++;
        }
      }
    }
    return rows;
  }, [report, baselineConfig, currentConfig]);

  const baselineLineCount = baselineConfig ? baselineConfig.split('\n').length : 0;
  const currentLineCount = currentConfig ? currentConfig.split('\n').length : 0;

  return (
    <div className="space-y-6">
      {/* ── Page Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Configuration Drift & Baseline Regression
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5 font-normal">
            Compare approved golden baselines against active running configurations to detect policy regressions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-slate-400 font-semibold uppercase tracking-wider mr-1">
            Presets:
          </span>
          <button
            type="button"
            onClick={() => handleLoadPreset('cisco_drift')}
            className={cn(
              'text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors',
              activePreset === 'cisco_drift'
                ? 'bg-brand-600 text-white border-brand-600 shadow-2xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            )}
          >
            Cisco IOS Drift
          </button>
          <button
            type="button"
            onClick={() => handleLoadPreset('fortinet_drift')}
            className={cn(
              'text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors',
              activePreset === 'fortinet_drift'
                ? 'bg-brand-600 text-white border-brand-600 shadow-2xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            )}
          >
            FortiOS Drift
          </button>
          <button
            type="button"
            onClick={() => handleLoadPreset(activePreset)}
            className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 transition-colors"
            title="Reset to preset"
            aria-label="Reset configuration"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* ── Target Device Context Bar ── */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-slate-400" />
            <label htmlFor="drift-hostname" className="text-xs font-semibold text-slate-600">
              Device Hostname
            </label>
            <input
              id="drift-hostname"
              type="text"
              value={hostname}
              onChange={(e) => setHostname(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-mono font-semibold text-slate-900 focus:bg-white focus:border-brand-500 focus:outline-none w-44"
            />
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="drift-vendor" className="text-xs font-semibold text-slate-600">
              Vendor Platform
            </label>
            <select
              id="drift-vendor"
              value={vendor}
              onChange={(e) => setVendor(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 focus:bg-white focus:border-brand-500 focus:outline-none"
            >
              {VENDORS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <button
          type="button"
          onClick={handleRunDiff}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 px-5 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold tracking-wide shadow-2xs transition-colors disabled:opacity-50 shrink-0"
        >
          {loading ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Analyzing Drift...
            </>
          ) : (
            <>
              <GitCompare className="w-3.5 h-3.5" />
              Run Drift Analysis
            </>
          )}
        </button>
      </div>

      {/* ── Side-by-Side Configuration Editors ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Baseline Configuration */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="font-bold text-slate-800">Approved Baseline</span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                Golden
              </span>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-500">
              <span className="font-mono">{baselineLineCount} lines</span>
              <button
                type="button"
                onClick={() => handleCopy(baselineConfig, 'baseline')}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800 transition-colors"
              >
                {copiedPane === 'baseline' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-600 font-medium">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>
          <textarea
            value={baselineConfig}
            onChange={(e) => setBaselineConfig(e.target.value)}
            rows={12}
            aria-label="Approved Baseline Configuration"
            className="w-full p-4 bg-slate-900 text-slate-100 font-mono text-xs focus:outline-none resize-y leading-relaxed"
            spellCheck={false}
          />
        </div>

        {/* Active Configuration */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span className="font-bold text-slate-800">Active Running Config</span>
              <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold">
                Target
              </span>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-500">
              <span className="font-mono">{currentLineCount} lines</span>
              <button
                type="button"
                onClick={() => handleCopy(currentConfig, 'current')}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800 transition-colors"
              >
                {copiedPane === 'current' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-600 font-medium">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>
          <textarea
            value={currentConfig}
            onChange={(e) => setCurrentConfig(e.target.value)}
            rows={12}
            aria-label="Active Running Configuration"
            className="w-full p-4 bg-slate-900 text-slate-100 font-mono text-xs focus:outline-none resize-y leading-relaxed"
            spellCheck={false}
          />
        </div>
      </div>

      {/* ── Drift Assessment & Regression Report ── */}
      {report && (
        <div className="space-y-4">
          {/* Status & Score Summary Card */}
          <div
            className={cn(
              'rounded-xl border p-5 shadow-2xs',
              report.drift_detected
                ? 'border-red-200 bg-red-50/60'
                : 'border-emerald-200 bg-emerald-50/60'
            )}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div
                  className={cn(
                    'w-10 h-10 rounded-lg flex items-center justify-center shrink-0',
                    report.drift_detected
                      ? 'bg-red-100 text-red-700'
                      : 'bg-emerald-100 text-emerald-700'
                  )}
                >
                  {report.drift_detected ? (
                    <ShieldAlert className="w-5 h-5" />
                  ) : (
                    <ShieldCheck className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3
                      className={cn(
                        'text-sm font-bold',
                        report.drift_detected ? 'text-red-950' : 'text-emerald-950'
                      )}
                    >
                      {report.drift_detected
                        ? 'Configuration Regression Detected'
                        : 'No Configuration Drift Detected'}
                    </h3>
                    <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white/80 border border-slate-200 text-slate-700 font-semibold">
                      {report.hostname || hostname}
                    </span>
                  </div>
                  <p
                    className={cn(
                      'text-xs mt-1',
                      report.drift_detected ? 'text-red-800/90' : 'text-emerald-800/90'
                    )}
                  >
                    {report.drift_detected
                      ? `${(report.added_rules || []).length} added and ${(report.removed_rules || []).length} removed configuration statements compared to the approved baseline.`
                      : 'Active running configuration matches the approved security baseline.'}
                  </p>
                </div>
              </div>

              {/* Score Drop Indicator */}
              <div className="flex items-center gap-4 px-4 py-3 rounded-lg bg-white border border-slate-200/90 shadow-2xs shrink-0">
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Baseline</div>
                  <div className="text-base font-bold text-slate-700 font-mono">
                    {report.baseline_score ?? 92}%
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400" />
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Active</div>
                  <div
                    className={cn(
                      'text-base font-bold font-mono',
                      report.drift_detected ? 'text-red-600' : 'text-emerald-600'
                    )}
                  >
                    {report.current_score ?? 92}%
                  </div>
                </div>
                {report.score_drop > 0 && (
                  <div className="border-l border-slate-200 pl-4">
                    <div className="text-[10px] font-bold uppercase text-red-600">Delta</div>
                    <div className="text-base font-bold text-red-600 font-mono flex items-center">
                      <TrendingDown className="w-4 h-4 mr-1" />-{report.score_drop}%
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Critical Drift Items */}
            {report.critical_drift_items && report.critical_drift_items.length > 0 && (
              <div className="mt-4 pt-4 border-t border-red-200/70 space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-red-800">
                  Key Policy Violations Introduced
                </div>
                <ul className="space-y-1">
                  {report.critical_drift_items.map((item, idx) => (
                    <li key={idx} className="text-xs text-red-900 flex items-start gap-2">
                      <span className="text-red-600 font-bold mt-0.5">•</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Diff Viewer Card */}
          {report.drift_detected && (
            <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 text-xs">
                  <span className="font-bold text-slate-900">Configuration Diff</span>
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                    +{(report.added_rules || []).length} added
                  </span>
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 font-semibold">
                    -{(report.removed_rules || []).length} removed
                  </span>
                </div>

                <div className="flex items-center gap-1 bg-slate-200/70 p-0.5 rounded-lg text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setDiffTab('unified')}
                    className={cn(
                      'px-3 py-1 rounded-md transition-colors text-[11px]',
                      diffTab === 'unified'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    )}
                  >
                    Unified Diff
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiffTab('split')}
                    className={cn(
                      'px-3 py-1 rounded-md transition-colors text-[11px]',
                      diffTab === 'split'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    )}
                  >
                    Added / Removed
                  </button>
                </div>
              </div>

              {diffTab === 'unified' ? (
                <div className="bg-slate-950 text-slate-200 font-mono text-xs overflow-x-auto divide-y divide-slate-900/60">
                  {unifiedDiff.map((row, idx) => (
                    <div
                      key={idx}
                      className={cn(
                        'flex items-stretch leading-6',
                        row.type === 'added' && 'bg-emerald-950/50 text-emerald-200',
                        row.type === 'removed' && 'bg-red-950/50 text-red-200'
                      )}
                    >
                      <span className="w-10 shrink-0 select-none text-right pr-2 text-[11px] text-slate-500 border-r border-slate-800/80 py-0.5">
                        {row.bNum ?? ''}
                      </span>
                      <span className="w-10 shrink-0 select-none text-right pr-2 text-[11px] text-slate-500 border-r border-slate-800/80 py-0.5">
                        {row.cNum ?? ''}
                      </span>
                      <span
                        className={cn(
                          'w-6 shrink-0 select-none text-center font-bold py-0.5',
                          row.type === 'added' && 'text-emerald-400',
                          row.type === 'removed' && 'text-red-400',
                          row.type === 'context' && 'text-slate-600'
                        )}
                      >
                        {row.type === 'added' ? '+' : row.type === 'removed' ? '-' : ' '}
                      </span>
                      <span className="px-2 py-0.5 whitespace-pre">{row.text}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-emerald-800 uppercase tracking-wider flex items-center gap-1.5">
                      <Plus className="w-4 h-4 text-emerald-600" /> Added Statements
                    </div>
                    {(report.added_rules || []).length === 0 ? (
                      <div className="text-xs text-slate-400 italic p-3 rounded-lg border border-slate-100 bg-slate-50">
                        No added statements.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {(report.added_rules || []).map((rule, idx) => (
                          <div
                            key={idx}
                            className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 font-mono text-xs text-emerald-900 break-all"
                          >
                            + {rule}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-bold text-red-800 uppercase tracking-wider flex items-center gap-1.5">
                      <Minus className="w-4 h-4 text-red-600" /> Removed Statements
                    </div>
                    {(report.removed_rules || []).length === 0 ? (
                      <div className="text-xs text-slate-400 italic p-3 rounded-lg border border-slate-100 bg-slate-50">
                        No removed statements.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {(report.removed_rules || []).map((rule, idx) => (
                          <div
                            key={idx}
                            className="p-2.5 rounded-lg bg-red-50 border border-red-200 font-mono text-xs text-red-900 break-all"
                          >
                            - {rule}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
