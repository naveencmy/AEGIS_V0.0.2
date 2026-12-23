import React, { useState, useEffect } from 'react';
import { Layout } from './components/Layout';
import { Dashboard } from './components/Dashboard';
import { AuditUpload } from './components/AuditUpload';
import { AuditQuery } from './components/AuditQuery';
import { ComplianceReport } from './components/ComplianceReport';
import { ThreatExplorer } from './components/ThreatExplorer';
import { BlockchainVerifier } from './components/BlockchainVerifier';
import { ConfigDrift } from './components/ConfigDrift';
import { Documentation } from './components/Documentation';
import LandingPage from './components/LandingPage';
import { endpoints } from './lib/api';
import { useAudit } from './hooks/useAudit';
import {
  History,
  RefreshCw,
  ArrowRight,
  Upload,
  ShieldCheck,
  Lock,
} from 'lucide-react';
import { formatDate, cn } from './lib/utils';

export default function App() {
  const [activeTab,      setActiveTab]      = useState('landing');
  const [currentAuditId, setCurrentAuditId] = useState(null);
  const [auditsList,     setAuditsList]     = useState([]);
  const [loadingAudits,  setLoadingAudits]  = useState(false);

  const { auditData, loading: auditLoading, fetchAudit } = useAudit(currentAuditId);

  const loadAudits = async () => {
    setLoadingAudits(true);
    try {
      const res = await endpoints.listAudits();
      setAuditsList(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Failed to load audits:', err);
    } finally {
      setLoadingAudits(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'reports') loadAudits();
  }, [activeTab]);

  const handleAuditCreated = (auditJobId) => {
    setCurrentAuditId(auditJobId);
    fetchAudit(auditJobId);
    setActiveTab('report_view');
  };

  const handleSelectAudit = (auditId) => {
    setCurrentAuditId(auditId);
    fetchAudit(auditId);
    setActiveTab('report_view');
  };

  const handleVerifyInBlockchain = (auditId) => {
    setCurrentAuditId(auditId);
    setActiveTab('blockchain');
  };

  // If activeTab is 'landing', display the standalone marketing landing page
  if (activeTab === 'landing') {
    return <LandingPage onEnterApp={(tab = 'dashboard') => setActiveTab(tab)} />;
  }

  return (
    <Layout activeTab={activeTab} onTabChange={setActiveTab}>

      {/* ── Dashboard / Command Center ── */}
      {activeTab === 'dashboard' && (
        <Dashboard onTabChange={setActiveTab} onSelectAudit={handleSelectAudit} />
      )}

      {/* ── Compliance Audit Upload ── */}
      {activeTab === 'audit' && (
        <div className="space-y-6">
          <AuditUpload onAuditCreated={handleAuditCreated} />
        </div>
      )}

      {/* ── RAG Assistant ── */}
      {activeTab === 'query' && <AuditQuery />}

      {/* ── Configuration Drift & Regression Monitor ── */}
      {activeTab === 'drift' && <ConfigDrift />}

      {/* ── Blockchain Evidence Ledger ── */}
      {activeTab === 'blockchain' && (
        <BlockchainVerifier initialAuditId={currentAuditId} />
      )}

      {/* ── Report viewer (post-audit) ── */}
      {activeTab === 'report_view' && (
        <ComplianceReport
          auditData={auditData}
          onBack={() => setActiveTab('reports')}
          onVerifyBlockchain={() => handleVerifyInBlockchain(currentAuditId)}
          onInspectDrift={() => setActiveTab('drift')}
        />
      )}

      {/* ── Audit History Archive ── */}
      {activeTab === 'reports' && (
        <div className="space-y-5">
          <div
            className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 pb-4 border-b"
            style={{ borderColor: 'var(--cmd-border)' }}
          >
            <div>
              <div className="text-[10.5px] font-mono uppercase tracking-[0.14em] mb-1" style={{ color: 'var(--cmd-subtle)' }}>
                Audit Archive
              </div>
              <p className="text-sm" style={{ color: 'var(--cmd-muted)' }}>
                Historical compliance runs, severity counts, and blockchain-anchored evidence.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={loadAudits}
                disabled={loadingAudits}
                className="cmd-btn-secondary px-3 py-2 text-xs font-medium disabled:opacity-50"
                aria-label="Refresh audit history"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', loadingAudits && 'animate-spin')} aria-hidden="true" />
                Refresh
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('audit')}
                className="cmd-btn-primary px-4 py-2 text-xs"
              >
                <Upload className="h-3.5 w-3.5" />
                New Audit
              </button>
            </div>
          </div>

          {auditsList.length === 0 ? (
            <div className="cmd-glass p-14 text-center">
              <div
                className="w-12 h-12 rounded-full border flex items-center justify-center mx-auto mb-3.5"
                style={{
                  background: 'var(--cmd-active-bg)',
                  borderColor: 'var(--cmd-border)',
                  color: 'var(--cmd-subtle)',
                }}
              >
                <History className="h-5 w-5" aria-hidden="true" />
              </div>
              <h4 className="cmd-serif text-lg" style={{ color: 'var(--cmd-ink-strong)' }}>
                No Audits Executed Yet
              </h4>
              <p className="text-xs mt-1.5 mb-5 max-w-sm mx-auto leading-relaxed" style={{ color: 'var(--cmd-muted)' }}>
                Run your first multi-vendor audit in the workbench to generate compliance reports and anchor cryptographic evidence.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('audit')}
                className="cmd-btn-primary px-5 py-2.5 text-xs"
              >
                <Upload className="h-3.5 w-3.5" />
                Launch New Audit
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {auditsList.map((audit) => {
                const scoreColor =
                  audit.compliance_score_percent >= 80
                    ? 'var(--cmd-ok)'
                    : audit.compliance_score_percent >= 60
                    ? 'var(--cmd-warn)'
                    : 'var(--cmd-crit)';

                return (
                  <button
                    key={audit.id}
                    type="button"
                    onClick={() => handleSelectAudit(audit.id)}
                    className="cmd-glass cmd-glass-hover p-5 text-left flex flex-col justify-between gap-4 group"
                  >
                    <div className="flex items-start justify-between gap-3 w-full">
                      <div className="min-w-0">
                        <span className="text-[11px] font-mono" style={{ color: 'var(--cmd-subtle)' }}>
                          {String(audit.id).slice(0, 12)}…
                        </span>
                        <h4
                          className="mt-1 text-sm font-semibold truncate"
                          style={{ color: 'var(--cmd-ink-strong)' }}
                        >
                          {(audit.framework_filter || []).join(', ') || 'General Audit'}
                        </h4>
                      </div>
                      <span
                        className="cmd-pill px-2.5 py-0.5 text-xs font-mono font-bold shrink-0"
                        style={{ color: scoreColor }}
                      >
                        {audit.compliance_score_percent}%
                      </span>
                    </div>

                    <div
                      className="flex items-center justify-between text-xs pt-3 border-t w-full"
                      style={{ borderColor: 'var(--cmd-border)', color: 'var(--cmd-muted)' }}
                    >
                      <div className="flex items-center gap-2 font-mono text-[11px]">
                        <span>{audit.total_findings} findings</span>
                        {audit.critical_count > 0 && (
                          <span style={{ color: 'var(--cmd-crit)' }}>{audit.critical_count} crit</span>
                        )}
                        {audit.blockchain_anchored && (
                          <span className="inline-flex items-center gap-1" style={{ color: 'var(--cmd-ok)' }}>
                            <Lock className="h-2.5 w-2.5" />
                            #{audit.blockchain_block_height}
                          </span>
                        )}
                      </div>
                      <span
                        className="inline-flex items-center gap-1 font-medium group-hover:translate-x-0.5 transition-transform"
                        style={{ color: 'var(--cmd-ink-strong)' }}
                      >
                        View <ArrowRight className="h-3 w-3" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── Standards Explorer ── */}
      {activeTab === 'frameworks' && <ThreatExplorer />}

      {/* ── System Documentation & OpenAPI Reference ── */}
      {activeTab === 'documentation' && <Documentation onTabChange={setActiveTab} />}
    </Layout>
  );
}

