"""Canonical Policy Graph (CPG) intermediate representation for multi-vendor network configs."""

from __future__ import annotations

import ipaddress
import re
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field

WEAK_CIPHERS = {"des", "3des", "des-cbc", "3des-cbc", "rc4", "null", "export", "blowfish", "arcfour"}
WEAK_HASHES = {"md5", "sha", "sha1", "sha-1", "hmac-md5", "hmac-sha1"}
WEAK_DH_GROUPS = {1, 2, 5}
WEAK_TLS_VERSIONS = {"1.0", "1.1", "sslv2", "sslv3", "tlsv1", "tlsv1.0", "tlsv1.1", "tls1.0", "tls1.1"}


def is_weak_crypto_tuple(
    protocol: str,
    version: str = "",
    cipher: str = "",
    hash_alg: str = "",
    dh_group: Optional[int] = None,
) -> tuple[bool, List[str]]:
    """Evaluate cryptographic parameters against sovereign baseline policy."""
    reasons: List[str] = []
    proto = protocol.upper().strip()
    ver = version.lower().strip()
    cip = cipher.lower().strip()
    hsh = hash_alg.lower().strip()

    if proto == "IKE" and ver in {"1", "v1", "ikev1", "isakmp"}:
        reasons.append("IKEv1 deprecated; enforce IKEv2")
    if proto == "SSH" and ver in {"1", "1.0", "1.5", "1.99", "v1", "sshv1"}:
        reasons.append("SSHv1 deprecated; enforce SSHv2")
    if proto == "TLS" and ver in WEAK_TLS_VERSIONS:
        reasons.append(f"Deprecated TLS/SSL version '{version}'; enforce TLS 1.2+")
    if proto == "SNMP" and ver in {"1", "2", "2c", "v1", "v2", "v2c"}:
        reasons.append(f"SNMPv{ver.lstrip('v')} lacks encryption/auth; enforce SNMPv3 authPriv")

    for token in re.split(r"[\s,;/]+", cip):
        if token in WEAK_CIPHERS:
            reasons.append(f"Weak cipher '{token}'")
            break

    for token in re.split(r"[\s,;/]+", hsh):
        if token in WEAK_HASHES:
            reasons.append(f"Weak integrity hash '{token}'")
            break

    if dh_group is not None and dh_group in WEAK_DH_GROUPS:
        reasons.append(f"Weak Diffie-Hellman group {dh_group} (< 2048-bit)")

    return bool(reasons), reasons


def normalize_cidr_token(token: str, mask: Optional[str] = None) -> str:
    """Normalize vendor network tokens ('any', '0/0', IP+netmask, IP+wildcard) to CIDR."""
    cleaned = token.strip().lower()
    if cleaned in {"any", "any4", "all", "0.0.0.0/0", "0.0.0.0/0.0.0.0", "internet", "*"}:
        return "0.0.0.0/0"
    if cleaned in {"any6", "::/0"}:
        return "::/0"

    if mask:
        mask_clean = mask.strip()
        try:
            # Standard dotted subnet mask (e.g., 255.255.255.0)
            net = ipaddress.ip_network(f"{token.strip()}/{mask_clean}", strict=False)
            return str(net)
        except ValueError:
            pass
        # Cisco wildcard mask (e.g., 0.0.0.255)
        try:
            parts = [int(p) for p in mask_clean.split(".")]
            if len(parts) == 4 and all(0 <= p <= 255 for p in parts):
                inverted = ".".join(str(255 - p) for p in parts)
                net = ipaddress.ip_network(f"{token.strip()}/{inverted}", strict=False)
                return str(net)
        except ValueError:
            pass

    if "/" in cleaned:
        try:
            return str(ipaddress.ip_network(cleaned, strict=False))
        except ValueError:
            return token.strip()

    try:
        ip = ipaddress.ip_address(cleaned)
        prefix = 32 if ip.version == 4 else 128
        return f"{ip}/{prefix}"
    except ValueError:
        return token.strip()


class CryptoProfile(BaseModel):
    """Normalized cryptographic suite configuration."""

    protocol: Literal["TLS", "IKE", "SSH", "SNMP"]
    version: str = ""
    cipher: str = ""
    hash: str = ""
    dh_group: Optional[int] = None
    is_weak: bool = False
    weakness_reasons: List[str] = Field(default_factory=list)
    raw_snippet: str = ""


class ManagementService(BaseModel):
    """Normalized device control-plane / management service status."""

    service: str
    enabled: bool = True
    port: Optional[int] = None
    version: str = ""
    is_cleartext: bool = False
    restricted_cidrs: List[str] = Field(default_factory=list)
    raw_snippet: str = ""


class NormalizedInterface(BaseModel):
    """Normalized network interface / zone binding."""

    name: str
    zone: Optional[str] = None
    ip_cidr: Optional[str] = None
    enabled: bool = True
    description: str = ""


class NormalizedRule(BaseModel):
    """Vendor-neutral firewall / ACL rule inside the Canonical Policy Graph."""

    rule_id: str
    rule_order: int = 0
    name: str = ""
    src_zones: List[str] = Field(default_factory=list)
    dst_zones: List[str] = Field(default_factory=list)
    src_cidrs: List[str] = Field(default_factory=list)
    dst_cidrs: List[str] = Field(default_factory=list)
    services: List[str] = Field(default_factory=list)
    ports: List[str] = Field(default_factory=list)
    action: Literal["ALLOW", "DENY", "DROP"] = "DENY"
    logging_enabled: bool = False
    is_negated: bool = False
    is_shadowed: bool = False
    shadowed_by: Optional[str] = None
    raw_redacted_snippet: str = ""


class NormalizedDevice(BaseModel):
    """Vendor-neutral Canonical Policy Graph (CPG) root object for a single device."""

    vendor: str
    hostname: str = "unknown"
    os_version: Optional[str] = None
    management_services: List[ManagementService] = Field(default_factory=list)
    aaa_configured: bool = False
    logging_configured: bool = False
    syslog_servers: List[str] = Field(default_factory=list)
    crypto_profiles: List[CryptoProfile] = Field(default_factory=list)
    interfaces: List[NormalizedInterface] = Field(default_factory=list)
    rules: List[NormalizedRule] = Field(default_factory=list)
    secrets_redacted_count: int = 0
    warnings: List[str] = Field(default_factory=list)
    metadata: Dict[str, Any] = Field(default_factory=dict)

    def management_flags(self) -> Dict[str, bool]:
        """Return summary boolean flags for core management protocols."""
        flags = {"ssh": False, "telnet": False, "http": False, "https": False, "snmp": False}
        for svc in self.management_services:
            key = svc.service.lower()
            if key in flags and svc.enabled:
                flags[key] = True
        return flags

