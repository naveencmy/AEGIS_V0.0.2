"""
AEGIS-NTRO — Cisco IOS / ASA Enterprise Configuration Parser.
Extracts ACLs, Services (Telnet/SSH/HTTP/SNMP), AAA, Crypto (IKE/IPSec),
and Logging into Canonical Security AST Schema.
"""

from __future__ import annotations

import re
from typing import Any
from backend.models.cpg import (
    CryptoProfile,
    ManagementService,
    NormalizedDevice,
    NormalizedRule,
    is_weak_crypto_tuple,
    normalize_cidr_token,
)
from backend.parsers.base import (
    BaseConfigParser,
    CanonicalAAA,
    CanonicalCrypto,
    CanonicalRule,
    CanonicalService,
    ParsedConfig,
)


class CiscoIOSParser(BaseConfigParser):
    """Parser for Cisco IOS, IOS-XE, and ASA running-config format."""

    def parse(self, raw_config: str) -> ParsedConfig:
        hostname = "cisco-router"
        os_version = "Cisco IOS"
        interfaces: list[dict[str, Any]] = []
        security_rules: list[CanonicalRule] = []
        services: list[CanonicalService] = []
        aaa = CanonicalAAA()
        crypto_list: list[CanonicalCrypto] = []
        logging_servers: list[str] = []
        snmp_communities: list[str] = []
        unmapped_lines: list[str] = []

        lines = raw_config.splitlines()
        current_interface: dict[str, Any] | None = None

        for line in lines:
            s = line.strip()
            if not s or s.startswith("!"):
                continue

            # Hostname
            host_m = re.match(r"^hostname\s+(\S+)", s, re.I)
            if host_m:
                hostname = host_m.group(1)
                continue

            # Version
            ver_m = re.match(r"^version\s+(\S+)", s, re.I)
            if ver_m:
                os_version = f"Cisco IOS {ver_m.group(1)}"
                continue

            # AAA Configuration
            if re.search(r"^aaa\s+new-model", s, re.I):
                aaa.aaa_model = True
            elif re.search(r"^aaa\s+authentication\s+login", s, re.I):
                aaa.authentication_login = s
            elif re.search(r"^aaa\s+authentication\s+enable", s, re.I):
                aaa.authentication_enable = s
            elif re.search(r"^aaa\s+accounting", s, re.I):
                aaa.accounting = True
            elif re.search(r"^service\s+password-encryption", s, re.I):
                aaa.password_encryption_enabled = True
            elif re.search(r"^no\s+service\s+password-encryption", s, re.I):
                aaa.password_encryption_enabled = False
                security_rules.append(
                    CanonicalRule(
                        rule_id="CISCO-AUTH-PWD-ENC",
                        rule_type="auth",
                        action="deny",
                        severity_hint="HIGH",
                        raw_text=s,
                        context="Password encryption explicitly disabled (no service password-encryption) — violates NIST IA-5 and CIS 3.2.1",
                    )
                )

            # Exec Timeout
            exec_m = re.match(r"^exec-timeout\s+(\d+)\s*(\d*)", s, re.I)
            if exec_m:
                mins = int(exec_m.group(1))
                secs = int(exec_m.group(2)) if exec_m.group(2) else 0
                aaa.exec_timeout_seconds = mins * 60 + secs

            # Logging Servers
            log_m = re.match(r"^logging\s+host\s+(\S+)|^logging\s+server\s+(\S+)|^logging\s+(\d+\.\d+\.\d+\.\d+)", s, re.I)
            if log_m:
                srv = log_m.group(1) or log_m.group(2) or log_m.group(3)
                if srv:
                    logging_servers.append(srv)

            # SNMP Community Strings
            snmp_m = re.search(r"snmp-server\s+community\s+([^\s]+)", s, re.I)
            if snmp_m:
                comm = snmp_m.group(1)
                snmp_communities.append(comm)
                if comm.lower() in ["public", "private", "[redacted_secret]"]:
                    sev = "CRITICAL" if comm.lower() in ["public", "private"] else "HIGH"
                    label = comm.upper() if comm.lower() in ["public", "private"] else "V1_V2C"
                    security_rules.append(
                        CanonicalRule(
                            rule_id=f"CISCO-SNMP-{label}",
                            rule_type="snmp",
                            action="permit",
                            severity_hint=sev,
                            raw_text=s,
                            context=f"Insecure SNMPv1/v2c community string '{comm}' detected — migrate to SNMPv3 priv (NIST IA-5, SC-8, CIS 2.4.2)",
                        )
                    )

            # Telnet / Remote Management
            if re.search(r"^telnet\s+", s, re.I) or re.search(r"transport\s+input\s+.*telnet", s, re.I):
                services.append(CanonicalService(name="telnet", enabled=True, port=23, protocol="tcp"))
                security_rules.append(
                    CanonicalRule(
                        rule_id="CISCO-SVC-TELNET",
                        rule_type="service",
                        action="permit",
                        severity_hint="CRITICAL",
                        raw_text=s,
                        context="Cleartext Telnet management protocol enabled — violates NIST AC-17, IA-5 and CIS 2.1.1",
                    )
                )

            # SSH on any interface / open
            if re.search(r"^ssh\s+0\.0\.0\.0\s+0\.0\.0\.0", s, re.I):
                services.append(CanonicalService(name="ssh", enabled=True, port=22, protocol="tcp"))
                security_rules.append(
                    CanonicalRule(
                        rule_id="CISCO-SVC-SSH-WILDCARD",
                        rule_type="service",
                        action="permit",
                        severity_hint="HIGH",
                        raw_text=s,
                        context="SSH administrative access permitted from wildcard 0.0.0.0/0 — violates NIST AC-17 and CIS 3.3.1",
                    )
                )

            # Access Control Lists (Extended / Standard)
            # e.g., access-list OUTSIDE_IN extended permit ip any any
            # e.g., ip access-list extended DMZ ...
            acl_m = re.search(r"(?:access-list\s+(\S+)\s+(?:extended|standard)?\s*|(?:ip\s+access-list\s+extended\s+(\S+)))\s*(permit|deny)\s+(ip|tcp|udp|icmp|any)\s+(.+)", s, re.I)
            if acl_m:
                acl_name = acl_m.group(1) or acl_m.group(2) or "ACL"
                action = acl_m.group(3).lower()
                proto = acl_m.group(4)
                target = acl_m.group(5)

                is_any_any = bool(re.search(r"\bany\s+any\b", target, re.I) or re.search(r"0\.0\.0\.0\s+0\.0\.0\.0\s+0\.0\.0\.0\s+0\.0\.0\.0", target))
                sev = "CRITICAL" if (is_any_any and action == "permit") else "MEDIUM"
                context_msg = "Unrestricted wildcard permit ip any any violates perimeter flow enforcement (NIST AC-4, SC-7)" if is_any_any else f"Access rule {action.upper()} {proto} {target}"

                security_rules.append(
                    CanonicalRule(
                        rule_id=f"ACL-{acl_name}-{len(security_rules)+1}",
                        rule_name=acl_name,
                        rule_type="acl",
                        action=action,
                        is_any_any=is_any_any,
                        severity_hint=sev,
                        raw_text=s,
                        context=context_msg,
                    )
                )
                continue

            # Crypto Policies (IKE / IPsec)
            if re.search(r"crypto\s+ikev1\s+policy|crypto\s+isakmp\s+policy", s, re.I):
                crypto_list.append(CanonicalCrypto(ike_version="v1"))
            elif re.search(r"encryption\s+(des|3des)\b", s, re.I):
                security_rules.append(
                    CanonicalRule(
                        rule_id="CISCO-CRYPTO-WEAK-CIPHER",
                        rule_type="crypto",
                        action="permit",
                        severity_hint="HIGH",
                        raw_text=s,
                        context="Deprecated weak encryption cipher (DES/3DES) in crypto policy — violates NIST SC-13 and FIPS 140-3",
                    )
                )
            elif re.search(r"\bhash\s+md5\b", s, re.I):
                security_rules.append(
                    CanonicalRule(
                        rule_id="CISCO-CRYPTO-MD5",
                        rule_type="crypto",
                        action="permit",
                        severity_hint="HIGH",
                        raw_text=s,
                        context="Insecure MD5 cryptographic hash in IKE policy — violates NIST SC-13 and PCI-DSS 2.2.7",
                    )
                )
            elif re.search(r"\bgroup\s+[12]\b", s, re.I):
                security_rules.append(
                    CanonicalRule(
                        rule_id="CISCO-CRYPTO-WEAK-DH",
                        rule_type="crypto",
                        action="permit",
                        severity_hint="MEDIUM",
                        raw_text=s,
                        context="Weak Diffie-Hellman group (1/2) with < 2048-bit modulus — violates NIST SC-8",
                    )
                )

        return ParsedConfig(
            vendor="cisco_ios",
            device_type="router_firewall",
            hostname=hostname,
            os_version=os_version,
            interfaces=interfaces,
            security_rules=security_rules,
            services=services,
            aaa=aaa,
            crypto=crypto_list,
            logging_servers=logging_servers,
            snmp_communities=snmp_communities,
            metadata={"total_lines": len(lines)},
        )

    def _to_cpg(self, clean_config: str, secrets_redacted_count: int = 0) -> NormalizedDevice:
        device = super()._to_cpg(clean_config, secrets_redacted_count)
        crypto_profiles = list(device.crypto_profiles)
        mgmt_services = list(device.management_services)
        seen_mgmt = {m.service for m in mgmt_services}

        # Parse IKE/SSH/HTTP/SNMP/ACL lines directly from scrubbed config for complete CPG fidelity
        ike_enc, ike_hash, ike_dh = "", "", None
        in_isakmp = False
        parsed_rules: list[NormalizedRule] = []
        rule_order = 1

        for line in clean_config.splitlines():
            s = line.strip()
            if not s or s.startswith("!"):
                in_isakmp = False
                continue

            if re.match(r"crypto isakmp policy\b", s, re.I):
                in_isakmp = True
                ike_enc, ike_hash, ike_dh = "", "", None
                continue
            if in_isakmp:
                if re.match(r"^(?:encr(?:yption)?|hash|authentication|group|lifetime)\b", s, re.I):
                    if m := re.search(r"\bencr(?:yption)?\s+(\S+)", s, re.I):
                        ike_enc = m.group(1)
                    elif m := re.search(r"\bhash\s+(\S+)", s, re.I):
                        ike_hash = m.group(1)
                    elif m := re.search(r"\bgroup\s+(\d+)", s, re.I):
                        ike_dh = int(m.group(1))
                    continue
                else:
                    weak, reasons = is_weak_crypto_tuple("IKE", "1", ike_enc, ike_hash, ike_dh)
                    crypto_profiles.append(
                        CryptoProfile(
                            protocol="IKE",
                            version="1",
                            cipher=ike_enc,
                            hash=ike_hash,
                            dh_group=ike_dh,
                            is_weak=weak,
                            weakness_reasons=reasons,
                            raw_snippet=f"crypto isakmp policy encr={ike_enc} hash={ike_hash} group={ike_dh}",
                        )
                    )
                    in_isakmp = False

            if re.search(r"\bip ssh version\s+1(\.\d+)?\b", s, re.I):
                weak, reasons = is_weak_crypto_tuple("SSH", version="1")
                crypto_profiles.append(CryptoProfile(protocol="SSH", version="1", is_weak=weak, weakness_reasons=reasons, raw_snippet=s))
            elif re.search(r"\bip http server\b", s, re.I) and not s.lower().startswith("no "):
                if "http" not in seen_mgmt:
                    mgmt_services.append(ManagementService(service="http", enabled=True, port=80, is_cleartext=True, raw_snippet=s))
                    seen_mgmt.add("http")
            elif re.search(r"\btransport input\b.*\btelnet\b", s, re.I):
                if "telnet" not in seen_mgmt:
                    mgmt_services.append(ManagementService(service="telnet", enabled=True, port=23, is_cleartext=True, raw_snippet=s))
                    seen_mgmt.add("telnet")

            # Normalize numbered/named ACL entries with exact CIDRs and action
            _addr_pat = r"(?:any4?|host\s+\S+|\d+\.\d+\.\d+\.\d+(?:\s+\d+\.\d+\.\d+\.\d+)?|object-group\s+\S+|\S+)"
            if m := re.match(
                rf"^(?:access-list\s+(\S+)\s+(?:extended\s+)?)?(permit|deny)\s+(\S+)\s+({_addr_pat})\s+({_addr_pat})(.*)$",
                s,
                re.I,
            ):
                acl_id, act, proto, src_tok, dst_tok, tail = m.groups()
                src_parts = src_tok.split()
                dst_parts = dst_tok.split()
                src_cidr = normalize_cidr_token(src_parts[1] if src_parts[0].lower() == "host" and len(src_parts) > 1 else src_parts[0], src_parts[1] if len(src_parts) > 1 and src_parts[0].lower() != "host" else None)
                dst_cidr = normalize_cidr_token(dst_parts[1] if dst_parts[0].lower() == "host" and len(dst_parts) > 1 else dst_parts[0], dst_parts[1] if len(dst_parts) > 1 and dst_parts[0].lower() != "host" else None)
                ports = re.findall(r"\b(?:eq|gt|lt|range)\s+(\S+)", tail, re.I)
                parsed_rules.append(
                    NormalizedRule(
                        rule_id=f"CISCO-ACL-{acl_id or 'NAMED'}-{rule_order}",
                        rule_order=rule_order,
                        name=acl_id or f"acl-{rule_order}",
                        src_cidrs=[src_cidr],
                        dst_cidrs=[dst_cidr],
                        services=[proto.lower()],
                        ports=ports,
                        action="ALLOW" if act.lower() == "permit" else "DENY",
                        logging_enabled=bool(re.search(r"\blog(?:-input)?\b", s, re.I)),
                        raw_redacted_snippet=s,
                    )
                )
                rule_order += 1

        if in_isakmp:
            weak, reasons = is_weak_crypto_tuple("IKE", "1", ike_enc, ike_hash, ike_dh)
            crypto_profiles.append(
                CryptoProfile(
                    protocol="IKE",
                    version="1",
                    cipher=ike_enc,
                    hash=ike_hash,
                    dh_group=ike_dh,
                    is_weak=weak,
                    weakness_reasons=reasons,
                    raw_snippet=f"crypto isakmp policy encr={ike_enc} hash={ike_hash} group={ike_dh}",
                )
            )

        if any(m.service == "snmp" and m.is_cleartext for m in mgmt_services):
            weak, reasons = is_weak_crypto_tuple("SNMP", version="2c")
            crypto_profiles.append(CryptoProfile(protocol="SNMP", version="2c", is_weak=weak, weakness_reasons=reasons))

        device.management_services = mgmt_services
        device.crypto_profiles = crypto_profiles
        if parsed_rules:
            device.rules = parsed_rules
        return device


# Global singleton and helper function for backward compatibility
cisco_parser = CiscoIOSParser()


def parse_cisco(config: str) -> list[dict[str, Any]]:
    """Legacy helper returning flat rule list for backward compatibility."""
    parsed = cisco_parser.parse(config)
    return cisco_parser.extract_rules(parsed)


def parse_device_config(vendor: str, raw_config: str) -> list[dict[str, Any]]:
    """Universal dispatcher utilizing ParserService."""
    from backend.services.parser_service import parser_service
    parsed = parser_service.parse_config(vendor, raw_config)
    return parser_service.extract_rules(vendor, parsed)
