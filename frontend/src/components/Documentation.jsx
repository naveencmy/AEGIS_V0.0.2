import React, { useState, useEffect } from 'react';
import {
  BookOpen,
  FileCode,
  Server,
  Database,
  Cpu,
  ShieldCheck,
  Blocks,
  Terminal,
  ExternalLink,
  Copy,
  Check,
  Radio,
  Lock,
  ArrowRight,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { endpoints } from '../lib/api';
import { copyToClipboard } from '../lib/utils';

const SECTIONS = [
  { id: 'overview',   label: 'Architecture',    icon: Server },
  { id: 'api',        label: 'API Reference',   icon: FileCode },
  { id: 'vendors',    label: 'Vendor Parsers',  icon: Terminal },
  { id: 'frameworks', label: 'Frameworks',      icon: BookOpen },
  { id: 'blockchain', label: 'Evidence Ledger', icon: Blocks },
  { id: 'deployment', label: 'Deployment',      icon: Cpu },
];

const API_ENDPOINTS = [
  {
    method: 'POST',
    path: '/api/v1/devices/upload',
    summary: 'Upload Device Configuration',
    desc: 'Stores a raw Cisco, Palo Alto, Juniper, or Fortinet configuration (max 10 MB).',
    payload: `multipart/form-data:
  file: <config_file>
  vendor: "cisco_asa" | "cisco_ios" | "palo_alto" | "juniper" | "fortinet"
  device_name: "BORDER-FW-01"`,
  },
  {
    method: 'POST',
    path: '/api/v1/compliance/audit',
    summary: 'Run Multi-Framework Audit',
    desc: 'Parses AST, retrieves controls via Hybrid RAG, evaluates rules, and anchors a Merkle block.',
    payload: `{
  "device_config_id": "<uuid>",
  "frameworks": ["nist_800_53_r5", "cis_v8", "iso27001_2022", "pci_dss_4_0"]
}`,
  },
  {
    method: 'GET',
    path: '/api/v1/compliance/audit/{id}',
    summary: 'Get Audit Report & Findings',
    desc: 'Returns compliance score, severity counts, remediation playbooks, and blockchain proof.',
    payload: `{
  "id": "<uuid>",
  "compliance_score_percent": 75.0,
  "total_findings": 3,
  "blockchain_anchored": true,
  "findings": [...]
}`,
  },
  {
    method: 'POST',
    path: '/api/v1/compliance/query',
    summary: 'Sovereign RAG Assistant Query',
    desc: 'Sanitizes prompt, checks OWASP LLM injections, and returns cited answers.',
    payload: `{
  "query": "What are the boundary protection requirements under NIST SC-7?",
  "framework": "NIST_800_53_R5",
  "top_k": 5
}`,
  },
  {
    method: 'POST',
    path: '/api/v1/devices/drift',
    summary: 'Analyze Configuration Drift',
    desc: 'Compares baseline vs. current configs for line-level and semantic regressions.',
    payload: `{
  "vendor": "cisco_asa",
  "baseline_config": "<baseline>",
  "current_config": "<current>",
  "hostname": "BORDER-FW-01"
}`,
  },
  {
    method: 'GET',
    path: '/api/v1/blockchain/verify/{audit_job_id}',
    summary: 'Verify Audit Merkle Proof',
    desc: 'Recomputes SHA-256 hashes of config and findings against the committed ledger block.',
    payload: `{
  "is_valid": true,
  "block_height": 1,
  "merkle_root": "8f3b2c..."
}`,
  },
];

export function Documentation({ onTabChange }) {
  const [activeDocSection, setActiveDocSection] = useState('overview');
  const [copiedKey, setCopiedKey] = useState(null);
  const [apiHealth, setApiHealth] = useState({ checking: true, live: false });

  useEffect(() => {
    endpoints
      .health()
      .then((res) => setApiHealth({ checking: false, live: res.status === 200 }))
      .catch(() => setApiHealth({ checking: false, live: false }));
  }, []);

  const handleCopy = async (text, key) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  return (
    <div className="space-y-5">
      {/* ── Header Banner ── */}
      <div className="cmd-glass p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="text-[10.5px] font-mono uppercase tracking-[0.14em]" style={{ color: 'var(--cmd-subtle)' }}>
            System Documentation · v2.0
          </div>
          <h2 className="cmd-serif text-xl" style={{ color: 'var(--cmd-ink-strong)' }}>
            AEGIS-NTRO Technical Reference
          </h2>
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono pt-1">
            {apiHealth.checking ? (
              <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--cmd-muted)' }}>
                <Radio className="w-3.5 h-3.5 animate-spin" /> Checking API…
              </span>
            ) : apiHealth.live ? (
              <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--cmd-ok)' }}>
                <CheckCircle2 className="w-3.5 h-3.5" /> API ONLINE (:8000)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--cmd-warn)' }}>
                <AlertCircle className="w-3.5 h-3.5" /> API OFFLINE
              </span>
            )}
            <span style={{ color: 'var(--cmd-subtle)' }}>· OpenAPI: /openapi.json</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a
            href="http://127.0.0.1:8000/docs"
            target="_blank"
            rel="noreferrer"
            className="cmd-btn-primary px-4 py-2 text-xs"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Swagger UI
          </a>
          {onTabChange && (
            <button
              type="button"
              onClick={() => onTabChange('blockchain')}
              className="cmd-btn-secondary px-3.5 py-2 text-xs font-medium"
            >
              <Blocks className="w-3.5 h-3.5" /> Evidence Ledger
            </button>
          )}
        </div>
      </div>

      {/* ── Main Grid: Chapter Nav + Content ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-3 cmd-glass p-2.5 space-y-1">
          <div className="px-3 py-1.5 text-[10px] font-mono uppercase tracking-[0.14em]" style={{ color: 'var(--cmd-subtle)' }}>
            Chapters
          </div>
          {SECTIONS.map((sec) => {
            const Icon = sec.icon;
            const active = activeDocSection === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => setActiveDocSection(sec.id)}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-left transition-all"
                style={{
                  background: active ? 'var(--cmd-active-bg)' : 'transparent',
                  color: active ? 'var(--cmd-ink-strong)' : 'var(--cmd-muted)',
                  border: `1px solid ${active ? 'var(--cmd-border-strong)' : 'transparent'}`,
                }}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{sec.label}</span>
              </button>
            );
          })}
        </div>

        <div className="lg:col-span-9 cmd-glass p-6 space-y-5 text-xs">
          {/* Architecture */}
          {activeDocSection === 'overview' && (
            <div className="space-y-5">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider" style={{ color: 'var(--cmd-subtle)' }}>
                  01 · Architecture
                </div>
                <h3 className="cmd-serif text-xl mt-0.5" style={{ color: 'var(--cmd-ink-strong)' }}>
                  Sovereign Security Model
                </h3>
              </div>

              <div
                className="p-4 rounded-lg border-l-2 space-y-1"
                style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-ok)' }}
              >
                <div className="font-mono text-[10.5px] font-bold flex items-center gap-1.5" style={{ color: 'var(--cmd-ok)' }}>
                  <ShieldCheck className="w-3.5 h-3.5" /> ZERO EXTERNAL EXFILTRATION
                </div>
                <p className="leading-relaxed" style={{ color: 'var(--cmd-ink)' }}>
                  All AST parsing, BGE-M3 embeddings, pgvector lookups, and Mistral-7B reasoning execute strictly inside your local boundary — zero cloud telemetry required.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-4 rounded-lg border space-y-1.5" style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-border)' }}>
                  <div className="font-semibold flex items-center gap-2" style={{ color: 'var(--cmd-ink-strong)' }}>
                    <Database className="w-4 h-4" /> PostgreSQL 16 + pgvector
                  </div>
                  <p className="leading-relaxed" style={{ color: 'var(--cmd-muted)' }}>
                    Single DB engine for audit records, 1024-dim HNSW vectors, BM25 tsvector search, and row-locking job queues.
                  </p>
                </div>
                <div className="p-4 rounded-lg border space-y-1.5" style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-border)' }}>
                  <div className="font-semibold flex items-center gap-2" style={{ color: 'var(--cmd-ink-strong)' }}>
                    <Cpu className="w-4 h-4" /> Local AI Reasoning
                  </div>
                  <p className="leading-relaxed" style={{ color: 'var(--cmd-muted)' }}>
                    3-tier engine: Cloudflare Workers AI (edge), local Mistral-7B Q4 GGUF with GBNF grammar, or deterministic rule fallback.
                  </p>
                </div>
              </div>

              <div className="space-y-2 font-mono text-[11px]">
                {[
                  ['1. Ingest Raw Config', 'Cisco / Palo Alto / Juniper / Fortinet'],
                  ['2. AST Normalization', 'ACLs, NAT, Crypto, AAA, Logging'],
                  ['3. Hybrid RAG Retrieval', 'pgvector HNSW + BM25 + RRF (k=60)'],
                  ['4. Cited Evaluation', 'Control ID + Section + Page'],
                  ['5. Merkle Anchoring', 'SHA-256 Block Chain Proof'],
                ].map(([step, detail]) => (
                  <div
                    key={step}
                    className="px-3.5 py-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2"
                    style={{ background: 'var(--cmd-code-bg)', borderColor: 'rgba(255,255,255,0.08)', color: '#e2e8f0' }}
                  >
                    <span>{step}</span>
                    <span className="text-emerald-300">{detail}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* API Reference */}
          {activeDocSection === 'api' && (
            <div className="space-y-4">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider" style={{ color: 'var(--cmd-subtle)' }}>
                  02 · API Reference
                </div>
                <h3 className="cmd-serif text-xl mt-0.5" style={{ color: 'var(--cmd-ink-strong)' }}>
                  FastAPI REST Endpoints (/api/v1)
                </h3>
              </div>

              <div className="space-y-3">
                {API_ENDPOINTS.map((ep, idx) => (
                  <div
                    key={ep.path}
                    className="p-4 rounded-lg border space-y-2"
                    style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-border)' }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-mono">
                        <span
                          className="cmd-pill px-2 py-0.5 text-[10px] font-bold"
                          style={{ color: ep.method === 'POST' ? 'var(--cmd-warn)' : 'var(--cmd-ok)' }}
                        >
                          {ep.method}
                        </span>
                        <span className="font-semibold" style={{ color: 'var(--cmd-ink-strong)' }}>{ep.path}</span>
                      </div>
                      <span style={{ color: 'var(--cmd-subtle)' }}>{ep.summary}</span>
                    </div>
                    <p style={{ color: 'var(--cmd-muted)' }}>{ep.desc}</p>
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => handleCopy(ep.payload, `ep-${idx}`)}
                        className="absolute top-2 right-2 p-1 rounded hover:bg-white/10"
                        style={{ color: '#9a9a9a' }}
                        title="Copy payload"
                      >
                        {copiedKey === `ep-${idx}` ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                      <pre
                        className="p-3 pr-9 rounded-lg font-mono text-[11px] overflow-x-auto border"
                        style={{ background: 'var(--cmd-code-bg)', borderColor: 'rgba(255,255,255,0.08)', color: '#e2e8f0' }}
                      >
                        {ep.payload}
                      </pre>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Vendor Parsers */}
          {activeDocSection === 'vendors' && (
            <div className="space-y-4">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider" style={{ color: 'var(--cmd-subtle)' }}>
                  03 · Vendor Parsers
                </div>
                <h3 className="cmd-serif text-xl mt-0.5" style={{ color: 'var(--cmd-ink-strong)' }}>
                  Multi-Vendor Configuration Engines
                </h3>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {[
                  {
                    vendor: 'Cisco IOS / ASA',
                    models: 'IOS-XE, ASA 9.x+',
                    features: ['Extended/Standard ACLs', 'ISAKMP / IPSec policies', 'SSH, Telnet, SNMP v2/v3'],
                    syntax: 'access-list OUTSIDE_IN extended permit ip any any',
                  },
                  {
                    vendor: 'Palo Alto PAN-OS',
                    models: 'PAN-OS 10.x / 11.x XML',
                    features: ['Security & NAT rulebase', 'Zone protection profiles', 'App-ID & service objects'],
                    syntax: '<action>allow</action>',
                  },
                  {
                    vendor: 'Juniper JunOS',
                    models: 'JunOS 20.x+ / SRX',
                    features: ['Security policies (set)', 'Address books', 'System services & SNMP'],
                    syntax: 'set security policies from-zone untrust to-zone trust ...',
                  },
                  {
                    vendor: 'Fortinet FortiOS',
                    models: 'FortiOS 7.x / FortiGate',
                    features: ['Firewall policy blocks', 'Admin access settings', 'Interface allowaccess'],
                    syntax: 'config firewall policy\n  edit 1\n    set action accept\n  next\nend',
                  },
                ].map((v) => (
                  <div
                    key={v.vendor}
                    className="p-4 rounded-lg border space-y-2.5"
                    style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-border)' }}
                  >
                    <div className="flex items-center justify-between">
                      <h4 className="font-semibold text-sm" style={{ color: 'var(--cmd-ink-strong)' }}>{v.vendor}</h4>
                      <span className="font-mono text-[10px]" style={{ color: 'var(--cmd-ok)' }}>ACTIVE</span>
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--cmd-subtle)' }}>{v.models}</div>
                    <ul className="space-y-1" style={{ color: 'var(--cmd-muted)' }}>
                      {v.features.map((f) => (
                        <li key={f} className="flex items-center gap-1.5">
                          <CheckCircle2 className="w-3 h-3 shrink-0" style={{ color: 'var(--cmd-ok)' }} />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                    <pre
                      className="p-2.5 rounded-lg font-mono text-[10.5px] overflow-x-auto border"
                      style={{ background: 'var(--cmd-code-bg)', borderColor: 'rgba(255,255,255,0.08)', color: '#e2e8f0' }}
                    >
                      {v.syntax}
                    </pre>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Frameworks */}
          {activeDocSection === 'frameworks' && (
            <div className="space-y-4">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider" style={{ color: 'var(--cmd-subtle)' }}>
                  04 · Regulatory Standards
                </div>
                <h3 className="cmd-serif text-xl mt-0.5" style={{ color: 'var(--cmd-ink-strong)' }}>
                  Supported Compliance Frameworks
                </h3>
              </div>

              <div className="space-y-3">
                {[
                  {
                    code: 'NIST SP 800-53 Rev 5',
                    desc: 'Federal & defense security controls (AC, SC, IA, AU, CM).',
                    key: 'AC-4 (Information Flow) · SC-7 (Boundary Protection)',
                  },
                  {
                    code: 'CIS Controls v8',
                    desc: 'Prioritized baseline safeguards across Implementation Groups 1–3.',
                    key: 'Safeguard 4.1 (Secure Config) · 4.4 (Firewall Rules)',
                  },
                  {
                    code: 'ISO/IEC 27001:2022',
                    desc: 'Information Security Management System (ISMS) Annex A controls.',
                    key: 'A.8.20 (Network Security) · A.8.22 (Segregation)',
                  },
                  {
                    code: 'PCI-DSS v4.0',
                    desc: 'Cardholder data environment & perimeter network protection.',
                    key: 'Req 1.2 (Network Controls) · Req 1.3 (Restrict Inbound)',
                  },
                ].map((item) => (
                  <div
                    key={item.code}
                    className="p-4 rounded-lg border space-y-1.5"
                    style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-border)' }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold" style={{ color: 'var(--cmd-ink-strong)' }}>
                        {item.code}
                      </span>
                      <span className="font-mono text-[10px]" style={{ color: 'var(--cmd-ok)' }}>INDEXED</span>
                    </div>
                    <p style={{ color: 'var(--cmd-muted)' }}>{item.desc}</p>
                    <div className="font-mono text-[11px]" style={{ color: 'var(--cmd-ink)' }}>{item.key}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Blockchain Evidence */}
          {activeDocSection === 'blockchain' && (
            <div className="space-y-4">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider" style={{ color: 'var(--cmd-subtle)' }}>
                  05 · Evidence Ledger
                </div>
                <h3 className="cmd-serif text-xl mt-0.5" style={{ color: 'var(--cmd-ink-strong)' }}>
                  SHA-256 Merkle Block Specification
                </h3>
              </div>

              <div
                className="p-4 rounded-lg border-l-2 space-y-1"
                style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-ok)' }}
              >
                <div className="font-mono text-[10.5px] font-bold flex items-center gap-1.5" style={{ color: 'var(--cmd-ok)' }}>
                  <Lock className="w-3.5 h-3.5" /> TAMPER-EVIDENT PROVENANCE
                </div>
                <p className="leading-relaxed" style={{ color: 'var(--cmd-ink)' }}>
                  Each audit hashes the raw configuration and canonical findings array into a Merkle tree root, chained sequentially from Genesis Block #0. Any retroactive change invalidates the proof.
                </p>
              </div>

              <pre
                className="p-4 rounded-lg font-mono text-[11px] overflow-x-auto border"
                style={{ background: 'var(--cmd-code-bg)', borderColor: 'rgba(255,255,255,0.08)', color: '#86efac' }}
              >
                {`Block_Hash = SHA256(height : prev_hash : timestamp : audit_id : merkle_root : config_hash : results_hash : auditor_id)`}
              </pre>

              {onTabChange && (
                <button
                  type="button"
                  onClick={() => onTabChange('blockchain')}
                  className="cmd-btn-primary px-4 py-2 text-xs"
                >
                  <Blocks className="w-3.5 h-3.5" /> Open Evidence Ledger <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {/* Deployment */}
          {activeDocSection === 'deployment' && (
            <div className="space-y-4">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider" style={{ color: 'var(--cmd-subtle)' }}>
                  06 · Deployment
                </div>
                <h3 className="cmd-serif text-xl mt-0.5" style={{ color: 'var(--cmd-ink-strong)' }}>
                  Local & Air-Gap Runbook
                </h3>
              </div>

              {[
                ['1. Start PostgreSQL 16 + pgvector', 'docker-compose up -d postgres', 'cmd-1'],
                ['2. Start FastAPI Backend (:8000)', 'uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload', 'cmd-2'],
                ['3. Start React Frontend (:5173)', 'cd frontend && npm install && npm run dev', 'cmd-3'],
              ].map(([label, cmd, key]) => (
                <div key={key} className="space-y-1.5">
                  <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--cmd-ink-strong)' }}>
                    <Terminal className="w-3.5 h-3.5" /> {label}
                  </div>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => handleCopy(cmd, key)}
                      className="absolute top-2.5 right-2.5 p-1 rounded hover:bg-white/10"
                      style={{ color: '#9a9a9a' }}
                      title="Copy command"
                    >
                      {copiedKey === key ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    <pre
                      className="p-3 pr-10 rounded-lg font-mono text-xs overflow-x-auto border"
                      style={{ background: 'var(--cmd-code-bg)', borderColor: 'rgba(255,255,255,0.08)', color: '#e2e8f0' }}
                    >
                      {cmd}
                    </pre>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default Documentation;
