"""Phase 3 (Ed25519 Merkle Proofs, Audit-the-Auditor, Exporters), Phase 3.5 (Ops Agent), & 5-Device Golden Pack Tests."""

from __future__ import annotations

import os
import uuid
import xml.etree.ElementTree as ET
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient

os.environ.setdefault("ENVIRONMENT", "development")
os.environ.setdefault("POSTGRES_PASSWORD", "test_pg_secret_phase3")
os.environ.setdefault("JWT_SECRET", "test_jwt_secret_phase3_at_least_32_chars_long")
os.environ.setdefault("ALLOWED_ORIGINS", '["http://localhost:3000"]')

from backend.config import get_settings  # noqa: E402
from backend.core.security import create_access_token  # noqa: E402
from backend.dependencies import get_db  # noqa: E402
from backend.main import create_app  # noqa: E402
from backend.models.audit import AuditFinding, AuditJob  # noqa: E402
from backend.models.device import DeviceConfig  # noqa: E402
from backend.services.audit_logger import AuditLogger, audit_logger, sanitize_audit_metadata, verify_log_chain  # noqa: E402
from backend.services.crypto_proof import (  # noqa: E402
    build_proof_bundle,
    canonical_json_bytes,
    verify_proof_bundle,
)
from backend.services.exporters import compliance_exporter  # noqa: E402
from backend.services.ops_agent import OpsApproveRequest, ops_agent  # noqa: E402
from backend.services.parser_service import parser_service  # noqa: E402
from backend.services.symbolic_engine import symbolic_engine  # noqa: E402

GOLDEN_DIR = Path(__file__).resolve().parent / "fixtures" / "golden_configs"


@pytest.fixture
def client():
    app = create_app()

    @asynccontextmanager
    async def _noop_lifespan(_app):
        yield

    app.router.lifespan_context = _noop_lifespan

    mock_db = AsyncMock()
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = []
    mock_result.scalar_one_or_none.return_value = None
    mock_db.execute.return_value = mock_result
    mock_db.add = MagicMock()

    async def _flush_set_defaults():
        for call in mock_db.add.call_args_list:
            obj = call.args[0]
            if not getattr(obj, "id", None):
                obj.id = uuid.uuid4()
            if not getattr(obj, "created_at", None):
                obj.created_at = datetime.now(timezone.utc)

    mock_db.flush.side_effect = _flush_set_defaults

    async def _override_get_db():
        yield mock_db

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as tc:
        yield tc, mock_db


# ── 1. Ed25519 Merkle Proof Bundle & Tamper Detection ────────────────────────


def test_ed25519_proof_bundle_verify_and_tamper_detection(tmp_path, monkeypatch):
    # Canonical JSON deterministically sorts keys & uses compact separators
    assert canonical_json_bytes({"b": 1, "a": 2}) == b'{"a":2,"b":1}'

    cpg = parser_service.parse_cpg(
        "cisco_ios",
        (GOLDEN_DIR / "cisco_ios_core.cfg").read_text(encoding="utf-8"),
    )
    sym_dicts = [f.model_dump() for f in symbolic_engine.evaluate(cpg)]
    cit_dicts = [
        {
            "control_id": "SC-7",
            "framework": "NIST SP 800-53",
            "verification_status": "VERIFIED",
            "confidence": 0.91,
        }
    ]

    # Case A: Fallback ephemeral dev key explicitly marks is_ephemeral_dev_key=True
    monkeypatch.delenv("AEGIS_ED25519_PRIVATE_KEY_PATH", raising=False)
    bundle_dev = build_proof_bundle(
        {"audit_job_id": "job-dev-01", "hostname": cpg.hostname, "vendor": cpg.vendor},
        cpg,
        sym_dicts,
        cit_dicts,
    )
    assert bundle_dev["audit_metadata"]["is_ephemeral_dev_key"] is True
    assert "TestDemoRoStr2026" not in str(bundle_dev)
    res_ok = verify_proof_bundle(bundle_dev)
    assert res_ok["valid"] is True
    assert res_ok["merkle_valid"] is True
    assert res_ok["signature_valid"] is True
    assert res_ok["fingerprint_valid"] is True

    # Tamper 1 field in symbolic findings -> Merkle verification MUST fail
    tampered_finding = dict(bundle_dev)
    tampered_finding["symbolic_findings"] = [dict(sym_dicts[0], severity="LOW")] + sym_dicts[1:]
    res_tampered = verify_proof_bundle(tampered_finding)
    assert res_tampered["valid"] is False
    assert res_tampered["merkle_valid"] is False

    # Forge Ed25519 signature -> signature verification MUST fail
    tampered_sig = dict(bundle_dev)
    tampered_sig["ed25519_signature"] = "AAAA" + bundle_dev["ed25519_signature"][4:]
    res_bad_sig = verify_proof_bundle(tampered_sig)
    assert res_bad_sig["valid"] is False
    assert res_bad_sig["signature_valid"] is False

    # Case B: Persistent Ed25519 key loaded from AEGIS_ED25519_PRIVATE_KEY_PATH
    pem_path = tmp_path / "aegis_ed25519.pem"
    priv = Ed25519PrivateKey.generate()
    pem_path.write_bytes(
        priv.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        )
    )
    monkeypatch.setenv("AEGIS_ED25519_PRIVATE_KEY_PATH", str(pem_path))
    bundle_ext = build_proof_bundle(
        {"audit_job_id": "job-ext-01", "hostname": cpg.hostname, "vendor": cpg.vendor},
        cpg,
        sym_dicts,
        cit_dicts,
    )
    assert bundle_ext["audit_metadata"]["is_ephemeral_dev_key"] is False
    assert verify_proof_bundle(bundle_ext)["valid"] is True


# ── 2. Audit-the-Auditor Hash Chain Integrity & Secret Stripping ─────────────


@pytest.mark.asyncio
async def test_audit_the_auditor_hash_chain_and_tamper_detection():
    local_logger = AuditLogger()
    actions = [
        ("LOGIN", "user-1"),
        ("UPLOAD_CONFIG", "dev-1"),
        ("RUN_AUDIT", "job-1"),
        ("ANCHOR_LEDGER", "block-1"),
        ("EXPORT_BUNDLE", "job-1"),
        ("OPS_AGENT_TRIAGE", "triage-1"),
        ("REMEDIATION_APPROVED", "triage-1"),
    ]
    entries = []
    for act, tgt in actions:
        entry = await local_logger.log_event(
            None,
            actor_id="auditor_01",
            role="auditor",
            action=act,
            target_id=tgt,
            client_ip="10.0.0.12",
            metadata={
                "password": "MUST_NOT_APPEAR",
                "jwt": "eyJhbGciOi...",
                "raw_config": "hostname SECRET",
                "safe_key": "ok_value",
            },
        )
        assert "MUST_NOT_APPEAR" not in entry.metadata_json
        assert "eyJhbGciOi" not in entry.metadata_json
        assert "hostname SECRET" not in entry.metadata_json
        assert "10.0.0.12" not in entry.ip_hash
        entries.append(entry)

    # Valid intact chain
    ok = verify_log_chain(entries)
    assert ok["valid"] is True
    assert ok["checked_entries"] == 7

    # Tamper 1 entry in middle -> breaks verification at sequence 3
    tampered_dict = {
        "sequence_num": entries[2].sequence_num,
        "timestamp_utc": entries[2].timestamp_utc,
        "actor_id": "attacker",
        "role": entries[2].role,
        "action": entries[2].action,
        "target_id": entries[2].target_id,
        "correlation_id": entries[2].correlation_id,
        "ip_hash": entries[2].ip_hash,
        "metadata_json": entries[2].metadata_json,
        "prev_log_hash": entries[2].prev_log_hash,
        "entry_hash": entries[2].entry_hash,
    }
    bad = verify_log_chain([entries[0], entries[1], tampered_dict] + entries[3:])
    assert bad["valid"] is False
    assert bad["broken_at_sequence"] == 3
    assert sanitize_audit_metadata({"api_key": "x", "ok": 1}) == {"ok": 1}


# ── 3. Exporters: Signed PDF, DISA STIG .ckl, NIST OSCAL JSON, SARIF v2.1.0 ──


def test_compliance_exporters_pdf_ckl_oscal_sarif():
    raw_cfg = (GOLDEN_DIR / "cisco_ios_core.cfg").read_text(encoding="utf-8")
    cpg = parser_service.parse_cpg("cisco_ios", raw_cfg)
    sym_findings = [f.model_dump() for f in symbolic_engine.evaluate(cpg)]
    findings = sym_findings + [
        {
            "control_id": "AC-2",
            "framework": "NIST SP 800-53",
            "severity": "MEDIUM",
            "finding_title": "[UNVERIFIED_ABSTAIN] Unverified Control Claim",
            "finding_description": "Could not match retrieved chunk.",
            "device_rule_reference": "line vty 0 4",
            "verification_status": "UNVERIFIED_ABSTAIN",
            "confidence_score": 0.0,
        }
    ]
    meta = {
        "audit_job_id": str(uuid.uuid4()),
        "hostname": cpg.hostname,
        "vendor": cpg.vendor,
        "filename": "cisco_ios_core.cfg",
        "frameworks": ["NIST SP 800-53", "DISA STIG"],
        "compliance_score_percent": 42.5,
    }

    # Signed PDF binary validation
    pdf_bytes = compliance_exporter.export_signed_pdf(meta, cpg, findings)
    assert pdf_bytes.startswith(b"%PDF-1.4")
    assert b"xref" in pdf_bytes
    assert b"%%EOF" in pdf_bytes
    assert b"UNVERIFIED_ABSTAIN COUNT: 1" in pdf_bytes
    assert b"Merkle Root" in pdf_bytes

    # DISA STIG .ckl XML schema validation
    ckl_xml = compliance_exporter.export_disa_stig_ckl(meta, findings)
    root = ET.fromstring(ckl_xml)
    assert root.tag == "CHECKLIST"
    assert root.find("ASSET/HOST_NAME").text == "CORE-CISCO-RTR-01"
    statuses = [el.text for el in root.findall(".//VULN/STATUS")]
    assert len(statuses) == len(findings)
    assert set(statuses).issubset({"Open", "NotAFinding", "Not_Applicable", "Not_Reviewed"})
    assert "Open" in statuses
    assert "Not_Reviewed" in statuses

    # NIST OSCAL assessment-results validation
    oscal = compliance_exporter.export_nist_oscal_json(meta, cpg, findings)
    ar = oscal["assessment-results"]
    assert ar["metadata"]["oscal-version"] == "1.1.2"
    assert len(ar["results"][0]["findings"]) == len(findings)
    assert ar["results"][0]["attestations"][0]["parts"][0]["props"][0]["name"] == "merkle-root"

    # SARIF v2.1.0 validation (line mapping & fixes)
    sarif = compliance_exporter.export_sarif_v21(meta, findings, raw_cfg)
    assert sarif["version"] == "2.1.0"
    results = sarif["runs"][0]["results"]
    assert len(results) == len(findings)
    assert all("ruleId" in r and "level" in r and "locations" in r and "fixes" in r for r in results)
    assert any(r["locations"][0]["physicalLocation"]["region"]["startLine"] > 1 for r in results)


# ── 4. 5-Device Golden Mock Pack + Autonomous Ops Agent Panic-Mode Triage ────


def test_five_device_golden_pack_and_ops_agent_panic_triage():
    golden_specs = [
        ("cisco_ios", "cisco_ios_core.cfg"),
        ("palo_alto", "palo_alto_edge.xml"),
        ("fortinet", "fortinet_branch.conf"),
        ("juniper", "juniper_srx_dc.conf"),
        ("aws_sg", "cloud_sg_aws.json"),
    ]
    cpgs = [
        parser_service.parse_cpg(vendor, (GOLDEN_DIR / fname).read_text(encoding="utf-8"))
        for vendor, fname in golden_specs
    ]
    assert len(cpgs) == 5

    triage = ops_agent.analyze_devices(
        cpgs,
        incident_context="Suspected lateral movement from DMZ",
        actor_id="soc-lead",
    )
    assert triage.severity_tier == "P0_CRITICAL"
    assert triage.requires_human_approval is True
    assert triage.read_only_proposal_mode is True
    assert triage.blast_radius.total_devices_analyzed == 5
    assert len(triage.blast_radius.chained_exposure_paths) >= 1

    # Calm summary strictly <= 3 sentences
    sentences = [s.strip() for s in triage.calm_summary.split(".") if s.strip()]
    assert 1 <= len(sentences) <= 3

    assert len(triage.ranked_mitigation_steps) >= 3
    for step in triage.ranked_mitigation_steps:
        assert step.pre_check.strip() != ""
        assert step.rollback_cmd.strip() != ""
        assert step.lockout_warning.strip() != ""
        assert step.patch_command.strip() != ""

    # Confirm approval without human review flag fails
    with pytest.raises(ValueError):
        ops_agent.verify_approval(
            OpsApproveRequest(
                triage_id=triage.triage_id,
                approval_token=triage.approval_token,
                confirm_human_review=False,
            ),
            actor_id="soc-lead",
        )

    # Confirm valid HITL sign-off marks plan APPROVED_FOR_EXECUTION with executed=False
    approved = ops_agent.verify_approval(
        OpsApproveRequest(
            triage_id=triage.triage_id,
            approval_token=triage.approval_token,
            confirm_human_review=True,
            operator_note="Verified OOB console ready",
        ),
        actor_id="soc-lead",
    )
    assert approved.status == "APPROVED_FOR_EXECUTION"
    assert approved.executed is False
    assert approved.requires_human_approval is True


# ── 5. RBAC (401/403) & Endpoint Integration Checks (Exports, Ops, Seed-Demo) ─


def test_phase3_endpoints_auth_rbac_exports_ops_and_seed_demo(client, monkeypatch):
    tc, mock_db = client
    fake_job_id = uuid.uuid4()

    # Unauthenticated access -> 401
    assert tc.get(f"/api/v1/exports/{fake_job_id}/proof-bundle").status_code == 401
    assert tc.get(f"/api/v1/exports/{fake_job_id}/pdf").status_code == 401
    assert tc.get(f"/api/v1/exports/{fake_job_id}/ckl").status_code == 401
    assert tc.get(f"/api/v1/exports/{fake_job_id}/oscal").status_code == 401
    assert tc.get(f"/api/v1/exports/{fake_job_id}/sarif").status_code == 401
    assert tc.post("/api/v1/ops/triage", json={}).status_code == 401
    assert tc.post("/api/v1/ops/approve", json={"triage_id": "1", "approval_token": "x"}).status_code == 401
    assert tc.post("/api/v1/devices/seed-demo").status_code == 401

    # Wrong role ('viewer') -> 403
    viewer_hdr = {"Authorization": f"Bearer {create_access_token({'sub': 'v1', 'role': 'viewer'})}"}
    auditor_hdr = {"Authorization": f"Bearer {create_access_token({'sub': 'a1', 'role': 'auditor'})}"}
    admin_hdr = {"Authorization": f"Bearer {create_access_token({'sub': 'adm1', 'role': 'admin'})}"}

    assert tc.get(f"/api/v1/exports/{fake_job_id}/ckl", headers=viewer_hdr).status_code == 403
    assert tc.post("/api/v1/ops/triage", headers=viewer_hdr, json={}).status_code == 403
    assert tc.post("/api/v1/devices/seed-demo", headers=auditor_hdr).status_code == 403

    # seed-demo blocked unless AEGIS_ENABLE_DEMO_SEED=true
    monkeypatch.setattr(get_settings(), "AEGIS_ENABLE_DEMO_SEED", False)
    assert tc.post("/api/v1/devices/seed-demo", headers=admin_hdr).status_code == 403

    monkeypatch.setattr(get_settings(), "AEGIS_ENABLE_DEMO_SEED", True)
    seed_resp = tc.post("/api/v1/devices/seed-demo", headers=admin_hdr)
    assert seed_resp.status_code == 201
    assert len(seed_resp.json()) == 5

    # Mock a persisted AuditJob with DeviceConfig + Findings for export & ops endpoints
    dev = DeviceConfig(
        id=uuid.uuid4(),
        vendor="cisco_ios",
        device_name="CORE-CISCO-RTR-01",
        device_type="router_firewall",
        raw_config=(GOLDEN_DIR / "cisco_ios_core.cfg").read_text(encoding="utf-8"),
        filename="cisco_ios_core.cfg",
    )
    f1 = AuditFinding(
        id=uuid.uuid4(),
        audit_job_id=fake_job_id,
        control_id="IA-5(1)",
        framework="NIST SP 800-53",
        severity="CRITICAL",
        finding_title="Cleartext Telnet Enabled",
        finding_description="Telnet enabled on VTY.",
        device_rule_reference="transport input telnet ssh",
        remediation="Disable telnet; allow ssh only.",
        remediation_steps=["conf t", "line vty 0 4", "transport input ssh"],
        verification_command="show ip ssh",
        rollback_steps=["transport input telnet ssh"],
        citation_source="NIST SP 800-53",
        citation_section="DETERMINISTIC_VERIFIED",
        confidence_score=1.0,
    )
    job = SimpleNamespace(
        id=fake_job_id,
        device_config_id=dev.id,
        device_config=dev,
        framework_filter=["NIST SP 800-53"],
        compliance_score_percent=75.0,
        findings=[f1],
    )

    mock_res = MagicMock()
    mock_res.scalar_one_or_none.return_value = job
    mock_res.scalars.return_value.all.return_value = [dev]
    mock_db.execute.return_value = mock_res

    assert tc.get(f"/api/v1/exports/{fake_job_id}/proof-bundle", headers=auditor_hdr).status_code == 200
    assert tc.get(f"/api/v1/exports/{fake_job_id}/pdf", headers=auditor_hdr).headers["content-type"] == "application/pdf"
    assert tc.get(f"/api/v1/exports/{fake_job_id}/ckl", headers=auditor_hdr).status_code == 200
    assert "assessment-results" in tc.get(f"/api/v1/exports/{fake_job_id}/oscal", headers=auditor_hdr).json()
    assert tc.get(f"/api/v1/exports/{fake_job_id}/sarif", headers=auditor_hdr).json()["version"] == "2.1.0"

    triage_resp = tc.post(
        "/api/v1/ops/triage",
        headers=auditor_hdr,
        json={"incident_context": "Outage check after ACL update"},
    )
    assert triage_resp.status_code == 200
    tdata = triage_resp.json()
    assert tdata["requires_human_approval"] is True

    approve_resp = tc.post(
        "/api/v1/ops/approve",
        headers=auditor_hdr,
        json={
            "triage_id": tdata["triage_id"],
            "approval_token": tdata["approval_token"],
            "confirm_human_review": True,
        },
    )
    assert approve_resp.status_code == 200
    assert approve_resp.json()["status"] == "APPROVED_FOR_EXECUTION"
    assert approve_resp.json()["executed"] is False

    # Verify Audit-the-Auditor global process chain logged actions cleanly & passes verification
    recorded_actions = {e.action for e in audit_logger.recent_entries()}
    assert {"EXPORT_BUNDLE", "OPS_AGENT_TRIAGE", "REMEDIATION_APPROVED"}.issubset(recorded_actions)
    assert verify_log_chain(audit_logger.recent_entries())["valid"] is True

