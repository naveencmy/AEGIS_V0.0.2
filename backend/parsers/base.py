"""
AEGIS-NTRO — Canonical Security AST & CPG Base Parser Interface.
Defines normalized representations for Cisco, Palo Alto, Fortinet, Juniper, Check Point, and Cloud JSON configs.
"""

from abc import ABC, abstractmethod
from typing import Any, Optional

from pydantic import BaseModel, Field

from backend.models.cpg import (
    CryptoProfile,
    ManagementService,
    NormalizedDevice,
    NormalizedInterface,
    NormalizedRule,
    is_weak_crypto_tuple,
    normalize_cidr_token,
)
from backend.utils.validators import REDACTED_TOKEN, secret_scrubber, strip_model_control_tokens


class CanonicalService(BaseModel):
    name: str
    enabled: bool
    port: Optional[int] = None
    protocol: Optional[str] = None
    properties: dict[str, Any] = Field(default_factory=dict)


class CanonicalAAA(BaseModel):
    aaa_model: bool = False
    authentication_login: Optional[str] = None
    authentication_enable: Optional[str] = None
    accounting: bool = False
    exec_timeout_seconds: Optional[int] = None
    password_encryption_enabled: bool = False


class CanonicalCrypto(BaseModel):
    ike_version: Optional[str] = None
    encryption_algorithm: Optional[str] = None
    hash_algorithm: Optional[str] = None
    dh_group: Optional[int] = None
    is_fips_compliant: bool = True


class CanonicalRule(BaseModel):
    rule_id: str
    rule_name: Optional[str] = None
    rule_type: str  # acl | security_policy | nat | filter | service | snmp | auth | crypto
    action: str  # permit | deny | allow | drop | reject
    source_zones: list[str] = Field(default_factory=list)
    destination_zones: list[str] = Field(default_factory=list)
    source_ips: list[str] = Field(default_factory=list)
    destination_ips: list[str] = Field(default_factory=list)
    services: list[str] = Field(default_factory=list)
    is_any_any: bool = False
    severity_hint: str = "MEDIUM"  # CRITICAL | HIGH | MEDIUM | LOW
    raw_text: str = ""
    context: str = ""


class ParsedConfig(BaseModel):
    """Normalized Canonical Configuration Data Model across all vendors."""

    vendor: str
    device_type: str = "firewall"
    hostname: str = "unknown"
    os_version: Optional[str] = None
    interfaces: list[dict[str, Any]] = Field(default_factory=list)
    zones: list[str] = Field(default_factory=list)
    security_rules: list[CanonicalRule] = Field(default_factory=list)
    nat_rules: list[dict[str, Any]] = Field(default_factory=list)
    services: list[CanonicalService] = Field(default_factory=list)
    aaa: CanonicalAAA = Field(default_factory=CanonicalAAA)
    crypto: list[CanonicalCrypto] = Field(default_factory=list)
    logging_servers: list[str] = Field(default_factory=list)
    snmp_communities: list[str] = Field(default_factory=list)
    raw_sections: dict[str, str] = Field(default_factory=dict)
    unmapped_lines: list[str] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)


class BaseConfigParser(ABC):
    """Abstract Base Class for multi-vendor network device config parsers."""

    @abstractmethod
    def parse(self, raw_config: str) -> ParsedConfig:
        """Parse raw device configuration into normalized ParsedConfig schema."""
        pass

    def parse_cpg(self, raw_config: str) -> NormalizedDevice:
        """Scrub secrets, strip control tokens, and emit a NormalizedDevice CPG."""
        scrubbed, redacted_count = secret_scrubber.scrub(raw_config or "")
        clean_config = strip_model_control_tokens(scrubbed)
        return self._to_cpg(clean_config, redacted_count)

    def _to_cpg(self, clean_config: str, secrets_redacted_count: int = 0) -> NormalizedDevice:
        """Default adapter translating ParsedConfig into NormalizedDevice CPG."""
        parsed = self.parse(clean_config)
        mgmt_services: list[ManagementService] = []
        for svc in parsed.services:
            lname = svc.name.lower()
            is_cleartext = lname in {"telnet", "http"} or (lname == "snmp" and "v3" not in str(svc.properties).lower())
            mgmt_services.append(
                ManagementService(
                    service=lname,
                    enabled=svc.enabled,
                    port=svc.port,
                    version=str(svc.properties.get("version", "")),
                    is_cleartext=is_cleartext,
                    raw_snippet=f"{svc.name} enabled={svc.enabled}",
                )
            )

        if parsed.snmp_communities:
            has_snmp_svc = any(m.service == "snmp" for m in mgmt_services)
            if not has_snmp_svc:
                mgmt_services.append(
                    ManagementService(
                        service="snmp",
                        enabled=True,
                        port=161,
                        version="2c",
                        is_cleartext=True,
                        raw_snippet=f"snmp community configured ({REDACTED_TOKEN})",
                    )
                )

        crypto_profiles: list[CryptoProfile] = []
        for c in parsed.crypto:
            ver = c.ike_version or "1"
            cip = c.encryption_algorithm or ""
            hsh = c.hash_algorithm or ""
            weak, reasons = is_weak_crypto_tuple("IKE", ver, cip, hsh, c.dh_group)
            crypto_profiles.append(
                CryptoProfile(
                    protocol="IKE",
                    version=ver,
                    cipher=cip,
                    hash=hsh,
                    dh_group=c.dh_group,
                    is_weak=weak or (not c.is_fips_compliant),
                    weakness_reasons=reasons,
                )
            )

        norm_interfaces: list[NormalizedInterface] = [
            NormalizedInterface(
                name=str(iface.get("name", "unknown")),
                zone=iface.get("zone"),
                ip_cidr=iface.get("ip_cidr") or iface.get("ip"),
                enabled=bool(iface.get("enabled", True)),
            )
            for iface in parsed.interfaces
        ]

        norm_rules: list[NormalizedRule] = []
        order = 1
        for r in parsed.security_rules:
            if r.rule_type not in {"acl", "security_policy", "filter"}:
                continue
            action_l = r.action.lower()
            norm_action = "ALLOW" if action_l in {"permit", "allow", "accept"} else ("DROP" if action_l == "drop" else "DENY")
            src_cidrs = [normalize_cidr_token(s) for s in r.source_ips] or (["0.0.0.0/0"] if r.is_any_any else [])
            dst_cidrs = [normalize_cidr_token(d) for d in r.destination_ips] or (["0.0.0.0/0"] if r.is_any_any else [])
            norm_rules.append(
                NormalizedRule(
                    rule_id=r.rule_id,
                    rule_order=order,
                    name=r.rule_name or r.rule_id,
                    src_zones=r.source_zones,
                    dst_zones=r.destination_zones,
                    src_cidrs=src_cidrs,
                    dst_cidrs=dst_cidrs,
                    services=r.services or (["any"] if r.is_any_any else []),
                    ports=[],
                    action=norm_action,
                    logging_enabled="log" in r.raw_text.lower(),
                    is_negated="negate" in r.raw_text.lower(),
                    raw_redacted_snippet=r.raw_text,
                )
            )
            order += 1

        return NormalizedDevice(
            vendor=parsed.vendor,
            hostname=parsed.hostname,
            os_version=parsed.os_version,
            management_services=mgmt_services,
            aaa_configured=parsed.aaa.aaa_model,
            logging_configured=len(parsed.logging_servers) > 0,
            syslog_servers=parsed.logging_servers,
            crypto_profiles=crypto_profiles,
            interfaces=norm_interfaces,
            rules=norm_rules,
            secrets_redacted_count=secrets_redacted_count,
            metadata=parsed.metadata,
        )

    def extract_rules(self, parsed: ParsedConfig) -> list[dict[str, Any]]:
        """Extract flat security & filter rule objects for hybrid RAG audit evaluation."""
        rules = []
        for r in parsed.security_rules:
            rules.append({
                "rule_id": r.rule_id,
                "rule_name": r.rule_name,
                "rule_text": r.raw_text,
                "rule_type": r.rule_type,
                "severity_hint": r.severity_hint,
                "action": r.action,
                "is_any_any": r.is_any_any,
                "context": r.context or f"{r.rule_type.upper()} {r.action}: {r.raw_text}",
            })
        return rules
