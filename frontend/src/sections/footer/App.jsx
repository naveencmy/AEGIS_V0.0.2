import Wordmark from './Wordmark.jsx';

const groups = [
  ['Platform', [
    ['Command Center', 'dashboard', null],
    ['Upload Config', 'audit', null],
    ['RAG Assistant', 'query', null],
    ['Config Drift', 'drift', null],
    ['Evidence Ledger', 'blockchain', null],
    ['Audit Reports', 'reports', null],
  ]],
  ['Standards', [
    ['NIST SP 800-53', null, 'standards'],
    ['CIS Controls v8.0', null, 'standards'],
    ['ISO/IEC 27001', null, 'standards'],
    ['PCI-DSS v4.0', null, 'standards'],
    ['Documentation', 'documentation', null],
    ['API (Swagger)', 'http://127.0.0.1:8000/docs', 'external'],
  ]],
  ['Navigate', [
    ['How It Works', null, 'how-it-works'],
    ['Features', null, 'features'],
    ['Standards', null, 'standards'],
    ['All Systems Operational', 'dashboard', null],
  ]],
];

export default function App({ onEnterApp, onScrollTo }) {
  const handleClick = (e, target, kind) => {
    if (kind === 'external') return;
    e.preventDefault();
    if (kind && onScrollTo) onScrollTo(kind);
    else if (kind) document.getElementById(kind)?.scrollIntoView({ behavior: 'smooth' });
    else if (target) onEnterApp?.(target);
  };

  return (
    <main>
      <footer className="footer-new">
        <div className="footer-content">
          <div className="footer-left">
            <div className="footer-brand" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <img src="/aegis-logo.png" alt="AEGIS" style={{ width: 46, height: 46, objectFit: 'contain', display: 'block' }} />
              <div>
                <div style={{ color: '#e6eef7', fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSize: 15, letterSpacing: '0.12em' }}>
                  AEGIS
                </div>
                <div style={{ color: '#8c8c8c', fontFamily: 'Inter, sans-serif', fontSize: 8.5, letterSpacing: '0.07em', marginTop: 3, lineHeight: 1.35 }}>
                  <div>AUTONOMOUS ENTERPRISE GUARD</div>
                  <div>for INTELLIGENCE &amp; SOVEREIGNTY</div>
                </div>
              </div>
            </div>
            <a className="footer-cta-link" href="#dashboard" onClick={e => handleClick(e, 'dashboard', null)}>
              Open Command Center ↗
            </a>
            <div className="footer-copyright">© AEGIS-NTRO 2026</div>
          </div>
          <nav className="footer-columns" aria-label="Footer">
            {groups.map(([title, links]) => (
              <div className="footer-column" key={title}>
                <h3>{title}</h3>
                {links.map(([label, target, kind]) => (
                  <a
                    className="footer-link"
                    href={kind === 'external' ? target : '#' + (kind || target)}
                    target={kind === 'external' ? '_blank' : undefined}
                    rel={kind === 'external' ? 'noopener noreferrer' : undefined}
                    key={label}
                    onClick={e => handleClick(e, target, kind)}
                  >
                    {label === 'All Systems Operational' && (
                      <span style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', background: '#4caf50', marginRight: 6 }} />
                    )}
                    {label}
                  </a>
                ))}
              </div>
            ))}
          </nav>
        </div>
        <div className="footer-bottom" />
        <Wordmark />
      </footer>
    </main>
  );
}
