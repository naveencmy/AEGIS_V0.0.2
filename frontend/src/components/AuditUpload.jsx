import React, { useState, useRef } from 'react';
import {
  Upload,
  X,
  Play,
  AlertCircle,
  Cpu,
  Shield,
  Server,
  Wifi,
  Loader2,
  Check,
  ChevronRight,
  Terminal,
} from 'lucide-react';
import { endpoints } from '../lib/api';
import { cn } from '../lib/utils';

const VENDORS = [
  { id: 'cisco_asa', label: 'Cisco ASA',        sub: 'Adaptive Security Appliance', icon: Shield },
  { id: 'cisco_ios', label: 'Cisco IOS / XE',   sub: 'Enterprise Routers & Switches', icon: Server },
  { id: 'palo_alto', label: 'Palo Alto PAN-OS', sub: 'Next-Gen Firewall XML',       icon: Wifi },
  { id: 'juniper',   label: 'Juniper JunOS',    sub: 'Security Gateways & Switches', icon: Cpu },
  { id: 'fortinet',  label: 'Fortinet FortiOS', sub: 'FortiGate Security Fabric',   icon: Shield },
];

const FRAMEWORKS = [
  { id: 'nist_800_53_r5', label: 'NIST SP 800-53 Rev 5', sub: 'Federal & Defense · 1,000+ controls' },
  { id: 'cis_v8',         label: 'CIS Controls v8',       sub: 'IG1 / IG2 / IG3 · 153 Safeguards' },
  { id: 'iso27001_2022',  label: 'ISO/IEC 27001:2022',    sub: 'ISMS · Annex A Security Controls' },
  { id: 'pci_dss_4_0',    label: 'PCI-DSS v4.0',          sub: 'Payment Perimeter Network Defense' },
];

const SAMPLE_CONFIGS = {
  cisco_asa: `! Cisco ASA 9.x Running Configuration
hostname BORDER-FW-01
!
access-list OUTSIDE_IN extended permit ip any any
access-list MGMT_ACL extended permit tcp any any eq telnet
ssh 0.0.0.0 0.0.0.0 outside
telnet 192.168.1.0 255.255.255.0 inside
!
snmp-server community public RO
snmp-server community private RW
!
no service password-encryption
no logging enable
!
crypto isakmp policy 10
  encryption des
  hash md5
  authentication pre-share
  group 1
!
aaa authentication ssh console LOCAL
username admin privilege 15 password 0 admin123`,

  cisco_ios: `! Cisco IOS 15.x Running Configuration
hostname CORE-RTR-01
!
no service tcp-small-servers
no service udp-small-servers
no ip http server
no ip http secure-server
!
line vty 0 4
  transport input telnet
  password cisco
  login
!
ip access-list extended PERMIT_ALL
  permit ip any any
!
ntp server 0.0.0.0
snmp-server community public RO
!
banner motd ^
  UNAUTHORIZED ACCESS PROHIBITED
^`,

  palo_alto: `<?xml version="1.0" encoding="UTF-8"?>
<config version="10.2.0">
  <devices>
    <entry name="localhost.localdomain">
      <vsys><entry name="vsys1">
        <rulebase><security><rules>
          <entry name="ALLOW_ALL">
            <from><zone><member>untrust</member></zone></from>
            <to><zone><member>trust</member></zone></to>
            <source><member>any</member></source>
            <destination><member>any</member></destination>
            <application><member>any</member></application>
            <service><member>application-default</member></service>
            <action>allow</action>
          </entry>
        </rules></security></rulebase>
      </entry></vsys>
    </entry>
  </devices>
</config>`,
};

export function AuditUpload({ onAuditCreated }) {
  const [selectedVendor, setSelectedVendor] = useState('cisco_asa');
  const [deviceName, setDeviceName] = useState('BORDER-FW-01');
  const [inputMode, setInputMode] = useState('paste');
  const [configText, setConfigText] = useState(SAMPLE_CONFIGS.cisco_asa);
  const [file, setFile] = useState(null);
  const [selectedFrameworks, setSelectedFrameworks] = useState([
    'nist_800_53_r5',
    'cis_v8',
    'iso27001_2022',
    'pci_dss_4_0',
  ]);

  const [loading, setLoading] = useState(false);
  const [progressStep, setProgressStep] = useState(0);
  const [error, setError] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef(null);

  const PROGRESS_STEPS = [
    'Parsing multi-vendor AST structure...',
    'Normalizing security rules & ACL parameters...',
    'Hybrid dense vector search (pgvector BGE-M3)...',
    'Reciprocal Rank Fusion & cross-encoder re-ranking...',
    'Mistral-7B GBNF grammar evaluation...',
    'Anchoring verified findings into evidence ledger...',
  ];

  const handleVendorSelect = (vendorId) => {
    setSelectedVendor(vendorId);
    if (SAMPLE_CONFIGS[vendorId]) {
      setConfigText(SAMPLE_CONFIGS[vendorId]);
      setDeviceName(vendorId === 'cisco_ios' ? 'CORE-RTR-01' : 'BORDER-FW-01');
    }
  };

  const handleFrameworkToggle = (fwId) => {
    setSelectedFrameworks((prev) =>
      prev.includes(fwId) ? prev.filter((id) => id !== fwId) : [...prev, fwId]
    );
  };

  const handleFileDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const droppedFile = e.dataTransfer.files[0];
    if (droppedFile) processFile(droppedFile);
  };

  const processFile = (f) => {
    setFile(f);
    setDeviceName(f.name.replace(/\.[^/.]+$/, '').toUpperCase());
    const reader = new FileReader();
    reader.onload = (e) => setConfigText(e.target.result);
    reader.readAsText(f);
  };

  const handleExecuteAudit = async () => {
    if (!configText.trim() && !file) {
      setError('Please provide a configuration via paste or file upload.');
      return;
    }
    if (selectedFrameworks.length === 0) {
      setError('Please select at least one regulatory framework.');
      return;
    }

    setLoading(true);
    setError(null);
    setProgressStep(0);

    const stepInterval = setInterval(() => {
      setProgressStep((prev) => (prev < PROGRESS_STEPS.length - 1 ? prev + 1 : prev));
    }, 1200);

    try {
      const formData = new FormData();
      if (file) {
        formData.append('file', file);
      } else {
        const blob = new Blob([configText], { type: 'text/plain' });
        formData.append('file', blob, `${deviceName.toLowerCase()}_config.txt`);
      }
      formData.append('vendor', selectedVendor);
      formData.append('device_name', deviceName || 'UNNAMED-APPLIANCE');

      const uploadRes = await endpoints.uploadDevice(formData);
      const deviceConfigId = uploadRes.data.id || uploadRes.data.device_config_id;

      const auditRes = await endpoints.createAudit({
        device_config_id: deviceConfigId,
        frameworks: selectedFrameworks,
      });

      clearInterval(stepInterval);
      setProgressStep(PROGRESS_STEPS.length - 1);

      if (onAuditCreated) {
        onAuditCreated(auditRes.data.audit_job_id);
      }
    } catch (err) {
      clearInterval(stepInterval);
      console.error('Audit execution error:', err);
      const detail = err.response?.data?.detail;
      let errorMsg = 'Failed to execute compliance audit. Check backend connectivity.';
      if (typeof detail === 'string') errorMsg = detail;
      else if (Array.isArray(detail)) errorMsg = detail.map((d) => (typeof d === 'string' ? d : d.msg || JSON.stringify(d))).join('; ');
      else if (detail && typeof detail === 'object') errorMsg = detail.message || JSON.stringify(detail);
      else if (err.message) errorMsg = err.message;
      setError(errorMsg);
    } finally {
      setLoading(false);
    }
  };

  const lineCount = configText ? configText.split('\n').length : 0;

  return (
    <div className="space-y-6">
      {/* ── Sleek 5-Step Pipeline Strip ── */}
      <div className="cmd-glass px-5 py-4">
        <div className="flex items-center justify-between max-w-4xl mx-auto">
          {[
            { step: '01', label: 'DEVICE' },
            { step: '02', label: 'CONFIG' },
            { step: '03', label: 'FRAMEWORKS' },
            { step: '04', label: 'AUDIT' },
            { step: '05', label: 'RESULTS' },
          ].map((item, idx) => {
            const active = loading ? idx <= 3 : idx <= 2;
            return (
              <React.Fragment key={item.step}>
                <div className="flex items-center gap-2.5">
                  <span
                    className={cn(
                      'w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold font-mono border transition-all',
                      loading && idx === 3 && 'cmd-live-dot'
                    )}
                    style={{
                      background: active ? 'var(--cmd-ink-strong)' : 'transparent',
                      color: active ? 'var(--cmd-bg)' : 'var(--cmd-subtle)',
                      borderColor: active ? 'var(--cmd-ink-strong)' : 'var(--cmd-border)',
                    }}
                  >
                    {item.step}
                  </span>
                  <span
                    className="hidden sm:inline text-[10.5px] font-mono tracking-[0.12em]"
                    style={{ color: active ? 'var(--cmd-ink-strong)' : 'var(--cmd-subtle)' }}
                  >
                    {item.label}
                  </span>
                </div>
                {idx < 4 && (
                  <ChevronRight className="w-3.5 h-3.5 opacity-40" style={{ color: 'var(--cmd-subtle)' }} />
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* ── 01: Vendor Selector ── */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-[10.5px] font-mono uppercase tracking-[0.14em]" style={{ color: 'var(--cmd-subtle)' }}>
            01 · Select Network Appliance
          </span>
          <span className="text-[10.5px] font-mono inline-flex items-center gap-1.5" style={{ color: 'var(--cmd-muted)' }}>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            Deterministic AST Parsing
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {VENDORS.map((v) => {
            const Icon = v.icon;
            const isSelected = selectedVendor === v.id;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => handleVendorSelect(v.id)}
                className="cmd-glass cmd-glass-hover p-4 text-left relative flex flex-col justify-between"
                style={{
                  borderColor: isSelected ? 'var(--cmd-ink-strong)' : 'var(--cmd-border)',
                  background: isSelected ? 'var(--cmd-card-strong)' : 'var(--cmd-card)',
                }}
              >
                <div className="flex items-center justify-between mb-3">
                  <Icon
                    className="w-5 h-5"
                    style={{ color: isSelected ? 'var(--cmd-ink-strong)' : 'var(--cmd-subtle)' }}
                  />
                  {isSelected && (
                    <span
                      className="w-4 h-4 rounded-full flex items-center justify-center"
                      style={{ background: 'var(--cmd-ink-strong)', color: 'var(--cmd-bg)' }}
                    >
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </span>
                  )}
                </div>
                <div>
                  <div className="font-semibold text-xs" style={{ color: 'var(--cmd-ink-strong)' }}>{v.label}</div>
                  <div className="text-[11px] mt-0.5 leading-snug" style={{ color: 'var(--cmd-muted)' }}>{v.sub}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── 02: Configuration Studio Buffer ── */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10.5px] font-mono uppercase tracking-[0.14em]" style={{ color: 'var(--cmd-subtle)' }}>
            02 · Network Configuration Payload
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] mr-1" style={{ color: 'var(--cmd-subtle)' }}>Samples:</span>
            {[
              ['cisco_asa', 'Cisco ASA'],
              ['cisco_ios', 'Cisco IOS'],
              ['palo_alto', 'Palo Alto XML'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => handleVendorSelect(id)}
                className="cmd-btn-secondary px-2.5 py-1 text-[11px] font-mono"
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="cmd-glass overflow-hidden">
          {/* Toolbar */}
          <div
            className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3 border-b"
            style={{ borderColor: 'var(--cmd-border)' }}
          >
            <div
              className="inline-flex p-0.5 rounded-lg border w-fit"
              style={{ borderColor: 'var(--cmd-border)', background: 'var(--cmd-active-bg)' }}
            >
              {[
                ['paste', 'Paste Config'],
                ['file', 'Upload File'],
              ].map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setInputMode(mode)}
                  className="px-3 py-1.5 rounded-md text-xs font-medium transition-all"
                  style={{
                    background: inputMode === mode ? 'var(--cmd-ink-strong)' : 'transparent',
                    color: inputMode === mode ? 'var(--cmd-bg)' : 'var(--cmd-muted)',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono" style={{ color: 'var(--cmd-subtle)' }}>DEVICE</span>
              <input
                type="text"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                placeholder="BORDER-FW-01"
                className="text-xs font-mono font-semibold px-3 py-1.5 rounded-md border w-44 focus:outline-none"
                style={{
                  background: 'var(--cmd-active-bg)',
                  borderColor: 'var(--cmd-border)',
                  color: 'var(--cmd-ink-strong)',
                }}
              />
            </div>
          </div>

          {inputMode === 'paste' ? (
            <div style={{ background: 'var(--cmd-code-bg)' }}>
              {/* Terminal Chrome Bar */}
              <div
                className="px-4 py-2 border-b flex items-center justify-between text-[11px] font-mono"
                style={{ borderColor: 'rgba(255,255,255,0.08)', color: '#8a8a8a' }}
              >
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-white/15" />
                    <span className="w-2.5 h-2.5 rounded-full bg-white/15" />
                    <span className="w-2.5 h-2.5 rounded-full bg-white/15" />
                  </span>
                  <Terminal className="w-3 h-3 opacity-60" />
                  <span>{(deviceName || 'config').toLowerCase()}.cfg</span>
                </div>
                <span>{lineCount} lines · {configText.length} bytes</span>
              </div>

              {/* Gutter + Editor */}
              <div className="flex max-h-[380px] overflow-auto">
                <div
                  aria-hidden="true"
                  className="select-none py-4 px-3 text-right font-mono text-xs leading-relaxed border-r shrink-0"
                  style={{ borderColor: 'rgba(255,255,255,0.06)', color: '#4d4d52' }}
                >
                  {Array.from({ length: Math.max(1, lineCount) }, (_, i) => (
                    <div key={i}>{i + 1}</div>
                  ))}
                </div>
                <textarea
                  value={configText}
                  onChange={(e) => setConfigText(e.target.value)}
                  rows={Math.max(14, Math.min(20, lineCount + 1))}
                  placeholder="Paste raw router or firewall configuration here..."
                  className="flex-1 p-4 bg-transparent text-[#e2e8f0] font-mono text-xs leading-relaxed focus:outline-none resize-none selection:bg-white/20"
                  spellCheck={false}
                />
              </div>
            </div>
          ) : (
            <div
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleFileDrop}
              onClick={() => fileInputRef.current?.click()}
              className="p-14 text-center cursor-pointer transition-all"
              style={{
                background: dragOver ? 'var(--cmd-active-bg)' : 'transparent',
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.conf,.cfg,.xml"
                className="hidden"
                onChange={(e) => e.target.files[0] && processFile(e.target.files[0])}
              />
              <div
                className="w-12 h-12 rounded-full border flex items-center justify-center mx-auto mb-3"
                style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-border-strong)', color: 'var(--cmd-ink-strong)' }}
              >
                <Upload className="w-5 h-5" />
              </div>
              <div className="text-sm font-semibold" style={{ color: 'var(--cmd-ink-strong)' }}>
                {file ? file.name : 'Drop configuration file or click to browse'}
              </div>
              <p className="text-xs mt-1.5" style={{ color: 'var(--cmd-muted)' }}>
                Supports .txt, .conf, .cfg, and .xml exports across Cisco, Palo Alto, Juniper &amp; Fortinet
              </p>
            </div>
          )}
        </div>
      </div>

      {/* ── 03: Target Frameworks ── */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-[10.5px] font-mono uppercase tracking-[0.14em]" style={{ color: 'var(--cmd-subtle)' }}>
            03 · Target Regulatory Frameworks
          </span>
          <span className="text-[10.5px] font-mono" style={{ color: 'var(--cmd-muted)' }}>
            PostgreSQL pgvector Grounded
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {FRAMEWORKS.map((fw) => {
            const isChecked = selectedFrameworks.includes(fw.id);
            return (
              <button
                type="button"
                key={fw.id}
                onClick={() => handleFrameworkToggle(fw.id)}
                className="cmd-glass cmd-glass-hover p-4 text-left flex items-start justify-between gap-3"
                style={{
                  borderColor: isChecked ? 'var(--cmd-ink-strong)' : 'var(--cmd-border)',
                  background: isChecked ? 'var(--cmd-card-strong)' : 'var(--cmd-card)',
                }}
              >
                <div>
                  <div className="font-semibold text-xs" style={{ color: 'var(--cmd-ink-strong)' }}>{fw.label}</div>
                  <div className="text-[11px] mt-1" style={{ color: 'var(--cmd-muted)' }}>{fw.sub}</div>
                </div>
                <span
                  className="w-4 h-4 rounded flex items-center justify-center shrink-0 mt-0.5 border transition-colors"
                  style={{
                    background: isChecked ? 'var(--cmd-ink-strong)' : 'transparent',
                    borderColor: isChecked ? 'var(--cmd-ink-strong)' : 'var(--cmd-border-strong)',
                    color: 'var(--cmd-bg)',
                  }}
                >
                  {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Error Banner ── */}
      {error && (
        <div
          className="p-4 rounded-xl border text-xs flex items-center justify-between gap-3"
          style={{ background: 'rgba(239,68,68,0.12)', borderColor: 'rgba(252,165,165,0.35)', color: '#fca5a5' }}
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button onClick={() => setError(null)} className="opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ── Loading Stepper ── */}
      {loading && (
        <div className="cmd-glass p-5 space-y-3" style={{ borderColor: 'var(--cmd-border-strong)' }}>
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 font-medium" style={{ color: 'var(--cmd-ink-strong)' }}>
              <Loader2 className="w-4 h-4 animate-spin" />
              Sovereign Compliance Reasoning in Progress
            </span>
            <span className="font-mono" style={{ color: 'var(--cmd-muted)' }}>
              {progressStep + 1} / {PROGRESS_STEPS.length}
            </span>
          </div>
          <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--cmd-active-bg)' }}>
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{ width: `${((progressStep + 1) / PROGRESS_STEPS.length) * 100}%`, background: '#86efac' }}
            />
          </div>
          <div className="text-xs font-mono text-emerald-300">→ {PROGRESS_STEPS[progressStep]}</div>
        </div>
      )}

      {/* ── Execute Bar ── */}
      <div className="cmd-glass px-5 py-4 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="text-xs font-mono" style={{ color: 'var(--cmd-muted)' }}>
          TARGET: <strong style={{ color: 'var(--cmd-ink-strong)' }}>{deviceName}</strong> · FRAMEWORKS:{' '}
          <strong style={{ color: 'var(--cmd-ink-strong)' }}>{selectedFrameworks.length}</strong> · AIR-GAPPED
        </div>

        <button
          onClick={handleExecuteAudit}
          disabled={loading || (!configText.trim() && !file)}
          className="cmd-btn-primary px-6 py-3 text-xs uppercase tracking-[0.08em]"
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" /> Evaluating...
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-current" /> Run Compliance Audit
            </>
          )}
        </button>
      </div>
    </div>
  );
}
