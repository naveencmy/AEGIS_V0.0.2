/**
 * AEGIS-NTRO — Sovereign Cryptographic Blockchain Evidence Service (D1 + Web Crypto).
 * Implements SHA-256 Merkle tree calculation, immutable block chaining,
 * tamper detection, and verification certificates.
 */

const GENESIS_PREV_HASH = '0'.repeat(64);

export interface BlockchainBlockRow {
  id: string;
  block_height: number;
  block_hash: string;
  prev_block_hash: string;
  timestamp: string;
  audit_job_id: string | null;
  device_config_id: string | null;
  config_snapshot_hash: string;
  audit_results_hash: string;
  merkle_root: string;
  auditor_id: string;
  status: string;
  compliance_score: string | null;
  payload_metadata: string;
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((v) => canonicalJson(v)).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(obj[k])).join(',') + '}';
}

export async function computeMerkleRoot(leaves: string[]): Promise<string> {
  if (leaves.length === 0) {
    return sha256Hex('EMPTY_MERKLE_TREE');
  }
  let level = await Promise.all(
    leaves.map((l) => (l.length === 64 ? Promise.resolve(l) : sha256Hex(l)))
  );
  while (level.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = i + 1 < level.length ? level[i + 1] : left;
      next.push(await sha256Hex(left + right));
    }
    level = next;
  }
  return level[0];
}

export async function ensureGenesisBlock(db: D1Database): Promise<BlockchainBlockRow> {
  const existing = await db
    .prepare('SELECT * FROM blockchain_blocks ORDER BY block_height ASC LIMIT 1')
    .first<BlockchainBlockRow>();
  if (existing) return existing;

  const ts = '2026-01-01T00:00:00.000Z';
  const payload = {
    authority: 'NTRO SIH26155',
    protocol: 'AEGIS-NTRO-PROOF-OF-COMPLIANCE-v2.0',
    title: 'AEGIS Sovereign Genesis Block',
  };
  const configHash = await sha256Hex('GENESIS_CONFIG_SNAPSHOT');
  const resultsHash = await sha256Hex(canonicalJson(payload));
  const merkle = await computeMerkleRoot([configHash, resultsHash]);
  const blockHeader = `0:${GENESIS_PREV_HASH}:${ts}:GENESIS:${merkle}:${configHash}:${resultsHash}:aegis-root`;
  const blockHash = await sha256Hex(blockHeader);
  const id = crypto.randomUUID();

  await db
    .prepare(
      `INSERT INTO blockchain_blocks (
        id, block_height, block_hash, prev_block_hash, timestamp,
        audit_job_id, device_config_id, config_snapshot_hash, audit_results_hash,
        merkle_root, auditor_id, status, compliance_score, payload_metadata
      ) VALUES (?, 0, ?, ?, ?, NULL, NULL, ?, ?, ?, 'aegis-root', 'GENESIS', '100.0', ?)`
    )
    .bind(id, blockHash, GENESIS_PREV_HASH, ts, configHash, resultsHash, merkle, JSON.stringify(payload))
    .run();

  return {
    id,
    block_height: 0,
    block_hash: blockHash,
    prev_block_hash: GENESIS_PREV_HASH,
    timestamp: ts,
    audit_job_id: null,
    device_config_id: null,
    config_snapshot_hash: configHash,
    audit_results_hash: resultsHash,
    merkle_root: merkle,
    auditor_id: 'aegis-root',
    status: 'GENESIS',
    compliance_score: '100.0',
    payload_metadata: JSON.stringify(payload),
  };
}

interface FindingForHash {
  id: string;
  control_id: string;
  framework: string;
  severity: string;
  finding_title: string;
  finding_description: string;
  device_rule_reference: string | null;
}

async function computeFindingsHashes(findings: FindingForHash[]) {
  const sorted = [...findings].sort((a, b) => a.id.localeCompare(b.id));
  const canonicalItems = sorted.map((f) => ({
    id: f.id,
    control_id: f.control_id,
    framework: f.framework,
    severity: f.severity,
    finding_title: f.finding_title,
    finding_description: f.finding_description,
    device_rule_reference: f.device_rule_reference,
  }));
  const leaves = await Promise.all(canonicalItems.map((item) => sha256Hex(canonicalJson(item))));
  const resultsHash = await sha256Hex(canonicalJson(canonicalItems));
  const merkleRoot = await computeMerkleRoot(leaves);
  return { resultsHash, merkleRoot };
}

export async function anchorAudit(
  db: D1Database,
  auditJobId: string,
  auditorId = 'sovereign-auditor-01'
): Promise<BlockchainBlockRow> {
  await ensureGenesisBlock(db);

  const existing = await db
    .prepare('SELECT * FROM blockchain_blocks WHERE audit_job_id = ?')
    .bind(auditJobId)
    .first<BlockchainBlockRow>();
  if (existing) return existing;

  const job = await db
    .prepare('SELECT * FROM audit_jobs WHERE id = ?')
    .bind(auditJobId)
    .first<{
      id: string;
      device_config_id: string;
      framework_filter: string;
      total_findings: number;
      critical_count: number;
      high_count: number;
      compliance_score_percent: number;
    }>();
  if (!job) {
    throw new Error(`Audit job '${auditJobId}' not found`);
  }

  const device = await db
    .prepare('SELECT vendor, device_name, raw_config FROM device_configs WHERE id = ?')
    .bind(job.device_config_id)
    .first<{ vendor: string; device_name: string | null; raw_config: string }>();

  const findingsRes = await db
    .prepare(
      'SELECT id, control_id, framework, severity, finding_title, finding_description, device_rule_reference FROM audit_findings WHERE audit_job_id = ?'
    )
    .bind(auditJobId)
    .all<FindingForHash>();

  const configHash = await sha256Hex(device?.raw_config ?? '');
  const { resultsHash, merkleRoot } = await computeFindingsHashes(findingsRes.results || []);

  const lastBlock = await db
    .prepare('SELECT block_height, block_hash FROM blockchain_blocks ORDER BY block_height DESC LIMIT 1')
    .first<{ block_height: number; block_hash: string }>();

  const newHeight = (lastBlock?.block_height ?? 0) + 1;
  const prevHash = lastBlock?.block_hash ?? GENESIS_PREV_HASH;
  const nowTs = new Date().toISOString();
  const header = `${newHeight}:${prevHash}:${nowTs}:${job.id}:${merkleRoot}:${configHash}:${resultsHash}:${auditorId}`;
  const blockHash = await sha256Hex(header);
  const blockId = crypto.randomUUID();

  let parsedFw: unknown = [];
  try {
    parsedFw = JSON.parse(job.framework_filter || '[]');
  } catch {
    parsedFw = [];
  }

  const payloadMetadata = {
    total_findings: job.total_findings,
    critical_count: job.critical_count,
    high_count: job.high_count,
    frameworks: parsedFw,
    vendor: device?.vendor ?? 'unknown',
    device_name: device?.device_name ?? 'unknown',
  };

  await db
    .prepare(
      `INSERT INTO blockchain_blocks (
        id, block_height, block_hash, prev_block_hash, timestamp,
        audit_job_id, device_config_id, config_snapshot_hash, audit_results_hash,
        merkle_root, auditor_id, status, compliance_score, payload_metadata
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMMITTED', ?, ?)`
    )
    .bind(
      blockId,
      newHeight,
      blockHash,
      prevHash,
      nowTs,
      job.id,
      job.device_config_id,
      configHash,
      resultsHash,
      merkleRoot,
      auditorId,
      String(job.compliance_score_percent),
      JSON.stringify(payloadMetadata)
    )
    .run();

  return {
    id: blockId,
    block_height: newHeight,
    block_hash: blockHash,
    prev_block_hash: prevHash,
    timestamp: nowTs,
    audit_job_id: job.id,
    device_config_id: job.device_config_id,
    config_snapshot_hash: configHash,
    audit_results_hash: resultsHash,
    merkle_root: merkleRoot,
    auditor_id: auditorId,
    status: 'COMMITTED',
    compliance_score: String(job.compliance_score_percent),
    payload_metadata: JSON.stringify(payloadMetadata),
  };
}

export async function verifyAudit(db: D1Database, auditJobId: string) {
  const verifiedAt = new Date().toISOString();
  const block = await db
    .prepare('SELECT * FROM blockchain_blocks WHERE audit_job_id = ?')
    .bind(auditJobId)
    .first<BlockchainBlockRow>();

  if (!block) {
    return {
      status: 'UNANCHORED',
      is_valid: false,
      audit_job_id: auditJobId,
      config_integrity_verified: false,
      findings_integrity_verified: false,
      verified_at: verifiedAt,
      message: `Audit job '${auditJobId}' has not been anchored to the blockchain ledger.`,
    };
  }

  const job = await db
    .prepare('SELECT id, device_config_id FROM audit_jobs WHERE id = ?')
    .bind(auditJobId)
    .first<{ id: string; device_config_id: string }>();

  if (!job) {
    return {
      status: 'AUDIT_DELETED',
      is_valid: false,
      audit_job_id: auditJobId,
      block_height: block.block_height,
      block_hash: block.block_hash,
      config_integrity_verified: false,
      findings_integrity_verified: false,
      verified_at: verifiedAt,
    };
  }

  const device = await db
    .prepare('SELECT raw_config FROM device_configs WHERE id = ?')
    .bind(job.device_config_id)
    .first<{ raw_config: string }>();

  const findingsRes = await db
    .prepare(
      'SELECT id, control_id, framework, severity, finding_title, finding_description, device_rule_reference FROM audit_findings WHERE audit_job_id = ?'
    )
    .bind(auditJobId)
    .all<FindingForHash>();

  const recomputedConfigHash = await sha256Hex(device?.raw_config ?? '');
  const { resultsHash: recomputedResultsHash, merkleRoot: recomputedMerkleRoot } =
    await computeFindingsHashes(findingsRes.results || []);

  const configMatch = recomputedConfigHash === block.config_snapshot_hash;
  const resultsMatch = recomputedResultsHash === block.audit_results_hash;
  const merkleMatch = recomputedMerkleRoot === block.merkle_root;
  const isValid = configMatch && resultsMatch && merkleMatch;

  let statusStr = 'VALID';
  if (!configMatch) statusStr = 'TAMPERED_CONFIG';
  else if (!resultsMatch || !merkleMatch) statusStr = 'TAMPERED_FINDINGS';

  return {
    status: statusStr,
    is_valid: isValid,
    audit_job_id: auditJobId,
    block_height: block.block_height,
    block_hash: block.block_hash,
    prev_block_hash: block.prev_block_hash,
    timestamp: block.timestamp,
    merkle_root: block.merkle_root,
    recomputed_merkle_root: recomputedMerkleRoot,
    config_snapshot_hash: block.config_snapshot_hash,
    recomputed_config_hash: recomputedConfigHash,
    audit_results_hash: block.audit_results_hash,
    recomputed_results_hash: recomputedResultsHash,
    config_integrity_verified: configMatch,
    findings_integrity_verified: resultsMatch && merkleMatch,
    auditor_id: block.auditor_id,
    compliance_score: block.compliance_score,
    verified_at: verifiedAt,
    certificate_qr_payload: {
      type: 'AEGIS_COMPLIANCE_PROOF',
      audit_id: auditJobId,
      block_height: block.block_height,
      block_hash: block.block_hash,
      merkle_root: block.merkle_root,
      status: statusStr,
    },
  };
}

export async function listBlocks(db: D1Database, skip = 0, limit = 50) {
  await ensureGenesisBlock(db);
  const res = await db
    .prepare('SELECT * FROM blockchain_blocks ORDER BY block_height DESC LIMIT ? OFFSET ?')
    .bind(limit, skip)
    .all<BlockchainBlockRow>();

  return (res.results || []).map((b) => ({
    ...b,
    payload_metadata: safeParseJson(b.payload_metadata, {}),
  }));
}

export async function verifyEntireChain(db: D1Database) {
  await ensureGenesisBlock(db);
  const res = await db
    .prepare('SELECT * FROM blockchain_blocks ORDER BY block_height ASC')
    .all<BlockchainBlockRow>();
  const blocks = res.results || [];
  const verifiedAt = new Date().toISOString();

  if (blocks.length === 0) {
    return { status: 'EMPTY', is_valid: true, total_blocks: 0, corrupted_blocks: [], verified_at: verifiedAt };
  }

  const corrupted: Array<{ height: number; expected_prev: string; actual_prev: string }> = [];
  for (let i = 1; i < blocks.length; i++) {
    if (blocks[i].prev_block_hash !== blocks[i - 1].block_hash) {
      corrupted.push({
        height: blocks[i].block_height,
        expected_prev: blocks[i - 1].block_hash,
        actual_prev: blocks[i].prev_block_hash,
      });
    }
  }

  const isHealthy = corrupted.length === 0;
  return {
    status: isHealthy ? 'HEALTHY' : 'CHAIN_CORRUPTED',
    is_valid: isHealthy,
    total_blocks: blocks.length,
    genesis_block_hash: blocks[0].block_hash,
    latest_block_height: blocks[blocks.length - 1].block_height,
    latest_block_hash: blocks[blocks.length - 1].block_hash,
    corrupted_blocks: corrupted,
    verified_at: verifiedAt,
  };
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
