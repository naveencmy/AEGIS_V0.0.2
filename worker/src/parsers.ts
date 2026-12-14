/**
 * AEGIS-NTRO — Multi-Vendor Configuration Parsers & Drift Analyzer.
 * Supports Cisco IOS/ASA, Palo Alto PAN-OS, Juniper JunOS, and Fortinet FortiOS.
 */

export interface CanonicalRule {
  rule_id: string;
  rule_type: 'acl' | 'service' | 'snmp' | 'auth' | 'crypto' | 'logging' | 'security_policy';
  action: 'permit' | 'deny' | 'allow';
  severity_hint: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  raw_text: string;
  context: string;
  is_any_any?: boolean;
}

export interface ParsedConfig {
  vendor: string;
  hostname: string;
  rules: CanonicalRule[];
  hasLogging: boolean;
}

export interface DriftLine {
  change_type: 'ADDED' | 'REMOVED' | 'UNCHANGED';
  line_number: number | null;
  content: string;
  security_impact: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
  impact_description: string;
}

export interface SemanticDriftItem {
  category: string;
  action: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  description: string;
  remediation_advice: string;
}

export interface DriftReport {
  vendor: string;
  hostname: string;
  total_added_lines: number;
  total_removed_lines: number;
  drift_severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
  security_regressions_detected: number;
  security_improvements_detected: number;
  semantic_drift: SemanticDriftItem[];
  line_diff: DriftLine[];
  summary: string;
}

export function normalizeVendor(vendor: string): string {
  return vendor.toLowerCase().trim().replace(/[-\s]+/g, '_');
}

export function parseDeviceConfig(vendor: string, rawConfig: string): ParsedConfig {
  const v = normalizeVendor(vendor);
  if (v.includes('palo') || v === 'pan_os') return parsePaloAlto(rawConfig);
  if (v.includes('juniper') || v === 'junos') return parseJuniper(rawConfig);
  if (v.includes('forti')) return parseFortinet(rawConfig);
  return parseCisco(v || 'cisco_ios', rawConfig);
}

function parseCisco(vendor: string, rawConfig: string): ParsedConfig {
  let hostname = 'cisco-router';
  let hasLogging = false;
  const rules: CanonicalRule[] = [];

  for (const rawLine of rawConfig.split(/\r?\n/)) {
    const s = rawLine.trim();
    if (!s || s.startsWith('!')) continue;

    const hostM = s.match(/^hostname\s+(\S+)/i);
    if (hostM) {
      hostname = hostM[1];
      continue;
    }

    if (/^no\s+logging\s+enable/i.test(s)) {
      hasLogging = false;
      rules.push({
        rule_id: 'CISCO-LOG-DISABLED',
        rule_type: 'logging',
        action: 'deny',
        severity_hint: 'HIGH',
        raw_text: s,
        context: 'Audit logging explicitly disabled (no logging enable) — violates NIST AU-2, CIS 8.2, PCI 10.2.1',
      });
      continue;
    }

    if (/^logging\s+(host|server|\d+\.\d+\.\d+\.\d+|enable|buffered)/i.test(s)) {
      hasLogging = true;
    }

    if (/^no\s+service\s+password-encryption/i.test(s)) {
      rules.push({
        rule_id: 'CISCO-AUTH-PWD-ENC',
        rule_type: 'auth',
        action: 'deny',
        severity_hint: 'HIGH',
        raw_text: s,
        context: 'Password encryption explicitly disabled (no service password-encryption) — violates NIST IA-2, PCI 8.2.1',
      });
    }

    if (/password\s+0\s+\S+/i.test(s)) {
      rules.push({
        rule_id: 'CISCO-AUTH-CLEARTEXT-PWD',
        rule_type: 'auth',
        action: 'permit',
        severity_hint: 'CRITICAL',
        raw_text: s,
        context: 'Cleartext administrative password configured (password 0) — violates NIST IA-2 and PCI 8.2.1',
      });
    }

    const snmpM = s.match(/snmp-server\s+community\s+(\S+)/i);
    if (snmpM && ['public', 'private'].includes(snmpM[1].toLowerCase())) {
      rules.push({
        rule_id: `CISCO-SNMP-${snmpM[1].toUpperCase()}`,
        rule_type: 'snmp',
        action: 'permit',
        severity_hint: 'CRITICAL',
        raw_text: s,
        context: `Default SNMP community string '${snmpM[1]}' detected — violates NIST CM-7, PCI 2.2.1`,
      });
    }

    if (/^telnet\s+/i.test(s) || /transport\s+input\s+.*telnet/i.test(s) || /\beq\s+telnet\b/i.test(s)) {
      rules.push({
        rule_id: 'CISCO-SVC-TELNET',
        rule_type: 'service',
        action: 'permit',
        severity_hint: 'CRITICAL',
        raw_text: s,
        context: 'Cleartext Telnet management protocol enabled — violates NIST CM-7, CIS 12.1, PCI 2.2.7',
      });
    }

    if (/^ssh\s+0\.0\.0\.0\s+0\.0\.0\.0/i.test(s)) {
      rules.push({
        rule_id: 'CISCO-SVC-SSH-WILDCARD',
        rule_type: 'service',
        action: 'permit',
        severity_hint: 'HIGH',
        raw_text: s,
        context: 'SSH administrative access permitted from wildcard 0.0.0.0/0 — violates NIST AC-3 and PCI 1.3.2',
      });
    }

    if (/\b(des|3des|md5|group\s+1|group\s+2)\b/i.test(s) && /encryption|hash|group|crypto/i.test(s)) {
      rules.push({
        rule_id: 'CISCO-CRYPTO-WEAK',
        rule_type: 'crypto',
        action: 'permit',
        severity_hint: 'HIGH',
        raw_text: s,
        context: `Deprecated cryptographic algorithm detected ('${s}') — violates ISO A.8.24 and PCI 2.2.7`,
      });
    }

    const aclM = s.match(
      /(?:access-list\s+(\S+)\s+(?:extended|standard)?\s*|(?:ip\s+access-list\s+extended\s+(\S+)))\s*(permit|deny)\s+(ip|tcp|udp|icmp|any)\s+(.+)/i
    );
    if (aclM) {
      const action = aclM[3].toLowerCase() as 'permit' | 'deny';
      const target = aclM[5];
      const isAnyAny = /\bany\s+any\b/i.test(target) || /0\.0\.0\.0\s+0\.0\.0\.0\s+0\.0\.0\.0\s+0\.0\.0\.0/.test(target);
      if (action === 'permit' && (isAnyAny || /\bany\b/i.test(target))) {
        rules.push({
          rule_id: `CISCO-ACL-${aclM[1] || aclM[2] || 'EXT'}`,
          rule_type: 'acl',
          action: 'permit',
          is_any_any: isAnyAny,
          severity_hint: isAnyAny ? 'CRITICAL' : 'MEDIUM',
          raw_text: s,
          context: isAnyAny
            ? `Unrestricted wildcard ACL '${s}' permits ANY to ANY traffic — violates NIST AC-4, SC-7, CIS 4.2, PCI 1.2.1`
            : `Broad ACL entry '${s}' should enforce least-privilege source/destination filtering`,
        });
      }
    }
  }

  return { vendor, hostname, rules, hasLogging };
}

function parsePaloAlto(rawConfig: string): ParsedConfig {
  let hostname = 'palo-alto-fw';
  const rules: CanonicalRule[] = [];
  const hasLogging = /log-setting|syslog/i.test(rawConfig);

  const hostXml = rawConfig.match(/<hostname>([^<]+)<\/hostname>/i);
  if (hostXml) hostname = hostXml[1].trim();

  // XML security rules
  const entryRegex = /<entry\s+name=["']([^"']+)["']>([\s\S]*?)<\/entry>/gi;
  let m: RegExpExecArray | null;
  while ((m = entryRegex.exec(rawConfig)) !== null) {
    const ruleName = m[1];
    const body = m[2];
    if (!body.includes('<action>') && !body.includes('<source>')) continue;
    if (/<disabled>\s*yes\s*<\/disabled>/i.test(body)) continue;

    const actionM = body.match(/<action>\s*([^<\s]+)\s*<\/action>/i);
    const action = (actionM ? actionM[1].toLowerCase() : 'allow') as 'allow' | 'deny';
    const srcAny = /<source>[\s\S]*?<member>\s*any\s*<\/member>/i.test(body);
    const dstAny = /<destination>[\s\S]*?<member>\s*any\s*<\/member>/i.test(body);
    const appAny = /<application>[\s\S]*?<member>\s*any\s*<\/member>/i.test(body);
    const isAnyAny = action === 'allow' && srcAny && dstAny && appAny;

    if (action === 'allow') {
      rules.push({
        rule_id: `PA-${ruleName}`,
        rule_type: 'security_policy',
        action: 'allow',
        is_any_any: isAnyAny,
        severity_hint: isAnyAny ? 'CRITICAL' : 'MEDIUM',
        raw_text: `rulebase security rules ${ruleName} action ${action}`,
        context: isAnyAny
          ? `PAN-OS Security Rule '${ruleName}' allows unrestricted ANY to ANY traffic — violates NIST AC-4, SC-7, PCI 1.2.1`
          : `PAN-OS Security Rule '${ruleName}' action allow requires least-privilege validation`,
      });
    }
  }

  // Fallback set-syntax lines
  for (const rawLine of rawConfig.split(/\r?\n/)) {
    const s = rawLine.trim();
    if (!s) continue;
    const setHost = s.match(/set\s+deviceconfig\s+system\s+hostname\s+(\S+)/i);
    if (setHost) hostname = setHost[1];
    if (/disable-telnet\s+no/i.test(s) || (/service\s+telnet/i.test(s) && !/disable-telnet\s+yes/i.test(s))) {
      rules.push({
        rule_id: 'PA-SVC-TELNET',
        rule_type: 'service',
        action: 'permit',
        severity_hint: 'CRITICAL',
        raw_text: s,
        context: 'PAN-OS Telnet management enabled — violates NIST CM-7 and PCI 2.2.7',
      });
    }
    if (/rulebase\s+security\s+rules/i.test(s) && /action\s+allow/i.test(s)) {
      const isAny = /source\s+any/i.test(s) && /destination\s+any/i.test(s);
      rules.push({
        rule_id: `PA-SET-${rules.length + 1}`,
        rule_type: 'security_policy',
        action: 'allow',
        is_any_any: isAny,
        severity_hint: isAny ? 'CRITICAL' : 'MEDIUM',
        raw_text: s,
        context: isAny
          ? 'PAN-OS set rule permits ANY to ANY traffic — violates NIST AC-4 and SC-7'
          : 'PAN-OS set rule with allow action',
      });
    }
  }

  return { vendor: 'palo_alto', hostname, rules, hasLogging };
}

function parseJuniper(rawConfig: string): ParsedConfig {
  let hostname = 'juniper-device';
  const rules: CanonicalRule[] = [];
  const hasLogging = /set\s+system\s+syslog/i.test(rawConfig);
  const policyMap = new Map<string, { name: string; from: string; to: string; sources: string[]; dests: string[]; apps: string[]; action: string; raw: string[] }>();

  for (const rawLine of rawConfig.split(/\r?\n/)) {
    const s = rawLine.trim();
    if (!s || s.startsWith('#')) continue;

    const hostM = s.match(/^set\s+system\s+host-name\s+(\S+)/i);
    if (hostM) hostname = hostM[1];

    if (/set\s+system\s+services\s+telnet/i.test(s)) {
      rules.push({
        rule_id: 'JUNIPER-SVC-TELNET',
        rule_type: 'service',
        action: 'permit',
        severity_hint: 'CRITICAL',
        raw_text: s,
        context: 'JunOS Telnet service enabled — cleartext management violates NIST CM-7 and PCI 2.2.7',
      });
    }

    const snmpM = s.match(/set\s+snmp\s+community\s+(\S+)/i);
    if (snmpM && ['public', 'private'].includes(snmpM[1].toLowerCase())) {
      rules.push({
        rule_id: `JUNIPER-SNMP-${snmpM[1].toUpperCase()}`,
        rule_type: 'snmp',
        action: 'permit',
        severity_hint: 'CRITICAL',
        raw_text: s,
        context: `Insecure SNMP community '${snmpM[1]}' in JunOS — violates NIST CM-7 and PCI 2.2.1`,
      });
    }

    const polM = s.match(/^set\s+security\s+policies\s+from-zone\s+(\S+)\s+to-zone\s+(\S+)\s+policy\s+(\S+)\s+(.*)/i);
    if (polM) {
      const [, fromZ, toZ, pName, rest] = polM;
      const key = `${fromZ}->${toZ}:${pName}`;
      if (!policyMap.has(key)) {
        policyMap.set(key, { name: pName, from: fromZ, to: toZ, sources: [], dests: [], apps: [], action: 'permit', raw: [] });
      }
      const p = policyMap.get(key)!;
      p.raw.push(s);
      if (/then\s+permit/i.test(rest)) p.action = 'permit';
      else if (/then\s+(deny|reject)/i.test(rest)) p.action = 'deny';

      const srcM = rest.match(/match\s+source-address\s+(\S+)/i);
      if (srcM) p.sources.push(srcM[1]);
      const dstM = rest.match(/match\s+destination-address\s+(\S+)/i);
      if (dstM) p.dests.push(dstM[1]);
      const appM = rest.match(/match\s+application\s+(\S+)/i);
      if (appM) p.apps.push(appM[1]);
    }
  }

  for (const p of policyMap.values()) {
    const isAnyAny =
      p.action === 'permit' &&
      p.sources.some((x) => x.toLowerCase() === 'any') &&
      p.dests.some((x) => x.toLowerCase() === 'any') &&
      p.apps.some((x) => ['any', 'junos-any'].includes(x.toLowerCase()));

    if (p.action === 'permit') {
      rules.push({
        rule_id: `JUNIPER-POL-${p.name}`,
        rule_type: 'security_policy',
        action: 'permit',
        is_any_any: isAnyAny,
        severity_hint: isAnyAny ? 'CRITICAL' : 'MEDIUM',
        raw_text: p.raw.join(' ; '),
        context: isAnyAny
          ? `JunOS Security Policy '${p.name}' allows ANY source to ANY destination for ANY application — violates NIST AC-4 and SC-7`
          : `JunOS Policy '${p.name}' ${p.from}->${p.to} action ${p.action}`,
      });
    }
  }

  return { vendor: 'juniper', hostname, rules, hasLogging };
}

function parseFortinet(rawConfig: string): ParsedConfig {
  let hostname = 'fortigate-fw';
  const rules: CanonicalRule[] = [];
  const hasLogging = /config\s+log\s+/i.test(rawConfig);
  let inPolicy = false;
  let current: { id: string; srcaddr: string[]; dstaddr: string[]; service: string[]; action: string; raw: string[] } | null = null;

  const flushPolicy = () => {
    if (!current) return;
    const srcAny = current.srcaddr.some((x) => x.toLowerCase() === 'all');
    const dstAny = current.dstaddr.some((x) => x.toLowerCase() === 'all');
    const svcAny = current.service.some((x) => x.toLowerCase() === 'all');
    const isAccept = ['accept', 'permit'].includes(current.action.toLowerCase());
    const isAnyAny = isAccept && srcAny && dstAny && svcAny;

    if (isAccept) {
      rules.push({
        rule_id: `FORTI-POL-${current.id}`,
        rule_type: 'security_policy',
        action: 'permit',
        is_any_any: isAnyAny,
        severity_hint: isAnyAny ? 'CRITICAL' : 'MEDIUM',
        raw_text: current.raw.join(' ; '),
        context: isAnyAny
          ? `Fortinet Firewall Policy '${current.id}' permits ALL sources, ALL destinations, and ALL services — violates NIST AC-4 and SC-7`
          : `FortiOS Policy '${current.id}' src:${current.srcaddr.join(',')} dst:${current.dstaddr.join(',')} action:${current.action}`,
      });
    }
    current = null;
  };

  for (const rawLine of rawConfig.split(/\r?\n/)) {
    const s = rawLine.trim();
    if (!s || s.startsWith('#')) continue;

    const hostM = s.match(/^set\s+hostname\s+["']?([^"'\s]+)["']?/i);
    if (hostM) hostname = hostM[1];

    if (/set\s+admin-telnet\s+enable/i.test(s)) {
      rules.push({
        rule_id: 'FORTI-SVC-TELNET',
        rule_type: 'service',
        action: 'permit',
        severity_hint: 'CRITICAL',
        raw_text: s,
        context: 'FortiOS administrator Telnet enabled globally — violates NIST CM-7 and PCI 2.2.7',
      });
    }

    if (/set\s+name\s+["']?public["']?/i.test(s)) {
      rules.push({
        rule_id: 'FORTI-SNMP-PUBLIC',
        rule_type: 'snmp',
        action: 'permit',
        severity_hint: 'CRITICAL',
        raw_text: s,
        context: "Default SNMP community 'public' configured on FortiGate — violates NIST CM-7 and PCI 2.2.1",
      });
    }

    if (s.toLowerCase() === 'config firewall policy') {
      inPolicy = true;
      continue;
    }

    if (inPolicy) {
      if (s.toLowerCase() === 'end') {
        flushPolicy();
        inPolicy = false;
        continue;
      }
      const editM = s.match(/^edit\s+(\d+)/i);
      if (editM) {
        flushPolicy();
        current = { id: editM[1], srcaddr: [], dstaddr: [], service: [], action: 'accept', raw: [s] };
        continue;
      }
      if (s.toLowerCase() === 'next') {
        flushPolicy();
        continue;
      }
      if (current) {
        current.raw.push(s);
        const setM = s.match(/^set\s+(\S+)\s+(.*)/i);
        if (setM) {
          const k = setM[1].toLowerCase();
          const vals = setM[2].split(/\s+/).map((v) => v.replace(/^["']|["']$/g, ''));
          if (k === 'srcaddr') current.srcaddr = vals;
          else if (k === 'dstaddr') current.dstaddr = vals;
          else if (k === 'service') current.service = vals;
          else if (k === 'action') current.action = vals[0] || 'accept';
        }
      }
    }
  }
  flushPolicy();

  return { vendor: 'fortinet', hostname, rules, hasLogging };
}

function classifyLineRisk(line: string, isAddition: boolean): ['CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO', string, string] {
  const s = line.trim().toLowerCase();

  if (s.includes('permit ip any any') || s.includes('allow any any') || (s.includes('srcaddr all') && s.includes('dstaddr all'))) {
    return isAddition
      ? ['CRITICAL', 'Wildcard permit all rule introduced — violates perimeter flow control (NIST AC-4, SC-7)', 'ACL']
      : ['LOW', 'Wildcard permit all rule removed — positive hardening', 'ACL'];
  }
  if (s.includes('telnet') && (s.includes('transport input') || s.includes('enable') || s.includes('service'))) {
    return isAddition
      ? ['CRITICAL', 'Cleartext Telnet protocol enabled — violates NIST CM-7 and PCI 2.2.7', 'SERVICE']
      : ['LOW', 'Telnet disabled — positive hardening', 'SERVICE'];
  }
  if (s.includes('snmp') && (s.includes('public') || s.includes('private'))) {
    return isAddition
      ? ['CRITICAL', 'Default SNMP community string configured — violates NIST CM-7, PCI 2.2.1', 'SNMP']
      : ['LOW', 'Default SNMP community string removed', 'SNMP'];
  }
  if (s.includes('no service password-encryption') || s.includes('password-encryption disable')) {
    return isAddition
      ? ['HIGH', 'Password encryption explicitly disabled — exposes plaintext credentials (NIST IA-2)', 'AUTH']
      : ['LOW', 'Disabled password encryption flag removed', 'AUTH'];
  }
  if (s.includes('ssh 0.0.0.0 0.0.0.0')) {
    return isAddition
      ? ['HIGH', 'SSH access opened to entire internet (0.0.0.0/0) — violates NIST AC-3', 'SERVICE']
      : ['LOW', 'Wildcard SSH access rule removed', 'SERVICE'];
  }
  if (['3des', 'des', 'md5', 'group 1', 'group 2'].some((c) => s.includes(c))) {
    return isAddition
      ? ['HIGH', 'Deprecated legacy cryptography (DES/3DES/MD5) introduced — violates ISO A.8.24', 'CRYPTO']
      : ['LOW', 'Legacy cryptographic policy removed', 'CRYPTO'];
  }
  if (!isAddition && (s.includes('logging') || s.includes('syslog'))) {
    return ['HIGH', 'Logging or SIEM telemetry configuration removed — violates NIST AU-2', 'LOGGING'];
  }
  return ['INFO', 'General configuration update', 'GENERAL'];
}

export function analyzeDrift(vendor: string, baselineConfig: string, currentConfig: string, hostname = 'network-device'): DriftReport {
  const baseLines = baselineConfig.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const currLines = currentConfig.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // Compute LCS DP table for accurate line-level diff
  const n = baseLines.length;
  const m = currLines.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = baseLines[i] === currLines[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const lineDiff: DriftLine[] = [];
  const semanticItems: SemanticDriftItem[] = [];
  let addedCount = 0;
  let removedCount = 0;
  let improvements = 0;

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (baseLines[i] === currLines[j]) {
      lineDiff.push({
        change_type: 'UNCHANGED',
        line_number: j + 1,
        content: currLines[j],
        security_impact: 'INFO',
        impact_description: 'Unchanged configuration line',
      });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      const line = baseLines[i];
      removedCount++;
      const [impact, desc, cat] = classifyLineRisk(line, false);
      lineDiff.push({
        change_type: 'REMOVED',
        line_number: i + 1,
        content: line,
        security_impact: impact,
        impact_description: desc,
      });
      if (impact === 'CRITICAL' || impact === 'HIGH') {
        semanticItems.push({
          category: cat,
          action: 'REMOVED_SECURITY_CONTROL',
          severity: impact,
          description: `Removed baseline hardening line '${line}': ${desc}`,
          remediation_advice: `Restore baseline security control '${line}'.`,
        });
      } else if (impact === 'LOW') {
        improvements++;
      }
      i++;
    } else {
      const line = currLines[j];
      addedCount++;
      const [impact, desc, cat] = classifyLineRisk(line, true);
      lineDiff.push({
        change_type: 'ADDED',
        line_number: j + 1,
        content: line,
        security_impact: impact,
        impact_description: desc,
      });
      if (impact === 'CRITICAL' || impact === 'HIGH' || impact === 'MEDIUM') {
        semanticItems.push({
          category: cat,
          action: 'INTRODUCED_VIOLATION',
          severity: impact,
          description: `Newly added configuration line '${line}': ${desc}`,
          remediation_advice: `Revert or constrain '${line}' to adhere to least privilege.`,
        });
      }
      j++;
    }
  }

  while (i < n) {
    const line = baseLines[i];
    removedCount++;
    const [impact, desc, cat] = classifyLineRisk(line, false);
    lineDiff.push({ change_type: 'REMOVED', line_number: i + 1, content: line, security_impact: impact, impact_description: desc });
    if (impact === 'CRITICAL' || impact === 'HIGH') {
      semanticItems.push({
        category: cat,
        action: 'REMOVED_SECURITY_CONTROL',
        severity: impact,
        description: `Removed baseline hardening line '${line}': ${desc}`,
        remediation_advice: `Restore baseline security control '${line}'.`,
      });
    } else if (impact === 'LOW') {
      improvements++;
    }
    i++;
  }

  while (j < m) {
    const line = currLines[j];
    addedCount++;
    const [impact, desc, cat] = classifyLineRisk(line, true);
    lineDiff.push({ change_type: 'ADDED', line_number: j + 1, content: line, security_impact: impact, impact_description: desc });
    if (impact === 'CRITICAL' || impact === 'HIGH' || impact === 'MEDIUM') {
      semanticItems.push({
        category: cat,
        action: 'INTRODUCED_VIOLATION',
        severity: impact,
        description: `Newly added configuration line '${line}': ${desc}`,
        remediation_advice: `Revert or constrain '${line}' to adhere to least privilege.`,
      });
    }
    j++;
  }

  const criticals = semanticItems.filter((s) => s.severity === 'CRITICAL').length;
  const highs = semanticItems.filter((s) => s.severity === 'HIGH').length;
  const mediums = semanticItems.filter((s) => s.severity === 'MEDIUM').length;

  let overallSev: DriftReport['drift_severity'] = 'NONE';
  if (criticals > 0) overallSev = 'CRITICAL';
  else if (highs > 0) overallSev = 'HIGH';
  else if (mediums > 0) overallSev = 'MEDIUM';
  else if (addedCount > 0 || removedCount > 0) overallSev = 'LOW';

  return {
    vendor,
    hostname,
    total_added_lines: addedCount,
    total_removed_lines: removedCount,
    drift_severity: overallSev,
    security_regressions_detected: semanticItems.length,
    security_improvements_detected: improvements,
    semantic_drift: semanticItems,
    line_diff: lineDiff,
    summary: `Configuration drift analysis: ${addedCount} lines added, ${removedCount} lines removed. Detected ${semanticItems.length} security-impacting modifications (${criticals} critical, ${highs} high). Overall posture status: ${overallSev}.`,
  };
}
