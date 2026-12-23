import React, { useState, useMemo, useEffect } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Search,
  Code2,
  Wrench,
  BookOpen,
  X,
  Copy,
  Check,
  CheckCircle2,
  ExternalLink,
  RotateCcw,
} from 'lucide-react';
import { copyToClipboard } from '../lib/utils';
import SeverityBadge from './SeverityBadge';

const SEVERITY_ORDER = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
const SCORE_IMPACT = { CRITICAL: -25, HIGH: -15, MEDIUM: -8, LOW: -3 };

export function FindingTable({ findings = [] }) {
  const [expandedId, setExpandedId] = useState(findings[0]?.id ?? null);
  const [searchQuery, setSearchQuery] = useState('');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [frameworkFilter, setFrameworkFilter] = useState('ALL');
  const [copiedKey, setCopiedKey] = useState(null);

  useEffect(() => {
    setExpandedId(findings[0]?.id ?? null);
  }, [findings]);

  const uniqueFrameworks = useMemo(
    () => Array.from(new Set(findings.map((f) => f.framework).filter(Boolean))),
    [findings]
  );

  const filteredFindings = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return findings
      .filter((f) => {
        const matchSearch =
          !q ||
          f.finding_title?.toLowerCase().includes(q) ||
          f.control_id?.toLowerCase().includes(q) ||
          f.device_rule_reference?.toLowerCase().includes(q) ||
          f.finding_description?.toLowerCase().includes(q);
        const matchSev = severityFilter === 'ALL' || f.severity?.toUpperCase() === severityFilter;
        const matchFw = frameworkFilter === 'ALL' || f.framework === frameworkFilter;
        return matchSearch && matchSev && matchFw;
      })
      .sort(
        (a, b) =>
          (SEVERITY_ORDER[a.severity?.toUpperCase()] ?? 4) -
          (SEVERITY_ORDER[b.severity?.toUpperCase()] ?? 4)
      );
  }, [findings, searchQuery, severityFilter, frameworkFilter]);

  const hasFilters = searchQuery || severityFilter !== 'ALL' || frameworkFilter !== 'ALL';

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
  };

  return (
    <div className="space-y-4">
      {/* ── Filter Bar ── */}
      <div className="cmd-glass p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 pointer-events-none"
            style={{ color: 'var(--cmd-subtle)' }}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search control IDs, rules, findings…"
            className="w-full rounded-lg border pl-9 pr-3 py-1.5 text-xs focus:outline-none"
            style={{
              background: 'var(--cmd-active-bg)',
              borderColor: 'var(--cmd-border)',
              color: 'var(--cmd-ink-strong)',
            }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex p-0.5 rounded-lg border"
            style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-border)' }}
          >
            {['ALL', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].map((sev) => {
              const active = severityFilter === sev;
              return (
                <button
                  key={sev}
                  type="button"
                  onClick={() => setSeverityFilter(sev)}
                  className="px-2.5 py-1 rounded-md text-[10.5px] font-mono font-semibold transition-all"
                  style={{
                    background: active ? 'var(--cmd-ink-strong)' : 'transparent',
                    color: active ? 'var(--cmd-bg)' : 'var(--cmd-muted)',
                  }}
                >
                  {sev}
                </button>
              );
            })}
          </div>

          {uniqueFrameworks.length > 0 && (
            <select
              value={frameworkFilter}
              onChange={(e) => setFrameworkFilter(e.target.value)}
              className="rounded-lg border px-2.5 py-1.5 text-xs font-medium focus:outline-none"
              style={{
                background: 'var(--cmd-active-bg)',
                borderColor: 'var(--cmd-border)',
                color: 'var(--cmd-ink-strong)',
              }}
            >
              <option value="ALL">All Frameworks</option>
              {uniqueFrameworks.map((fw) => (
                <option key={fw} value={fw}>{fw}</option>
              ))}
            </select>
          )}

          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="cmd-btn-secondary px-2.5 py-1.5 text-[11px]"
            >
              <X className="w-3 h-3" /> Clear
            </button>
          )}
        </div>
      </div>

      {/* ── Section Count ── */}
      <div
        className="text-[10.5px] font-mono uppercase tracking-[0.14em] px-1"
        style={{ color: 'var(--cmd-subtle)' }}
      >
        Violations ({filteredFindings.length} of {findings.length})
      </div>

      {filteredFindings.length === 0 ? (
        <div className="cmd-glass p-12 text-center">
          <CheckCircle2 className="w-9 h-9 mx-auto mb-2.5" style={{ color: 'var(--cmd-ok)' }} />
          <div className="text-sm font-semibold" style={{ color: 'var(--cmd-ink-strong)' }}>
            No Matching Violations
          </div>
          <p className="text-xs mt-1" style={{ color: 'var(--cmd-muted)' }}>
            {findings.length === 0
              ? 'This device passed all evaluated compliance checks.'
              : 'Adjust your search or severity filters to view findings.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredFindings.map((f) => {
            const isExpanded = expandedId === f.id;
            const sevKey = (f.severity || 'LOW').toUpperCase();
            const impact = SCORE_IMPACT[sevKey] ?? -3;
            const steps = Array.isArray(f.remediation_steps) ? f.remediation_steps : [];
            const rollback = Array.isArray(f.rollback_steps) ? f.rollback_steps : [];

            return (
              <div key={f.id} className="cmd-glass overflow-hidden">
                {/* Accordion Header */}
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : f.id)}
                  className="w-full p-4 text-left flex items-start justify-between gap-4 transition-colors"
                  style={{ background: isExpanded ? 'var(--cmd-active-bg)' : 'transparent' }}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="mt-0.5 shrink-0" style={{ color: 'var(--cmd-subtle)' }}>
                      {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </span>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        <SeverityBadge severity={sevKey} />
                        <span
                          className="font-mono text-[11px] font-bold px-2 py-0.5 rounded border"
                          style={{
                            background: 'var(--cmd-active-bg)',
                            borderColor: 'var(--cmd-border)',
                            color: 'var(--cmd-ink-strong)',
                          }}
                        >
                          {f.control_id}
                        </span>
                        <span className="text-[11px] font-mono" style={{ color: 'var(--cmd-muted)' }}>
                          {f.framework}
                        </span>
                      </div>

                      <h4 className="text-sm font-semibold" style={{ color: 'var(--cmd-ink-strong)' }}>
                        {f.finding_title || 'Non-Compliant Rule Assertion'}
                      </h4>

                      {!isExpanded && f.finding_description && (
                        <p className="text-xs mt-1 line-clamp-1" style={{ color: 'var(--cmd-muted)' }}>
                          {f.finding_description}
                        </p>
                      )}
                    </div>
                  </div>

                  <span
                    className="shrink-0 font-mono text-[11px] font-semibold px-2 py-0.5 rounded border"
                    style={{
                      color: sevKey === 'LOW' ? 'var(--cmd-warn)' : 'var(--cmd-crit)',
                      borderColor: 'var(--cmd-border)',
                      background: 'var(--cmd-active-bg)',
                    }}
                  >
                    {impact} pts
                  </span>
                </button>

                {/* Accordion Body */}
                {isExpanded && (
                  <div
                    className="px-5 py-4 border-t space-y-4 text-xs"
                    style={{ borderColor: 'var(--cmd-border)' }}
                  >
                    {f.finding_description && (
                      <p className="leading-relaxed" style={{ color: 'var(--cmd-ink)' }}>
                        {f.finding_description}
                      </p>
                    )}

                    {/* Violating Config Rule */}
                    {f.device_rule_reference && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider" style={{ color: 'var(--cmd-subtle)' }}>
                          <span className="inline-flex items-center gap-1.5">
                            <Code2 className="w-3.5 h-3.5" /> Violating Statement
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(f.device_rule_reference, `rule-${f.id}`)}
                            className="inline-flex items-center gap-1 hover:underline"
                            style={{ color: 'var(--cmd-muted)' }}
                          >
                            {copiedKey === `rule-${f.id}` ? <Check className="w-3 h-3" style={{ color: 'var(--cmd-ok)' }} /> : <Copy className="w-3 h-3" />}
                            {copiedKey === `rule-${f.id}` ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                        <pre
                          className="p-3 rounded-lg font-mono text-xs overflow-x-auto border"
                          style={{
                            background: 'var(--cmd-code-bg)',
                            borderColor: 'rgba(255,255,255,0.08)',
                            color: '#fca5a5',
                          }}
                        >
                          {f.device_rule_reference}
                        </pre>
                      </div>
                    )}

                    {/* Grounded Citation */}
                    <div
                      className="p-3 rounded-lg border flex flex-wrap items-center justify-between gap-2"
                      style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-border)' }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <BookOpen className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--cmd-ok)' }} />
                        <span className="truncate" style={{ color: 'var(--cmd-ink)' }}>
                          <strong>{f.citation_source || f.framework}</strong>
                          {f.citation_section ? ` · ${f.citation_section}` : ''}
                          {f.citation_page ? ` · p.${f.citation_page}` : ''}
                        </span>
                      </div>
                      {f.citation_url && (
                        <a
                          href={f.citation_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[10.5px] hover:underline shrink-0"
                          style={{ color: 'var(--cmd-ok)' }}
                        >
                          Source <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>

                    {/* Remediation Playbook */}
                    {(f.remediation || steps.length > 0) && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider" style={{ color: 'var(--cmd-ok)' }}>
                          <span className="inline-flex items-center gap-1.5">
                            <Wrench className="w-3.5 h-3.5" /> Remediation
                            {f.estimated_minutes ? ` · ~${f.estimated_minutes} min` : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(f.remediation || steps.join('\n'), `rem-${f.id}`)}
                            className="inline-flex items-center gap-1 hover:underline"
                            style={{ color: 'var(--cmd-muted)' }}
                          >
                            {copiedKey === `rem-${f.id}` ? <Check className="w-3 h-3" style={{ color: 'var(--cmd-ok)' }} /> : <Copy className="w-3 h-3" />}
                            {copiedKey === `rem-${f.id}` ? 'Copied' : 'Copy Fix'}
                          </button>
                        </div>

                        <div
                          className="p-3.5 rounded-lg border space-y-2.5"
                          style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-border)' }}
                        >
                          {f.remediation && (
                            <p className="leading-relaxed" style={{ color: 'var(--cmd-ink-strong)' }}>
                              {f.remediation}
                            </p>
                          )}

                          {steps.length > 0 && (
                            <pre
                              className="p-3 rounded-lg font-mono text-[11px] overflow-x-auto border"
                              style={{
                                background: 'var(--cmd-code-bg)',
                                borderColor: 'rgba(255,255,255,0.08)',
                                color: '#86efac',
                              }}
                            >
                              {steps.join('\n')}
                            </pre>
                          )}

                          {f.verification_command && (
                            <div className="text-[11px] font-mono" style={{ color: 'var(--cmd-muted)' }}>
                              Verify: <span style={{ color: 'var(--cmd-ink-strong)' }}>{f.verification_command}</span>
                            </div>
                          )}

                          {rollback.length > 0 && (
                            <div className="text-[11px] font-mono flex items-start gap-1.5" style={{ color: 'var(--cmd-subtle)' }}>
                              <RotateCcw className="w-3 h-3 mt-0.5 shrink-0" />
                              <span>Rollback: {rollback.join(' ; ')}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
