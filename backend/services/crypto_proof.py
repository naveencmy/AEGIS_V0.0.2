"""Ed25519 Merkle proof generator and standalone offline proof bundle verifier."""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)

from backend.config import get_settings
from backend.models.cpg import NormalizedDevice

logger = logging.getLogger("aegis.crypto_proof")

# Process-wide ephemeral dev key cached ONLY outside production when AEGIS_ED25519_PRIVATE_KEY_PATH is unset
_EPHEMERAL_DEV_ED25519_KEY: Optional[Ed25519PrivateKey] = None


def canonical_json_bytes(obj: Any) -> bytes:
    """Serialize any JSON-compatible structure deterministically with sorted keys and compact separators."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def sha256_canonical(obj: Any) -> str:
    """Compute SHA-256 hex digest over canonicalized JSON bytes."""
    return hashlib.sha256(canonical_json_bytes(obj)).hexdigest()


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def compute_merkle_root(leaves: List[str]) -> str:
    """Compute SHA-256 binary Merkle tree root over hex leaf digests."""
    if not leaves:
        return sha256_hex(b"EMPTY_AEGIS_MERKLE_TREE")

    level = [leaf if len(leaf) == 64 else sha256_hex(leaf.encode("utf-8")) for leaf in leaves]
    while len(level) > 1:
        next_level: List[str] = []
        for idx in range(0, len(level), 2):
            left = level[idx]
            right = level[idx + 1] if idx + 1 < len(level) else left
            next_level.append(sha256_hex((left + right).encode("utf-8")))
        level = next_level
    return level[0]


def _get_public_key_pem_and_fingerprint(pub: Ed25519PublicKey) -> Tuple[str, str]:
    pem = pub.public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("utf-8")
    der = pub.public_bytes(
        encoding=serialization.Encoding.DER,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    return pem, sha256_hex(der)


def _load_or_create_signing_key() -> Tuple[Ed25519PrivateKey, bool]:
    """Load persistent Ed25519 private key from AEGIS_ED25519_PRIVATE_KEY_PATH or fail fast in prod."""
    global _EPHEMERAL_DEV_ED25519_KEY

    settings = get_settings()
    key_path_str = os.environ.get("AEGIS_ED25519_PRIVATE_KEY_PATH") or settings.AEGIS_ED25519_PRIVATE_KEY_PATH
    is_prod = settings.APP_ENV.strip().lower() in {"prod", "production"}

    if key_path_str:
        path = Path(key_path_str)
        if not path.is_file():
            raise RuntimeError(f"AEGIS_ED25519_PRIVATE_KEY_PATH does not exist: {path}")
        loaded = serialization.load_pem_private_key(path.read_bytes(), password=None)
        if not isinstance(loaded, Ed25519PrivateKey):
            raise TypeError("Configured key is not an Ed25519 private key")
        return loaded, False

    if is_prod:
        raise RuntimeError(
            "AEGIS_ED25519_PRIVATE_KEY_PATH must be configured in production (ephemeral keys forbidden)"
        )

    if _EPHEMERAL_DEV_ED25519_KEY is None:
        _EPHEMERAL_DEV_ED25519_KEY = Ed25519PrivateKey.generate()
        logger.warning(
            "Using ephemeral in-memory Ed25519 signing key for development; "
            "set AEGIS_ED25519_PRIVATE_KEY_PATH for persistent external key custody."
        )
    return _EPHEMERAL_DEV_ED25519_KEY, True


def _build_merkle_leaves(
    symbolic_findings: List[Dict[str, Any]],
    citation_verifications: List[Dict[str, Any]],
) -> List[str]:
    leaves: List[str] = []
    for idx, sym in enumerate(symbolic_findings):
        leaves.append(sha256_canonical({"index": idx, "kind": "symbolic", "payload": sym}))
    for idx, cit in enumerate(citation_verifications):
        leaves.append(sha256_canonical({"index": idx, "kind": "citation", "payload": cit}))
    return leaves


def build_proof_bundle(
    audit_metadata: Dict[str, Any],
    cpg_device: NormalizedDevice | Dict[str, Any],
    symbolic_findings: List[Dict[str, Any]],
    citation_verifications: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Build an offline-verifiable, Ed25519-signed SHA-256 Merkle proof bundle over redacted audit artifacts."""
    cpg_dict = cpg_device.model_dump() if isinstance(cpg_device, NormalizedDevice) else dict(cpg_device)
    cpg_hash = sha256_canonical(cpg_dict)

    leaves = _build_merkle_leaves(symbolic_findings, citation_verifications)
    merkle_root = compute_merkle_root(leaves)

    private_key, is_ephemeral = _load_or_create_signing_key()
    sig_raw = private_key.sign(merkle_root.encode("utf-8"))
    ed25519_signature = base64.b64encode(sig_raw).decode("ascii")

    public_key_pem, key_fingerprint = _get_public_key_pem_and_fingerprint(private_key.public_key())

    meta = dict(audit_metadata)
    meta["is_ephemeral_dev_key"] = is_ephemeral
    meta["signature_algorithm"] = "Ed25519"
    meta["merkle_hash_algorithm"] = "SHA-256"
    meta["leaf_count"] = len(leaves)
    meta["generated_at_utc"] = datetime.now(timezone.utc).isoformat()

    return {
        "audit_metadata": meta,
        "cpg_hash": cpg_hash,
        "symbolic_findings": symbolic_findings,
        "citation_verifications": citation_verifications,
        "merkle_root": merkle_root,
        "ed25519_signature": ed25519_signature,
        "public_key_pem": public_key_pem,
        "key_fingerprint": key_fingerprint,
    }


def verify_proof_bundle(bundle: Dict[str, Any]) -> Dict[str, Any]:
    """Verify an exported JSON proof bundle completely offline (Merkle root, key fingerprint, Ed25519 signature)."""
    symbolic_findings = bundle.get("symbolic_findings")
    citation_verifications = bundle.get("citation_verifications")
    claimed_root = bundle.get("merkle_root", "")
    signature_b64 = bundle.get("ed25519_signature", "")
    public_key_pem = bundle.get("public_key_pem", "")
    claimed_fingerprint = bundle.get("key_fingerprint", "")

    if not isinstance(symbolic_findings, list) or not isinstance(citation_verifications, list):
        return {
            "valid": False,
            "merkle_valid": False,
            "signature_valid": False,
            "fingerprint_valid": False,
            "recomputed_merkle_root": "",
            "reason": "Missing or malformed symbolic_findings / citation_verifications arrays",
        }

    leaves = _build_merkle_leaves(symbolic_findings, citation_verifications)
    recomputed_root = compute_merkle_root(leaves)
    merkle_valid = bool(claimed_root) and recomputed_root == claimed_root

    fingerprint_valid = False
    signature_valid = False
    reason_parts: List[str] = []

    if not merkle_valid:
        reason_parts.append("Merkle root mismatch (findings payload modified)")

    try:
        pub = serialization.load_pem_public_key(public_key_pem.encode("utf-8"))
        if not isinstance(pub, Ed25519PublicKey):
            raise TypeError("Public key is not Ed25519")
        _, computed_fp = _get_public_key_pem_and_fingerprint(pub)
        fingerprint_valid = bool(claimed_fingerprint) and computed_fp == claimed_fingerprint
        if not fingerprint_valid:
            reason_parts.append("Public key fingerprint mismatch")

        sig_bytes = base64.b64decode(signature_b64.encode("ascii"))
        pub.verify(sig_bytes, str(claimed_root).encode("utf-8"))
        signature_valid = True
    except (ValueError, TypeError, InvalidSignature) as exc:
        signature_valid = False
        reason_parts.append(f"Ed25519 signature verification failed ({type(exc).__name__})")

    valid = merkle_valid and fingerprint_valid and signature_valid
    return {
        "valid": valid,
        "merkle_valid": merkle_valid,
        "signature_valid": signature_valid,
        "fingerprint_valid": fingerprint_valid,
        "recomputed_merkle_root": recomputed_root,
        "reason": "All cryptographic checks passed" if valid else "; ".join(reason_parts),
    }

