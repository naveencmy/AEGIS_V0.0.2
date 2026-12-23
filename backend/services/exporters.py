"""Enterprise & Defense Compliance Exporters (Proof Bundle JSON, Signed PDF, DISA STIG .ckl, NIST OSCAL JSON, SARIF v2.1.0)."""

from __future__ import annotations

import uuid
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from backend.models.cpg import NormalizedDevice
from backend.services.citation_verifier import get_crosswalk_ids
from backend.services.crypto_proof import build_proof_bundle
from backend.utils.validators import secret_scrubber


def _pdf_escape(text: str) -> str:
    """Escape text safely for PDF Type1 literal strings."""
    ascii_safe = text.encode("latin-1", errors="replace").decode("latin-1")
    return ascii_safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _build_pdf_document(lines: List[str], title: str = "AEGIS-NTRO Signed Compliance Report") -> bytes:
    """Generate a deterministic, multi-page valid PDF 1.4 binary without external dependencies."""
    lines_per_page = 48
    pages_lines: List[List[str]] = [
        lines[i : i + lines_per_page] for i in range(0, max(len(lines), 1), lines_per_page)
    ] or [[title]]

    objects: List[bytes] = []
    # Object 1: Catalog, Object 2: Pages, Object 3: Helvetica Font, Object 4+: Page/Content pairs
    page_obj_ids: List[int] = []
    next_id = 4
    page_entries: List[tuple[int, int, bytes]] = []

    for page_idx, chunk in enumerate(pages_lines, start=1):
        stream_cmds = ["BT", "/F1 10 Tf", "50 760 Td", "14 TL"]
        for line_no, raw_line in enumerate(chunk):
            safe_line = _pdf_escape(raw_line[:95])
            if line_no == 0:
                stream_cmds.append(f"({safe_line}) Tj")
            else:
                stream_cmds.append(f"T* ({safe_line}) Tj")
        stream_cmds.append("T* (--- Page " + str(page_idx) + " / " + str(len(pages_lines)) + " ---) Tj")
        stream_cmds.append("ET")
        stream_bytes = "\n".join(stream_cmds).encode("latin-1")

        page_id = next_id
        content_id = next_id + 1
        next_id += 2
        page_obj_ids.append(page_id)
        page_entries.append((page_id, content_id, stream_bytes))

    kids_ref = " ".join(f"{pid} 0 R" for pid in page_obj_ids)
    objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objects.append(f"<< /Type /Pages /Kids [{kids_ref}] /Count {len(page_obj_ids)} >>".encode("ascii"))
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>")

    for page_id, content_id, stream_bytes in page_entries:
        page_dict = (
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {content_id} 0 R >>"
        ).encode("ascii")
        content_obj = (
            f"<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii")
            + stream_bytes
            + b"\nendstream"
        )
        objects.append(page_dict)
        objects.append(content_obj)

    pdf_parts: List[bytes] = [b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"]
    offsets: List[int] = [0]
    for idx, body in enumerate(objects, start=1):
        offsets.append(sum(len(p) for p in pdf_parts))
        pdf_parts.append(f"{idx} 0 obj\n".encode("ascii") + body + b"\nendobj\n")

    xref_offset = sum(len(p) for p in pdf_parts)
    xref_lines = [f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode("ascii")]
    for off in offsets[1:]:
        xref_lines.append(f"{off:010d} 00000 n \n".encode("ascii"))

    trailer = (
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
        f"startxref\n{xref_offset}\n%%EOF\n"
    ).encode("ascii")
    return b"".join(pdf_parts + xref_lines + [trailer])


def _find_line_number(snippet: str, raw_config: str) -> int:
    """Locate 1-based line number of a finding excerpt inside scrubbed device configuration."""
    if not snippet or not raw_config:
        return 1
    probe = snippet.strip().splitlines()[0].strip().lower()
    if len(probe) < 4:
        return 1
    for idx, line in enumerate(raw_config.splitlines(), start=1):
        if probe in line.lower() or line.strip().lower() in probe and len(line.strip()) >= 6:
            return idx
    return 1


def _split_findings(findings: List[Dict[str, Any]]) -> tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    symbolic = []
    citations = []
    for f in findings:
        sec = str(f.get("citation_section") or "")
        src = str(f.get("source") or "").lower()
        if src == "symbolic_engine" or "DETERMINISTIC_VERIFIED" in sec or str(f.get("verification_status", "")) == "DETERMINISTIC_VERIFIED":
            symbolic.append(f)
        else:
            citations.append(f)
    return symbolic, citations


class ComplianceExporterService:
    """Generates cryptographically verifiable exports across JSON, PDF, DISA STIG CKL, OSCAL, and SARIF."""

    def build_proof(
        self,
        audit_metadata: Dict[str, Any],
        cpg_device: NormalizedDevice | Dict[str, Any],
        findings: List[Dict[str, Any]],
    ) -> Dict[str, Any]:
        symbolic, citations = _split_findings(findings)
        return build_proof_bundle(
            audit_metadata=audit_metadata,
            cpg_device=cpg_device,
            symbolic_findings=symbolic,
            citation_verifications=citations,
        )

    def export_signed_pdf(
        self,
        audit_metadata: Dict[str, Any],
        cpg_device: NormalizedDevice | Dict[str, Any],
        findings: List[Dict[str, Any]],
        proof_bundle: Optional[Dict[str, Any]] = None,
    ) -> bytes:
        """Render a signed executive PDF report including severity matrix, UNVERIFIED_ABSTAIN count, and Ed25519 proof."""
        bundle = proof_bundle or self.build_proof(audit_metadata, cpg_device, findings)
        sev_counts = {"CRITICAL": 0, "HIGH": 0, "MEDIUM": 0, "LOW": 0}
        abstain_count = 0
        for f in findings:
            sev = str(f.get("severity", "MEDIUM")).upper()
            if sev in sev_counts:
                sev_counts[sev] += 1
            sec = str(f.get("citation_section") or "")
            vstatus = str(f.get("verification_status") or "")
            title = str(f.get("finding_title") or f.get("title") or "")
            if "UNVERIFIED_ABSTAIN" in sec or vstatus == "UNVERIFIED_ABSTAIN" or "UNVERIFIED_ABSTAIN" in title:
                abstain_count += 1

        meta = bundle.get("audit_metadata", {})
        lines: List[str] = [
            "==========================================================================",
            "AEGIS-NTRO SOVEREIGN NETWORK COMPLIANCE ASSESSMENT REPORT (SIGNED)",
            "==========================================================================",
            f"Audit Job ID     : {meta.get('audit_job_id', 'N/A')}",
            f"Device / Hostname: {meta.get('hostname', 'unknown')} ({meta.get('vendor', 'unknown')})",
            f"Frameworks       : {', '.join(meta.get('frameworks', ['NIST SP 800-53']))}",
            f"Compliance Score : {meta.get('compliance_score_percent', 0.0)}%",
            f"Generated UTC    : {meta.get('generated_at_utc', datetime.now(timezone.utc).isoformat())}",
            "",
            "EXECUTIVE SEVERITY MATRIX",
            "--------------------------------------------------------------------------",
            f"  CRITICAL: {sev_counts['CRITICAL']:<5}  HIGH: {sev_counts['HIGH']:<5}  MEDIUM: {sev_counts['MEDIUM']:<5}  LOW: {sev_counts['LOW']:<5}",
            f"  TOTAL FINDINGS   : {len(findings)}",
            f"  UNVERIFIED_ABSTAIN COUNT: {abstain_count}",
            "",
            "FINDINGS SUMMARY",
            "--------------------------------------------------------------------------",
        ]
        for idx, f in enumerate(findings, start=1):
            ctrl = f.get("control_id", "N/A")
            sev = f.get("severity", "MEDIUM")
            title = f.get("finding_title") or f.get("title") or "Compliance Finding"
            ver = f.get("verification_status") or f.get("citation_section") or "VERIFIED"
            lines.append(f"{idx:02d}. [{sev}] {ctrl} - {title[:65]}")
            lines.append(f"    Verification: {ver} | Confidence: {f.get('confidence_score', f.get('confidence', 1.0))}")

        lines.extend([
            "",
            "CRYPTOGRAPHIC ATTESTATION (ED25519 + SHA-256 MERKLE TREE)",
            "--------------------------------------------------------------------------",
            f"CPG Hash (Redacted): {bundle['cpg_hash']}",
            f"Merkle Root        : {bundle['merkle_root']}",
            f"Key Fingerprint    : {bundle['key_fingerprint']}",
            f"Ephemeral Dev Key  : {meta.get('is_ephemeral_dev_key', False)}",
            f"Ed25519 Signature  : {bundle['ed25519_signature'][:72]}",
            f"                     {bundle['ed25519_signature'][72:]}",
            "==========================================================================",
        ])
        return _build_pdf_document(lines)

    def export_disa_stig_ckl(
        self,
        audit_metadata: Dict[str, Any],
        findings: List[Dict[str, Any]],
    ) -> str:
        """Generate a DISA STIG Viewer compatible XML Checklist (.ckl)."""
        root = ET.Element("CHECKLIST")
        asset = ET.SubElement(root, "ASSET")
        for tag, val in [
            ("ROLE", "None"),
            ("ASSET_TYPE", "Computing"),
            ("HOST_NAME", str(audit_metadata.get("hostname", "unknown-device"))),
            ("HOST_IP", str(audit_metadata.get("host_ip", ""))),
            ("HOST_MAC", ""),
            ("HOST_FQDN", str(audit_metadata.get("hostname", "unknown-device"))),
            ("TECH_AREA", "Network"),
            ("TARGET_KEY", "4098"),
            ("WEB_OR_DATABASE", "false"),
        ]:
            el = ET.SubElement(asset, tag)
            el.text = val

        stigs = ET.SubElement(root, "STIGS")
        istig = ET.SubElement(stigs, "iSTIG")
        stig_info = ET.SubElement(istig, "STIG_INFO")
        for name, data in [
            ("version", "2"),
            ("classification", "UNCLASSIFIED"),
            ("title", f"AEGIS-NTRO {audit_metadata.get('vendor', 'Multi-Vendor')} Network STIG Audit"),
            ("stigid", "AEGIS_NETWORK_STIG"),
            ("releaseinfo", f"Release: {audit_metadata.get('audit_job_id', 'local')}"),
        ]:
            si_data = ET.SubElement(stig_info, "SI_DATA")
            ET.SubElement(si_data, "SID_NAME").text = name
            ET.SubElement(si_data, "SID_DATA").text = data

        for idx, f in enumerate(findings, start=1):
            vuln = ET.SubElement(istig, "VULN")
            ctrl_id = str(f.get("control_id", f"V-{idx:06d}"))
            crosswalks = f.get("crosswalk_ids") or get_crosswalk_ids(ctrl_id)
            stig_id = next((c for c in crosswalks if c.startswith("NET-")), ctrl_id)
            sev_raw = str(f.get("severity", "MEDIUM")).lower()
            stig_sev = "high" if sev_raw == "critical" else ("medium" if sev_raw in {"high", "medium"} else "low")

            sec = str(f.get("citation_section") or "")
            vstatus = str(f.get("verification_status") or "")
            explicit_status = str(f.get("ckl_status") or "")
            if explicit_status in {"Open", "NotAFinding", "Not_Applicable", "Not_Reviewed"}:
                status_val = explicit_status
            elif "UNVERIFIED_ABSTAIN" in sec or vstatus == "UNVERIFIED_ABSTAIN":
                status_val = "Not_Reviewed"
            elif f.get("compliant") is True:
                status_val = "NotAFinding"
            else:
                status_val = "Open"

            attrs = [
                ("Vuln_Num", f"V-{idx:06d}"),
                ("Severity", stig_sev),
                ("Group_Title", str(f.get("finding_title") or f.get("title") or "Network Security Control")),
                ("Rule_ID", f"SV-{idx:06d}_rule"),
                ("Rule_Ver", stig_id),
                ("Rule_Title", str(f.get("finding_title") or f.get("title") or "")),
                ("Vuln_Discuss", str(f.get("finding_description") or f.get("description") or "")),
                ("Fix_Text", str(f.get("remediation") or f.get("remediation_steps") or "")),
                ("CCI_REF", ctrl_id),
            ]
            for attr_name, attr_val in attrs:
                sd = ET.SubElement(vuln, "STIG_DATA")
                ET.SubElement(sd, "VULN_ATTRIBUTE").text = attr_name
                ET.SubElement(sd, "ATTRIBUTE_DATA").text = attr_val

            ET.SubElement(vuln, "STATUS").text = status_val
            ET.SubElement(vuln, "FINDING_DETAILS").text = secret_scrubber.scrub_text(
                str(f.get("device_rule_reference") or f.get("config_excerpt") or "")
            )
            ET.SubElement(vuln, "COMMENTS").text = (
                f"Verified by AEGIS Neuro-Symbolic Auditor ({vstatus or sec or 'VERIFIED'})"
            )
            ET.SubElement(vuln, "SEVERITY_OVERRIDE")
            ET.SubElement(vuln, "SEVERITY_JUSTIFICATION")

        ET.indent(root, space="  ")
        return '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(root, encoding="unicode")

    def export_nist_oscal_json(
        self,
        audit_metadata: Dict[str, Any],
        cpg_device: NormalizedDevice | Dict[str, Any],
        findings: List[Dict[str, Any]],
        proof_bundle: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Generate NIST OSCAL v1.1.2 Assessment Results JSON referencing NIST SP 800-53 Rev. 5."""
        bundle = proof_bundle or self.build_proof(audit_metadata, cpg_device, findings)
        now_iso = datetime.now(timezone.utc).isoformat()
        assessed_controls = sorted({str(f.get("control_id", "SC-7")) for f in findings} or {"SC-7"})

        observations: List[Dict[str, Any]] = []
        oscal_findings: List[Dict[str, Any]] = []
        for idx, f in enumerate(findings, start=1):
            obs_uuid = str(uuid.uuid5(uuid.NAMESPACE_URL, f"aegis-obs-{audit_metadata.get('audit_job_id', '0')}-{idx}"))
            fnd_uuid = str(uuid.uuid5(uuid.NAMESPACE_URL, f"aegis-fnd-{audit_metadata.get('audit_job_id', '0')}-{idx}"))
            ctrl_id = str(f.get("control_id", "SC-7")).lower()
            vstatus = str(f.get("verification_status") or f.get("citation_section") or "VERIFIED")
            state = "not-satisfied" if "UNVERIFIED_ABSTAIN" not in vstatus else "not-reviewed"

            observations.append({
                "uuid": obs_uuid,
                "title": str(f.get("finding_title") or f.get("title") or f"Observation {idx}"),
                "description": str(f.get("finding_description") or f.get("description") or ""),
                "methods": ["EXAMINE", "TEST"],
                "collected": now_iso,
                "relevant-evidence": [
                    {
                        "description": secret_scrubber.scrub_text(
                            str(f.get("device_rule_reference") or f.get("config_excerpt") or "Redacted CPG excerpt")
                        )
                    }
                ],
            })
            oscal_findings.append({
                "uuid": fnd_uuid,
                "title": str(f.get("finding_title") or f.get("title") or ctrl_id),
                "description": str(f.get("finding_description") or f.get("description") or ""),
                "target": {
                    "type": "objective-id",
                    "target-id": f"{ctrl_id}_obj",
                    "status": {"state": state},
                },
                "related-observations": [{"observation-uuid": obs_uuid}],
                "props": [
                    {"name": "nist-sp-800-53-control", "value": str(f.get("control_id", "SC-7"))},
                    {"name": "severity", "value": str(f.get("severity", "MEDIUM"))},
                    {"name": "verification-status", "value": vstatus},
                ],
            })

        return {
            "assessment-results": {
                "uuid": str(audit_metadata.get("audit_job_id") or uuid.uuid4()),
                "metadata": {
                    "title": f"AEGIS-NTRO NIST SP 800-53 Rev. 5 Assessment ({audit_metadata.get('hostname', 'device')})",
                    "last-modified": now_iso,
                    "version": "2.0.0",
                    "oscal-version": "1.1.2",
                },
                "import-ap": {
                    "href": "#aegis-neuro-symbolic-assessment-plan",
                },
                "results": [
                    {
                        "uuid": str(uuid.uuid4()),
                        "title": "Automated Neuro-Symbolic Network Security Assessment",
                        "description": "Deterministic CPG evaluation + Citation-Verified RAG assessment against NIST SP 800-53 Rev. 5.",
                        "start": now_iso,
                        "end": now_iso,
                        "reviewed-controls": {
                            "control-selections": [
                                {
                                    "include-controls": [{"control-id": cid.lower()} for cid in assessed_controls],
                                }
                            ]
                        },
                        "observations": observations,
                        "findings": oscal_findings,
                        "attestations": [
                            {
                                "responsible-parties": [{"role-id": "assessor", "party-uuids": []}],
                                "parts": [
                                    {
                                        "name": "cryptographic-proof",
                                        "prose": f"merkle_root={bundle['merkle_root']}; key_fingerprint={bundle['key_fingerprint']}",
                                        "props": [
                                            {"name": "merkle-root", "value": bundle["merkle_root"]},
                                            {"name": "ed25519-signature", "value": bundle["ed25519_signature"]},
                                            {"name": "key-fingerprint", "value": bundle["key_fingerprint"]},
                                        ],
                                    }
                                ],
                            }
                        ],
                    }
                ],
            }
        }

    def export_sarif_v21(
        self,
        audit_metadata: Dict[str, Any],
        findings: List[Dict[str, Any]],
        redacted_raw_config: str = "",
    ) -> Dict[str, Any]:
        """Generate OASIS SARIF v2.1.0 report with exact config line locations and fix proposals."""
        artifact_uri = str(audit_metadata.get("filename") or f"{audit_metadata.get('hostname', 'device')}.cfg")
        rules_meta: Dict[str, Dict[str, Any]] = {}
        results: List[Dict[str, Any]] = []

        for f in findings:
            rule_id = str(f.get("control_id") or f.get("rule_id") or "AEGIS-CTRL")
            sev = str(f.get("severity", "MEDIUM")).upper()
            level = "error" if sev in {"CRITICAL", "HIGH"} else ("warning" if sev == "MEDIUM" else "note")
            title = str(f.get("finding_title") or f.get("title") or rule_id)
            desc = str(f.get("finding_description") or f.get("description") or title)
            snippet = secret_scrubber.scrub_text(
                str(f.get("device_rule_reference") or f.get("config_excerpt") or "")
            )
            line_no = _find_line_number(snippet, redacted_raw_config)

            if rule_id not in rules_meta:
                rules_meta[rule_id] = {
                    "id": rule_id,
                    "name": title[:80],
                    "shortDescription": {"text": title},
                    "fullDescription": {"text": desc},
                }

            pre_check = str(f.get("verification_command") or f.get("pre_check") or "")
            rem = f.get("remediation") or f.get("remediation_steps") or "Apply vendor baseline hardening."
            if isinstance(rem, list):
                rem_text = "\n".join(str(x) for x in rem)
            else:
                rem_text = str(rem)
            rollback = f.get("rollback_steps") or f.get("rollback") or ""
            if isinstance(rollback, list):
                rollback = "\n".join(str(x) for x in rollback)

            fix_desc = f"{rem_text}"
            if pre_check:
                fix_desc = f"Pre-check: {pre_check} | Patch: {fix_desc}"
            if rollback:
                fix_desc = f"{fix_desc} | Rollback: {rollback}"

            results.append({
                "ruleId": rule_id,
                "level": level,
                "message": {"text": desc},
                "locations": [
                    {
                        "physicalLocation": {
                            "artifactLocation": {"uri": artifact_uri},
                            "region": {
                                "startLine": line_no,
                                "snippet": {"text": snippet or title},
                            },
                        }
                    }
                ],
                "fixes": [
                    {
                        "description": {"text": fix_desc},
                    }
                ],
            })

        return {
            "$schema": "https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json",
            "version": "2.1.0",
            "runs": [
                {
                    "tool": {
                        "driver": {
                            "name": "AEGIS-NTRO",
                            "version": "2.0.0",
                            "informationUri": "https://aegis-ntro.local",
                            "rules": list(rules_meta.values()),
                        }
                    },
                    "results": results,
                }
            ],
        }


compliance_exporter = ComplianceExporterService()

