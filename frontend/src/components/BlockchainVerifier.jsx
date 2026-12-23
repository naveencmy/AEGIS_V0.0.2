import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  Search,
  Blocks,
  WifiOff,
} from 'lucide-react';
import { endpoints } from '../lib/api';
import { cn, formatDate, copyToClipboard, getErrorMessage } from '../lib/utils';

export function BlockchainVerifier({ initialAuditId = null }) {
  const [blocks, setBlocks] = useState([]);
  const [loadingBlocks, setLoadingBlocks] = useState(false);
  const [chainStatus, setChainStatus] = useState(null);
  const [verifyingChain, setVerifyingChain] = useState(false);
  const [chainError, setChainError] = useState(false);

  const [auditIdInput, setAuditIdInput] = useState(initialAuditId || '');
  const [verifyResult, setVerifyResult] = useState(null);
  const [verifyingAudit, setVerifyingAudit] = useState(false);
  const [copiedKey, setCopiedKey] = useState(null);
  const [simulateTamper, setSimulateTamper] = useState(false);

  const loadBlocks = async () => {
    setLoadingBlocks(true);
    try {
      const res = await endpoints.listBlockchainBlocks({ limit: 50 });
      setBlocks(Array.isArray(res.data) ? res.data : []);
    } catch {
      setBlocks([]);
    } finally {
      setLoadingBlocks(false);
    }
  };

  const handleVerifyChain = async () => {
    setVerifyingChain(true);
    setChainError(false);
    try {
      const res = await endpoints.verifyChain();
      setChainStatus(res.data);
    } catch {
      setChainStatus(null);
      setChainError(true);
    } finally {
      setVerifyingChain(false);
    }
  };

  const handleVerifyAudit = async (idToVerify) => {
    const id = (idToVerify || auditIdInput).trim();
    if (!id) return;
    setVerifyingAudit(true);
    setVerifyResult(null);
    try {
      const res = await endpoints.verifyAuditBlockchain(id);
      setVerifyResult(res.data);
    } catch (err) {
      setVerifyResult({
        status: 'ERROR',
        is_valid: false,
        message: getErrorMessage(err, 'Failed to verify audit against evidence ledger.'),
      });
    } finally {
      setVerifyingAudit(false);
    }
  };

  useEffect(() => {
    loadBlocks();
    handleVerifyChain();
    if (initialAuditId) {
      setAuditIdInput(initialAuditId);
      handleVerifyAudit(initialAuditId);
    }
  }, [initialAuditId]);

  const handleCopy = async (text, key) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const hasStatus = chainStatus !== null;
  const isOffline = !hasStatus && chainError && !simulateTamper;
  const isChainValid = simulateTamper ? false : Boolean(chainStatus?.is_valid);
  const totalBlocks = blocks.length || chainStatus?.total_blocks || 0;

  const statusColor = isOffline
    ? 'var(--cmd-warn)'
    : isChainValid
    ? 'var(--cmd-ok)'
    : 'var(--cmd-crit)';

  return (
    <div className="space-y-5">
      {/* ── Header ── */}
      <div
        className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 pb-4 border-b"
        style={{ borderColor: 'var(--cmd-border)' }}
      >
        <div>
          <div className="text-[10.5px] font-mono uppercase tracking-[0.14em] mb-1" style={{ color: 'var(--cmd-subtle)' }}>
            Evidence Ledger
          </div>
          <p className="text-sm" style={{ color: 'var(--cmd-muted)' }}>
            Tamper-evident audit proofs anchored into SHA-256 Merkle chain blocks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSimulateTamper((v) => !v)}
            className="cmd-btn-secondary px-3 py-2 text-xs font-medium"
            style={
              simulateTamper
                ? { borderColor: 'var(--cmd-warn)', color: 'var(--cmd-warn)' }
                : undefined
            }
          >
            {simulateTamper ? 'Simulation Active' : 'Simulate Tamper'}
          </button>
          <button
            type="button"
            onClick={() => {
              loadBlocks();
              handleVerifyChain();
            }}
            disabled={loadingBlocks || verifyingChain}
            className="cmd-btn-secondary px-3 py-2 text-xs font-medium disabled:opacity-50"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', (loadingBlocks || verifyingChain) && 'animate-spin')} />
            Re-verify
          </button>
        </div>
      </div>

      {/* ── Chain Integrity Hero ── */}
      <div className="cmd-glass p-5" style={{ borderColor: isOffline ? 'var(--cmd-border)' : statusColor }}>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-4">
            <div
              className="w-11 h-11 rounded-xl border flex items-center justify-center shrink-0"
              style={{
                background: 'var(--cmd-active-bg)',
                borderColor: 'var(--cmd-border-strong)',
                color: statusColor,
              }}
            >
              {isOffline ? (
                <WifiOff className="w-5 h-5" />
              ) : isChainValid ? (
                <ShieldCheck className="w-5 h-5" />
              ) : (
                <AlertTriangle className="w-5 h-5" />
              )}
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="text-[10.5px] font-mono uppercase tracking-[0.12em]" style={{ color: 'var(--cmd-subtle)' }}>
                  Chain Integrity
                </span>
                <span className="cmd-pill px-2 py-0.5 text-[10px] font-mono font-bold" style={{ color: statusColor }}>
                  {isOffline ? 'API OFFLINE' : isChainValid ? 'VERIFIED' : 'TAMPERED'}
                </span>
              </div>

              <h2 className="cmd-serif text-lg" style={{ color: 'var(--cmd-ink-strong)' }}>
                {isOffline
                  ? 'Ledger service unreachable — start the backend to verify blocks'
                  : isChainValid
                  ? `${totalBlocks} / ${totalBlocks} Blocks Valid · Zero Tampering Detected`
                  : 'Cryptographic Hash Discrepancy Detected'}
              </h2>

              <p className="text-xs mt-1" style={{ color: 'var(--cmd-muted)' }}>
                {isOffline
                  ? 'Run the FastAPI server or connect the Cloudflare Worker API to inspect live Merkle proofs.'
                  : isChainValid
                  ? 'Every committed snapshot and compliance result matches its SHA-256 Merkle root.'
                  : simulateTamper
                  ? 'Simulation mode active: local display override only — backend ledger is untouched.'
                  : 'Previous block hash pointer mismatch detected.'}
              </p>
            </div>
          </div>

          {chainStatus?.genesis_block_hash && (
            <div className="text-left sm:text-right shrink-0">
              <div className="text-[10px] font-mono uppercase" style={{ color: 'var(--cmd-subtle)' }}>Genesis Hash</div>
              <div className="font-mono text-xs font-semibold mt-0.5" style={{ color: 'var(--cmd-ink-strong)' }}>
                {chainStatus.genesis_block_hash.slice(0, 14)}…
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Single Audit Proof Lookup ── */}
      <div className="cmd-glass p-5 space-y-3">
        <div>
          <h3 className="text-sm font-semibold" style={{ color: 'var(--cmd-ink-strong)' }}>
            Audit Proof Lookup
          </h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--cmd-muted)' }}>
            Verify whether a specific audit run is anchored and unaltered in the ledger.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={auditIdInput}
            onChange={(e) => setAuditIdInput(e.target.value)}
            placeholder="Enter Audit Job UUID…"
            className="flex-1 rounded-lg border px-3.5 py-2 text-xs font-mono focus:outline-none"
            style={{
              background: 'var(--cmd-active-bg)',
              borderColor: 'var(--cmd-border)',
              color: 'var(--cmd-ink-strong)',
            }}
          />
          <button
            type="button"
            onClick={() => handleVerifyAudit()}
            disabled={verifyingAudit || !auditIdInput.trim()}
            className="cmd-btn-primary px-5 py-2 text-xs shrink-0"
          >
            {verifyingAudit ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Verifying…
              </>
            ) : (
              <>
                <Search className="w-3.5 h-3.5" /> Verify Proof
              </>
            )}
          </button>
        </div>

        {verifyResult && (
          <div
            className="p-3.5 rounded-lg border text-xs space-y-1"
            style={{
              background: 'var(--cmd-active-bg)',
              borderColor: verifyResult.is_valid ? 'var(--cmd-ok)' : 'var(--cmd-warn)',
              color: 'var(--cmd-ink)',
            }}
          >
            <div className="flex items-center justify-between font-mono text-[11px] font-bold">
              <span
                className="inline-flex items-center gap-1.5"
                style={{ color: verifyResult.is_valid ? 'var(--cmd-ok)' : 'var(--cmd-warn)' }}
              >
                {verifyResult.is_valid ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                {verifyResult.is_valid ? 'PROOF VALIDATED' : 'NOT VERIFIED'}
              </span>
              {verifyResult.block_height != null && (
                <span style={{ color: 'var(--cmd-muted)' }}>Height #{verifyResult.block_height}</span>
              )}
            </div>
            <p style={{ color: 'var(--cmd-muted)' }}>
              {verifyResult.message || 'Cryptographic hash matches committed block.'}
            </p>
          </div>
        )}
      </div>

      {/* ── Committed Blocks Table ── */}
      <div className="cmd-glass overflow-hidden">
        <div
          className="px-5 py-4 border-b flex items-center justify-between"
          style={{ borderColor: 'var(--cmd-border)' }}
        >
          <div>
            <h3 className="cmd-serif text-base" style={{ color: 'var(--cmd-ink-strong)' }}>
              Committed Ledger Blocks
            </h3>
            <p className="text-xs" style={{ color: 'var(--cmd-muted)' }}>
              Sequential SHA-256 Merkle blocks
            </p>
          </div>
          <span className="cmd-pill px-2.5 py-0.5 text-[10.5px] font-mono">
            {blocks.length} blocks
          </span>
        </div>

        {blocks.length === 0 ? (
          <div className="p-12 text-center">
            <Blocks className="w-9 h-9 mx-auto mb-2.5" style={{ color: 'var(--cmd-subtle)' }} />
            <div className="text-sm font-semibold" style={{ color: 'var(--cmd-ink-strong)' }}>
              No Blocks Loaded
            </div>
            <p className="text-xs mt-1" style={{ color: 'var(--cmd-muted)' }}>
              {isOffline
                ? 'Connect the backend API to view anchored blocks.'
                : 'Run an audit to mint your first evidence block.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr
                  className="border-b font-mono uppercase tracking-wider text-[10px]"
                  style={{
                    background: 'var(--cmd-active-bg)',
                    borderColor: 'var(--cmd-border)',
                    color: 'var(--cmd-subtle)',
                  }}
                >
                  <th className="py-3 px-4">Height</th>
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Audit ID</th>
                  <th className="py-3 px-4">Merkle Root</th>
                  <th className="py-3 px-4">Block Hash</th>
                  <th className="py-3 px-4">Prev Hash</th>
                  <th className="py-3 px-4">Status</th>
                </tr>
              </thead>
              <tbody>
                {blocks.map((b) => (
                  <tr
                    key={b.id}
                    className="border-b transition-colors"
                    style={{ borderColor: 'var(--cmd-border)', color: 'var(--cmd-ink)' }}
                  >
                    <td className="py-3 px-4 font-mono font-bold" style={{ color: 'var(--cmd-ink-strong)' }}>
                      #{b.block_height}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap" style={{ color: 'var(--cmd-muted)' }}>
                      {formatDate(b.timestamp)}
                    </td>
                    <td className="py-3 px-4 font-mono" style={{ color: 'var(--cmd-muted)' }}>
                      {b.audit_job_id ? `${b.audit_job_id.slice(0, 8)}…` : 'Genesis'}
                    </td>
                    <td className="py-3 px-4 font-mono">
                      <span className="inline-flex items-center gap-1.5">
                        <span>{b.merkle_root.slice(0, 10)}…</span>
                        <button
                          type="button"
                          onClick={() => handleCopy(b.merkle_root, `mr-${b.id}`)}
                          className="opacity-65 hover:opacity-100"
                          title="Copy Merkle Root"
                        >
                          {copiedKey === `mr-${b.id}` ? (
                            <Check className="w-3 h-3" style={{ color: 'var(--cmd-ok)' }} />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono">
                      <span className="inline-flex items-center gap-1.5">
                        <span>{b.block_hash.slice(0, 10)}…</span>
                        <button
                          type="button"
                          onClick={() => handleCopy(b.block_hash, `bh-${b.id}`)}
                          className="opacity-65 hover:opacity-100"
                          title="Copy Block Hash"
                        >
                          {copiedKey === `bh-${b.id}` ? (
                            <Check className="w-3 h-3" style={{ color: 'var(--cmd-ok)' }} />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono" style={{ color: 'var(--cmd-subtle)' }}>
                      {b.prev_block_hash.slice(0, 8)}…
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className="inline-flex items-center gap-1 text-[10px] font-mono uppercase font-semibold"
                        style={{ color: 'var(--cmd-ok)' }}
                      >
                        <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--cmd-ok)' }} />
                        {b.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
