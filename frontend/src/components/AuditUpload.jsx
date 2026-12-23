import React, { useState, useRef, useMemo } from 'react';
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
  Terminal,
  Copy,
  Trash2,
  FileText,
  Sparkles,
} from 'lucide-react';
import { endpoints } from '../lib/api';
import { cn, copyToClipboard } from '../lib/utils';

const VENDORS = [
  { id: 'cisco_asa', label: 'Cisco ASA',        defaultHost: 'BORDER-FW-01', icon: Shield },
  { id: 'cisco_ios', label: 'Cisco IOS / XE',   defaultHost: 'CORE-RTR-01',  icon: Server },
  { id: 'palo_alto', label: 'Palo Alto PAN-OS', defaultHost: 'PA-NGFW-01',   icon: Wifi },
  { id: 'juniper',   label: 'Juniper JunOS',    defaultHost: 'SRX-GW-01',    icon: Cpu },
  { id: 'fortinet',  label: 'Fortinet FortiOS', defaultHost: 'FGT-EDGE-01',  icon: Shield },
];

const FRAMEWORKS = [
  { id: 'nist_800_53_r5', label: 'NIST SP 800-53 Rev 5', sub: 'Access, Crypto & Boundary' },
  { id: 'cis_v8',         label: 'CIS Controls v8',       sub: 'Prioritized Safeguards' },
  { id: 'iso27001_2022',  label: 'ISO/IEC 27001:2022',    sub: 'Annex A Controls' },
  { id: 'pci_dss_4_0',    label: 'PCI-DSS v4.0',          sub: 'Network & Perimeter' },
];

const ALLOWED_EXTS = ['.txt', '.conf', '.cfg', '.xml'];
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB (matches backend limit)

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
ip http server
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
    <entry name="PA-NGFW-01">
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

  juniper: `# Juniper JunOS 21.x Configuration
set system host-name SRX-GW-01
set system services telnet
set system services http
set system services ssh protocol-version v1
set snmp community public authorization read-only
set security policies from-zone untrust to-zone trust policy ALLOW_ANY match source-address any
set security policies from-zone untrust to-zone trust policy ALLOW_ANY match destination-address any
set security policies from-zone untrust to-zone trust policy ALLOW_ANY match application any
set security policies from-zone untrust to-zone trust policy ALLOW_ANY then permit`,

  fortinet: `# FortiGate FortiOS 7.x Configuration
config system global
    set hostname "FGT-EDGE-01"
    set admin-telnet enable
    set admin-http enable
end
config system interface
    edit "port1"
        set allowaccess ping https http telnet ssh
    next
end
config firewall policy
    edit 1
        set name "ALLOW_ALL_INBOUND"
        set srcintf "wan1"
        set dstintf "lan"
        set srcaddr "all"
        set dstaddr "all"
        set action accept
        set service "ALL"
    next
end`,
};

const RISK_PATTERNS = [
  /permit\s+ip\s+any\s+any/i,
  /\btelnet\b/i,
  /snmp-server\s+community\s+(public|private)/i,
  /community\s+public/i,
  /password\s+0\b/i,
  /encryption\s+des\b/i,
  /hash\s+md5\b/i,
  /no\s+logging\s+enable/i,
  /no\s+service\s+password-encryption/i,
  /<action>\s*allow\s*<\/action>/i,
  /ssh\s+0\.0\.0\.0\s+0\.0\.0\.0/i,
  /admin-telnet\s+enable/i,
  /set\s+service\s+"ALL"/i,
  /match\s+source-address\s+any/i,
  /protocol-version\s+v1/i,
  /ip\s+http\s+server/i,
];

function detectVendor(text) {
  if (!text || text.trim().length < 15) return null;
  if (/<config[\s>]/i.test(text) && /<rulebase>/i.test(text)) return 'palo_alto';
  if (/config\s+system\s+global/i.test(text) || /config\s+firewall\s+policy/i.test(text)) return 'fortinet';
  if (/^set\s+(system|security)\s+/im.test(text)) return 'juniper';
  if (/access-list\s+\S+\s+extended/i.test(text) || /crypto\s+isakmp/i.test(text) || /aaa\s+authentication\s+ssh\s+console/i.test(text)) return 'cisco_asa';
  if (/line\s+vty/i.test(text) || /ip\s+access-list\s+extended/i.test(text)) return 'cisco_ios';
  return null;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const PROGRESS_LABELS = [
  'Uploading & registering device configuration…',
  'Parsing AST, retrieving controls & running audit…',
  'Anchoring findings & opening compliance report…',
];

export function AuditUpload({ onAuditCreated }) {
  const [selectedVendor, setSelectedVendor] = useState('cisco_asa');
  const [deviceName, setDeviceName] = useState('BORDER-FW-01');
  const [inputMode, setInputMode] = useState('paste');
  const [configText, setConfigText] = useState(SAMPLE_CONFIGS.cisco_asa);
  const [file, setFile] = useState(null);
  const [selectedFrameworks, setSelectedFrameworks] = useState(FRAMEWORKS.map((f) => f.id));

  const [loading, setLoading] = useState(false);
  const [progressStage, setProgressStage] = useState(0);
  const [error, setError] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef(null);

  const lineCount = useMemo(() => (configText ? configText.split('\n').length : 0), [configText]);
  const riskCount = useMemo(() => {
    if (!configText) return 0;
    return configText.split('\n').reduce(
      (sum, line) => sum + (RISK_PATTERNS.some((re) => re.test(line)) ? 1 : 0),
      0
    );
  }, [configText]);

  const detectedVendor = useMemo(() => detectVendor(configText), [configText]);
  const vendorMismatch = detectedVendor && detectedVendor !== selectedVendor;
  const activeVendorObj = VENDORS.find((v) => v.id === selectedVendor) || VENDORS[0];
  const detectedVendorObj = VENDORS.find((v) => v.id === detectedVendor);

  const allFrameworksSelected = selectedFrameworks.length === FRAMEWORKS.length;

  const handleVendorSelect = (vendorId) => {
    const v = VENDORS.find((item) => item.id === vendorId);
    setSelectedVendor(vendorId);
    setFile(null);
    setError(null);
    if (SAMPLE_CONFIGS[vendorId]) {
      setConfigText(SAMPLE_CONFIGS[vendorId]);
    }
    if (v) setDeviceName(v.defaultHost);
  };

  const handleFrameworkToggle = (fwId) => {
    setSelectedFrameworks((prev) =>
      prev.includes(fwId) ? prev.filter((id) => id !== fwId) : [...prev, fwId]
    );
  };

  const handleToggleAllFrameworks = () => {
    setSelectedFrameworks(allFrameworksSelected ? [] : FRAMEWORKS.map((f) => f.id));
  };

  const processFile = (f) => {
    setError(null);
    const lower = f.name.toLowerCase();
    if (!ALLOWED_EXTS.some((ext) => lower.endsWith(ext))) {
      setError(`Unsupported file type. Allowed formats: ${ALLOWED_EXTS.join(', ')}`);
      return;
    }
    if (f.size > MAX_FILE_BYTES) {
      setError(`File exceeds the 10 MB limit (${formatBytes(f.size)}).`);
      return;
    }
    setFile(f);
    setDeviceName(f.name.replace(/\.[^/.]+$/, '').toUpperCase().slice(0, 32));
    const reader = new FileReader();
    reader.onload = (e) => {
      const content = String(e.target?.result || '');
      setConfigText(content);
      const detected = detectVendor(content);
      if (detected) setSelectedVendor(detected);
    };
    reader.readAsText(f);
  };

  const handleFileDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) processFile(dropped);
  };

  const handleCopyConfig = async () => {
    if (!configText) return;
    const ok = await copyToClipboard(configText);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  const handleClear = () => {
    setConfigText('');
    setFile(null);
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleExecuteAudit = async () => {
    const hasFileUpload = inputMode === 'file' && Boolean(file);
    if (!hasFileUpload && !configText.trim()) {
      setError('Provide a configuration by pasting text or uploading a file.');
      return;
    }
    if (selectedFrameworks.length === 0) {
      setError('Select at least one compliance framework.');
      return;
    }

    setLoading(true);
    setError(null);
    setProgressStage(0);

    try {
      const formData = new FormData();
      if (hasFileUpload) {
        formData.append('file', file);
      } else {
        const ext = selectedVendor === 'palo_alto' ? 'xml' : 'cfg';
        const safeName = (deviceName || 'device').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
        formData.append('file', new Blob([configText], { type: 'text/plain' }), `${safeName}.${ext}`);
      }
      formData.append('vendor', selectedVendor);
      formData.append('device_name', deviceName.trim() || activeVendorObj.defaultHost);

      const uploadRes = await endpoints.uploadDevice(formData);
      const deviceConfigId = uploadRes.data.id || uploadRes.data.device_config_id;

      setProgressStage(1);
      const auditRes = await endpoints.createAudit({
        device_config_id: deviceConfigId,
        frameworks: selectedFrameworks,
      });

      setProgressStage(2);
      if (onAuditCreated) {
        onAuditCreated(auditRes.data.audit_job_id);
      }
    } catch (err) {
      const detail = err.response?.data?.detail;
      let msg = 'Failed to run compliance audit. Check backend connectivity.';
      if (typeof detail === 'string') msg = detail;
      else if (Array.isArray(detail)) msg = detail.map((d) => (typeof d === 'string' ? d : d.msg || JSON.stringify(d))).join('; ');
      else if (detail && typeof detail === 'object') msg = detail.message || JSON.stringify(detail);
      else if (err.message) msg = err.message;
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* ── Minimal Header ── */}
      <div
        className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 pb-4 border-b"
        style={{ borderColor: 'var(--cmd-border)' }}
      >
        <div>
          <div className="text-[10.5px] font-mono uppercase tracking-[0.14em] mb-1" style={{ color: 'var(--cmd-subtle)' }}>
            Audit Workbench
          </div>
          <p className="text-sm" style={{ color: 'var(--cmd-muted)' }}>
            Select a vendor, supply the configuration, and run a cited compliance audit.
          </p>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-mono" style={{ color: 'var(--cmd-subtle)' }}>
          <span className="cmd-live-dot w-1.5 h-1.5 rounded-full" style={{ background: 'var(--cmd-ok)' }} />
          <span>Local AST · Air-Gapped</span>
        </div>
      </div>

      {/* ── Vendor Pills (Single clean row) ── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        {VENDORS.map((v) => {
          const Icon = v.icon;
          const active = selectedVendor === v.id;
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => handleVendorSelect(v.id)}
              className="cmd-glass cmd-glass-hover px-3.5 py-3 flex items-center gap-2.5 text-left"
              style={{
                borderColor: active ? 'var(--cmd-ink-strong)' : 'var(--cmd-border)',
                background: active ? 'var(--cmd-card-strong)' : 'var(--cmd-card)',
              }}
            >
              <Icon
                className="w-4 h-4 shrink-0"
                style={{ color: active ? 'var(--cmd-ink-strong)' : 'var(--cmd-subtle)' }}
              />
              <span
                className="text-xs font-semibold truncate flex-1"
                style={{ color: active ? 'var(--cmd-ink-strong)' : 'var(--cmd-ink)' }}
              >
                {v.label}
              </span>
              {active && (
                <span
                  className="w-4 h-4 rounded-full flex items-center justify-center shrink-0"
                  style={{ background: 'var(--cmd-ink-strong)', color: 'var(--cmd-bg)' }}
                >
                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ── Main 2-Column Workspace ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Configuration Editor / Upload (8 cols) */}
        <div className="lg:col-span-8 cmd-glass overflow-hidden">
          {/* Toolbar */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b"
            style={{ borderColor: 'var(--cmd-border)' }}
          >
            <div
              className="inline-flex p-0.5 rounded-lg border"
              style={{ borderColor: 'var(--cmd-border)', background: 'var(--cmd-active-bg)' }}
            >
              {[
                ['paste', 'Paste'],
                ['file', 'Upload'],
              ].map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setInputMode(mode);
                    setError(null);
                  }}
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
              <label
                htmlFor="aegis-device-name"
                className="text-[10.5px] font-mono uppercase"
                style={{ color: 'var(--cmd-subtle)' }}
              >
                Host
              </label>
              <input
                id="aegis-device-name"
                type="text"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                placeholder={activeVendorObj.defaultHost}
                className="text-xs font-mono font-semibold px-2.5 py-1.5 rounded-md border w-40 focus:outline-none"
                style={{
                  background: 'var(--cmd-active-bg)',
                  borderColor: 'var(--cmd-border)',
                  color: 'var(--cmd-ink-strong)',
                }}
              />
            </div>
          </div>

          {/* Vendor auto-detect hint (only when mismatch) */}
          {vendorMismatch && detectedVendorObj && (
            <div
              className="px-4 py-2 border-b flex items-center justify-between gap-2 text-xs"
              style={{
                borderColor: 'var(--cmd-border)',
                background: 'var(--cmd-active-bg)',
                color: 'var(--cmd-warn)',
              }}
            >
              <span className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                Looks like <strong>{detectedVendorObj.label}</strong> syntax.
              </span>
              <button
                type="button"
                onClick={() => setSelectedVendor(detectedVendorObj.id)}
                className="cmd-btn-secondary px-2.5 py-1 text-[11px] font-medium"
              >
                Switch Vendor
              </button>
            </div>
          )}

          {inputMode === 'paste' ? (
            <div style={{ background: 'var(--cmd-code-bg)' }}>
              {/* Terminal Chrome */}
              <div
                className="px-4 py-2 border-b flex items-center justify-between gap-2 text-[11px] font-mono"
                style={{ borderColor: 'rgba(255,255,255,0.08)', color: '#8a8a8a' }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Terminal className="w-3.5 h-3.5 shrink-0 opacity-70" />
                  <span className="truncate">
                    {(deviceName || 'config').toLowerCase()}.{selectedVendor === 'palo_alto' ? 'xml' : 'cfg'}
                  </span>
                  <span className="opacity-40">·</span>
                  <span>{lineCount} lines</span>
                  {riskCount > 0 && (
                    <span
                      className="px-2 py-0.5 rounded-full text-[10px] font-semibold"
                      style={{ background: 'rgba(245,158,11,0.16)', color: '#fcd34d' }}
                    >
                      {riskCount} risky {riskCount === 1 ? 'line' : 'lines'}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleCopyConfig}
                    disabled={!configText}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-white/10 disabled:opacity-40 transition-colors"
                    title="Copy configuration"
                  >
                    {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleClear}
                    disabled={!configText}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-white/10 disabled:opacity-40 transition-colors"
                    title="Clear editor"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Clear</span>
                  </button>
                </div>
              </div>

              {/* Gutter + Editor */}
              <div className="flex h-[370px] overflow-auto">
                <div
                  aria-hidden="true"
                  className="select-none py-3.5 px-3 text-right font-mono text-xs leading-relaxed border-r shrink-0"
                  style={{ borderColor: 'rgba(255,255,255,0.06)', color: '#4d4d52' }}
                >
                  {Array.from({ length: Math.max(1, lineCount) }, (_, i) => (
                    <div key={i}>{i + 1}</div>
                  ))}
                </div>
                <textarea
                  value={configText}
                  onChange={(e) => {
                    setConfigText(e.target.value);
                    if (file) setFile(null);
                  }}
                  placeholder="Paste Cisco, Palo Alto, Juniper, or Fortinet configuration…"
                  className="flex-1 p-3.5 bg-transparent text-[#e2e8f0] font-mono text-xs leading-relaxed focus:outline-none resize-none selection:bg-white/20"
                  spellCheck={false}
                />
              </div>
            </div>
          ) : (
            <div className="p-6">
              <input
                ref={fileInputRef}
                type="file"
                accept={ALLOWED_EXTS.join(',')}
                className="hidden"
                onChange={(e) => e.target.files?.[0] && processFile(e.target.files[0])}
              />
              {file ? (
                <div
                  className="rounded-xl border p-5 flex items-center justify-between gap-4"
                  style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-border-strong)' }}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div
                      className="w-10 h-10 rounded-lg border flex items-center justify-center shrink-0"
                      style={{ background: 'var(--cmd-card-strong)', borderColor: 'var(--cmd-border)', color: 'var(--cmd-ink-strong)' }}
                    >
                      <FileText className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate" style={{ color: 'var(--cmd-ink-strong)' }}>
                        {file.name}
                      </div>
                      <div className="text-xs font-mono mt-0.5" style={{ color: 'var(--cmd-muted)' }}>
                        {formatBytes(file.size)} · {lineCount} lines
                        {riskCount > 0 && ` · ${riskCount} risky patterns`}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleClear}
                    className="cmd-btn-secondary px-3 py-1.5 text-xs font-medium shrink-0"
                  >
                    <X className="w-3.5 h-3.5" /> Remove
                  </button>
                </div>
              ) : (
                <div
                  onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={handleFileDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-xl border border-dashed py-20 px-6 text-center cursor-pointer transition-colors"
                  style={{
                    borderColor: dragOver ? 'var(--cmd-ink-strong)' : 'var(--cmd-border-strong)',
                    background: dragOver ? 'var(--cmd-active-bg)' : 'transparent',
                  }}
                >
                  <div
                    className="w-11 h-11 rounded-full border flex items-center justify-center mx-auto mb-3"
                    style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-border)', color: 'var(--cmd-ink-strong)' }}
                  >
                    <Upload className="w-5 h-5" />
                  </div>
                  <div className="text-sm font-semibold" style={{ color: 'var(--cmd-ink-strong)' }}>
                    Drop configuration file or click to browse
                  </div>
                  <p className="text-xs mt-1.5 font-mono" style={{ color: 'var(--cmd-muted)' }}>
                    .txt · .conf · .cfg · .xml  (max 10 MB)
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Frameworks + Summary + Run (4 cols) */}
        <div className="lg:col-span-4 space-y-4">
          <div className="cmd-glass p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-mono uppercase tracking-[0.14em]" style={{ color: 'var(--cmd-subtle)' }}>
                Frameworks ({selectedFrameworks.length}/{FRAMEWORKS.length})
              </span>
              <button
                type="button"
                onClick={handleToggleAllFrameworks}
                className="text-[11px] font-medium hover:underline"
                style={{ color: 'var(--cmd-ink-strong)' }}
              >
                {allFrameworksSelected ? 'Clear all' : 'Select all'}
              </button>
            </div>

            <div className="space-y-2">
              {FRAMEWORKS.map((fw) => {
                const checked = selectedFrameworks.includes(fw.id);
                return (
                  <button
                    type="button"
                    key={fw.id}
                    onClick={() => handleFrameworkToggle(fw.id)}
                    className={cn(
                      'w-full px-3.5 py-2.5 rounded-lg border text-left flex items-center justify-between gap-3 transition-all'
                    )}
                    style={{
                      borderColor: checked ? 'var(--cmd-ink-strong)' : 'var(--cmd-border)',
                      background: checked ? 'var(--cmd-active-bg)' : 'transparent',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate" style={{ color: 'var(--cmd-ink-strong)' }}>
                        {fw.label}
                      </div>
                      <div className="text-[11px] truncate" style={{ color: 'var(--cmd-muted)' }}>
                        {fw.sub}
                      </div>
                    </div>
                    <span
                      className="w-4 h-4 rounded flex items-center justify-center shrink-0 border"
                      style={{
                        background: checked ? 'var(--cmd-ink-strong)' : 'transparent',
                        borderColor: checked ? 'var(--cmd-ink-strong)' : 'var(--cmd-border-strong)',
                        color: 'var(--cmd-bg)',
                      }}
                    >
                      {checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Compact Run Card */}
          <div className="cmd-glass p-4 space-y-3">
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-2.5 rounded-lg" style={{ background: 'var(--cmd-active-bg)' }}>
                <div className="text-[10px] font-mono uppercase" style={{ color: 'var(--cmd-subtle)' }}>Vendor</div>
                <div className="font-semibold truncate mt-0.5" style={{ color: 'var(--cmd-ink-strong)' }}>
                  {activeVendorObj.label}
                </div>
              </div>
              <div className="p-2.5 rounded-lg" style={{ background: 'var(--cmd-active-bg)' }}>
                <div className="text-[10px] font-mono uppercase" style={{ color: 'var(--cmd-subtle)' }}>Target</div>
                <div className="font-mono font-semibold truncate mt-0.5" style={{ color: 'var(--cmd-ink-strong)' }}>
                  {deviceName || activeVendorObj.defaultHost}
                </div>
              </div>
            </div>

            {error && (
              <div
                className="p-3 rounded-lg border text-xs flex items-start justify-between gap-2"
                style={{
                  borderColor: 'var(--cmd-crit)',
                  background: 'var(--cmd-active-bg)',
                  color: 'var(--cmd-crit)',
                }}
              >
                <span className="flex items-start gap-2">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </span>
                <button type="button" onClick={() => setError(null)} className="opacity-70 hover:opacity-100">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {loading && (
              <div className="space-y-2">
                <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--cmd-active-bg)' }}>
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${((progressStage + 1) / PROGRESS_LABELS.length) * 100}%`,
                      background: 'var(--cmd-ok)',
                    }}
                  />
                </div>
                <div className="text-[11px] font-mono flex items-center gap-1.5" style={{ color: 'var(--cmd-ok)' }}>
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  <span className="truncate">{PROGRESS_LABELS[progressStage]}</span>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleExecuteAudit}
              disabled={loading || (inputMode === 'file' ? !file : !configText.trim()) || selectedFrameworks.length === 0}
              className="cmd-btn-primary w-full py-3 text-xs uppercase tracking-[0.08em]"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Auditing…
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" /> Run Compliance Audit
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
