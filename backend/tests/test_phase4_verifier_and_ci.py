"""Phase 4 — Offline CLI Verifier, Smoke Demo, & Air-Gap Packaging Tests."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from backend.services.crypto_proof import build_proof_bundle
from backend.services.parser_service import parser_service
from backend.services.symbolic_engine import symbolic_engine
from backend.tools.smoke_demo import main as smoke_demo_main
from backend.tools.verify_bundle import main as verify_bundle_main

REPO_ROOT = Path(__file__).resolve().parents[2]
GOLDEN_DIR = REPO_ROOT / "backend" / "tests" / "fixtures" / "golden_configs"


def test_verify_bundle_cli_exit_codes_and_ephemeral_warning(tmp_path, capsys, monkeypatch):
    raw = (GOLDEN_DIR / "cisco_ios_core.cfg").read_text(encoding="utf-8")
    cpg = parser_service.parse_cpg("cisco_ios", raw)
    sym = [f.model_dump() for f in symbolic_engine.evaluate(cpg)]

    # Ephemeral key bundle -> exit 0 + [WARNING] Ephemeral dev key used
    monkeypatch.delenv("AEGIS_ED25519_PRIVATE_KEY_PATH", raising=False)
    bundle = build_proof_bundle({"audit_job_id": "cli-test-01", "hostname": cpg.hostname}, cpg, sym, [])
    valid_path = tmp_path / "proof_valid.json"
    valid_path.write_text(json.dumps(bundle), encoding="utf-8")

    rc_ok = verify_bundle_main([str(valid_path)])
    out_ok = capsys.readouterr().out
    assert rc_ok == 0
    assert "Merkle Integrity    : PASS" in out_ok
    assert "Ed25519 Signature   : PASS" in out_ok
    assert "[WARNING] Ephemeral dev key used" in out_ok

    # Tamper 1 finding -> exit 1
    tampered = dict(bundle)
    tampered["symbolic_findings"] = [dict(sym[0], severity="LOW")] + sym[1:]
    tampered_path = tmp_path / "proof_tampered.json"
    tampered_path.write_text(json.dumps(tampered), encoding="utf-8")

    rc_bad = verify_bundle_main([str(tampered_path)])
    err_bad = capsys.readouterr().err
    assert rc_bad == 1
    assert "FAIL" in err_bad

    # Persistent PEM key via subprocess `python -m backend.tools.verify_bundle` -> exit 0 without warning
    pem_path = tmp_path / "prod_ed25519.pem"
    priv = Ed25519PrivateKey.generate()
    pem_path.write_bytes(
        priv.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        )
    )
    monkeypatch.setenv("AEGIS_ED25519_PRIVATE_KEY_PATH", str(pem_path))
    prod_bundle = build_proof_bundle({"audit_job_id": "cli-prod-01"}, cpg, sym, [])
    prod_path = tmp_path / "proof_prod.json"
    prod_path.write_text(json.dumps(prod_bundle), encoding="utf-8")

    proc_ok = subprocess.run(
        [sys.executable, "-m", "backend.tools.verify_bundle", str(prod_path)],
        cwd=str(REPO_ROOT),
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc_ok.returncode == 0
    assert "[WARNING]" not in proc_ok.stdout

    proc_bad = subprocess.run(
        [sys.executable, "-m", "backend.tools.verify_bundle", str(tampered_path)],
        cwd=str(REPO_ROOT),
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc_bad.returncode == 1


def test_smoke_demo_end_to_end():
    assert smoke_demo_main() == 0


def test_airgap_packaging_has_no_hardcoded_secrets_and_nonroot_dockerfile():
    dockerfile = (REPO_ROOT / "backend" / "Dockerfile").read_text(encoding="utf-8")
    compose = (REPO_ROOT / "docker-compose.airgap.yml").read_text(encoding="utf-8")
    env_example = (REPO_ROOT / ".env.airgap.example").read_text(encoding="utf-8")

    assert "USER aegis" in dockerfile
    assert "HEALTHCHECK" in dockerfile
    assert "AEGIS_ENABLE_DEMO_SEED: ${AEGIS_ENABLE_DEMO_SEED:-false}" in compose
    assert "aegis_secure_pass_2026" not in compose
    assert "change_in_prod" not in compose
    assert "REPLACE_WITH_" in env_example
    assert "AEGIS_ENABLE_DEMO_SEED=false" in env_example

