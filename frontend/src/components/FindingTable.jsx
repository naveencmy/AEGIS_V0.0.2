import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import { copyToClipboard } from '../lib/utils';
import SeverityBadge from './SeverityBadge';

const SEVERITY_ORDER = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

function getVerificationStatus(f) {
  const sec = String(f.citation_section || '').toUpperCase();
  const vs = String(f.verification_status || '').toUpperCase();
  const title = String(f.finding_title || '').toUpperCase();
  if (vs === 'UNVERIFIED_ABSTAIN' || sec.includes('UNVERIFIED_ABSTAIN') || title.includes('UNVERIFIED_ABSTAIN') || f.confidence_score === 0) {
    return 'UNVERIFIED_ABSTAIN';
  }
  return 'VERIFIED';
}

export function FindingTable({ findings = [] }) {
  const [expandedId, setExpandedId] = useState(findings[0]?.id ?? null);
  const [searchQuery, setSearchQuery] = useState('');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [frameworkFilter, setFrameworkFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sortField, setSortField] = useState('severity');
  const [sortAsc, setSortAsc] = useState(true);
  const [copiedKey, setCopiedKey] = useState(null);

  useEffect(() => {
    setExpandedId(findings[0]?.id ?? null);
  }, [findings]);

  const uniqueFrameworks = useMemo(() => {
    const base = new Set(['NIST SP 800-53', 'DISA STIG', 'CIS v8', 'ISO 27001', 'PCI-DSS v4.0']);
    findings.forEach((f) => {
      if (f.framework) base.add(f.framework);
    });
    return Array.from(base);
  }, [findings]);

  const handleSort = (field) => {
    if (sortField === field) {
      setSortAsc((prev) => !prev);
    } else {
      setSortField(field);
      setSortAsc(true);
    }
  };

  const filteredFindings = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    const list = findings.filter((f) => {
      const vStatus = getVerificationStatus(f);
      const matchSearch =
        !q ||
        f.finding_title?.toLowerCase().includes(q) ||
        f.control_id?.toLowerCase().includes(q) ||
        f.device_rule_reference?.toLowerCase().includes(q) ||
        f.finding_description?.toLowerCase().includes(q);
      const matchSev = severityFilter === 'ALL' || f.severity?.toUpperCase() === severityFilter;
      const matchFw =
        frameworkFilter === 'ALL' ||
        (f.framework || '').toLowerCase().includes(frameworkFilter.toLowerCase().split(' ')[0]);
      const matchStatus = statusFilter === 'ALL' || vStatus === statusFilter;
      return matchSearch && matchSev && matchFw && matchStatus;
    });

    return list.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'severity') {
        cmp = (SEVERITY_ORDER[a.severity?.toUpperCase()] ?? 4) - (SEVERITY_ORDER[b.severity?.toUpperCase()] ?? 4);
      } else if (sortField === 'control_id') {
        cmp = String(a.control_id || '').localeCompare(String(b.control_id || ''));
      } else if (sortField === 'status') {
        cmp = getVerificationStatus(a).localeCompare(getVerificationStatus(b));
      } else {
        cmp = String(a.finding_title || '').localeCompare(String(b.finding_title || ''));
      }
      return sortAsc ? cmp : -cmp;
    });
  }, [findings, searchQuery, severityFilter, frameworkFilter, statusFilter, sortField, sortAsc]);

  const hasFilters = searchQuery || severityFilter !== 'ALL' || frameworkFilter !== 'ALL' || statusFilter !== 'ALL';

  const handleCopy = async (text, key) => {
    if (!text) return;
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const clearFilters = () => {
    setSearchQuery('');
    setSeverityFilter('ALL');
    setFrameworkFilter('ALL');
    setStatusFilter('ALL');
  };

  return (
    <div className="space-y-4">
      {/* ── Filter Bar ── */}
      <div className="aegis-surface no-print rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="aegis-muted absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search rule ID, control, finding, or CLI snippet..."
            className="aegis-subsurface w-full rounded-lg border pl-9 pr-3 py-1.5 text-xs focus:outline-none focus:border-brand-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Severity Filter Pills */}
          <div className="aegis-subsurface inline-flex p-0.5 rounded-lg border">
            {['ALL', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].map((sev) => {
              const active = severityFilter === sev;
              return (
                <button
                  key={sev}
                  type="button"
                  onClick={() => setSeverityFilter(sev)}
                  className={`px-2.5 py-1 rounded-md text-[10.5px] font-mono font-semibold transition-all cursor-pointer ${
                    active ? 'rag-pill-selected' : 'aegis-muted hover:opacity-100'
                  }`}
                >
                  {sev}
                </button>
              );
            })}
          </div>

          {/* Framework Filter */}
          <select
            value={frameworkFilter}
            onChange={(e) => setFrameworkFilter(e.target.value)}
            aria-label="Filter by Compliance Framework"
            className="aegis-subsurface rounded-lg border px-2.5 py-1.5 text-xs font-medium focus:outline-none"
          >
            <option value="ALL">All Frameworks</option>
            {uniqueFrameworks.map((fw) => (
              <option key={fw} value={fw}>
                {fw}
              </option>
            ))}
          </select>

          {/* Verification Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by Verification Status"
            className="aegis-subsurface rounded-lg border px-2.5 py-1.5 text-xs font-medium focus:outline-none"
          >
            <option value="ALL">All Statuses</option>
            <option value="VERIFIED">VERIFIED</option>
            <option value="UNVERIFIED_ABSTAIN">UNVERIFIED_ABSTAIN</option>
          </select>

          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="aegis-subsurface inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium cursor-pointer"
            >
              <X className="w-3 h-3" /> Clear
            </button>
          )}
        </div>
      </div>

      {/* ── Structured Findings Table ── */}
      {filteredFindings.length === 0 ? (
        <div className="aegis-surface rounded-xl border p-12 text-center">
          <CheckCircle2 className="w-9 h-9 mx-auto mb-2.5 text-emerald-500" />
          <div className="text-sm font-semibold">No Matching Violations</div>
          <p className="aegis-muted text-xs mt-1">
            {findings.length === 0
              ? 'This device passed all evaluated compliance checks.'
              : 'Adjust your search, severity, framework, or status filters.'}
          </p>
        </div>
      ) : (
        <div className="aegis-surface rounded-xl border overflow-hidden shadow-sm">
          {/* Table Header */}
          <div className="aegis-subsurface hidden lg:grid lg:grid-cols-12 gap-3 px-4 py-2.5 border-b text-[10.5px] font-mono uppercase tracking-wider font-bold">
            <button
              type="button"
              onClick={() => handleSort('control_id')}
              className="col-span-2 flex items-center gap-1 text-left cursor-pointer"
            >
              Rule / Control <ArrowUpDown className="w-3 h-3 opacity-60" />
            </button>
            <button
              type="button"
              onClick={() => handleSort('title')}
              className="col-span-4 flex items-center gap-1 text-left cursor-pointer"
            >
              Finding Title <ArrowUpDown className="w-3 h-3 opacity-60" />
            </button>
            <button
              type="button"
              onClick={() => handleSort('severity')}
              className="col-span-2 flex items-center gap-1 text-left cursor-pointer"
            >
              Severity <ArrowUpDown className="w-3 h-3 opacity-60" />
            </button>
            <div className="col-span-1">Line #</div>
            <button
              type="button"
              onClick={() => handleSort('status')}
              className="col-span-3 flex items-center gap-1 text-left cursor-pointer"
            >
              Verification Status <ArrowUpDown className="w-3 h-3 opacity-60" />
            </button>
          </div>

          <div className="divide-y divide-current/10">
            {filteredFindings.map((f, idx) => {
              const rowId = f.id || `${f.control_id}-${idx}`;
              const isExpanded = expandedId === rowId;
              const sevKey = (f.severity || 'LOW').toUpperCase();
              const vStatus = getVerificationStatus(f);
              const isAbstain = vStatus === 'UNVERIFIED_ABSTAIN';

              const steps = Array.isArray(f.remediation_steps) ? f.remediation_steps : [];
              const patchCli = steps.length > 0 ? steps.join('\n') : f.remediation || 'Apply vendor baseline hardening.';
              const preCheck = f.verification_command || f.pre_check || 'Verify active SSHv2 / out-of-band console session before applying change.';
              const lockoutWarning =
                f.lockout_warning ||
                'LOCKOUT GUARD: Verify out-of-band console or secondary admin path before restricting control-plane access.';
              const rollbackCmd = Array.isArray(f.rollback_steps) && f.rollback_steps.length > 0
                ? f.rollback_steps.join('\n')
                : f.rollback || 'Revert to pre-change checkpoint snapshot via device rollback.';
              const lineNo = f.line_number || f.startLine || 1;

              return (
                <div key={rowId} className="transition-colors">
                  {/* Row Summary */}
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : rowId)}
                    className="aegis-row-hover w-full px-4 py-3.5 text-left grid grid-cols-1 lg:grid-cols-12 gap-3 items-center cursor-pointer"
                  >
                    <div className="lg:col-span-2 flex items-center gap-2 min-w-0">
                      <span className="aegis-muted shrink-0">
                        {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                      </span>
                      <span className="font-mono text-xs font-bold truncate">
                        {f.rule_id || f.control_id}
                      </span>
                    </div>

                    <div className="lg:col-span-4 min-w-0">
                      <div className="text-xs sm:text-sm font-semibold truncate">
                        {f.finding_title || 'Compliance Assertion'}
                      </div>
                      <div className="aegis-muted text-[11px] font-mono truncate">
                        {f.framework} • {f.control_id}
                      </div>
                    </div>

                    <div className="lg:col-span-2 flex items-center gap-2">
                      <SeverityBadge severity={sevKey} />
                    </div>

                    <div className="lg:col-span-1 font-mono text-xs aegis-muted">
                      L{lineNo}
                    </div>

                    <div className="lg:col-span-3 flex items-center justify-between gap-2">
                      {isAbstain ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-bold bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30">
                          <AlertTriangle className="w-3 h-3" />
                          UNVERIFIED_ABSTAIN
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30">
                          <ShieldCheck className="w-3 h-3" />
                          VERIFIED
                        </span>
                      )}
                    </div>
                  </button>

                  {/* Expandable Forensic Detail Drawer */}
                  {isExpanded && (
                    <div className="aegis-subsurface px-5 py-4 border-t space-y-4 text-xs">
                      {f.finding_description && (
                        <div>
                          <div className="aegis-muted text-[10.5px] font-mono uppercase tracking-wider mb-1">
                            Deterministic Rationale &amp; Evidence
                          </div>
                          <p className="leading-relaxed">{f.finding_description}</p>
                        </div>
                      )}

                      {/* Offending Config Line */}
                      {f.device_rule_reference && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider aegis-muted">
                            <span className="inline-flex items-center gap-1.5">
                              <Code2 className="w-3.5 h-3.5" /> Offending Config Line (L{lineNo})
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(f.device_rule_reference, `rule-${rowId}`)}
                              className="no-print inline-flex items-center gap-1 hover:underline cursor-pointer"
                            >
                              {copiedKey === `rule-${rowId}` ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-500" /> Copied!
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" /> Copy
                                </>
                              )}
                            </button>
                          </div>
                          <pre className="no-scrollbar p-3 rounded-lg font-mono text-xs border border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-200 whitespace-pre-wrap break-words">
                            {f.device_rule_reference}
                          </pre>
                        </div>
                      )}

                      {/* Safe Remediation Grid: Pre-check, Lockout Warning, Patch CLI, Rollback */}
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        <div className="aegis-surface rounded-lg border p-3 space-y-1.5">
                          <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider aegis-muted">
                            <span className="inline-flex items-center gap-1.5">
                              <Terminal className="w-3.5 h-3.5 text-brand-500" /> Pre-Check Command
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(preCheck, `pre-${rowId}`)}
                              className="no-print inline-flex items-center gap-1 hover:underline cursor-pointer"
                            >
                              {copiedKey === `pre-${rowId}` ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                              {copiedKey === `pre-${rowId}` ? 'Copied!' : 'Copy'}
                            </button>
                          </div>
                          <pre className="no-scrollbar font-mono text-[11px] whitespace-pre-wrap break-words">
                            {preCheck}
                          </pre>
                        </div>

                        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 space-y-1">
                          <div className="text-[10.5px] font-mono uppercase tracking-wider font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                            <ShieldAlert className="w-3.5 h-3.5" /> Lockout Warning
                          </div>
                          <p className="text-[11px] text-amber-900 dark:text-amber-100 leading-relaxed">
                            {lockoutWarning}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        <div className="aegis-surface rounded-lg border p-3 space-y-1.5">
                          <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider aegis-muted">
                            <span className="inline-flex items-center gap-1.5">
                              <Wrench className="w-3.5 h-3.5 text-emerald-500" /> Safe Vendor Remediation CLI
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(patchCli, `fix-${rowId}`)}
                              className="no-print inline-flex items-center gap-1 hover:underline cursor-pointer"
                            >
                              {copiedKey === `fix-${rowId}` ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                              {copiedKey === `fix-${rowId}` ? 'Copied!' : 'Copy'}
                            </button>
                          </div>
                          <pre className="no-scrollbar font-mono text-[11px] whitespace-pre-wrap break-words">
                            {patchCli}
                          </pre>
                        </div>

                        <div className="aegis-surface rounded-lg border p-3 space-y-1.5">
                          <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider aegis-muted">
                            <span className="inline-flex items-center gap-1.5">
                              <RotateCcw className="w-3.5 h-3.5 text-amber-500" /> Rollback Command
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(rollbackCmd, `rb-${rowId}`)}
                              className="no-print inline-flex items-center gap-1 hover:underline cursor-pointer"
                            >
                              {copiedKey === `rb-${rowId}` ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                              {copiedKey === `rb-${rowId}` ? 'Copied!' : 'Copy'}
                            </button>
                          </div>
                          <pre className="no-scrollbar font-mono text-[11px] whitespace-pre-wrap break-words">
                            {rollbackCmd}
                          </pre>
                        </div>
                      </div>

                      {/* Citation Provenance Strip */}
                      <div className="aegis-surface rounded-lg border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="inline-flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5 text-emerald-500" />
                          <strong>{f.citation_source || f.framework}</strong>
                          {f.citation_section ? ` · ${f.citation_section}` : ''}
                        </span>
                        <span className="font-mono aegis-muted">
                          Confidence: {Math.round((f.confidence_score ?? 1) * 100)}%
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
