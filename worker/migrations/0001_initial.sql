-- AEGIS-NTRO D1 Schema (Cloudflare Workers Edge Database)

CREATE TABLE IF NOT EXISTS device_configs (
  id TEXT PRIMARY KEY,
  vendor TEXT NOT NULL,
  device_name TEXT,
  device_type TEXT NOT NULL DEFAULT 'firewall',
  raw_config TEXT NOT NULL,
  filename TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_jobs (
  id TEXT PRIMARY KEY,
  device_config_id TEXT NOT NULL,
  framework_filter TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'COMPLETED',
  started_at TEXT NOT NULL,
  completed_at TEXT,
  total_findings INTEGER NOT NULL DEFAULT 0,
  critical_count INTEGER NOT NULL DEFAULT 0,
  high_count INTEGER NOT NULL DEFAULT 0,
  medium_count INTEGER NOT NULL DEFAULT 0,
  low_count INTEGER NOT NULL DEFAULT 0,
  compliance_score_percent REAL NOT NULL DEFAULT 100.0,
  blockchain_anchored INTEGER NOT NULL DEFAULT 0,
  blockchain_block_height INTEGER,
  blockchain_block_hash TEXT,
  blockchain_merkle_root TEXT
);

CREATE TABLE IF NOT EXISTS audit_findings (
  id TEXT PRIMARY KEY,
  audit_job_id TEXT NOT NULL,
  control_id TEXT NOT NULL,
  framework TEXT NOT NULL,
  severity TEXT NOT NULL,
  finding_title TEXT NOT NULL,
  finding_description TEXT NOT NULL,
  device_rule_reference TEXT,
  remediation TEXT,
  remediation_steps TEXT NOT NULL DEFAULT '[]',
  verification_command TEXT,
  rollback_steps TEXT NOT NULL DEFAULT '[]',
  risk_level TEXT DEFAULT 'LOW',
  estimated_minutes INTEGER DEFAULT 5,
  citation_source TEXT,
  citation_section TEXT,
  citation_page TEXT,
  citation_url TEXT,
  confidence_score REAL NOT NULL DEFAULT 0.9
);

CREATE INDEX IF NOT EXISTS idx_audit_findings_job ON audit_findings(audit_job_id);

CREATE TABLE IF NOT EXISTS blockchain_blocks (
  id TEXT PRIMARY KEY,
  block_height INTEGER UNIQUE NOT NULL,
  block_hash TEXT UNIQUE NOT NULL,
  prev_block_hash TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  audit_job_id TEXT,
  device_config_id TEXT,
  config_snapshot_hash TEXT NOT NULL,
  audit_results_hash TEXT NOT NULL,
  merkle_root TEXT NOT NULL,
  auditor_id TEXT NOT NULL DEFAULT 'sovereign-auditor-01',
  status TEXT NOT NULL DEFAULT 'COMMITTED',
  compliance_score TEXT,
  payload_metadata TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_blockchain_audit ON blockchain_blocks(audit_job_id);

CREATE TABLE IF NOT EXISTS framework_controls (
  id TEXT PRIMARY KEY,
  framework TEXT NOT NULL,
  control_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  guidance TEXT,
  severity TEXT,
  source_page TEXT,
  source_url TEXT,
  UNIQUE(framework, control_id)
);

CREATE INDEX IF NOT EXISTS idx_framework_controls_fw ON framework_controls(framework);
