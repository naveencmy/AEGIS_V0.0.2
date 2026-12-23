import React, { useState, useEffect } from 'react';
import {
  Search,
  BookOpen,
  ExternalLink,
  ChevronRight,
  ChevronDown,
  RefreshCw,
  X,
  WifiOff,
} from 'lucide-react';
import { endpoints } from '../lib/api';
import { cn } from '../lib/utils';
import SeverityBadge from './SeverityBadge';

const FRAMEWORK_TABS = [
  { id: 'ALL',            label: 'All Frameworks' },
  { id: 'NIST_800_53_R5', label: 'NIST SP 800-53' },
  { id: 'CIS_v8',         label: 'CIS Controls v8' },
  { id: 'ISO27001_2022',  label: 'ISO 27001:2022' },
  { id: 'PCI_DSS_4.0',    label: 'PCI-DSS v4.0' },
];

export function ThreatExplorer() {
  const [controls, setControls] = useState([]);
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState('ALL');
  const [expandedId, setExpandedId] = useState(null);
  const [totalCount, setTotalCount] = useState(0);

  const fetchControls = async () => {
    setLoading(true);
    setApiError(false);
    try {
      const res = await endpoints.searchFrameworks({
        q: searchQuery || undefined,
        framework: activeTab === 'ALL' ? undefined : activeTab,
        page: 1,
        page_size: 50,
      });
      setControls(res.data?.controls || []);
      setTotalCount(res.data?.total || 0);
    } catch {
      setControls([]);
      setTotalCount(0);
      setApiError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(fetchControls, 220);
    return () => clearTimeout(timer);
  }, [searchQuery, activeTab]);

  return (
    <div className="space-y-5">
      {/* ── Header ── */}
      <div
        className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 pb-4 border-b"
        style={{ borderColor: 'var(--cmd-border)' }}
      >
        <div>
          <div className="text-[10.5px] font-mono uppercase tracking-[0.14em] mb-1" style={{ color: 'var(--cmd-subtle)' }}>
            Knowledge Base
          </div>
          <p className="text-sm" style={{ color: 'var(--cmd-muted)' }}>
            Ground-truth regulatory controls indexed in PostgreSQL pgvector.
          </p>
        </div>

        <button
          type="button"
          onClick={fetchControls}
          disabled={loading}
          className="cmd-btn-secondary px-3 py-2 text-xs font-medium shrink-0 disabled:opacity-50"
        >
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
          Refresh
        </button>
      </div>

      {/* ── Search & Framework Filter Bar ── */}
      <div className="cmd-glass p-4 space-y-3">
        <div className="relative">
          <Search
            className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none"
            style={{ color: 'var(--cmd-subtle)' }}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search controls, requirements, guidance (e.g. boundary protection, encryption, SSH)…"
            className="w-full rounded-lg border pl-10 pr-10 py-2.5 text-xs focus:outline-none"
            style={{
              background: 'var(--cmd-active-bg)',
              borderColor: 'var(--cmd-border)',
              color: 'var(--cmd-ink-strong)',
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3.5 top-1/2 -translate-y-1/2 opacity-70 hover:opacity-100"
              style={{ color: 'var(--cmd-muted)' }}
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="inline-flex flex-wrap p-0.5 rounded-lg border gap-0.5"
            style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-border)' }}
          >
            {FRAMEWORK_TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className="px-3 py-1.5 rounded-md text-xs font-medium transition-all"
                  style={{
                    background: active ? 'var(--cmd-ink-strong)' : 'transparent',
                    color: active ? 'var(--cmd-bg)' : 'var(--cmd-muted)',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <span className="text-[11px] font-mono" style={{ color: 'var(--cmd-subtle)' }}>
            BGE-M3 (1024-dim) + tsvector BM25
          </span>
        </div>
      </div>

      {/* ── Results Count ── */}
      <div
        className="text-[10.5px] font-mono uppercase tracking-[0.14em] px-1"
        style={{ color: 'var(--cmd-subtle)' }}
      >
        {totalCount || controls.length} Regulatory Controls
      </div>

      {/* ── Control List / Empty / Offline State ── */}
      {controls.length === 0 && !loading ? (
        <div className="cmd-glass p-14 text-center">
          <div
            className="w-12 h-12 rounded-full border flex items-center justify-center mx-auto mb-3.5"
            style={{
              background: 'var(--cmd-active-bg)',
              borderColor: 'var(--cmd-border)',
              color: apiError ? 'var(--cmd-warn)' : 'var(--cmd-subtle)',
            }}
          >
            {apiError ? <WifiOff className="w-5 h-5" /> : <BookOpen className="w-5 h-5" />}
          </div>
          <div className="cmd-serif text-lg" style={{ color: 'var(--cmd-ink-strong)' }}>
            {apiError ? 'Knowledge Base Offline' : 'No Matching Controls'}
          </div>
          <p className="text-xs mt-1.5 max-w-sm mx-auto" style={{ color: 'var(--cmd-muted)' }}>
            {apiError
              ? 'Start the FastAPI backend or connect the Cloudflare Worker API to browse ingested controls.'
              : 'Try a different search term or switch to another framework filter.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {controls.map((c) => {
            const isExpanded = expandedId === c.id;
            return (
              <div key={c.id} className="cmd-glass overflow-hidden">
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : c.id)}
                  className="w-full p-4 text-left flex items-start justify-between gap-4 transition-colors"
                  style={{ background: isExpanded ? 'var(--cmd-active-bg)' : 'transparent' }}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="mt-0.5 shrink-0" style={{ color: 'var(--cmd-subtle)' }}>
                      {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        <span
                          className="font-mono text-[11px] font-bold px-2 py-0.5 rounded border"
                          style={{
                            background: 'var(--cmd-active-bg)',
                            borderColor: 'var(--cmd-border)',
                            color: 'var(--cmd-ink-strong)',
                          }}
                        >
                          {c.control_id}
                        </span>
                        <span className="text-[11px] font-mono" style={{ color: 'var(--cmd-muted)' }}>
                          {c.framework}
                        </span>
                        {c.severity && <SeverityBadge severity={c.severity} />}
                      </div>
                      <h3 className="text-sm font-semibold" style={{ color: 'var(--cmd-ink-strong)' }}>
                        {c.title}
                      </h3>
                      {!isExpanded && c.description && (
                        <p className="text-xs mt-1 line-clamp-2" style={{ color: 'var(--cmd-muted)' }}>
                          {c.description}
                        </p>
                      )}
                    </div>
                  </div>
                </button>

                {isExpanded && (
                  <div
                    className="px-5 py-4 border-t space-y-3 text-xs"
                    style={{ borderColor: 'var(--cmd-border)' }}
                  >
                    <div
                      className="p-3.5 rounded-lg border space-y-1"
                      style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-border)' }}
                    >
                      <div className="text-[10px] font-mono uppercase tracking-wider" style={{ color: 'var(--cmd-ok)' }}>
                        Requirement
                      </div>
                      <p className="leading-relaxed" style={{ color: 'var(--cmd-ink)' }}>
                        {c.description}
                      </p>
                    </div>

                    {c.guidance && (
                      <div
                        className="p-3.5 rounded-lg border space-y-1"
                        style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-border)' }}
                      >
                        <div className="text-[10px] font-mono uppercase tracking-wider" style={{ color: 'var(--cmd-subtle)' }}>
                          Implementation Guidance
                        </div>
                        <p className="leading-relaxed" style={{ color: 'var(--cmd-muted)' }}>
                          {c.guidance}
                        </p>
                      </div>
                    )}

                    <div
                      className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t text-[11px]"
                      style={{ borderColor: 'var(--cmd-border)' }}
                    >
                      <span className="font-mono" style={{ color: 'var(--cmd-subtle)' }}>
                        Source: {c.source_page ? `Page ${c.source_page}` : 'Official Standard'}
                      </span>
                      {c.source_url && (
                        <a
                          href={c.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono font-semibold hover:underline"
                          style={{ color: 'var(--cmd-ok)' }}
                        >
                          Official Publication <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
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
