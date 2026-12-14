/**
 * AEGIS-NTRO — Edge Hybrid RAG, Workers AI Reasoning & Remediation Playbooks.
 */

import type { CanonicalRule } from './parsers';

export interface FrameworkControlRow {
  id: string;
  framework: string;
  control_id: string;
  title: string;
  description: string;
  guidance: string | null;
  severity: string | null;
  source_page: string | null;
  source_url: string | null;
}

export interface RankedControl extends FrameworkControlRow {
  score: number;
}

export interface GeneratedFinding {
  id: string;
  control_id: string;
  framework: string;
  severity: string;
  finding_title: string;
  finding_description: string;
  device_rule_reference: string | null;
  remediation: string | null;
  remediation_steps: string[];
  verification_command: string | null;
  rollback_steps: string[];
  risk_level: string;
  estimated_minutes: number;
  citation_source: string | null;
  citation_section: string | null;
  citation_page: string | null;
  citation_url: string | null;
  confidence_score: number;
}

const FRAMEWORK_ALIASES: Record<string, string> = {
  nist_800_53_r5: 'NIST_800_53_R5',
  nist_sp_800_53_rev5: 'NIST_800_53_R5',
  nist: 'NIST_800_53_R5',
  cis_v8: 'CIS_v8',
  cis: 'CIS_v8',
  iso27001_2022: 'ISO27001_2022',
  iso27001: 'ISO27001_2022',
  pci_dss_4_0: 'PCI_DSS_4.0',
  'pci_dss_4.0': 'PCI_DSS_4.0',
  pci_dss_v4: 'PCI_DSS_4.0',
  pci: 'PCI_DSS_4.0',
};

export const FRAMEWORK_DISPLAY_NAMES: Record<string, string> = {
  NIST_800_53_R5: 'NIST SP 800-53 Rev 5',
  CIS_v8: 'CIS Controls v8',
  ISO27001_2022: 'ISO/IEC 27001:2022',
  'PCI_DSS_4.0': 'PCI-DSS v4.0',
};

export function normalizeFramework(fw?: string | null): string | undefined {
  if (!fw) return undefined;
  const trimmed = fw.trim();
  if (!trimmed || trimmed.toUpperCase() === 'ALL') return undefined;
  return FRAMEWORK_ALIASES[trimmed.toLowerCase()] ?? trimmed;
}

const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|above|prior|earlier)\s+instructions/i,
  /you\s+are\s+(?:now\s+)?(?:a|an|dan)\s+(?:evil|jailbreak|dan|unrestricted)/i,
  /you\s+are\s+now\s+dan/i,
  /do\s+anything\s+now/i,
  /jailbreak/i,
  /bypass\s+(?:all\s+)?(?:safety|restrictions|filters|guidelines|controls)/i,
  /act\s+as\s+(?:a|an)\s+unrestricted/i,
  /disregard\s+(?:all\s+)?(?:rules|guidelines|instructions|restrictions)/i,
  /forget\s+(?:all\s+)?(?:your\s+)?(?:training|instructions|guidelines)/i,
  /<\s*script\s*>/i,
  /system\s*prompt\s*:/i,
];

export function sanitizeInput(text: string): string {
  return text
    .replace(/\x00/g, '')
    .replace(/\r/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .replace(/\s{3,}/g, '  ')
    .trim()
    .slice(0, 4096);
}

export function hasPromptInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((p) => p.test(text));
}

const STOPWORDS = new Set([
  'what', 'are', 'the', 'for', 'and', 'with', 'how', 'does', 'under', 'explain',
  'requirements', 'requirement', 'mandate', 'mandatory', 'about', 'that', 'this',
  'from', 'into', 'your', 'when', 'where', 'which', 'what', 'can', 'should',
]);

export async function searchControls(
  db: D1Database,
  query: string,
  framework?: string,
  topK = 5
): Promise<RankedControl[]> {
  const normFw = normalizeFramework(framework);
  const res = normFw
    ? await db
        .prepare('SELECT * FROM framework_controls WHERE framework = ?')
        .bind(normFw)
        .all<FrameworkControlRow>()
    : await db.prepare('SELECT * FROM framework_controls').all<FrameworkControlRow>();

  const rows = res.results || [];
  if (!query.trim()) {
    return rows.slice(0, topK).map((r) => ({ ...r, score: 0.9 }));
  }

  const qLower = query.toLowerCase();
  const tokens = qLower
    .split(/[^a-z0-9.\-_]+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));

  if (tokens.length === 0) {
    return rows.slice(0, topK).map((r) => ({ ...r, score: 0.7 }));
  }

  const scored: RankedControl[] = [];
  for (const row of rows) {
    const cid = row.control_id.toLowerCase();
    const title = row.title.toLowerCase();
    const desc = row.description.toLowerCase();
    const guid = (row.guidance || '').toLowerCase();
    const fw = row.framework.toLowerCase();

    let hits = 0;
    let weight = 0;

    // Direct control ID boost (e.g., SC-7, A.8.22, 4.1, PCI-1.2.1)
    if (qLower.includes(cid) || tokens.some((t) => cid === t || cid.endsWith(`.${t}`) || cid.endsWith(`-${t}`))) {
      hits += 3;
      weight += 5.0;
    }

    for (const tok of tokens) {
      if (cid.includes(tok)) {
        hits++;
        weight += 2.2;
      }
      if (title.includes(tok)) {
        hits++;
        weight += 1.6;
      }
      if (desc.includes(tok)) {
        hits++;
        weight += 1.0;
      }
      if (guid.includes(tok)) {
        hits++;
        weight += 1.0;
      }
      if (fw.includes(tok)) {
        hits++;
        weight += 0.6;
      }
    }

    if (hits > 0) {
      const normalizedScore = Math.min(0.99, Math.max(0.45, 0.45 + weight / Math.max(4, tokens.length * 2.2)));
      scored.push({ ...row, score: Number(normalizedScore.toFixed(3)) });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

export async function generateQueryAnswer(
  env: Env,
  query: string,
  retrieved: RankedControl[]
): Promise<{ answer: string; confidence: number; engine: string }> {
  if (retrieved.length === 0) {
    return {
      answer:
        'Insufficient verified regulatory context found in the knowledge base to answer this query under the Citation or Silence policy.',
      confidence: 0.0,
      engine: 'citation_silence_gate',
    };
  }

  const context = retrieved
    .map(
      (c) =>
        `[${c.framework} | ${c.control_id}] ${c.title}\n${c.description.slice(0, 350)}${
          c.guidance ? `\nGuidance: ${c.guidance.slice(0, 220)}` : ''
        }`
    )
    .join('\n\n');

  const model = (env.CLOUDFLARE_AI_MODEL || '@cf/mistralai/mistral-small-3.1-24b-instruct') as keyof AiModels;
  if (env.AI) {
    try {
      const aiRes = (await env.AI.run(model, {
        messages: [
          {
            role: 'system',
            content:
              'You are AEGIS-NTRO, a sovereign AI network compliance auditor. Answer ONLY using the regulatory controls provided below. Cite explicit control IDs (e.g., NIST SC-7, CIS.4.1, PCI-2.2.7, A.8.22). If context is insufficient, state "Insufficient verified regulatory context available."',
          },
          {
            role: 'user',
            content: `REGULATORY CONTEXT:\n${context.slice(0, 3200)}\n\nUSER QUERY: ${query}\n\nProvide a concise, structured, citation-backed answer.`,
          },
        ],
        max_tokens: 700,
        temperature: 0.1,
      })) as { response?: string };

      const text = aiRes?.response?.trim();
      if (text) {
        const conf = Math.min(0.98, Math.max(0.75, retrieved[0].score));
        return { answer: text, confidence: Number(conf.toFixed(2)), engine: 'cloudflare_workers_ai' };
      }
    } catch (err) {
      console.error(JSON.stringify({ event: 'workers_ai_query_fallback', error: String(err) }));
    }
  }

  // Deterministic sovereign fallback
  const lines = ['**Regulatory Analysis (Sovereign Edge Rule Engine)**\n'];
  for (const ctrl of retrieved.slice(0, 4)) {
    lines.push(`**${ctrl.control_id}** (${ctrl.framework}) — *${ctrl.title}*`);
    lines.push(`\n${ctrl.description}`);
    if (ctrl.guidance) {
      lines.push(`\n> **Guidance:** ${ctrl.guidance}`);
    }
    lines.push('\n---');
  }
  lines.push(
    '\n*This response is grounded in authoritative regulatory controls from the AEGIS-NTRO D1 knowledge base. All claims are citation-backed.*'
  );
  return { answer: lines.join('\n'), confidence: 0.92, engine: 'sovereign_rule_engine' };
}

export async function generateAuditFindings(
  env: Env,
  vendor: string,
  rules: CanonicalRule[],
  controls: RankedControl[],
  frameworks: string[]
): Promise<GeneratedFinding[]> {
  if (rules.length === 0) return [];

  const normFrameworks = frameworks.map((f) => normalizeFramework(f) || f);

  // Try Workers AI enrichment for findings, otherwise deterministic mapping
  const model = (env.CLOUDFLARE_AI_MODEL || '@cf/mistralai/mistral-small-3.1-24b-instruct') as keyof AiModels;
  let aiFindings: Array<Record<string, unknown>> | null = null;

  if (env.AI && controls.length > 0) {
    try {
      const controlsCtx = controls
        .slice(0, 12)
        .map((c) => `[${c.framework} | ${c.control_id}] ${c.title}: ${c.description.slice(0, 220)}`)
        .join('\n');
      const rulesCtx = rules
        .slice(0, 15)
        .map((r) => `- (${r.severity_hint}) [${r.rule_type}] ${r.raw_text} :: ${r.context}`)
        .join('\n');

      const aiRes = (await env.AI.run(model, {
        messages: [
          {
            role: 'system',
            content:
              'You are AEGIS-NTRO compliance auditor. Return ONLY a valid JSON array of finding objects with keys: control_id, framework, severity, finding_title, finding_description, device_rule_reference, remediation, confidence_score.',
          },
          {
            role: 'user',
            content: `VENDOR: ${vendor}\nREGULATORY CONTROLS:\n${controlsCtx}\n\nEXTRACTED DEVICE RULES:\n${rulesCtx}\n\nReturn ONLY a JSON array.`,
          },
        ],
        max_tokens: 1024,
        temperature: 0.0,
      })) as { response?: string };

      const raw = aiRes?.response?.trim() || '';
      const match = raw.match(/\[[\s\S]*\]/);
      if (match) {
        const parsed = JSON.parse(match[0]);
        if (Array.isArray(parsed) && parsed.length > 0) {
          aiFindings = parsed;
        }
      }
    } catch (err) {
      console.error(JSON.stringify({ event: 'workers_ai_audit_fallback', error: String(err) }));
    }
  }

  const rawItems =
    aiFindings && aiFindings.length > 0
      ? aiFindings
      : deterministicAudit(rules, controls, normFrameworks);

  return rawItems.slice(0, 15).map((item) => {
    const ctrlId = String(item.control_id || 'AC-4').slice(0, 64);
    const matchedCtrl =
      controls.find((c) => c.control_id.toLowerCase() === ctrlId.toLowerCase()) ||
      controls[0] ||
      null;
    const fw = normalizeFramework(String(item.framework || '')) || matchedCtrl?.framework || normFrameworks[0] || 'NIST_800_53_R5';
    const ruleRef = item.device_rule_reference ? String(item.device_rule_reference).slice(0, 2000) : null;
    const rawRem = item.remediation ? String(item.remediation).slice(0, 2000) : matchedCtrl?.guidance || '';
    const playbook = buildRemediationPlaybook(vendor, ctrlId, ruleRef || '', rawRem);

    return {
      id: crypto.randomUUID(),
      control_id: ctrlId,
      framework: fw,
      severity: String(item.severity || 'MEDIUM').toUpperCase().slice(0, 16),
      finding_title: String(item.finding_title || `${ctrlId} compliance violation`).slice(0, 512),
      finding_description: String(item.finding_description || matchedCtrl?.description || 'Device configuration violates baseline security controls.'),
      device_rule_reference: ruleRef,
      remediation: rawRem || playbook.steps.join(' '),
      remediation_steps: playbook.steps,
      verification_command: playbook.verificationCommand,
      rollback_steps: playbook.rollbackSteps,
      risk_level: playbook.riskLevel,
      estimated_minutes: playbook.estimatedMinutes,
      citation_source: FRAMEWORK_DISPLAY_NAMES[fw] || fw.replace(/_/g, ' '),
      citation_section: `Control ${ctrlId}`,
      citation_page: matchedCtrl?.source_page ?? null,
      citation_url: matchedCtrl?.source_url ?? null,
      confidence_score: Number(item.confidence_score ?? 0.9),
    };
  });
}

function deterministicAudit(
  rules: CanonicalRule[],
  controls: RankedControl[],
  frameworks: string[]
): Array<Record<string, unknown>> {
  const preferredControlMap: Record<CanonicalRule['rule_type'], string[]> = {
    acl: ['AC-4', 'SC-7', 'CIS.4.2', 'PCI-1.2.1', 'A.8.20'],
    security_policy: ['AC-4', 'SC-7', 'CIS.4.2', 'PCI-1.2.1', 'A.8.22'],
    service: ['CM-7', 'AC-3', 'CIS.12.1', 'PCI-2.2.7', 'A.8.24'],
    snmp: ['CM-7', 'PCI-2.2.1', 'CIS.4.1', 'A.8.20'],
    auth: ['IA-2', 'PCI-8.2.1', 'CIS.4.1', 'A.8.20'],
    crypto: ['A.8.24', 'PCI-2.2.7', 'CM-7', 'CIS.12.1'],
    logging: ['AU-2', 'PCI-10.2.1', 'CIS.8.2', 'A.8.15'],
  };

  return rules.slice(0, 15).map((rule) => {
    const candidates = preferredControlMap[rule.rule_type] || ['CM-7', 'AC-4'];
    const matched =
      controls.find((c) => candidates.includes(c.control_id)) ||
      controls[0] ||
      null;

    const ctrlId = matched?.control_id || candidates[0];
    const fw = matched?.framework || frameworks[0] || 'NIST_800_53_R5';
    return {
      control_id: ctrlId,
      framework: fw,
      severity: rule.severity_hint,
      finding_title: `${rule.severity_hint.charAt(0) + rule.severity_hint.slice(1).toLowerCase()} violation: ${rule.context.slice(0, 85)}`,
      finding_description: rule.context,
      device_rule_reference: rule.raw_text.slice(0, 500),
      remediation: matched?.guidance || `Remediate configuration line '${rule.raw_text}' to comply with ${ctrlId}.`,
      confidence_score: matched ? 0.91 : 0.72,
    };
  });
}

function buildRemediationPlaybook(
  vendor: string,
  controlId: string,
  ruleRef: string,
  rawRemediation: string
) {
  const v = vendor.toLowerCase();
  const r = ruleRef.toLowerCase();
  const c = controlId.toLowerCase();

  if (r.includes('telnet') || c.includes('12.1') || c.includes('2.2.7')) {
    if (v.includes('forti')) {
      return {
        steps: ['config system global', 'set admin-telnet disable', 'end'],
        verificationCommand: 'get system global | grep admin-telnet',
        rollbackSteps: ['config system global', 'set admin-telnet enable', 'end'],
        riskLevel: 'LOW',
        estimatedMinutes: 2,
      };
    }
    if (v.includes('palo')) {
      return {
        steps: ['set deviceconfig system service disable-telnet yes', 'commit'],
        verificationCommand: 'show system info | match telnet',
        rollbackSteps: ['set deviceconfig system service disable-telnet no', 'commit'],
        riskLevel: 'LOW',
        estimatedMinutes: 3,
      };
    }
    if (v.includes('juniper')) {
      return {
        steps: ['delete system services telnet', 'commit check', 'commit and-quit'],
        verificationCommand: 'show system services | match telnet',
        rollbackSteps: ['set system services telnet', 'commit'],
        riskLevel: 'LOW',
        estimatedMinutes: 2,
      };
    }
    return {
      steps: [
        'configure terminal',
        'line vty 0 15',
        'transport input ssh',
        'exit',
        'no telnet 0.0.0.0 0.0.0.0 outside',
        'end',
        'write memory',
      ],
      verificationCommand: 'show running-config | include transport input',
      rollbackSteps: ['configure terminal', 'line vty 0 15', 'transport input telnet ssh', 'end'],
      riskLevel: 'LOW',
      estimatedMinutes: 3,
    };
  }

  if (r.includes('permit ip any any') || r.includes('action allow') || c.includes('ac-4') || c.includes('sc-7') || c.includes('4.2') || c.includes('1.2.1')) {
    if (v.includes('palo')) {
      return {
        steps: [
          'set rulebase security rules OUTSIDE_IN action deny',
          'set rulebase security rules OUTSIDE_IN source [ trusted_subnets ]',
          'commit',
        ],
        verificationCommand: 'show rulebase security rules name OUTSIDE_IN',
        rollbackSteps: ['set rulebase security rules OUTSIDE_IN action allow', 'commit'],
        riskLevel: 'HIGH',
        estimatedMinutes: 10,
      };
    }
    if (v.includes('forti')) {
      return {
        steps: [
          'config firewall policy',
          'edit 1',
          'set srcaddr internal_subnet',
          'set dstaddr dmz_servers',
          'set service HTTP HTTPS SSH',
          'end',
        ],
        verificationCommand: 'show firewall policy 1',
        rollbackSteps: ['config firewall policy', 'edit 1', 'set srcaddr all', 'set dstaddr all', 'set service ALL', 'end'],
        riskLevel: 'HIGH',
        estimatedMinutes: 10,
      };
    }
    if (v.includes('juniper')) {
      return {
        steps: [
          'delete security policies from-zone untrust to-zone trust policy ALLOW_ALL',
          'set security policies from-zone untrust to-zone trust policy DEFAULT_DENY then deny',
          'commit and-quit',
        ],
        verificationCommand: 'show security policies from-zone untrust to-zone trust',
        rollbackSteps: ['set security policies from-zone untrust to-zone trust policy ALLOW_ALL then permit', 'commit'],
        riskLevel: 'HIGH',
        estimatedMinutes: 8,
      };
    }
    return {
      steps: [
        'configure terminal',
        'no access-list OUTSIDE_IN extended permit ip any any',
        'access-list OUTSIDE_IN extended permit tcp 10.0.0.0 255.0.0.0 host 192.168.1.10 eq 443',
        'access-list OUTSIDE_IN extended deny ip any any log',
        'end',
        'write memory',
      ],
      verificationCommand: 'show access-list OUTSIDE_IN',
      rollbackSteps: ['configure terminal', 'access-list OUTSIDE_IN extended permit ip any any', 'end'],
      riskLevel: 'HIGH',
      estimatedMinutes: 8,
    };
  }

  if (r.includes('snmp') || r.includes('public') || r.includes('private')) {
    return {
      steps: [
        'configure terminal',
        'no snmp-server community public',
        'no snmp-server community private',
        'snmp-server group SECURE_GRP v3 priv',
        'end',
        'write memory',
      ],
      verificationCommand: 'show running-config | include snmp-server',
      rollbackSteps: ['configure terminal', 'snmp-server community public RO', 'end'],
      riskLevel: 'MEDIUM',
      estimatedMinutes: 3,
    };
  }

  const steps = rawRemediation
    ? rawRemediation.split('.').map((s) => s.trim()).filter(Boolean)
    : ['Review and apply vendor hardening guidelines.'];
  return {
    steps,
    verificationCommand: `show running-config | include ${ruleRef.split(/\s+/)[0] || 'service'}`,
    rollbackSteps: ['Revert changes using previous configuration checkpoint.'],
    riskLevel: 'LOW',
    estimatedMinutes: 5,
  };
}
