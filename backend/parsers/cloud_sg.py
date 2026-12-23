"""Cloud-Native Security Group & Firewall JSON parser (AWS Security Group, Azure NSG, GCP Firewall)."""

from __future__ import annotations

import json
from typing import Any, Dict, List

from backend.models.cpg import (
    NormalizedDevice,
    NormalizedRule,
    normalize_cidr_token,
)
from backend.parsers.base import (
    BaseConfigParser,
    CanonicalAAA,
    CanonicalRule,
    ParsedConfig,
)


def _format_port_range(from_port: Any, to_port: Any, proto: str) -> str:
    if proto in {"-1", "all", "*"}:
        return "any"
    if from_port is None and to_port is None:
        return proto or "any"
    if from_port == to_port or to_port is None:
        return f"{proto}/{from_port}"
    return f"{proto}/{from_port}-{to_port}"


class CloudSGParser(BaseConfigParser):
    """Unified parser for AWS Security Groups, Azure NSGs, and GCP VPC Firewall JSON."""

    def parse(self, raw_config: str) -> ParsedConfig:
        try:
            payload = json.loads((raw_config or "{}").strip())
        except json.JSONDecodeError:
            return ParsedConfig(
                vendor="cloud_sg",
                device_type="cloud_firewall",
                hostname="invalid-cloud-json",
                unmapped_lines=[(raw_config or "")[:200]],
            )

        provider, hostname, rules, norm_rules, logging_configured = self._parse_payload(payload)
        return ParsedConfig(
            vendor="cloud_sg",
            device_type="cloud_firewall",
            hostname=hostname,
            os_version=provider,
            security_rules=rules,
            aaa=CanonicalAAA(aaa_model=True),  # Cloud IAM controls plane access
            logging_servers=["cloud-flow-logs"] if logging_configured else [],
            metadata={"cloud_provider": provider, "normalized_rule_count": len(norm_rules)},
        )

    def _to_cpg(self, clean_config: str, secrets_redacted_count: int = 0) -> NormalizedDevice:
        try:
            payload = json.loads(clean_config.strip() or "{}")
        except json.JSONDecodeError:
            return NormalizedDevice(
                vendor="cloud_sg",
                hostname="invalid-cloud-json",
                secrets_redacted_count=secrets_redacted_count,
                warnings=["Invalid JSON payload"],
            )

        provider, hostname, _, norm_rules, logging_configured = self._parse_payload(payload)
        return NormalizedDevice(
            vendor="cloud_sg",
            hostname=hostname,
            os_version=provider,
            management_services=[],
            aaa_configured=True,
            logging_configured=logging_configured,
            syslog_servers=["cloud-flow-logs"] if logging_configured else [],
            crypto_profiles=[],
            interfaces=[],
            rules=norm_rules,
            secrets_redacted_count=secrets_redacted_count,
            metadata={"cloud_provider": provider},
        )

    def _parse_payload(
        self, payload: Any
    ) -> tuple[str, str, List[CanonicalRule], List[NormalizedRule], bool]:
        # 1. AWS Security Group schema
        if isinstance(payload, dict) and ("SecurityGroups" in payload or "IpPermissions" in payload):
            sgs = payload.get("SecurityGroups", [payload])
            hostname = str(sgs[0].get("GroupName") or sgs[0].get("GroupId") or "aws-security-group") if sgs else "aws-sg"
            logging_configured = bool(payload.get("flow_logs_enabled", False))
            c_rules: List[CanonicalRule] = []
            n_rules: List[NormalizedRule] = []
            order = 1
            for sg in sgs:
                gid = sg.get("GroupId", "sg")
                for direction_key, direction_zone in [("IpPermissions", "ingress"), ("IpPermissionsEgress", "egress")]:
                    for perm in sg.get(direction_key, []):
                        proto = str(perm.get("IpProtocol", "-1"))
                        from_p = perm.get("FromPort")
                        to_p = perm.get("ToPort")
                        port_spec = _format_port_range(from_p, to_p, proto)
                        cidrs = [r.get("CidrIp") for r in perm.get("IpRanges", []) if r.get("CidrIp")]
                        cidrs += [r.get("CidrIpv6") for r in perm.get("Ipv6Ranges", []) if r.get("CidrIpv6")]
                        if not cidrs:
                            cidrs = ["0.0.0.0/0"] if proto == "-1" else ["10.0.0.0/8"]
                        norm_cidrs = [normalize_cidr_token(c) for c in cidrs]
                        is_any_any = direction_zone == "ingress" and "0.0.0.0/0" in norm_cidrs and port_spec == "any"
                        rid = f"AWS-{gid}-{direction_zone.upper()}-{order}"
                        c_rules.append(
                            CanonicalRule(
                                rule_id=rid,
                                rule_name=rid,
                                rule_type="security_policy",
                                action="allow",
                                source_zones=["external" if direction_zone == "ingress" else "internal"],
                                destination_zones=["internal" if direction_zone == "ingress" else "external"],
                                source_ips=norm_cidrs if direction_zone == "ingress" else ["any"],
                                destination_ips=["any"] if direction_zone == "ingress" else norm_cidrs,
                                services=[port_spec],
                                is_any_any=is_any_any,
                                severity_hint="CRITICAL" if is_any_any else "MEDIUM",
                                raw_text=f"aws_sg {gid} {direction_zone} proto={proto} ports={port_spec} cidrs={norm_cidrs}",
                            )
                        )
                        n_rules.append(
                            NormalizedRule(
                                rule_id=rid,
                                rule_order=order,
                                name=rid,
                                src_zones=["external" if direction_zone == "ingress" else "vpc"],
                                dst_zones=["vpc" if direction_zone == "ingress" else "external"],
                                src_cidrs=norm_cidrs if direction_zone == "ingress" else ["0.0.0.0/0"],
                                dst_cidrs=["0.0.0.0/0"] if direction_zone == "ingress" else norm_cidrs,
                                services=[port_spec],
                                ports=[port_spec],
                                action="ALLOW",
                                logging_enabled=logging_configured,
                                raw_redacted_snippet=f"aws_sg {gid} {direction_zone} {port_spec} {norm_cidrs}",
                            )
                        )
                        order += 1
            return "AWS-EC2-SG", hostname, c_rules, n_rules, logging_configured

        # 2. Azure NSG schema
        if isinstance(payload, dict) and (
            "securityRules" in payload or ("properties" in payload and isinstance(payload["properties"], dict) and "securityRules" in payload["properties"])
        ):
            props = payload.get("properties", payload)
            hostname = str(payload.get("name") or "azure-nsg")
            logging_configured = bool(props.get("flowLogs") or payload.get("flow_logs_enabled", False))
            raw_rules = sorted(props.get("securityRules", []), key=lambda x: int(x.get("priority", 1000)))
            c_rules = []
            n_rules = []
            for order, item in enumerate(raw_rules, start=1):
                rprops = item.get("properties", item)
                rname = str(item.get("name") or f"azure-rule-{order}")
                access = str(rprops.get("access", "Deny")).lower()
                action = "ALLOW" if access == "allow" else "DENY"
                direction = str(rprops.get("direction", "Inbound")).lower()
                proto = str(rprops.get("protocol", "*"))
                srcs = rprops.get("sourceAddressPrefixes") or ([rprops["sourceAddressPrefix"]] if rprops.get("sourceAddressPrefix") else ["*"])
                dsts = rprops.get("destinationAddressPrefixes") or ([rprops["destinationAddressPrefix"]] if rprops.get("destinationAddressPrefix") else ["*"])
                dports = rprops.get("destinationPortRanges") or ([rprops["destinationPortRange"]] if rprops.get("destinationPortRange") else ["*"])
                norm_srcs = [normalize_cidr_token(s) for s in srcs]
                norm_dsts = [normalize_cidr_token(d) for d in dsts]
                svcs = ["any" if p in {"*", "any"} and proto in {"*", "Any"} else f"{proto}/{p}" for p in dports]
                is_any_any = action == "ALLOW" and "0.0.0.0/0" in norm_srcs and "0.0.0.0/0" in norm_dsts and "any" in svcs
                rid = f"AZ-NSG-{rname}"
                c_rules.append(
                    CanonicalRule(
                        rule_id=rid,
                        rule_name=rname,
                        rule_type="security_policy",
                        action="allow" if action == "ALLOW" else "deny",
                        source_zones=[direction],
                        source_ips=norm_srcs,
                        destination_ips=norm_dsts,
                        services=svcs,
                        is_any_any=is_any_any,
                        severity_hint="CRITICAL" if is_any_any else "MEDIUM",
                        raw_text=f"azure_nsg {rname} prio={rprops.get('priority')} {action} src={norm_srcs} dst={norm_dsts} svc={svcs}",
                    )
                )
                n_rules.append(
                    NormalizedRule(
                        rule_id=rid,
                        rule_order=order,
                        name=rname,
                        src_zones=[direction],
                        dst_zones=["vnet"],
                        src_cidrs=norm_srcs,
                        dst_cidrs=norm_dsts,
                        services=svcs,
                        ports=[str(p) for p in dports],
                        action=action,  # type: ignore[arg-type]
                        logging_enabled=logging_configured,
                        raw_redacted_snippet=f"azure_nsg {rname} prio={rprops.get('priority')} {action}",
                    )
                )
            return "Azure-NSG", hostname, c_rules, n_rules, logging_configured

        # 3. GCP VPC Firewall JSON (single rule dict, {"items": [...]}, or list)
        gcp_items: List[Dict[str, Any]] = []
        hostname = "gcp-vpc-firewall"
        if isinstance(payload, list):
            gcp_items = [x for x in payload if isinstance(x, dict)]
        elif isinstance(payload, dict):
            hostname = str(payload.get("network") or payload.get("name") or hostname)
            gcp_items = payload.get("items") or payload.get("rules") or ([payload] if ("allowed" in payload or "denied" in payload) else [])

        gcp_items = sorted(gcp_items, key=lambda x: int(x.get("priority", 1000)))
        c_rules = []
        n_rules = []
        any_logged = False
        for order, item in enumerate(gcp_items, start=1):
            if item.get("disabled"):
                continue
            rname = str(item.get("name") or f"gcp-fw-{order}")
            is_allow = "allowed" in item
            action = "ALLOW" if is_allow else "DENY"
            rules_spec = item.get("allowed") or item.get("denied") or []
            svcs: List[str] = []
            ports: List[str] = []
            for spec in rules_spec:
                proto = str(spec.get("IPProtocol", "all"))
                spec_ports = spec.get("ports", [])
                if not spec_ports:
                    svcs.append("any" if proto == "all" else proto)
                else:
                    for p in spec_ports:
                        svcs.append(f"{proto}/{p}")
                        ports.append(str(p))
            norm_srcs = [normalize_cidr_token(s) for s in (item.get("sourceRanges") or ["0.0.0.0/0"])]
            norm_dsts = [normalize_cidr_token(d) for d in (item.get("destinationRanges") or ["0.0.0.0/0"])]
            log_on = bool(item.get("logConfig", {}).get("enable", False))
            if log_on:
                any_logged = True
            is_any_any = action == "ALLOW" and "0.0.0.0/0" in norm_srcs and "0.0.0.0/0" in norm_dsts and ("any" in svcs or "all" in svcs)
            rid = f"GCP-FW-{rname}"
            c_rules.append(
                CanonicalRule(
                    rule_id=rid,
                    rule_name=rname,
                    rule_type="security_policy",
                    action="allow" if action == "ALLOW" else "deny",
                    source_ips=norm_srcs,
                    destination_ips=norm_dsts,
                    services=svcs,
                    is_any_any=is_any_any,
                    severity_hint="CRITICAL" if is_any_any else "MEDIUM",
                    raw_text=f"gcp_fw {rname} prio={item.get('priority', 1000)} {action} src={norm_srcs} dst={norm_dsts} svc={svcs}",
                )
            )
            n_rules.append(
                NormalizedRule(
                    rule_id=rid,
                    rule_order=order,
                    name=rname,
                    src_zones=[str(item.get("direction", "INGRESS")).lower()],
                    dst_zones=["vpc"],
                    src_cidrs=norm_srcs,
                    dst_cidrs=norm_dsts,
                    services=svcs,
                    ports=ports,
                    action=action,  # type: ignore[arg-type]
                    logging_enabled=log_on,
                    raw_redacted_snippet=f"gcp_fw {rname} prio={item.get('priority', 1000)} {action}",
                )
            )
        return "GCP-VPC-FW", hostname, c_rules, n_rules, any_logged


cloud_sg_parser = CloudSGParser()


def parse_cloud_sg(config: str) -> list[dict[str, Any]]:
    parsed = cloud_sg_parser.parse(config)
    return cloud_sg_parser.extract_rules(parsed)

