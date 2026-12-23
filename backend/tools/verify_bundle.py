"""Standalone offline Ed25519 + SHA-256 Merkle proof bundle verifier CLI."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, List

from backend.services.crypto_proof import verify_proof_bundle


def verify_bundle_file(bundle_path: Path) -> int:
    """Load a proof bundle JSON file, verify offline, print report, and return exit code (0/1)."""
    if not bundle_path.is_file():
        print(f"[FAIL] Proof bundle file not found: {bundle_path}", file=sys.stderr)
        return 1

    try:
        bundle: Dict[str, Any] = json.loads(bundle_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        print(f"[FAIL] Unable to parse proof bundle JSON: {exc}", file=sys.stderr)
        return 1

    if not isinstance(bundle, dict):
        print("[FAIL] Proof bundle root must be a JSON object.", file=sys.stderr)
        return 1

    required_keys = (
        "audit_metadata",
        "symbolic_findings",
        "citation_verifications",
        "merkle_root",
        "ed25519_signature",
        "public_key_pem",
        "key_fingerprint",
    )
    missing = [k for k in required_keys if k not in bundle]
    if missing:
        print(f"[FAIL] Missing required proof bundle fields: {', '.join(missing)}", file=sys.stderr)
        return 1

    result = verify_proof_bundle(bundle)
    meta = bundle.get("audit_metadata") or {}
    is_ephemeral = bool(meta.get("is_ephemeral_dev_key", False))

    print("=== AEGIS-NTRO Offline Proof Bundle Verification ===")
    print(f"Bundle File         : {bundle_path}")
    print(f"Claimed Merkle Root : {bundle.get('merkle_root', '')}")
    print(f"Recomputed Root     : {result.get('recomputed_merkle_root', '')}")
    print(f"Merkle Integrity    : {'PASS' if result.get('merkle_valid') else 'FAIL'}")
    print(f"Ed25519 Signature   : {'PASS' if result.get('signature_valid') else 'FAIL'}")
    print(f"Key Fingerprint     : {bundle.get('key_fingerprint', '')} ({'PASS' if result.get('fingerprint_valid') else 'FAIL'})")

    if is_ephemeral:
        print("[WARNING] Ephemeral dev key used (set AEGIS_ED25519_PRIVATE_KEY_PATH in production).")

    if result.get("valid"):
        print("[PASS] Proof bundle cryptographically verified.")
        return 0

    print(f"[FAIL] Verification failed: {result.get('reason', 'unknown error')}", file=sys.stderr)
    return 1


def main(argv: List[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m backend.tools.verify_bundle",
        description="Offline Ed25519 + SHA-256 Merkle proof bundle verifier for AEGIS-NTRO.",
    )
    parser.add_argument("bundle_path", type=Path, help="Path to exported proof_bundle.json")
    args = parser.parse_args(argv)
    return verify_bundle_file(args.bundle_path)


if __name__ == "__main__":
    raise SystemExit(main())

