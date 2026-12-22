import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FileSearch,
  GitCompare,
  Lock,
  MessageSquare,
  Moon,
  Server,
  Sun,
  Upload,
} from 'lucide-react';
import './LandingPage.css';
import { AsciiSentinel } from './ui/ascii-sentinel';
import Footer from '../sections/footer/App.jsx';
import '../sections/footer/style.css';

const EXAMPLES = [
  {
    vendor: 'Cisco ASA',
    issue: 'access-list OUTSIDE_IN extended permit ip any any',
    fix: 'access-list OUTSIDE_IN extended deny ip any any log',
    source: 'NIST SP 800-53 · AC-4 · p.47',
    block: '#1284',
  },
  {
    vendor: 'Palo Alto',
    issue: 'set rulebase security rules allow-all action allow',
    fix: 'set rulebase security rules allow-all log-end yes action deny',
    source: 'CIS Controls v8.0 · 4.1',
    block: '#1285',
  },
  {
    vendor: 'Juniper',
    issue: 'set system services telnet',
    fix: 'delete system services telnet && set system services ssh protocol-version v2',
    source: 'ISO/IEC 27001 · A.8.20',
    block: '#1286',
  },
  {
    vendor: 'Fortinet',
    issue: 'set ssl-max-proto-ver tls1-0',
    fix: 'set ssl-min-proto-ver tls1-3 && set strong-crypto enable',
    source: 'PCI-DSS v4.0 · Req 4.2.1',
    block: '#1287',
  },
];

const STEPS = [
  {
    num: '01',
    icon: Upload,
    title: 'Upload a config',
    desc: 'Drop running configs from Cisco, Palo Alto, Juniper, or Fortinet devices.',
  },
  {
    num: '02',
    icon: FileSearch,
    title: 'Review cited findings',
    desc: 'See exact rule violations, suggested CLI fixes, and official page references.',
  },
  {
    num: '03',
    icon: Lock,
    title: 'Keep tamper-proof proof',
    desc: 'Every report is sealed with a SHA-256 hash so past audits stay verifiable.',
  },
];

const FEATURES = [
  {
    icon: Server,
    title: 'Multi-Vendor Checks',
    desc: 'Audit Cisco IOS/ASA, PAN-OS, JunOS, and FortiOS side by side in one workspace.',
    cta: 'Open Audit Workbench',
    tab: 'audit',
  },
  {
    icon: MessageSquare,
    title: 'Cited AI Assistant',
    desc: 'Ask questions offline. Answers cite real standards — or stay silent when unsure.',
    cta: 'Ask RAG Assistant',
    tab: 'query',
  },
  {
    icon: GitCompare,
    title: 'Drift Detection',
    desc: 'Compare snapshots against baselines to catch risky firewall changes quickly.',
    cta: 'Inspect Config Drift',
    tab: 'drift',
  },
  {
    icon: Lock,
    title: 'Evidence Ledger',
    desc: 'Verify any historical audit anytime with a cryptographically chained receipt.',
    cta: 'Verify Ledger',
    tab: 'blockchain',
  },
];

const STANDARDS = [
  { name: 'NIST SP 800-53', detail: '1,000+ federal controls' },
  { name: 'CIS Controls v8.0', detail: '153 security safeguards' },
  { name: 'ISO/IEC 27001', detail: '93 Annex A controls' },
  { name: 'PCI-DSS v4.0', detail: '12 core requirements' },
];

export default function LandingPage({ onEnterApp }) {
  const [light, setLight] = useState(false);
  const [selected, setSelected] = useState(0);
  const example = EXAMPLES[selected];

  const scrollTo = id => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className={`aegis-simple ${light ? 'is-light' : ''}`}>
      {/* ── Full-page roaming AEGIS ASCII Sentinel background ── */}
      <div className="aegis-bg-layer" aria-hidden="true">
        <AsciiSentinel
          fullPage
          background={light ? '#f6f6f4' : '#101010'}
          gridColor={light ? 'rgba(15, 23, 42, 0.055)' : 'rgba(255, 255, 255, 0.032)'}
          shieldColor={light ? '#334e73' : '#7ea6cc'}
          packetColor={light ? '#64748b' : '#7b8794'}
          wakeColor={light ? '#94a3b8' : '#8a96a6'}
          pulseColor={light ? '#1e3a8a' : '#dbeafe'}
          highlight={light ? '#0f172a' : '#f2f7fc'}
          intensity={light ? 0.62 : 0.72}
          shieldScale={1.08}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: light
              ? 'radial-gradient(ellipse 70% 65% at 50% 50%, rgba(246,246,244,0.45) 0%, rgba(246,246,244,0.18) 100%)'
              : 'radial-gradient(ellipse 70% 65% at 50% 50%, rgba(16,16,16,0.42) 0%, rgba(16,16,16,0.18) 100%)',
          }}
        />
      </div>

      <div className="aegis-page-content">
        {/* ── Top Bar ── */}
        <header className="aegis-nav">
          <div className="aegis-nav-inner">
            <button type="button" className="aegis-brand" onClick={() => scrollTo('hero')}>
              <img src="/aegis-mark.png" alt="AEGIS" className="aegis-logo-img" />
              <span className="aegis-brand-text">
                <span className="aegis-brand-name">AEGIS</span>
                <span className="aegis-brand-sub">
                  <span>AUTONOMOUS ENTERPRISE GUARD</span>
                  <span>for INTELLIGENCE &amp; SOVEREIGNTY</span>
                </span>
              </span>
            </button>

            <nav className="aegis-nav-links" aria-label="Primary">
              <button type="button" className="aegis-nav-link" onClick={() => scrollTo('how-it-works')}>
                How it works
              </button>
              <button type="button" className="aegis-nav-link" onClick={() => scrollTo('features')}>
                Features
              </button>
              <button type="button" className="aegis-nav-link" onClick={() => scrollTo('standards')}>
                Standards
              </button>
              <button type="button" className="aegis-nav-link" onClick={() => onEnterApp?.('documentation')}>
                Docs
              </button>
            </nav>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                type="button"
                className="aegis-theme-btn"
                aria-label={light ? 'Switch to dark mode' : 'Switch to light mode'}
                onClick={() => setLight(v => !v)}
              >
                {light ? <Moon size={15} /> : <Sun size={15} />}
              </button>
              <button type="button" className="aegis-btn-primary is-sm" onClick={() => onEnterApp?.('dashboard')}>
                Open Command Centre <ArrowRight size={16} />
              </button>
            </div>
          </div>
        </header>

        {/* ── Hero ── */}
        <section id="hero" className="aegis-hero">
          <div className="aegis-container" style={{ maxWidth: 760, position: 'relative', zIndex: 1 }}>
            <img
              src="/aegis-logo.png"
              alt="AEGIS — Sovereign Compliance. Zero Compromise."
              className="aegis-logo-img"
              style={{ width: 92, height: 92, objectFit: 'contain', margin: '0 auto 24px', display: 'block' }}
            />
            <h1
              className="aegis-serif"
              style={{
                fontSize: 'clamp(36px, 5.5vw, 58px)',
                lineHeight: 1.08,
                color: 'var(--ink-strong)',
                margin: '0 auto 20px',
              }}
            >
              Verify your network.
              <br />
              Prove compliance.
            </h1>
            <p
              style={{
                fontSize: 'clamp(16px, 2vw, 18px)',
                lineHeight: 1.6,
                color: 'var(--muted)',
                maxWidth: 560,
                margin: '0 auto 32px',
              }}
            >
              Upload firewall or router configs, get cited compliance fixes, and save tamper-proof audit evidence — completely offline.
            </p>

            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 12 }}>
              <button type="button" className="aegis-btn-primary" onClick={() => onEnterApp?.('dashboard')}>
                Open Command Center <ArrowRight size={16} />
              </button>
              <button type="button" className="aegis-btn-secondary" onClick={() => onEnterApp?.('audit')}>
                <Upload size={15} /> Upload a Config
              </button>
            </div>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'center',
                gap: '10px 24px',
                marginTop: 40,
                fontSize: 13,
                color: 'var(--subtle)',
              }}
            >
              {['Air-Gapped Ready', 'Local AI Only', 'Citation Backed', 'SHA-256 Sealed'].map(label => (
                <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={14} style={{ color: 'var(--green)' }} />
                  {label}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* ── How It Works (3 Steps + Simple Preview) ── */}
        <section id="how-it-works" className="aegis-section">
          <div className="aegis-container">
            <div style={{ textAlign: 'center', maxWidth: 560, margin: '0 auto 44px' }}>
              <div className="aegis-eyebrow">How it works</div>
              <h2 className="aegis-serif" style={{ fontSize: 'clamp(28px, 3.6vw, 38px)', margin: '0 0 10px', color: 'var(--ink-strong)' }}>
                Three simple steps to an audit.
              </h2>
              <p style={{ margin: 0, fontSize: 15, color: 'var(--muted)' }}>
                No cloud uploads, no complex setup, no guesswork.
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
              {STEPS.map(step => (
                <div key={step.num} className="aegis-card">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
                    <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12, color: 'var(--subtle)' }}>{step.num}</span>
                    <step.icon size={18} style={{ color: 'var(--ink)' }} />
                  </div>
                  <h3 style={{ margin: '0 0 8px', fontSize: 17, fontWeight: 600, color: 'var(--ink-strong)' }}>{step.title}</h3>
                  <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: 'var(--muted)' }}>{step.desc}</p>
                </div>
              ))}
            </div>

            {/* Simple interactive sample finding */}
            <div className="aegis-card" style={{ marginTop: 20, padding: 24 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 18 }}>
                <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-strong)' }}>
                  Example audit result
                </span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {EXAMPLES.map((item, i) => (
                    <button
                      key={item.vendor}
                      type="button"
                      className={`aegis-tab-btn ${selected === i ? 'is-active' : ''}`}
                      onClick={() => setSelected(i)}
                    >
                      {item.vendor}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12.5 }}>
                <div style={{ background: 'var(--red-bg)', border: '1px solid var(--red-border)', color: 'var(--red)', borderRadius: 6, padding: '12px 14px', wordBreak: 'break-word' }}>
                  <div style={{ fontSize: 10, opacity: 0.8, marginBottom: 6 }}>ISSUE FOUND</div>
                  {example.issue}
                </div>
                <div style={{ background: 'var(--green-bg)', border: '1px solid var(--green-border)', color: 'var(--green)', borderRadius: 6, padding: '12px 14px', wordBreak: 'break-word' }}>
                  <div style={{ fontSize: 10, opacity: 0.8, marginBottom: 6 }}>SUGGESTED FIX</div>
                  {example.fix}
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, marginTop: 14, fontSize: 12.5, color: 'var(--muted)' }}>
                <span>Citation: <strong style={{ color: 'var(--ink)' }}>{example.source}</strong></span>
                <span style={{ fontFamily: 'ui-monospace, monospace', color: 'var(--green)' }}>
                  Sealed in Block {example.block}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* ── Features (Clean 2x2 Grid) ── */}
        <section id="features" className="aegis-section">
          <div className="aegis-container">
            <div style={{ textAlign: 'center', maxWidth: 560, margin: '0 auto 44px' }}>
              <div className="aegis-eyebrow">Features</div>
              <h2 className="aegis-serif" style={{ fontSize: 'clamp(28px, 3.6vw, 38px)', margin: '0 0 10px', color: 'var(--ink-strong)' }}>
                Everything you need. Nothing extra.
              </h2>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
              {FEATURES.map(feat => (
                <button
                  key={feat.title}
                  type="button"
                  className="aegis-card aegis-card-interactive"
                  onClick={() => onEnterApp?.(feat.tab)}
                  style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 20 }}
                >
                  <div>
                    <div
                      style={{
                        width: 38,
                        height: 38,
                        borderRadius: 8,
                        border: '1px solid var(--border)',
                        background: 'var(--bg-soft)',
                        display: 'grid',
                        placeItems: 'center',
                        color: 'var(--ink-strong)',
                        marginBottom: 16,
                      }}
                    >
                      <feat.icon size={18} />
                    </div>
                    <h3 style={{ margin: '0 0 8px', fontSize: 18, fontWeight: 600, color: 'var(--ink-strong)' }}>{feat.title}</h3>
                    <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: 'var(--muted)' }}>{feat.desc}</p>
                  </div>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 500, color: 'var(--ink-strong)' }}>
                    {feat.cta} <ArrowRight size={14} />
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* ── Supported Standards ── */}
        <section id="standards" className="aegis-section">
          <div className="aegis-container">
            <div style={{ textAlign: 'center', maxWidth: 540, margin: '0 auto 36px' }}>
              <div className="aegis-eyebrow">Built-in standards</div>
              <h2 className="aegis-serif" style={{ fontSize: 'clamp(26px, 3.2vw, 34px)', margin: 0, color: 'var(--ink-strong)' }}>
                Grounded in official frameworks.
              </h2>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
              {STANDARDS.map(std => (
                <div
                  key={std.name}
                  className="aegis-card"
                  style={{ padding: '20px', textAlign: 'center' }}
                >
                  <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ink-strong)' }}>{std.name}</div>
                  <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 4 }}>{std.detail}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── Closing CTA ── */}
        <section className="aegis-section" style={{ textAlign: 'center', padding: '92px 0' }}>
          <div className="aegis-container" style={{ maxWidth: 620 }}>
            <h2 className="aegis-serif" style={{ fontSize: 'clamp(30px, 4vw, 44px)', margin: '0 0 14px', color: 'var(--ink-strong)' }}>
              Ready to audit your network?
            </h2>
            <p style={{ margin: '0 auto 28px', fontSize: 16, lineHeight: 1.55, color: 'var(--muted)' }}>
              Start verifying configurations locally with zero external data sharing.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 12 }}>
              <button type="button" className="aegis-btn-primary" onClick={() => onEnterApp?.('dashboard')}>
                Open Command Center <ArrowRight size={16} />
              </button>
              <button type="button" className="aegis-btn-secondary" onClick={() => onEnterApp?.('documentation')}>
                Read Documentation
              </button>
            </div>
          </div>
        </section>

        {/* ── Monumental 3D WebGL2 AEGIS-NTRO Footer ── */}
        <div className="footer-root">
          <Footer onEnterApp={onEnterApp} onScrollTo={scrollTo} />
        </div>
      </div>
    </div>
  );
}
