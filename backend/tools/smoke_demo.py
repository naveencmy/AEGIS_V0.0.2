"""End-to-end 5-device golden demo smoke script (offline TestClient or live BASE_URL)."""

from __future__ import annotations

import os
import sys
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import httpx
from fastapi.testclient import TestClient

from backend.config import get_settings
from backend.core.security import create_access_token
from backend.dependencies import get_db
from backend.main import create_app
from backend.models.device import DeviceConfig
from backend.services.crypto_proof import build_proof_bundle, verify_proof_bundle
from backend.services.parser_service import parser_service
from backend.services.symbolic_engine import symbolic_engine


def _run_offline_smoke() -> int:
    os.environ.setdefault("APP_ENV", "development")
    os.environ.setdefault("JWT_SECRET", "smoke_demo_dev_jwt_secret_at_least_32_characters")
    settings = get_settings()
    prev_seed_flag = settings.AEGIS_ENABLE_DEMO_SEED
    settings.AEGIS_ENABLE_DEMO_SEED = True

    app = create_app()

    @asynccontextmanager
    async def _noop_lifespan(_app):
        yield

    app.router.lifespan_context = _noop_lifespan

    stored_devices: list[DeviceConfig] = []
    mock_db = AsyncMock()

    def _capture_add(obj):
        if isinstance(obj, DeviceConfig):
            stored_devices.append(obj)

    mock_db.add = MagicMock(side_effect=_capture_add)

    async def _flush():
        for dev in stored_devices:
            if not getattr(dev, "id", None):
                dev.id = uuid.uuid4()
            if not getattr(dev, "created_at", None):
                dev.created_at = datetime.now(timezone.utc)

    mock_db.flush.side_effect = _flush

    mock_res = MagicMock()
    mock_res.scalars.return_value.all.side_effect = lambda: list(stored_devices)
    mock_db.execute.return_value = mock_res

    async def _override_db():
        yield mock_db

    app.dependency_overrides[get_db] = _override_db

    try:
        admin_hdr = {"Authorization": f"Bearer {create_access_token({'sub': 'demo-admin', 'role': 'admin'})}"}
        with TestClient(app) as tc:
            # 1. Seed 5 golden devices
            seed_resp = tc.post("/api/v1/devices/seed-demo", headers=admin_hdr)
            assert seed_resp.status_code == 201, f"seed-demo failed: {seed_resp.text}"
            seeded = seed_resp.json()
            assert len(seeded) == 5, f"Expected 5 seeded devices, got {len(seeded)}"
            print(f"[1/5] Seeded {len(seeded)} golden devices.")

            # 2. Parse CPG + Symbolic Engine across all 5 devices
            all_sym: list[dict] = []
            cpgs = []
            for dev in stored_devices:
                cpg = parser_service.parse_cpg(dev.vendor, dev.raw_config)
                cpgs.append(cpg)
                all_sym.extend(f.model_dump() for f in symbolic_engine.evaluate(cpg))
            print(f"[2/5] CPG + Symbolic evaluation produced {len(all_sym)} deterministic findings.")

            # 3. Build & verify offline Ed25519 Merkle proof bundle
            bundle = build_proof_bundle(
                {"audit_job_id": "smoke-demo-job", "hostname": "fleet-5-devices", "vendor": "multi-vendor"},
                cpgs[0],
                all_sym,
                [],
            )
            ver = verify_proof_bundle(bundle)
            assert ver["valid"] is True, f"Proof bundle verification failed: {ver}"
            print(f"[3/5] Proof bundle verified offline (merkle_root={bundle['merkle_root'][:16]}...).")

            # 4. Panic-mode Ops Agent triage
            triage_resp = tc.post(
                "/api/v1/ops/triage",
                headers=admin_hdr,
                json={"incident_context": "Smoke test: suspected lateral movement from DMZ"},
            )
            assert triage_resp.status_code == 200, f"ops/triage failed: {triage_resp.text}"
            triage = triage_resp.json()
            assert triage["requires_human_approval"] is True
            assert len(triage["ranked_mitigation_steps"]) >= 1
            print(f"[4/5] Ops triage completed ({triage['severity_tier']}, {len(triage['ranked_mitigation_steps'])} steps).")

            # 5. Human-in-the-Loop approval (executed MUST remain False)
            approve_resp = tc.post(
                "/api/v1/ops/approve",
                headers=admin_hdr,
                json={
                    "triage_id": triage["triage_id"],
                    "approval_token": triage["approval_token"],
                    "confirm_human_review": True,
                    "operator_note": "Smoke demo sign-off",
                },
            )
            assert approve_resp.status_code == 200, f"ops/approve failed: {approve_resp.text}"
            approved = approve_resp.json()
            assert approved["status"] == "APPROVED_FOR_EXECUTION"
            assert approved["executed"] is False
            print(f"[5/5] HITL approval recorded (status={approved['status']}, executed={approved['executed']}).")
        return 0
    finally:
        settings.AEGIS_ENABLE_DEMO_SEED = prev_seed_flag


def _run_live_smoke(base_url: str) -> int:
    token = os.environ.get("AEGIS_DEMO_TOKEN", "")
    if not token:
        print("[FAIL] AEGIS_DEMO_TOKEN is required when BASE_URL is set.", file=sys.stderr)
        return 1
    headers = {"Authorization": f"Bearer {token}"}
    with httpx.Client(base_url=base_url.rstrip("/"), timeout=30.0) as client:
        seed = client.post("/api/v1/devices/seed-demo", headers=headers)
        seed.raise_for_status()
        triage = client.post(
            "/api/v1/ops/triage",
            headers=headers,
            json={"incident_context": "Live smoke triage"},
        )
        triage.raise_for_status()
        tdata = triage.json()
        approve = client.post(
            "/api/v1/ops/approve",
            headers=headers,
            json={
                "triage_id": tdata["triage_id"],
                "approval_token": tdata["approval_token"],
                "confirm_human_review": True,
            },
        )
        approve.raise_for_status()
        adata = approve.json()
        assert adata["executed"] is False
        print(f"[PASS] Live smoke complete against {base_url} (status={adata['status']}, executed={adata['executed']}).")
    return 0


def main() -> int:
    base_url = os.environ.get("BASE_URL", "").strip()
    if base_url:
        return _run_live_smoke(base_url)
    return _run_offline_smoke()


if __name__ == "__main__":
    raise SystemExit(main())
