"""Check Point Gaia CLI ('show configuration') and SmartConsole JSON policy parser."""

from __future__ import annotations

import json
import re
from typing import Any, List

from backend.models.cpg import (
    CryptoProfile,
    ManagementService,
    NormalizedDevice,
    NormalizedInterface,
    NormalizedRule,
    is_weak_crypto_tuple,
    normalize_cidr_token,
)
from backend.parsers.base import (
    BaseConfigParser,
    CanonicalAAA,
    CanonicalRule,
    CanonicalService,
    ParsedConfig,
)


def _as_list(val: Any) -> List[str]:
    if val is None:
        return []
    if isinstance(val, list):
        return [str(v.get("name", v.get("ipv4-address", v))) if isinstance(v, dict) else str(v) for v in val]
    return [str(val)]


class CheckPointParser(BaseConfigParser):
    """Parser for Check Point Gaia CLI configurations and JSON access-rulebase exports."""

    def parse(self, raw_config: str) -> ParsedConfig:
        stripped = (raw_config or "").strip()
        if stripped.startswith("{") or stripped.startswith("["):
            try:
                payload = json.loads(stripped)
                return self._parse_json(payload)
            except json.JSONDecodeError:
                pass
        return self._parse_gaia_cli(raw_config or "")

    def _parse_json(self, payload: Any) -> ParsedConfig:
        data = payload if isinstance(payload, dict) else {"rulebase": payload}
        hostname = str(data.get("hostname") or data.get("name") or "checkpoint-gw")
        os_version = str(data.get("os_version") or data.get("version") or "Gaia R81.20")
        rulebase = data.get("rulebase") or data.get("rules") or []

        security_rules: List[CanonicalRule] = []
        services: List[CanonicalService] = []
        logging_servers: List[str] = list(data.get("syslog_servers", []))
        aaa = CanonicalAAA(aaa_model=bool(data.get("aaa_configured", False)))

        for idx, entry in enumerate(rulebase, start=1):
            if not isinstance(entry, dict):
                continue
            if entry.get("type") == "access-section" and isinstance(entry.get("rulebase"), list):
                nested = entry["rulebase"]
                for sub_idx, sub in enumerate(nested, start=1):
                    self._append_json_rule(security_rules, sub, f"CP-{idx}.{sub_idx}")
                continue
            self._append_json_rule(security_rules, entry, f"CP-{entry.get('rule-number', idx)}")

        for svc_item in data.get("management_services", []):
            if isinstance(svc_item, dict):
                services.append(
                    CanonicalService(
                        name=str(svc_item.get("service", svc_item.get("name", "unknown"))).lower(),
                        enabled=bool(svc_item.get("enabled", True)),
                        port=svc_item.get("port"),
                        properties={"version": svc_item.get("version", "")},
                    )
                )

        return ParsedConfig(
            vendor="checkpoint",
            device_type="firewall",
            hostname=hostname,
            os_version=os_version,
            security_rules=security_rules,
            services=services,
            aaa=aaa,
            logging_servers=logging_servers,
            metadata={"format": "json", "rule_count": len(security_rules)},
        )

    def _append_json_rule(self, out: List[CanonicalRule], entry: dict[str, Any], default_id: str) -> None:
        rule_name = str(entry.get("name") or default_id)
        action_raw = entry.get("action", "Drop")
        if isinstance(action_raw, dict):
            action_raw = action_raw.get("name", "Drop")
        action_l = str(action_raw).lower()
        action = "allow" if action_l in {"accept", "allow", "permit"} else ("drop" if action_l == "drop" else "deny")

        sources = _as_list(entry.get("source") or ["Any"])
        destinations = _as_list(entry.get("destination") or ["Any"])
        svcs = _as_list(entry.get("service") or ["Any"])
        track = entry.get("track", {})
        track_name = track.get("type", {}).get("name", "") if isinstance(track, dict) else str(track)
        negate_src = bool(entry.get("source-negate", False))
        negate_dst = bool(entry.get("destination-negate", False))

        src_any = any(s.lower() in {"any", "all", "0.0.0.0/0"} for s in sources)
        dst_any = any(d.lower() in {"any", "all", "0.0.0.0/0"} for d in destinations)
        svc_any = any(sv.lower() in {"any", "all"} for sv in svcs)
        is_any_any = bool(action == "allow" and src_any and dst_any and svc_any and not negate_src and not negate_dst)

        raw_flags = []
        if track_name.lower() in {"log", "detailed log", "full log"}:
            raw_flags.append("log")
        if negate_src or negate_dst:
            raw_flags.append("negate")

        out.append(
            CanonicalRule(
                rule_id=default_id,
                rule_name=rule_name,
                rule_type="security_policy",
                action=action,
                source_ips=sources,
                destination_ips=destinations,
                services=svcs,
                is_any_any=is_any_any,
                severity_hint="CRITICAL" if is_any_any else "MEDIUM",
                raw_text=f"rule {rule_name} src={sources} dst={destinations} svc={svcs} action={action} {' '.join(raw_flags)}".strip(),
                context=f"Check Point rule '{rule_name}' action {action} src={sources} dst={destinations}",
            )
        )

    def _parse_gaia_cli(self, raw_config: str) -> ParsedConfig:
        hostname = "checkpoint-gaia"
        interfaces: List[dict[str, Any]] = []
        services: List[CanonicalService] = []
        security_rules: List[CanonicalRule] = []
        logging_servers: List[str] = []
        snmp_communities: List[str] = []
        aaa = CanonicalAAA()

        for line in raw_config.splitlines():
            s = line.strip()
            if not s or s.startswith("#"):
                continue

            if s.startswith("set hostname "):
                hostname = s.split("set hostname ", 1)[1].strip()
            elif m := re.match(r"set interface\s+(\S+)\s+ipv4-address\s+(\S+)\s+mask-length\s+(\d+)", s, re.I):
                interfaces.append({"name": m.group(1), "ip_cidr": f"{m.group(2)}/{m.group(3)}", "enabled": True})
            elif re.match(r"set telnet on\b", s, re.I):
                services.append(CanonicalService(name="telnet", enabled=True, port=23, protocol="tcp"))
                security_rules.append(
                    CanonicalRule(
                        rule_id="CP-TELNET-ON",
                        rule_type="service",
                        action="allow",
                        severity_hint="CRITICAL",
                        raw_text=s,
                        context="Gaia cleartext Telnet enabled",
                    )
                )
            elif re.match(r"set web ssl-port\b", s, re.I):
                services.append(CanonicalService(name="https", enabled=True, port=443, protocol="tcp"))
            elif re.match(r"set web http\s+on\b|set http-server on\b", s, re.I):
                services.append(CanonicalService(name="http", enabled=True, port=80, protocol="tcp"))
            elif m := re.match(r"set snmp community\s+(\S+)", s, re.I):
                snmp_communities.append(m.group(1))
                services.append(CanonicalService(name="snmp", enabled=True, port=161, protocol="udp", properties={"version": "2c"}))
            elif m := re.match(r"add syslog log-remote-address\s+(\S+)", s, re.I):
                logging_servers.append(m.group(1))
            elif re.search(r"^add aaa (tacacs|radius)|^set tacacs_plus|^set aaa", s, re.I):
                aaa.aaa_model = True
            elif re.search(r"^set ssh version v2\b", s, re.I):
                services.append(CanonicalService(name="ssh", enabled=True, port=22, protocol="tcp", properties={"version": "2"}))
            elif m := re.match(r"add access-rule\s+name\s+\"?([^\"]+)\"?\s+source\s+(\S+)\s+destination\s+(\S+)\s+service\s+(\S+)\s+action\s+(\S+)", s, re.I):
                name, src, dst, svc, act = m.groups()
                act_l = act.lower()
                action = "allow" if act_l in {"accept", "allow", "permit"} else "drop"
                is_any_any = action == "allow" and src.lower() == "any" and dst.lower() == "any" and svc.lower() == "any"
                security_rules.append(
                    CanonicalRule(
                        rule_id=f"CP-CLI-{len(security_rules)+1}",
                        rule_name=name,
                        rule_type="security_policy",
                        action=action,
                        source_ips=[src],
                        destination_ips=[dst],
                        services=[svc],
                        is_any_any=is_any_any,
                        severity_hint="CRITICAL" if is_any_any else "MEDIUM",
                        raw_text=s,
                    )
                )

        return ParsedConfig(
            vendor="checkpoint",
            device_type="firewall",
            hostname=hostname,
            os_version="Gaia R81.x",
            interfaces=interfaces,
            security_rules=security_rules,
            services=services,
            aaa=aaa,
            logging_servers=logging_servers,
            snmp_communities=snmp_communities,
        )

    def _to_cpg(self, clean_config: str, secrets_redacted_count: int = 0) -> NormalizedDevice:
        device = super()._to_cpg(clean_config, secrets_redacted_count)
        stripped = clean_config.strip()
        crypto_profiles: List[CryptoProfile] = list(device.crypto_profiles)

        if stripped.startswith("{"):
            try:
                data = json.loads(stripped)
                for cp in data.get("crypto_profiles", []):
                    if isinstance(cp, dict):
                        proto = str(cp.get("protocol", "IKE")).upper()
                        if proto not in {"TLS", "IKE", "SSH", "SNMP"}:
                            proto = "IKE"
                        ver = str(cp.get("version", ""))
                        cip = str(cp.get("cipher", ""))
                        hsh = str(cp.get("hash", ""))
                        dh = cp.get("dh_group")
                        weak, reasons = is_weak_crypto_tuple(proto, ver, cip, hsh, dh)
                        crypto_profiles.append(
                            CryptoProfile(
                                protocol=proto,  # type: ignore[arg-type]
                                version=ver,
                                cipher=cip,
                                hash=hsh,
                                dh_group=dh,
                                is_weak=weak,
                                weakness_reasons=reasons,
                            )
                        )
            except json.JSONDecodeError:
                pass
        else:
            for line in clean_config.splitlines():
                s = line.strip()
                if re.search(r"set ssh version v1\b", s, re.I):
                    weak, reasons = is_weak_crypto_tuple("SSH", version="1")
                    crypto_profiles.append(CryptoProfile(protocol="SSH", version="1", is_weak=weak, weakness_reasons=reasons, raw_snippet=s))
                elif re.search(r"set ssl.*tlsv1\.0|set ssl.*sslv3", s, re.I):
                    weak, reasons = is_weak_crypto_tuple("TLS", version="1.0")
                    crypto_profiles.append(CryptoProfile(protocol="TLS", version="1.0", is_weak=weak, weakness_reasons=reasons, raw_snippet=s))

        if any(m.service == "snmp" and m.is_cleartext for m in device.management_services):
            weak, reasons = is_weak_crypto_tuple("SNMP", version="2c")
            crypto_profiles.append(CryptoProfile(protocol="SNMP", version="2c", is_weak=weak, weakness_reasons=reasons))

        device.crypto_profiles = crypto_profiles
        return device


checkpoint_parser = CheckPointParser()


def parse_checkpoint(config: str) -> list[dict[str, Any]]:
    parsed = checkpoint_parser.parse(config)
    return checkpoint_parser.extract_rules(parsed)

