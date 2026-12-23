"""Phase 1.5 Auth Closeout & Phase 2 Neuro-Symbolic Multi-Vendor Test Suite."""

import os
import uuid
from contextlib import asynccontextmanager
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("ENVIRONMENT", "development")
os.environ.setdefault("POSTGRES_PASSWORD", "test_pg_secret_phase2")
os.environ.setdefault("JWT_SECRET", "test_jwt_secret_phase2_at_least_32_chars_long")
os.environ.setdefault("ALLOWED_ORIGINS", '["http://localhost:3000"]')

from backend.core.security import (  # noqa: E402
    create_access_token,
    create_refresh_token,
    decode_token,
    get_password_hash,
)
from backend.dependencies import get_db  # noqa: E402
from backend.main import create_app  # noqa: E402
from backend.models.cpg import NormalizedDevice  # noqa: E402
from backend.models.user import User  # noqa: E402
from backend.services.citation_verifier import citation_verifier, get_crosswalk_ids  # noqa: E402
from backend.services.parser_service import parser_service  # noqa: E402
from backend.services.symbolic_engine import symbolic_engine  # noqa: E402
from backend.utils.validators import REDACTED_TOKEN, is_valid_citation_source  # noqa: E402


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
    mock_db.flush = AsyncMock()

    async def _override_get_db():
        yield mock_db

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as tc:
        yield tc, mock_db


# ── 1. Phase 1.5 Auth Closeout (Devices, Blockchain Mutations, Login/Refresh) ─


def test_devices_and_blockchain_mutation_require_auth_401(client):
    tc, _ = client
    sample_id = uuid.uuid4()

    assert tc.get("/api/v1/devices").status_code == 401
    assert tc.get(f"/api/v1/devices/{sample_id}").status_code == 401
    assert (
        tc.post(
            "/api/v1/devices/upload",
            data={"vendor": "cisco_ios"},
            files={"file": ("cfg.txt", b"hostname R1\n", "text/plain")},
        ).status_code
        == 401
    )
    assert (
        tc.post(
            "/api/v1/devices/drift",
            json={"vendor": "cisco_ios", "baseline_config": "a", "current_config": "b"},
        ).status_code
        == 401
    )
    assert tc.post(f"/api/v1/blockchain/anchor/{sample_id}").status_code == 401


def test_devices_and_blockchain_mutation_reject_wrong_role_403(client):
    tc, _ = client
    viewer_token = create_access_token({"sub": "viewer-01", "role": "viewer"})
    headers = {"Authorization": f"Bearer {viewer_token}"}
    sample_id = uuid.uuid4()

    assert tc.get("/api/v1/devices", headers=headers).status_code == 403
    assert tc.get(f"/api/v1/devices/{sample_id}", headers=headers).status_code == 403
    assert tc.post(f"/api/v1/blockchain/anchor/{sample_id}", headers=headers).status_code == 403


def test_auth_login_and_refresh_flow(client):
    tc, mock_db = client
    uid = uuid.uuid4()
    pw_hash = get_password_hash("SovereignAdmin!2026")
    user_obj = User(
        id=uid,
        username="ntro_auditor",
        email="auditor@ntro.local",
        hashed_password=pw_hash,
        role="auditor",
        is_active=True,
    )

    mock_result = MagicMock()
    mock_result.scalar_one_or_none.return_value = user_obj
    mock_db.execute.return_value = mock_result

    # Wrong password -> 401
    bad_resp = tc.post(
        "/api/v1/auth/login",
        json={"username": "ntro_auditor", "password": "WrongPassword123"},
    )
    assert bad_resp.status_code == 401

    # Valid login -> 200 with access & refresh JWTs
    ok_resp = tc.post(
        "/api/v1/auth/login",
        json={"username": "ntro_auditor", "password": "SovereignAdmin!2026"},
    )
    assert ok_resp.status_code == 200
    tokens = ok_resp.json()
    assert tokens["role"] == "auditor"
    assert tokens["username"] == "ntro_auditor"

    acc_claims = decode_token(tokens["access_token"], expected_type="access")
    ref_claims = decode_token(tokens["refresh_token"], expected_type="refresh")
    assert acc_claims["type"] == "access"
    assert ref_claims["type"] == "refresh"

    # Passing an access token to /refresh must be rejected (401)
    type_mismatch = tc.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": tokens["access_token"]},
    )
    assert type_mismatch.status_code == 401

    # Valid refresh token returns fresh token pair (200)
    ref_resp = tc.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": tokens["refresh_token"]},
    )
    assert ref_resp.status_code == 200
    assert "access_token" in ref_resp.json()
    assert "refresh_token" in ref_resp.json()


# ── 2. CPG Normalization across All 6 Vendors ────────────────────────────────


def test_cpg_normalization_all_six_vendors():
    cisco_cfg = """
    hostname EDGE-CISCO-01
    snmp-server community SecretComm99 RO
    ip http server
    ip ssh version 1
    crypto isakmp policy 10
     encr 3des
     hash md5
     group 2
    line vty 0 4
     transport input telnet ssh
    access-list 101 permit ip any any
    """
    cpg_cisco = parser_service.parse_cpg("cisco_ios", cisco_cfg)
    assert isinstance(cpg_cisco, NormalizedDevice)
    assert cpg_cisco.hostname == "EDGE-CISCO-01"
    assert cpg_cisco.secrets_redacted_count >= 1
    assert "SecretComm99" not in str(cpg_cisco.model_dump())
    assert cpg_cisco.management_flags()["telnet"] is True
    assert cpg_cisco.management_flags()["http"] is True
    assert any(cp.is_weak and cp.protocol == "IKE" for cp in cpg_cisco.crypto_profiles)
    assert any(r.action == "ALLOW" and "0.0.0.0/0" in r.src_cidrs for r in cpg_cisco.rules)

    palo_xml = """
    <config><devices><entry><deviceconfig><system>
      <hostname>PA-EDGE-01</hostname>
    </system></deviceconfig><vsys><entry><rulebase><security><rules>
      <entry name="Allow-All">
        <from><member>untrust</member></from>
        <to><member>trust</member></to>
        <source><member>any</member></source>
        <destination><member>any</member></destination>
        <application><member>any</member></application>
        <action>allow</action>
      </entry>
    </rules></security></rulebase></entry></vsys></entry></devices></config>
    """
    cpg_pa = parser_service.parse_cpg("palo_alto", palo_xml)
    assert cpg_pa.vendor == "palo_alto"
    assert cpg_pa.hostname == "PA-EDGE-01"
    assert len(cpg_pa.rules) == 1
    assert cpg_pa.rules[0].action == "ALLOW"

    junos_cfg = """
    set system host-name SRX-CORE-01
    set system services telnet
    set security ike proposal WEAK-PROP dh-group group2
    set security policies from-zone untrust to-zone trust policy allow-any match source-address any
    set security policies from-zone untrust to-zone trust policy allow-any match destination-address any
    set security policies from-zone untrust to-zone trust policy allow-any match application any
    set security policies from-zone untrust to-zone trust policy allow-any then permit
    """
    cpg_junos = parser_service.parse_cpg("juniper", junos_cfg)
    assert cpg_junos.vendor == "juniper"
    assert cpg_junos.hostname == "SRX-CORE-01"
    assert cpg_junos.management_flags()["telnet"] is True
    assert any(cp.dh_group == 2 and cp.is_weak for cp in cpg_junos.crypto_profiles)

    forti_cfg = """
    config system global
        set hostname FGT-DMZ-01
    end
    config system interface
        edit "port1"
            set ip 10.0.0.1 255.255.255.0
            set allowaccess ping https http telnet
        next
    end
    config firewall policy
        edit 1
            set name "Open-Any"
            set srcintf "wan1"
            set dstintf "lan"
            set srcaddr "all"
            set dstaddr "all"
            set action accept
            set service "ALL"
        next
    end
    """
    cpg_forti = parser_service.parse_cpg("fortinet", forti_cfg)
    assert cpg_forti.vendor == "fortinet"
    assert cpg_forti.hostname == "FGT-DMZ-01"
    assert len(cpg_forti.rules) == 1

    checkpoint_json = """{
        "hostname": "CP-MAESTRO-01",
        "rulebase": [
            {"rule-number": 1, "name": "Any-Any", "source": ["Any"], "destination": ["Any"], "service": ["Any"], "action": "Accept", "track": {"type": {"name": "None"}}}
        ]
    }"""
    cpg_cp = parser_service.parse_cpg("checkpoint", checkpoint_json)
    assert cpg_cp.vendor == "checkpoint"
    assert cpg_cp.hostname == "CP-MAESTRO-01"
    assert cpg_cp.rules[0].action == "ALLOW"
    assert cpg_cp.rules[0].src_cidrs == ["0.0.0.0/0"]

    aws_json = """{
        "GroupId": "sg-0a1b2c3d",
        "GroupName": "prod-web-sg",
        "IpPermissions": [
            {"IpProtocol": "-1", "IpRanges": [{"CidrIp": "0.0.0.0/0"}]}
        ]
    }"""
    cpg_aws = parser_service.parse_cpg("aws_sg", aws_json)
    assert cpg_aws.vendor == "cloud_sg"
    assert cpg_aws.hostname == "prod-web-sg"
    assert cpg_aws.rules[0].action == "ALLOW"
    assert "0.0.0.0/0" in cpg_aws.rules[0].src_cidrs

    azure_json = """{
        "name": "prod-aks-nsg",
        "properties": {
            "securityRules": [
                {"name": "AllowAllIn", "properties": {"priority": 100, "direction": "Inbound", "access": "Allow", "protocol": "*", "sourceAddressPrefix": "*", "destinationAddressPrefix": "*", "destinationPortRange": "*"}}
            ]
        }
    }"""
    cpg_az = parser_service.parse_cpg("azure_nsg", azure_json)
    assert cpg_az.hostname == "prod-aks-nsg"
    assert cpg_az.rules[0].action == "ALLOW"

    gcp_json = """{
        "name": "allow-ssh-world",
        "direction": "INGRESS",
        "priority": 100,
        "allowed": [{"IPProtocol": "tcp", "ports": ["22"]}],
        "sourceRanges": ["0.0.0.0/0"]
    }"""
    cpg_gcp = parser_service.parse_cpg("gcp_fw", gcp_json)
    assert cpg_gcp.rules[0].action == "ALLOW"
    assert "tcp/22" in cpg_gcp.rules[0].services


# ── 3. Deterministic Symbolic Engine (Shadowing, Weak Crypto, Safe-Fail) ────


def test_symbolic_engine_catches_shadowing_weak_crypto_any_any_and_adds_rollback():
    cfg = """
    hostname CORE-GW-01
    ip http server
    line vty 0 4
     transport input telnet ssh
    crypto isakmp policy 1
     encr 3des
     hash sha
     group 2
    access-list 110 permit ip any any
    access-list 110 deny tcp 10.20.0.0 0.0.255.255 host 192.168.10.50 eq 22
    """
    cpg = parser_service.parse_cpg("cisco_ios", cfg)
    findings = symbolic_engine.evaluate(cpg)

    rule_ids = {f.rule_id for f in findings}
    assert any("TELNET" in rid for rid in rule_ids)
    assert any("HTTP" in rid for rid in rule_ids)
    assert any("ANY-ANY" in rid for rid in rule_ids)
    assert any("CRYPTO" in rid for rid in rule_ids)
    assert any("SHADOW" in rid for rid in rule_ids)
    assert any("NO-AAA" in rid for rid in rule_ids)
    assert any("NO-SYSLOG" in rid for rid in rule_ids)

    # Confirm rule #2 was marked shadowed by rule #1 on the CPG object itself
    assert len(cpg.rules) == 2
    assert cpg.rules[0].is_shadowed is False
    assert cpg.rules[1].is_shadowed is True
    assert cpg.rules[1].shadowed_by == cpg.rules[0].rule_id

    # Every deterministic finding must include non-empty pre_check and rollback
    for f in findings:
        assert f.verification_status == "DETERMINISTIC_VERIFIED"
        assert f.confidence == 1.0
        assert f.pre_check.strip() != ""
        assert f.rollback.strip() != ""
        assert REDACTED_TOKEN not in f.pre_check


# ── 4. Post-Generation Citation Verifier ("Citation or Silence") ─────────────


def test_citation_verifier_enforces_citation_or_silence_and_disa_stig_crosswalk():
    assert is_valid_citation_source("DISA STIG") is True
    assert "NET-FW-000010" in get_crosswalk_ids("SC-7")

    retrieved_chunks = [
        {
            "chunk_id": "chunk-stig-001",
            "control_id": "NET-FW-000010",
            "framework": "DISA STIG",
            "title": "Default Deny Firewall Filter Policy",
            "description": "The firewall must deny all inbound traffic by default and prohibit permit ip any any rules.",
            "full_text": "Firewall rulebases must implement default deny posture and restrict permit ip any any ingress.",
        }
    ]

    llm_findings = [
        {
            "control_id": "NET-FW-000010",
            "framework": "DISA STIG",
            "finding_title": "Unrestricted Any-to-Any Rule",
            "quoted_directive": "firewall must deny all inbound traffic by default and prohibit permit ip any any rules",
            "confidence": 0.92,
        },
        {
            "control_id": "NIST-FAKE-999",
            "framework": "NIST SP 800-53",
            "finding_title": "Hallucinated Control",
            "quoted_directive": "Some invented regulation",
            "confidence": 0.99,
        },
        {
            "control_id": "NET-FW-000010",
            "framework": "DISA STIG",
            "finding_title": "Mismatched Quote Fabrication",
            "quoted_directive": "Quantum blockchain zero trust neural firewall encryption mandate 2099",
            "confidence": 0.88,
        },
    ]

    checked = citation_verifier.verify_findings(llm_findings, retrieved_chunks, drop_unverified=False)
    assert checked[0]["verification_status"] == "VERIFIED"
    assert checked[0]["verified_chunk_id"] == "chunk-stig-001"
    assert checked[0]["confidence"] >= 0.75
    assert "SC-7" in checked[0]["crosswalk_ids"]

    assert checked[1]["verification_status"] == "UNVERIFIED_ABSTAIN"
    assert checked[1]["confidence"] == 0.0

    assert checked[2]["verification_status"] == "UNVERIFIED_ABSTAIN"
    assert checked[2]["confidence"] == 0.0

    strict = citation_verifier.verify_findings(llm_findings, retrieved_chunks, drop_unverified=True)
    assert len(strict) == 1
    assert strict[0]["control_id"] == "NET-FW-000010"

