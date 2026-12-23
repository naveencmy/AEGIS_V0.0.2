import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  Info,
  Lightbulb,
  Menu,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { copyToClipboard } from '../lib/utils';

const DOC_PAGES = [
  {
    id: 'getting-started',
    category: 'Getting Started',
    title: 'Quickstart & Golden Demo',
    description: 'Run the 5-device golden smoke test and verify offline cryptographic proof bundles in under 15 seconds.',
    headings: [
      { id: 'overview', text: 'Overview' },
      { id: 'smoke-demo', text: '5-Device Golden Smoke Demo' },
      { id: 'test-suite', text: 'Running Automated Verification' },
    ],
    callouts: [
      {
        type: 'Tip',
        title: 'Zero-Server Offline Verification',
        body: 'You can exercise the entire CPG, Symbolic Engine, Ed25519 Merkle proof, and Ops Agent triage pipeline without booting PostgreSQL or Redis.',
      },
    ],
    tabs: [
      {
        label: 'PowerShell',
        lang: 'powershell',
        code: `# 1. Run 5-device golden E2E smoke demo (offline)
.\\.venv\\Scripts\\python.exe -m backend.tools.smoke_demo

# 2. Run full 30-test security & neuro-symbolic suite
$env:PYTHONPATH=".;D:\\Python311\\Lib\\site-packages"
.\\.venv\\Scripts\\python.exe -m pytest backend/tests/ -v --durations=5`,
      },
      {
        label: 'Python',
        lang: 'python',
        code: `from backend.services.parser_service import parser_service
from backend.services.symbolic_engine import symbolic_engine
from backend.services.crypto_proof import build_proof_bundle, verify_proof_bundle

cpg = parser_service.parse_cpg("cisco_ios", raw_config)
findings = [f.model_dump() for f in symbolic_engine.evaluate(cpg)]
bundle = build_proof_bundle({"hostname": cpg.hostname}, cpg, findings, [])
assert verify_proof_bundle(bundle)["valid"] is True`,
      },
      {
        label: 'cURL',
        lang: 'bash',
        code: `# Trigger 5-device demo seed (admin + AEGIS_ENABLE_DEMO_SEED=true)
curl -X POST http://127.0.0.1:8000/api/v1/devices/seed-demo \\
  -H "Authorization: Bearer $AEGIS_ADMIN_TOKEN"`,
      },
    ],
  },
  {
    id: 'architecture',
    category: 'Architecture',
    title: 'Canonical Policy Graph (CPG)',
    description: 'Vendor-neutral Pydantic v2 intermediate representation normalizing Cisco, PAN-OS, JunOS, FortiOS, Check Point, and Cloud firewalls.',
    headings: [
      { id: 'cpg-model', text: 'NormalizedDevice Schema' },
      { id: 'scrubber', text: 'Pre-Ingestion Secret Scrubbing' },
    ],
    callouts: [
      {
        type: 'Security',
        title: 'Prompt & Data Plane Isolation',
        body: 'All uploaded configurations pass through SecretScrubber and newline-preserving strip_model_control_tokens() before CPG construction, vectorization, or LLM inference.',
      },
    ],
    tabs: [
      {
        label: 'Python',
        lang: 'python',
        code: `# NormalizedDevice CPG Root
class NormalizedDevice(BaseModel):
    vendor: str
    hostname: str
    management_services: list[ManagementService]
    aaa_configured: bool
    logging_configured: bool
    crypto_profiles: list[CryptoProfile]
    rules: list[NormalizedRule]
    secrets_redacted_count: int`,
      },
    ],
  },
  {
    id: 'vendors',
    category: 'Supported Vendors',
    title: 'Multi-Vendor Parsers',
    description: 'Six vendor families normalized into deterministic CPG rules, zones, CIDRs, and cryptographic profiles.',
    headings: [
      { id: 'vendor-matrix', text: 'Vendor Adapter Matrix' },
      { id: 'shadow-detection', text: 'CIDR & Rule Shadowing' },
    ],
    callouts: [
      {
        type: 'Note',
        title: 'Backwards Compatibility',
        body: 'All legacy parse() and extract_rules() contracts remain intact alongside parse_cpg(raw_config) -> NormalizedDevice.',
      },
    ],
    table: {
      headers: ['Vendor Key', 'Format Supported', 'Primary Extracts'],
      rows: [
        ['cisco_ios / cisco_asa', 'IOS / ASA CLI', 'VTY Telnet, HTTP, SNMPv1/v2c, ISAKMP/IKE, Extended/Named ACLs'],
        ['palo_alto / pan_os', 'PAN-OS XML & Set CLI', 'Zones, Security Rules, Negated Rules, TLS/IKE Profiles'],
        ['juniper / junos', 'JunOS Set Hierarchy', 'System Services, IKE Proposals, From-Zone/To-Zone Policies'],
        ['fortinet / fortios', 'FortiOS Config Blocks', 'allowaccess, IPsec Phase1 DH/Proposal, Firewall Policies'],
        ['checkpoint / gaia', 'Gaia CLI & SmartConsole JSON', 'Rulebase, Track/Log, Source/Dest Negate, Management Services'],
        ['cloud_sg / aws_sg / azure_nsg / gcp_fw', 'AWS SG / Azure NSG / GCP JSON', 'Ingress/Egress CIDRs, Port Ranges, Flow Log Flags'],
      ],
    },
  },
  {
    id: 'neuro-symbolic',
    category: 'Neuro-Symbolic Engine',
    title: 'Symbolic Engine & CitationVerifier',
    description: 'Zero-hallucination deterministic checks paired with Citation-or-Silence verification.',
    headings: [
      { id: 'symbolic-invariants', text: 'Deterministic Invariants' },
      { id: 'citation-or-silence', text: 'Citation or Silence (UNVERIFIED_ABSTAIN)' },
    ],
    callouts: [
      {
        type: 'Warning',
        title: 'No Raw LLM Linting',
        body: 'LLMs are never used as raw compliance linters. Any AI claim whose control_id or quote fails retrieved PostgreSQL chunk verification is marked UNVERIFIED_ABSTAIN with confidence=0.0.',
      },
    ],
    tabs: [
      {
        label: 'Python',
        lang: 'python',
        code: `# SymbolicEngine runs deterministically before LLM calls
sym_findings = symbolic_engine.evaluate(cpg_device)
# CitationVerifier enforces retrieved chunk provenance
verified = citation_verifier.verify_findings(llm_findings, retrieved_chunks)`,
      },
    ],
  },
  {
    id: 'crypto-proofs',
    category: 'Cryptographic Proofs',
    title: 'Ed25519 Merkle & Offline Verifier',
    description: 'Tamper-evident canonical JSON SHA-256 Merkle trees signed with external Ed25519 keys and Audit-the-Auditor hash chains.',
    headings: [
      { id: 'offline-cli', text: 'Offline Proof Verification CLI' },
      { id: 'key-hygiene', text: 'Key Custody & Ephemeral Warning' },
    ],
    callouts: [
      {
        type: 'Warning',
        title: 'Production Key Requirement',
        body: 'In APP_ENV=production, AEGIS fails fast if AEGIS_ED25519_PRIVATE_KEY_PATH is missing. Development runs emit [WARNING] Ephemeral dev key used.',
      },
    ],
    tabs: [
      {
        label: 'PowerShell',
        lang: 'powershell',
        code: `# Verify exported proof bundle completely offline (exit 0 = valid, 1 = tampered)
.\\.venv\\Scripts\\python.exe -m backend.tools.verify_bundle path\\to\\proof_bundle.json`,
      },
      {
        label: 'Python',
        lang: 'python',
        code: `# Canonical JSON hashing invariant
canonical = json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")`,
      },
    ],
  },
  {
    id: 'api-reference',
    category: 'API Reference',
    title: 'Phase 1–4 REST API Contracts',
    description: 'RBAC-protected FastAPI endpoints for authentication, CPG uploads, exports, Autonomous Ops Agent triage, and ledger verification.',
    headings: [
      { id: 'endpoints-table', text: 'Endpoint Matrix' },
      { id: 'ops-triage-example', text: 'Panic-Mode Ops Triage Example' },
    ],
    table: {
      headers: ['Method & Path', 'Role', 'Purpose'],
      rows: [
        ['POST /api/v1/auth/login & /refresh', 'Public', 'JWT access + refresh token issuance (bcrypt + SlowAPI)'],
        ['POST /api/v1/devices/upload & /drift', 'auditor, admin', 'Sanitized config upload & AST drift analysis'],
        ['POST /api/v1/devices/seed-demo', 'admin + flag', 'Dev-only loader for 5 golden mock configs'],
        ['GET /api/v1/exports/{id}/proof-bundle', 'auditor, admin', 'Ed25519-signed SHA-256 Merkle proof JSON'],
        ['GET /api/v1/exports/{id}/pdf | /ckl | /oscal | /sarif', 'auditor, admin', 'Signed PDF, DISA STIG .ckl, NIST OSCAL, SARIF v2.1.0'],
        ['POST /api/v1/ops/triage & /approve', 'auditor, admin', 'Read-only blast-radius triage + HITL sign-off (executed=false)'],
        ['POST /api/v1/blockchain/anchor/{id}', 'auditor, admin', 'Anchor audit snapshot to SHA-256 Merkle ledger'],
      ],
    },
    tabs: [
      {
        label: 'cURL',
        lang: 'bash',
        code: `curl -X POST http://127.0.0.1:8000/api/v1/ops/triage \\
  -H "Authorization: Bearer $AEGIS_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"incident_context": "Suspected lateral movement from DMZ"}'`,
      },
    ],
  },
  {
    id: 'airgap-deploy',
    category: 'Air-Gapped Deployment',
    title: 'Docker Compose Air-Gap Stack',
    description: 'Non-root container packaging with PostgreSQL 16 (pgvector), Redis, external Ed25519 key mount, and optional local Ollama LLM.',
    headings: [
      { id: 'compose-boot', text: 'Booting the Air-Gapped Stack' },
      { id: 'env-security', text: 'Zero Hardcoded Secrets' },
    ],
    callouts: [
      {
        type: 'Note',
        title: 'Demo Seeding Disabled by Default',
        body: 'docker-compose.airgap.yml enforces AEGIS_ENABLE_DEMO_SEED=false and MOCK_LLM=false by default.',
      },
    ],
    tabs: [
      {
        label: 'Docker',
        lang: 'bash',
        code: `cp .env.airgap.example .env
# Set POSTGRES_PASSWORD, DATABASE_URL, JWT_SECRET, and Ed25519 PEM path
docker compose -f docker-compose.airgap.yml up -d --build`,
      },
    ],
  },
  {
    id: 'troubleshooting',
    category: 'Troubleshooting',
    title: 'Diagnostics & Verification',
    description: 'Resolve common local test, JWT role, and offline bundle verification issues.',
    headings: [
      { id: 'common-checks', text: 'Diagnostic Checklist' },
    ],
    callouts: [
      {
        type: 'Tip',
        title: '401 vs 403 Responses',
        body: '401 indicates missing or expired Bearer JWT (or refresh token used on access route). 403 indicates valid JWT lacking auditor/admin role or disabled demo seed flag.',
      },
    ],
    tabs: [
      {
        label: 'PowerShell',
        lang: 'powershell',
        code: `# Verify module imports and Python bytecode compilation
.\\.venv\\Scripts\\python.exe -c "import backend.main, backend.services.ops_agent; print('OK')"`,
      },
    ],
  },
];

function CalloutBox({ type, title, body }) {
  const styles = {
    Note: {
      wrap: 'border-l-4 border-l-blue-500 bg-blue-500/10 border border-blue-500/20',
      icon: Info,
      color: 'text-blue-600 dark:text-blue-400',
    },
    Tip: {
      wrap: 'border-l-4 border-l-emerald-500 bg-emerald-500/10 border border-emerald-500/20',
      icon: Lightbulb,
      color: 'text-emerald-600 dark:text-emerald-400',
    },
    Warning: {
      wrap: 'border-l-4 border-l-amber-500 bg-amber-500/10 border border-amber-500/20',
      icon: AlertTriangle,
      color: 'text-amber-600 dark:text-amber-400',
    },
    Security: {
      wrap: 'border-l-4 border-l-red-500 bg-red-500/10 border border-red-500/20',
      icon: ShieldAlert,
      color: 'text-red-600 dark:text-red-400',
    },
  };
  const cfg = styles[type] || styles.Note;
  const Icon = cfg.icon;
  return (
    <div className={`rounded-lg p-4 space-y-1 ${cfg.wrap}`}>
      <div className={`flex items-center gap-2 text-xs font-bold uppercase tracking-wider ${cfg.color}`}>
        <Icon className="w-4 h-4 shrink-0" />
        <span>{type}: {title}</span>
      </div>
      <p className="text-xs sm:text-sm leading-6 opacity-90">{body}</p>
    </div>
  );
}

function TabbedCodeBlock({ tabs }) {
  const [activeTab, setActiveTab] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setActiveTab(0);
  }, [tabs]);

  if (!tabs || tabs.length === 0) return null;
  const current = tabs[activeTab] || tabs[0];

  const handleCopy = async () => {
    if (await copyToClipboard(current.code)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="aegis-surface rounded-xl border overflow-hidden shadow-sm">
      <div className="aegis-subsurface px-3 py-2 border-b flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {tabs.map((t, i) => (
            <button
              key={t.label}
              type="button"
              onClick={() => setActiveTab(i)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
                i === activeTab ? 'rag-pill-selected' : 'aegis-muted hover:opacity-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 text-[11px] font-mono aegis-muted hover:opacity-100 cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-500" /> Copied!
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" /> Copy
            </>
          )}
        </button>
      </div>
      <pre className="no-scrollbar p-4 font-mono text-xs leading-6 overflow-x-auto">
        {current.code}
      </pre>
    </div>
  );
}

export function Documentation() {
  const [activeId, setActiveId] = useState(DOC_PAGES[0].id);
  const [filterText, setFilterText] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [activeHeading, setActiveHeading] = useState('');
  const canvasRef = useRef(null);

  const filteredPages = useMemo(() => {
    const q = filterText.toLowerCase().trim();
    if (!q) return DOC_PAGES;
    return DOC_PAGES.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
    );
  }, [filterText]);

  const activeIndex = DOC_PAGES.findIndex((p) => p.id === activeId);
  const page = DOC_PAGES[activeIndex >= 0 ? activeIndex : 0];
  const prevPage = activeIndex > 0 ? DOC_PAGES[activeIndex - 1] : null;
  const nextPage = activeIndex < DOC_PAGES.length - 1 ? DOC_PAGES[activeIndex + 1] : null;

  useEffect(() => {
    if (!page?.headings?.length) return;
    setActiveHeading(page.headings[0].id);

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveHeading(entry.target.id);
            break;
          }
        }
      },
      { rootMargin: '-80px 0px -60% 0px', threshold: 0.1 }
    );

    const nodes = page.headings
      .map((h) => document.getElementById(`doc-h-${h.id}`))
      .filter(Boolean);
    nodes.forEach((n) => observer.observe(n));
    return () => observer.disconnect();
  }, [page]);

  return (
    <div className="flex flex-col lg:flex-row gap-6 items-start">
      {/* Mobile Doc Rail Toggle */}
      <div className="lg:hidden w-full flex items-center justify-between aegis-surface rounded-xl border px-3 py-2">
        <span className="text-xs font-semibold flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-blue-500" />
          {page.category} / {page.title}
        </span>
        <button
          type="button"
          onClick={() => setMobileNavOpen((v) => !v)}
          className="p-1.5 rounded-md border border-current/15 cursor-pointer"
          aria-label="Toggle documentation menu"
        >
          {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
        </button>
      </div>

      {/* 1. LEFT NAVIGATION RAIL (w-64) */}
      <aside
        className={`${
          mobileNavOpen ? 'block' : 'hidden'
        } lg:block w-full lg:w-64 shrink-0 lg:sticky lg:top-24 aegis-surface rounded-xl border p-3 space-y-3`}
      >
        <div className="relative">
          <Search className="aegis-muted absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 pointer-events-none" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter docs..."
            className="aegis-subsurface w-full rounded-lg border pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-blue-500"
          />
        </div>

        <nav className="space-y-1 max-h-[65vh] overflow-y-auto no-scrollbar">
          {filteredPages.map((item) => {
            const isActive = item.id === page.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveId(item.id);
                  setMobileNavOpen(false);
                }}
                className={`w-full text-left px-3 py-2 rounded-r-lg text-xs transition-colors cursor-pointer ${
                  isActive
                    ? 'border-l-2 border-blue-600 dark:border-blue-400 bg-blue-500/10 font-semibold text-blue-600 dark:text-blue-400'
                    : 'border-l-2 border-transparent aegis-muted hover:opacity-100'
                }`}
              >
                <div className="text-[10px] font-mono uppercase tracking-wider opacity-70">
                  {item.category}
                </div>
                <div className="truncate">{item.title}</div>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* 2. CENTER READING CANVAS (max-w-[780px]) */}
      <article
        ref={canvasRef}
        className="flex-1 min-w-0 max-w-[780px] aegis-surface rounded-xl border p-6 sm:p-8 space-y-6 shadow-sm"
      >
        {/* Breadcrumb */}
        <div className="aegis-muted flex items-center gap-1.5 text-xs font-mono">
          <span>Docs</span>
          <ChevronRight className="w-3.5 h-3.5" />
          <span>{page.category}</span>
          <ChevronRight className="w-3.5 h-3.5" />
          <span className="text-blue-600 dark:text-blue-400 font-semibold">{page.title}</span>
        </div>

        {/* Title & Lead */}
        <header className="pb-4 border-b border-current/10 space-y-2">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">{page.title}</h1>
          <p className="aegis-muted text-sm leading-7">{page.description}</p>
        </header>

        {/* Section Headings & Content */}
        {page.headings.map((h, i) => (
          <section key={h.id} id={`doc-h-${h.id}`} className="scroll-mt-24 space-y-3">
            <h2 className="text-lg font-semibold tracking-tight pt-2 border-t border-current/10 first:border-t-0">
              {h.text}
            </h2>
            {i === 0 && page.callouts?.map((c, idx) => <CalloutBox key={idx} {...c} />)}
          </section>
        ))}

        {/* Structured Parameter / API / Vendor Table */}
        {page.table && (
          <div className="aegis-subsurface rounded-xl border overflow-x-auto no-scrollbar">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-current/10 font-mono text-[10.5px] uppercase tracking-wider aegis-muted">
                  {page.table.headers.map((hdr) => (
                    <th key={hdr} className="px-4 py-2.5 font-semibold">
                      {hdr}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-current/10">
                {page.table.rows.map((row, rIdx) => (
                  <tr key={rIdx} className="aegis-row-hover">
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className={`px-4 py-2.5 leading-6 ${cIdx === 0 ? 'font-mono font-semibold' : ''}`}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Tabbed Code Examples */}
        {page.tabs && <TabbedCodeBlock tabs={page.tabs} />}

        {/* Bottom Previous / Next Navigation Cards */}
        <footer className="pt-6 border-t border-current/10 grid grid-cols-1 sm:grid-cols-2 gap-3">
          {prevPage ? (
            <button
              type="button"
              onClick={() => setActiveId(prevPage.id)}
              className="aegis-subsurface rounded-xl border p-4 text-left hover:border-blue-500 transition-colors cursor-pointer"
            >
              <div className="aegis-muted text-[10px] font-mono uppercase flex items-center gap-1">
                <ArrowLeft className="w-3 h-3" /> Previous
              </div>
              <div className="text-sm font-semibold mt-1">{prevPage.title}</div>
            </button>
          ) : (
            <div />
          )}

          {nextPage && (
            <button
              type="button"
              onClick={() => setActiveId(nextPage.id)}
              className="aegis-subsurface rounded-xl border p-4 text-right hover:border-blue-500 transition-colors cursor-pointer"
            >
              <div className="aegis-muted text-[10px] font-mono uppercase flex items-center justify-end gap-1">
                Next <ArrowRight className="w-3 h-3" />
              </div>
              <div className="text-sm font-semibold mt-1">{nextPage.title}</div>
            </button>
          )}
        </footer>
      </article>

      {/* 3. RIGHT "ON THIS PAGE" OUTLINE (w-52, hidden below xl) */}
      <aside className="hidden xl:block w-52 shrink-0 sticky top-24 space-y-2 pl-2">
        <div className="text-[10.5px] font-mono uppercase tracking-wider font-bold aegis-muted">
          On This Page
        </div>
        <ul className="space-y-1.5 border-l border-current/10">
          {page.headings.map((h) => {
            const isCurrent = activeHeading === `doc-h-${h.id}` || activeHeading === h.id;
            return (
              <li key={h.id}>
                <a
                  href={`#doc-h-${h.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById(`doc-h-${h.id}`)?.scrollIntoView({ behavior: 'smooth' });
                    setActiveHeading(`doc-h-${h.id}`);
                  }}
                  className={`block pl-3 py-0.5 text-xs transition-colors border-l-2 -ml-[1px] ${
                    isCurrent
                      ? 'border-blue-600 dark:border-blue-400 text-blue-600 dark:text-blue-400 font-semibold'
                      : 'border-transparent aegis-muted hover:opacity-100'
                  }`}
                >
                  {h.text}
                </a>
              </li>
            );
          })}
        </ul>
      </aside>
    </div>
  );
}
