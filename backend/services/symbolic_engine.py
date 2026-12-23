"""Deterministic Symbolic Compliance Engine running on NormalizedDevice CPGs before LLM calls."""

from __future__ import annotations

import ipaddress
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field

from backend.models.cpg import NormalizedDevice, NormalizedRule


class SymbolicFinding(BaseModel):
    """Deterministic zero-hallucination finding generated directly from CPG invariants."""

    rule_id: str
    control_id: str
    framework: str = "NIST SP 800-53"
    crosswalk_ids: List[str] = Field(default_factory=list)
    severity: str
    title: str
    description: str
    config_excerpt: str = ""
    remediation_steps: str
    pre_check: str
    rollback: str
    verification_status: str = "DETERMINISTIC_VERIFIED"
    confidence: float = 1.0
    source: str = "symbolic_engine"


_VENDOR_REMEDIATION_TEMPLATES: Dict[str, Dict[str, Dict[str, str]]] = {
    "cisco_ios": {
        "telnet": {
            "pre_check": "show ip ssh && show running-config | include aaa new-model|username",
            "fix": "conf t\n line vty 0 15\n  transport input ssh\n end",
            "rollback": "conf t\n line vty 0 15\n  transport input telnet ssh\n end",
        },
        "http": {
            "pre_check": "show ip http server status && show crypto pki certificates",
            "fix": "conf t\n no ip http server\n ip http secure-server\n end",
            "rollback": "conf t\n ip http server\n end",
        },
        "snmp": {
            "pre_check": "show snmp group && show snmp user",
            "fix": "conf t\n no snmp-server community <REDACTED>\n snmp-server group AEGIS-V3 v3 priv\n end",
            "rollback": "conf t\n no snmp-server group AEGIS-V3\n end",
        },
        "aaa": {
            "pre_check": "show running-config | include username|tacacs|radius",
            "fix": "conf t\n aaa new-model\n aaa authentication login default group tacacs+ local\n end",
            "rollback": "conf t\n no aaa new-model\n end",
        },
        "logging": {
            "pre_check": "show logging | include Trap logging",
            "fix": "conf t\n logging host <SIEM_IP>\n logging trap informational\n end",
            "rollback": "conf t\n no logging host <SIEM_IP>\n end",
        },
    },
    "juniper": {
        "telnet": {
            "pre_check": "show configuration system services ssh",
            "fix": "delete system services telnet\ncommit confirmed 2",
            "rollback": "rollback 1 && commit",
        },
        "http": {
            "pre_check": "show configuration system services web-management https",
            "fix": "delete system services web-management http\ncommit confirmed 2",
            "rollback": "rollback 1 && commit",
        },
        "snmp": {
            "pre_check": "show configuration snmp v3",
            "fix": "delete snmp community\nset snmp v3 usm local-engine user aegis-mon authentication-sha256\ncommit confirmed 2",
            "rollback": "rollback 1 && commit",
        },
        "aaa": {
            "pre_check": "show configuration system login user",
            "fix": "set system authentication-order [ tacplus password ]\ncommit confirmed 2",
            "rollback": "rollback 1 && commit",
        },
        "logging": {
            "pre_check": "show configuration system syslog",
            "fix": "set system syslog host <SIEM_IP> any notice\ncommit confirmed 2",
            "rollback": "rollback 1 && commit",
        },
    },
}

_DEFAULT_REMEDIATION = {
    "pre_check": "Verify out-of-band console/SSHv2 session and active admin credentials before applying change",
    "fix": "Disable cleartext control-plane service, enforce SSHv2/TLS 1.2+/SNMPv3 authPriv, and commit with automatic rollback timer",
    "rollback": "Restore pre-change checkpoint snapshot via device configuration rollback",
}


def _cidr_covers(broad_list: List[str], narrow_list: List[str]) -> bool:
    """Return True if at least one CIDR in broad_list covers EVERY CIDR in narrow_list."""
    broad = broad_list or ["0.0.0.0/0"]
    narrow = narrow_list or ["0.0.0.0/0"]
    if any(b.lower() in {"any", "all", "0.0.0.0/0", "*"} for b in broad):
        return True

    broad_nets: List[ipaddress._BaseNetwork] = []
    for b in broad:
        try:
            broad_nets.append(ipaddress.ip_network(b, strict=False))
        except ValueError:
            pass

    for n in narrow:
        if n.lower() in {"any", "all", "0.0.0.0/0", "*"}:
            return False
        if any(b.lower() == n.lower() for b in broad):
            continue
        try:
            n_net = ipaddress.ip_network(n, strict=False)
        except ValueError:
            return False
        if not any(b_net.version == n_net.version and n_net.subnet_of(b_net) for b_net in broad_nets):  # type: ignore[arg-type]
            return False
    return True


def _zones_cover(broad_zones: List[str], narrow_zones: List[str]) -> bool:
    if not broad_zones or any(z.lower() in {"any", "all", "*"} for z in broad_zones):
        return True
    if not narrow_zones:
        return True
    bset = {z.lower() for z in broad_zones}
    return all(z.lower() in bset for z in narrow_zones)


def _services_cover(broad_svcs: List[str], narrow_svcs: List[str]) -> bool:
    broad = {s.lower() for s in broad_svcs if s}
    narrow = {s.lower() for s in narrow_svcs if s}
    if not broad or broad & {"any", "all", "ip", "-1", "*"}:
        return True
    if not narrow:
        return False
    return narrow.issubset(broad)


class SymbolicEngine:
    """Runs deterministic policy, crypto, and shadowing checks against a NormalizedDevice CPG."""

    def _template(self, vendor: str, topic: str) -> Dict[str, str]:
        return _VENDOR_REMEDIATION_TEMPLATES.get(vendor, {}).get(topic, _DEFAULT_REMEDIATION)

    def evaluate(self, device: NormalizedDevice) -> List[SymbolicFinding]:
        """Evaluate all deterministic compliance invariants and mutate shadow markers on CPG rules."""
        findings: List[SymbolicFinding] = []
        vendor = device.vendor

        # 1. Cleartext management planes (Telnet, HTTP, SNMPv1/v2c)
        for svc in device.management_services:
            if not svc.enabled:
                continue
            sname = svc.service.lower()
            if sname == "telnet":
                tpl = self._template(vendor, "telnet")
                findings.append(
                    SymbolicFinding(
                        rule_id=f"SYM-{vendor.upper()}-TELNET",
                        control_id="IA-5(1)",
                        framework="NIST SP 800-53",
                        crosswalk_ids=["NET-DEV-000030", "CIS-4.5", "ISO-A.8.24", "PCI-2.2.7"],
                        severity="CRITICAL",
                        title="Cleartext Telnet Management Plane Enabled",
                        description=(
                            f"Device '{device.hostname}' ({vendor}) exposes cleartext Telnet (TCP/23) on control plane, "
                            "allowing credential interception in transit."
                        ),
                        config_excerpt=svc.raw_snippet or "telnet enabled",
                        remediation_steps=tpl["fix"],
                        pre_check=tpl["pre_check"],
                        rollback=tpl["rollback"],
                    )
                )
            elif sname == "http":
                tpl = self._template(vendor, "http")
                findings.append(
                    SymbolicFinding(
                        rule_id=f"SYM-{vendor.upper()}-HTTP",
                        control_id="SC-8",
                        framework="NIST SP 800-53",
                        crosswalk_ids=["NET-DEV-000040", "CIS-3.10", "PCI-2.2.7"],
                        severity="HIGH",
                        title="Unencrypted HTTP Management Interface Enabled",
                        description=(
                            f"Device '{device.hostname}' ({vendor}) permits plaintext HTTP (TCP/80) administrative access "
                            "instead of TLS 1.2+ HTTPS."
                        ),
                        config_excerpt=svc.raw_snippet or "http enabled",
                        remediation_steps=tpl["fix"],
                        pre_check=tpl["pre_check"],
                        rollback=tpl["rollback"],
                    )
                )
            elif sname == "snmp" and svc.is_cleartext:
                tpl = self._template(vendor, "snmp")
                findings.append(
                    SymbolicFinding(
                        rule_id=f"SYM-{vendor.upper()}-SNMPV2C",
                        control_id="IA-5",
                        framework="NIST SP 800-53",
                        crosswalk_ids=["NET-DEV-000120", "CIS-4.1", "PCI-2.2.6"],
                        severity="HIGH",
                        title="Cleartext SNMPv1/v2c Community Authentication Configured",
                        description=(
                            f"Device '{device.hostname}' ({vendor}) uses SNMPv{svc.version or '2c'} without SNMPv3 authPriv encryption."
                        ),
                        config_excerpt=svc.raw_snippet or "snmp community [REDACTED_SECRET]",
                        remediation_steps=tpl["fix"],
                        pre_check=tpl["pre_check"],
                        rollback=tpl["rollback"],
                    )
                )

        # 2. Overly permissive ANY -> ANY ALLOW rules
        for rule in device.rules:
            if rule.action != "ALLOW" or rule.is_negated:
                continue
            src_any = any(c in {"0.0.0.0/0", "::/0", "any", "all"} for c in rule.src_cidrs)
            dst_any = any(c in {"0.0.0.0/0", "::/0", "any", "all"} for c in rule.dst_cidrs)
            svc_any = not rule.services or any(s.lower() in {"any", "all", "ip", "-1"} for s in rule.services)
            if src_any and dst_any and svc_any:
                findings.append(
                    SymbolicFinding(
                        rule_id=f"SYM-{rule.rule_id}-ANY-ANY",
                        control_id="SC-7",
                        framework="NIST SP 800-53",
                        crosswalk_ids=["AC-4", "NET-FW-000010", "CIS-12.2", "PCI-1.2.1"],
                        severity="CRITICAL",
                        title=f"Unrestricted Any-to-Any Permit Rule ({rule.name or rule.rule_id})",
                        description=(
                            f"Rule '{rule.name or rule.rule_id}' allows all traffic from 0.0.0.0/0 to 0.0.0.0/0 across any service, "
                            "violating default-deny perimeter segmentation."
                        ),
                        config_excerpt=rule.raw_redacted_snippet,
                        remediation_steps=f"Replace broad rule '{rule.name or rule.rule_id}' with explicit source/destination CIDR & port allow-lists before removing the permissive rule.",
                        pre_check="Capture active session table / hit-count counters for the rule to ensure zero critical outage before narrowing scope.",
                        rollback=f"Re-insert rule '{rule.name or rule.rule_id}' at rule_order={rule.rule_order} or issue config rollback.",
                    )
                )

        # 3. Rule Shadowing Detection (earlier broad rule masks later specific rule)
        ordered = sorted(device.rules, key=lambda r: r.rule_order)
        for idx, later in enumerate(ordered):
            if later.is_negated:
                continue
            for earlier in ordered[:idx]:
                if earlier.is_negated:
                    continue
                if (
                    _zones_cover(earlier.src_zones, later.src_zones)
                    and _zones_cover(earlier.dst_zones, later.dst_zones)
                    and _cidr_covers(earlier.src_cidrs, later.src_cidrs)
                    and _cidr_covers(earlier.dst_cidrs, later.dst_cidrs)
                    and _services_cover(earlier.services, later.services)
                ):
                    later.is_shadowed = True
                    later.shadowed_by = earlier.rule_id
                    findings.append(
                        SymbolicFinding(
                            rule_id=f"SYM-SHADOW-{later.rule_id}",
                            control_id="AC-4",
                            framework="NIST SP 800-53",
                            crosswalk_ids=["SC-7", "NET-FW-000025", "CIS-4.4", "PCI-1.2.1"],
                            severity="HIGH" if earlier.action == "ALLOW" and later.action in {"DENY", "DROP"} else "MEDIUM",
                            title=f"Shadowed Security Rule Detected ({later.name or later.rule_id})",
                            description=(
                                f"Rule '{later.name or later.rule_id}' ({later.action}) is completely shadowed by earlier broader rule "
                                f"'{earlier.name or earlier.rule_id}' ({earlier.action}) at order {earlier.rule_order}, making the later rule unreachable."
                            ),
                            config_excerpt=f"Earlier: {earlier.raw_redacted_snippet} | Shadowed: {later.raw_redacted_snippet}",
                            remediation_steps=f"Reorder specific rule '{later.name or later.rule_id}' above '{earlier.name or earlier.rule_id}' or remove the shadowed entry after traffic validation.",
                            pre_check="Verify rule hit-counters and policy verification simulation before reordering rulebase.",
                            rollback="Restore original rule sequence index prior to modification.",
                        )
                    )
                    break

        # 4. Weak Cryptography (IKEv1, DH 1/2/5, SHA-1, MD5, DES/3DES, TLS < 1.2, SSHv1)
        for idx, cp in enumerate(device.crypto_profiles, start=1):
            if not cp.is_weak:
                continue
            reasons = "; ".join(cp.weakness_reasons) if cp.weakness_reasons else "Deprecated cryptographic suite"
            findings.append(
                SymbolicFinding(
                    rule_id=f"SYM-CRYPTO-{cp.protocol}-{idx}",
                    control_id="SC-13",
                    framework="NIST SP 800-53",
                    crosswalk_ids=["SC-8", "NET-DEV-000140", "CIS-3.10", "PCI-2.2.7"],
                    severity="HIGH",
                    title=f"Weak Cryptographic Profile ({cp.protocol} {cp.version})".strip(),
                    description=f"Weak cryptographic parameters detected on {cp.protocol}: {reasons}.",
                    config_excerpt=cp.raw_snippet or f"{cp.protocol} v{cp.version} cipher={cp.cipher} hash={cp.hash} dh={cp.dh_group}",
                    remediation_steps=f"Upgrade {cp.protocol} profile to FIPS 140-3 approved suite (AES-256-GCM, SHA-256+, DH Group >= 14 / ECDH, TLS 1.2+, SSHv2).",
                    pre_check=f"Verify peer VPN/SSH/TLS endpoint capability supports AES-256-GCM/SHA-256/DH-14+ before cutting over {cp.protocol}.",
                    rollback=f"Re-enable previous {cp.protocol} proposal temporarily only within approved change window if peer handshake fails.",
                )
            )

        # 5. Missing AAA, centralized syslog, and unlogged ALLOW rules
        if not device.aaa_configured:
            tpl = self._template(vendor, "aaa")
            findings.append(
                SymbolicFinding(
                    rule_id=f"SYM-{vendor.upper()}-NO-AAA",
                    control_id="IA-2",
                    framework="NIST SP 800-53",
                    crosswalk_ids=["AC-2", "NET-DEV-000010", "CIS-5.4", "ISO-A.8.5"],
                    severity="HIGH",
                    title="Centralized AAA Authentication Not Configured",
                    description=f"Device '{device.hostname}' ({vendor}) lacks centralized RADIUS/TACACS+ AAA configuration.",
                    config_excerpt="aaa_configured=False",
                    remediation_steps=tpl["fix"],
                    pre_check=tpl["pre_check"],
                    rollback=tpl["rollback"],
                )
            )

        if not device.logging_configured:
            tpl = self._template(vendor, "logging")
            findings.append(
                SymbolicFinding(
                    rule_id=f"SYM-{vendor.upper()}-NO-SYSLOG",
                    control_id="AU-2",
                    framework="NIST SP 800-53",
                    crosswalk_ids=["AU-4", "NET-DEV-000100", "CIS-8.2", "PCI-10.2"],
                    severity="HIGH",
                    title="Centralized Syslog Telemetry Not Configured",
                    description=f"Device '{device.hostname}' ({vendor}) does not forward security logs to a remote SIEM/syslog collector.",
                    config_excerpt="logging_configured=False",
                    remediation_steps=tpl["fix"],
                    pre_check=tpl["pre_check"],
                    rollback=tpl["rollback"],
                )
            )

        unlogged_allows = [r for r in device.rules if r.action == "ALLOW" and not r.logging_enabled]
        if unlogged_allows:
            sample = ", ".join(r.rule_id for r in unlogged_allows[:5])
            findings.append(
                SymbolicFinding(
                    rule_id=f"SYM-{vendor.upper()}-UNLOGGED-ALLOW",
                    control_id="AU-12",
                    framework="NIST SP 800-53",
                    crosswalk_ids=["AU-2", "NET-FW-000090", "CIS-8.5", "PCI-10.2.1"],
                    severity="MEDIUM",
                    title=f"ALLOW Rules Missing Session Logging ({len(unlogged_allows)} rules)",
                    description=f"Permit rules ({sample}) lack explicit traffic logging, creating blind spots during forensic investigations.",
                    config_excerpt=unlogged_allows[0].raw_redacted_snippet,
                    remediation_steps="Enable session-end / ACL match logging on all permit rules and forward events to SIEM.",
                    pre_check="Confirm syslog buffer/CPU utilization headroom before enabling high-volume permit rule logging.",
                    rollback="Disable verbose logging on high-throughput rules if CPU exceeds safe threshold.",
                )
            )

        return findings


symbolic_engine = SymbolicEngine()

