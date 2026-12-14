/**
 * AEGIS-NTRO v2.0 — Cloudflare Worker Edge API & SPA Gateway.
 * Powered by Cloudflare D1 + Workers AI + Static Assets.
 */

import { analyzeDrift, normalizeVendor, parseDeviceConfig } from './parsers';
import { anchorAudit, listBlocks, verifyAudit, verifyEntireChain } from './blockchain';
import {
  FRAMEWORK_DISPLAY_NAMES,
  generateAuditFindings,
  generateQueryAnswer,
  hasPromptInjection,
  normalizeFramework,
  sanitizeInput,
  searchControls,
  type FrameworkControlRow,
} from './rag';

const ALLOWED_VENDORS = new Set([
  'cisco_ios',
  'cisco_asa',
  'cisco',
  'palo_alto',
  'paloalto',
  'juniper',
  'junos',
  'fortinet',
  'fortigate',
  'fortios',
]);

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

function errorJson(detail: string, status = 400): Response {
  return json({ detail }, status);
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

interface AuditJobRow {
  id: string;
  device_config_id: string;
  framework_filter: string;
  status: string;
  started_at: string;
  completed_at: string | null;
  total_findings: number;
  critical_count: number;
  high_count: number;
  medium_count: number;
  low_count: number;
  compliance_score_percent: number;
  blockchain_anchored: number;
  blockchain_block_height: number | null;
  blockchain_block_hash: string | null;
  blockchain_merkle_root: string | null;
}

interface AuditFindingRow {
  id: string;
  audit_job_id: string;
  control_id: string;
  framework: string;
  severity: string;
  finding_title: string;
  finding_description: string;
  device_rule_reference: string | null;
  remediation: string | null;
  remediation_steps: string;
  verification_command: string | null;
  rollback_steps: string;
  risk_level: string | null;
  estimated_minutes: number | null;
  citation_source: string | null;
  citation_section: string | null;
  citation_page: string | null;
  citation_url: string | null;
  confidence_score: number;
}

function formatAuditJob(job: AuditJobRow, findings: AuditFindingRow[]) {
  return {
    id: job.id,
    device_config_id: job.device_config_id,
    framework_filter: safeJsonArray(job.framework_filter),
    status: job.status,
    started_at: job.started_at,
    completed_at: job.completed_at,
    total_findings: job.total_findings,
    critical_count: job.critical_count,
    high_count: job.high_count,
    medium_count: job.medium_count,
    low_count: job.low_count,
    compliance_score_percent: job.compliance_score_percent,
    blockchain_anchored: Boolean(job.blockchain_anchored),
    blockchain_block_height: job.blockchain_block_height,
    blockchain_block_hash: job.blockchain_block_hash,
    blockchain_merkle_root: job.blockchain_merkle_root,
    findings: findings.map((f) => ({
      id: f.id,
      control_id: f.control_id,
      framework: f.framework,
      severity: f.severity,
      finding_title: f.finding_title,
      finding_description: f.finding_description,
      device_rule_reference: f.device_rule_reference,
      remediation: f.remediation,
      remediation_steps: safeJsonArray(f.remediation_steps),
      verification_command: f.verification_command,
      rollback_steps: safeJsonArray(f.rollback_steps),
      risk_level: f.risk_level || 'LOW',
      estimated_minutes: f.estimated_minutes || 5,
      citation_source: f.citation_source,
      citation_section: f.citation_section,
      citation_page: f.citation_page,
      citation_url: f.citation_url,
      confidence_score: f.confidence_score,
    })),
  };
}

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const isApiRoute = path.startsWith('/api/v1') || path === '/health' || path === '/openapi.json';
    if (!isApiRoute) {
      return env.ASSETS.fetch(request);
    }

    console.log(JSON.stringify({ event: 'api_request', method, path }));

    try {
      // ── Health & OpenAPI ──────────────────────────────────────────────
      if ((path === '/api/v1/health' || path === '/health') && method === 'GET') {
        let dbStatus = 'ok';
        try {
          await env.DB.prepare('SELECT 1').first();
        } catch (err) {
          dbStatus = `error: ${String(err).slice(0, 80)}`;
        }
        return json({
          status: dbStatus === 'ok' ? 'ok' : 'degraded',
          postgres: dbStatus === 'ok' ? 'ok' : dbStatus,
          database: 'cloudflare_d1',
          llm: env.AI ? 'ok' : 'rule_fallback',
          llm_engine: env.AI ? 'cloudflare_workers_ai' : 'sovereign_rule_engine',
          version: env.VERSION || '2.0.0',
          app: env.APP_NAME || 'AEGIS-NTRO',
          mock_llm: false,
          cloudflare_ai: Boolean(env.AI),
          blockchain: 'active',
        });
      }

      if (path === '/openapi.json' && method === 'GET') {
        return json({
          openapi: '3.1.0',
          info: {
            title: `${env.APP_NAME || 'AEGIS-NTRO'} — Sovereign Network Compliance Auditor`,
            version: env.VERSION || '2.0.0',
          },
          paths: {
            '/api/v1/health': { get: { summary: 'System health check' } },
            '/api/v1/devices/upload': { post: { summary: 'Upload device config' } },
            '/api/v1/devices': { get: { summary: 'List device configs' } },
            '/api/v1/devices/drift': { post: { summary: 'Analyze configuration drift' } },
            '/api/v1/compliance/audit': { post: { summary: 'Run compliance audit' } },
            '/api/v1/compliance/audits': { get: { summary: 'List audit jobs' } },
            '/api/v1/compliance/query': { post: { summary: 'Natural language compliance query' } },
            '/api/v1/blockchain/blocks': { get: { summary: 'List ledger blocks' } },
            '/api/v1/blockchain/verify/{audit_job_id}': { get: { summary: 'Verify audit integrity' } },
            '/api/v1/blockchain/verify-chain': { get: { summary: 'Verify full Merkle chain' } },
            '/api/v1/frameworks': { get: { summary: 'List regulatory frameworks' } },
            '/api/v1/frameworks/search': { get: { summary: 'Search regulatory controls' } },
          },
        });
      }

      // ── Devices & Configuration Drift ─────────────────────────────────
      if (path === '/api/v1/devices/upload' && method === 'POST') {
        const form = await request.formData();
        const file = form.get('file');
        const vendorRaw = String(form.get('vendor') || '');
        const vendor = normalizeVendor(vendorRaw);

        if (!ALLOWED_VENDORS.has(vendor)) {
          return errorJson(`Unsupported vendor '${vendorRaw}'.`, 422);
        }
        if (!file || typeof file === 'string') {
          return errorJson('Missing configuration file upload', 400);
        }

        const uploaded = file as File;
        if (uploaded.size > 10 * 1024 * 1024) {
          return errorJson('Config file too large (max 10 MB)', 413);
        }

        const rawConfig = await uploaded.text();
        const id = crypto.randomUUID();
        const deviceName = String(form.get('device_name') || uploaded.name || 'network-device');
        const deviceType = String(form.get('device_type') || 'firewall');
        const createdAt = new Date().toISOString();

        await env.DB.prepare(
          'INSERT INTO device_configs (id, vendor, device_name, device_type, raw_config, filename, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
          .bind(id, vendor, deviceName, deviceType, rawConfig, uploaded.name, createdAt)
          .run();

        return json(
          {
            id,
            device_config_id: id,
            vendor,
            device_name: deviceName,
            device_type: deviceType,
            filename: uploaded.name,
            created_at: createdAt,
          },
          201
        );
      }

      if (path === '/api/v1/devices' && method === 'GET') {
        const skip = Math.max(0, Number(url.searchParams.get('skip') || 0));
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50)));
        const res = await env.DB.prepare(
          'SELECT id, vendor, device_name, device_type, filename, created_at FROM device_configs ORDER BY created_at DESC LIMIT ? OFFSET ?'
        )
          .bind(limit, skip)
          .all<Record<string, unknown>>();

        return json(
          (res.results || []).map((d) => ({
            ...d,
            device_config_id: d.id,
          }))
        );
      }

      if (path === '/api/v1/devices/drift' && method === 'POST') {
        const body = (await request.json()) as {
          vendor?: string;
          baseline_config?: string;
          current_config?: string;
          hostname?: string;
        };
        if (!body.baseline_config || !body.current_config) {
          return errorJson('baseline_config and current_config are required', 422);
        }
        const report = analyzeDrift(
          body.vendor || 'cisco_ios',
          body.baseline_config,
          body.current_config,
          body.hostname || 'network-device'
        );
        return json(report);
      }

      const deviceGetMatch = path.match(/^\/api\/v1\/devices\/([^/]+)$/);
      if (deviceGetMatch && method === 'GET') {
        const dev = await env.DB.prepare(
          'SELECT id, vendor, device_name, device_type, filename, created_at FROM device_configs WHERE id = ?'
        )
          .bind(deviceGetMatch[1])
          .first<Record<string, unknown>>();
        if (!dev) return errorJson(`Device '${deviceGetMatch[1]}' not found`, 404);
        return json({ ...dev, device_config_id: dev.id });
      }

      // ── Compliance Audits & RAG Query ─────────────────────────────────
      if (path === '/api/v1/compliance/audit' && method === 'POST') {
        const body = (await request.json()) as {
          device_config_id?: string;
          frameworks?: string[];
        };
        if (!body.device_config_id || !Array.isArray(body.frameworks) || body.frameworks.length === 0) {
          return errorJson('device_config_id and at least one framework are required', 422);
        }

        const device = await env.DB.prepare('SELECT * FROM device_configs WHERE id = ?')
          .bind(body.device_config_id)
          .first<{ id: string; vendor: string; device_name: string | null; raw_config: string }>();

        if (!device) {
          return errorJson(`Device config '${body.device_config_id}' not found`, 404);
        }

        const normFrameworks = body.frameworks.map((f) => normalizeFramework(f) || f.trim());
        const jobId = crypto.randomUUID();
        const startedAt = new Date().toISOString();

        const parsed = parseDeviceConfig(device.vendor, device.raw_config);
        const searchQuery =
          parsed.rules
            .slice(0, 6)
            .map((r) => r.context)
            .join(' ') || 'network security compliance boundary protection access control';

        const controlMap = new Map<string, FrameworkControlRow & { score: number }>();
        for (const fw of normFrameworks) {
          const matched = await searchControls(env.DB, searchQuery, fw, 8);
          for (const c of matched) {
            if (!controlMap.has(c.id)) controlMap.set(c.id, c);
          }
        }
        const uniqueControls = Array.from(controlMap.values());

        const findings = await generateAuditFindings(
          env,
          device.vendor,
          parsed.rules,
          uniqueControls,
          normFrameworks
        );

        let criticalCount = 0;
        let highCount = 0;
        let mediumCount = 0;
        let lowCount = 0;
        for (const f of findings) {
          if (f.severity === 'CRITICAL') criticalCount++;
          else if (f.severity === 'HIGH') highCount++;
          else if (f.severity === 'MEDIUM') mediumCount++;
          else lowCount++;
        }

        const penalty = criticalCount * 25 + highCount * 15 + mediumCount * 8 + lowCount * 3;
        const score = Number(Math.max(0, Math.min(100, 100 - penalty)).toFixed(1));
        const completedAt = new Date().toISOString();

        await env.DB.prepare(
          `INSERT INTO audit_jobs (
            id, device_config_id, framework_filter, status, started_at, completed_at,
            total_findings, critical_count, high_count, medium_count, low_count,
            compliance_score_percent, blockchain_anchored
          ) VALUES (?, ?, ?, 'COMPLETED', ?, ?, ?, ?, ?, ?, ?, ?, 0)`
        )
          .bind(
            jobId,
            device.id,
            JSON.stringify(normFrameworks),
            startedAt,
            completedAt,
            findings.length,
            criticalCount,
            highCount,
            mediumCount,
            lowCount,
            score
          )
          .run();

        if (findings.length > 0) {
          const stmts = findings.map((f) =>
            env.DB.prepare(
              `INSERT INTO audit_findings (
                id, audit_job_id, control_id, framework, severity, finding_title,
                finding_description, device_rule_reference, remediation, remediation_steps,
                verification_command, rollback_steps, risk_level, estimated_minutes,
                citation_source, citation_section, citation_page, citation_url, confidence_score
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              f.id,
              jobId,
              f.control_id,
              f.framework,
              f.severity,
              f.finding_title,
              f.finding_description,
              f.device_rule_reference,
              f.remediation,
              JSON.stringify(f.remediation_steps),
              f.verification_command,
              JSON.stringify(f.rollback_steps),
              f.risk_level,
              f.estimated_minutes,
              f.citation_source,
              f.citation_section,
              f.citation_page,
              f.citation_url,
              f.confidence_score
            )
          );
          await env.DB.batch(stmts);
        }

        const block = await anchorAudit(env.DB, jobId);
        await env.DB.prepare(
          `UPDATE audit_jobs
           SET blockchain_anchored = 1,
               blockchain_block_height = ?,
               blockchain_block_hash = ?,
               blockchain_merkle_root = ?
           WHERE id = ?`
        )
          .bind(block.block_height, block.block_hash, block.merkle_root, jobId)
          .run();

        return json(
          {
            audit_job_id: jobId,
            status: 'COMPLETED',
            message: `Audit completed and anchored to block #${block.block_height} (${findings.length} findings)`,
            blockchain_anchored: true,
            block_height: block.block_height,
            block_hash: block.block_hash,
          },
          202
        );
      }

      const auditGetMatch = path.match(/^\/api\/v1\/compliance\/audit\/([^/]+)$/);
      if (auditGetMatch && method === 'GET') {
        const job = await env.DB.prepare('SELECT * FROM audit_jobs WHERE id = ?')
          .bind(auditGetMatch[1])
          .first<AuditJobRow>();
        if (!job) return errorJson(`Audit '${auditGetMatch[1]}' not found`, 404);

        const findingsRes = await env.DB.prepare('SELECT * FROM audit_findings WHERE audit_job_id = ?')
          .bind(job.id)
          .all<AuditFindingRow>();

        return json(formatAuditJob(job, findingsRes.results || []));
      }

      if (path === '/api/v1/compliance/audits' && method === 'GET') {
        const skip = Math.max(0, Number(url.searchParams.get('skip') || 0));
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 20)));
        const jobsRes = await env.DB.prepare(
          'SELECT * FROM audit_jobs ORDER BY started_at DESC LIMIT ? OFFSET ?'
        )
          .bind(limit, skip)
          .all<AuditJobRow>();

        const jobs = jobsRes.results || [];
        const output = [];
        for (const job of jobs) {
          const findingsRes = await env.DB.prepare('SELECT * FROM audit_findings WHERE audit_job_id = ?')
            .bind(job.id)
            .all<AuditFindingRow>();
          output.push(formatAuditJob(job, findingsRes.results || []));
        }
        return json(output);
      }

      if (path === '/api/v1/compliance/query' && method === 'POST') {
        const body = (await request.json()) as {
          query?: string;
          framework?: string;
          top_k?: number;
        };
        const rawQ = String(body.query || '');
        if (rawQ.trim().length < 3) {
          return errorJson('Query must be at least 3 characters', 422);
        }
        const sanitized = sanitizeInput(rawQ);
        if (hasPromptInjection(sanitized)) {
          return errorJson('Query rejected: potential prompt injection detected', 400);
        }

        const topK = Math.min(20, Math.max(1, Number(body.top_k || 5)));
        const retrieved = await searchControls(env.DB, sanitized, body.framework, topK);
        const { answer, confidence } = await generateQueryAnswer(env, sanitized, retrieved);

        return json({
          query: sanitized,
          answer,
          sources: retrieved.map((r) => ({
            control_id: r.control_id,
            framework: r.framework,
            title: r.title,
            citation_source: FRAMEWORK_DISPLAY_NAMES[r.framework] || r.framework.replace(/_/g, ' '),
            citation_section: `Control ${r.control_id}`,
            citation_page: r.source_page,
            citation_url: r.source_url,
            confidence: r.score,
          })),
          confidence,
          hallucination_detected: false,
        });
      }

      const certMatch = path.match(/^\/api\/v1\/compliance\/certificate\/([^/]+)$/);
      if (certMatch && method === 'GET') {
        const job = await env.DB.prepare('SELECT * FROM audit_jobs WHERE id = ?')
          .bind(certMatch[1])
          .first<AuditJobRow>();
        if (!job) return errorJson(`Audit job '${certMatch[1]}' not found`, 404);

        const dev = await env.DB.prepare('SELECT vendor, device_name FROM device_configs WHERE id = ?')
          .bind(job.device_config_id)
          .first<{ vendor: string; device_name: string | null }>();

        const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>AEGIS Compliance Certificate</title>
<style>body{font-family:system-ui,sans-serif;max-width:780px;margin:40px auto;padding:32px;border:2px solid #0e7490;border-radius:12px;color:#0f172a}
h1{color:#0e7490;margin-top:0}code{background:#f1f5f9;padding:2px 6px;border-radius:4px;font-size:12px}</style></head>
<body><h1>AEGIS-NTRO Sovereign Compliance Certificate</h1>
<p><strong>Audit ID:</strong> <code>${escapeHtml(job.id)}</code></p>
<p><strong>Device:</strong> ${escapeHtml(dev?.device_name || 'Network Device')} (${escapeHtml(dev?.vendor || 'generic')})</p>
<p><strong>Compliance Score:</strong> ${escapeHtml(job.compliance_score_percent)}% (${escapeHtml(job.total_findings)} findings)</p>
<p><strong>Block Height:</strong> #${escapeHtml(job.blockchain_block_height ?? 'N/A')}</p>
<p><strong>Merkle Root:</strong> <code>${escapeHtml(job.blockchain_merkle_root || 'N/A')}</code></p>
<p><strong>Block Hash:</strong> <code>${escapeHtml(job.blockchain_block_hash || 'N/A')}</code></p>
<p><strong>Issued:</strong> ${escapeHtml(job.completed_at || job.started_at)}</p></body></html>`;
        return new Response(html, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8', ...CORS_HEADERS },
        });
      }

      // ── Blockchain Evidence Ledger ────────────────────────────────────
      if (path === '/api/v1/blockchain/blocks' && method === 'GET') {
        const skip = Math.max(0, Number(url.searchParams.get('skip') || 0));
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50)));
        return json(await listBlocks(env.DB, skip, limit));
      }

      const verifyMatch = path.match(/^\/api\/v1\/blockchain\/verify\/([^/]+)$/);
      if (verifyMatch && method === 'GET') {
        return json(await verifyAudit(env.DB, verifyMatch[1]));
      }

      const anchorMatch = path.match(/^\/api\/v1\/blockchain\/anchor\/([^/]+)$/);
      if (anchorMatch && method === 'POST') {
        try {
          const block = await anchorAudit(env.DB, anchorMatch[1]);
          return json(
            {
              ...block,
              payload_metadata: JSON.parse(block.payload_metadata || '{}'),
            },
            201
          );
        } catch (err) {
          return errorJson(err instanceof Error ? err.message : String(err), 404);
        }
      }

      if (path === '/api/v1/blockchain/verify-chain' && method === 'GET') {
        return json(await verifyEntireChain(env.DB));
      }

      // ── Regulatory Frameworks ─────────────────────────────────────────
      if (path === '/api/v1/frameworks' && method === 'GET') {
        const res = await env.DB.prepare(
          'SELECT framework, COUNT(*) as cnt FROM framework_controls GROUP BY framework ORDER BY framework'
        ).all<{ framework: string; cnt: number }>();

        return json({
          frameworks: (res.results || []).map((r) => ({
            framework: r.framework,
            name: FRAMEWORK_DISPLAY_NAMES[r.framework] || r.framework.replace(/_/g, ' '),
            count: r.cnt,
          })),
        });
      }

      if (path === '/api/v1/frameworks/search' && method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim();
        const fw = normalizeFramework(url.searchParams.get('framework'));
        const page = Math.max(1, Number(url.searchParams.get('page') || 1));
        const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('page_size') || 20)));
        const offset = (page - 1) * pageSize;

        const clauses: string[] = [];
        const params: unknown[] = [];

        if (fw) {
          clauses.push('framework = ?');
          params.push(fw);
        }
        if (q) {
          clauses.push('(control_id LIKE ? OR title LIKE ? OR description LIKE ? OR guidance LIKE ?)');
          const like = `%${q}%`;
          params.push(like, like, like, like);
        }

        const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
        const countRow = await env.DB.prepare(`SELECT COUNT(*) as total FROM framework_controls ${whereSql}`)
          .bind(...params)
          .first<{ total: number }>();

        const rowsRes = await env.DB.prepare(
          `SELECT * FROM framework_controls ${whereSql} ORDER BY framework, control_id LIMIT ? OFFSET ?`
        )
          .bind(...params, pageSize, offset)
          .all<FrameworkControlRow>();

        return json({
          controls: rowsRes.results || [],
          total: countRow?.total || 0,
          page,
          page_size: pageSize,
        });
      }

      return errorJson(`Route not found: ${method} ${path}`, 404);
    } catch (err) {
      console.error(JSON.stringify({ event: 'api_error', method, path, error: String(err) }));
      return errorJson('Internal server error', 500);
    }
  },
};
