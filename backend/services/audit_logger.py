"""Append-only hash-chained Audit-the-Auditor logger and chain verifier."""

from __future__ import annotations

import hashlib
import logging
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.models.audit_log import AuditTrailEntry
from backend.services.crypto_proof import canonical_json_bytes

logger = logging.getLogger("aegis.audit_logger")

GENESIS_AUDIT_LOG_HASH = "0" * 64

ALLOWED_AUDIT_ACTIONS = frozenset({
    "LOGIN",
    "UPLOAD_CONFIG",
    "RUN_AUDIT",
    "ANCHOR_LEDGER",
    "EXPORT_BUNDLE",
    "OPS_AGENT_TRIAGE",
    "REMEDIATION_APPROVED",
})

_SENSITIVE_META_KEYS = frozenset({
    "password",
    "hashed_password",
    "token",
    "access_token",
    "refresh_token",
    "jwt",
    "secret",
    "api_key",
    "private_key",
    "raw_config",
    "authorization",
})


def hash_client_ip(client_ip: str | None) -> str:
    """Hash client IP with SHA-256 so operational logs do not store raw client IPs directly."""
    return hashlib.sha256((client_ip or "unknown").encode("utf-8")).hexdigest()


def sanitize_audit_metadata(metadata: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Strip passwords, JWTs, API keys, private keys, and raw configs from audit metadata."""
    if not metadata:
        return {}
    clean: Dict[str, Any] = {}
    for k, v in metadata.items():
        kl = str(k).lower()
        if any(sens in kl for sens in _SENSITIVE_META_KEYS):
            continue
        if isinstance(v, dict):
            clean[str(k)] = sanitize_audit_metadata(v)
        elif isinstance(v, list):
            clean[str(k)] = [str(item)[:120] for item in v[:20]]
        else:
            clean[str(k)] = str(v)[:256] if isinstance(v, str) else v
    return clean


def compute_entry_hash(
    sequence_num: int,
    timestamp_utc_iso: str,
    actor_id: str,
    role: str,
    action: str,
    target_id: Optional[str],
    correlation_id: str,
    ip_hash: str,
    metadata_json: str,
    prev_log_hash: str,
) -> str:
    """Compute canonical SHA-256 digest linking an audit trail record to its predecessor."""
    payload = {
        "sequence_num": sequence_num,
        "timestamp_utc": timestamp_utc_iso,
        "actor_id": actor_id,
        "role": role,
        "action": action,
        "target_id": target_id or "",
        "correlation_id": correlation_id,
        "ip_hash": ip_hash,
        "metadata_json": metadata_json,
        "prev_log_hash": prev_log_hash,
    }
    return hashlib.sha256(canonical_json_bytes(payload)).hexdigest()


def verify_log_chain(entries: Iterable[AuditTrailEntry | Dict[str, Any]]) -> Dict[str, Any]:
    """Verify hash continuity and recompute entry hashes across an Audit-the-Auditor chain."""
    records = list(entries)
    expected_prev = GENESIS_AUDIT_LOG_HASH
    for idx, rec in enumerate(records):
        if isinstance(rec, AuditTrailEntry):
            ts_iso = rec.timestamp_utc.isoformat()
            d = {
                "sequence_num": rec.sequence_num,
                "timestamp_utc": ts_iso,
                "actor_id": rec.actor_id,
                "role": rec.role,
                "action": rec.action,
                "target_id": rec.target_id,
                "correlation_id": rec.correlation_id,
                "ip_hash": rec.ip_hash,
                "metadata_json": rec.metadata_json,
                "prev_log_hash": rec.prev_log_hash,
                "entry_hash": rec.entry_hash,
            }
        else:
            d = dict(rec)
            ts = d.get("timestamp_utc", "")
            d["timestamp_utc"] = ts.isoformat() if hasattr(ts, "isoformat") else str(ts)

        if d["prev_log_hash"] != expected_prev:
            return {
                "valid": False,
                "checked_entries": idx + 1,
                "broken_at_sequence": d.get("sequence_num"),
                "reason": f"Chain link mismatch at sequence {d.get('sequence_num')}",
            }

        recomputed = compute_entry_hash(
            sequence_num=int(d["sequence_num"]),
            timestamp_utc_iso=d["timestamp_utc"],
            actor_id=str(d["actor_id"]),
            role=str(d["role"]),
            action=str(d["action"]),
            target_id=d.get("target_id"),
            correlation_id=str(d["correlation_id"]),
            ip_hash=str(d["ip_hash"]),
            metadata_json=str(d.get("metadata_json", "{}")),
            prev_log_hash=str(d["prev_log_hash"]),
        )
        if recomputed != d["entry_hash"]:
            return {
                "valid": False,
                "checked_entries": idx + 1,
                "broken_at_sequence": d.get("sequence_num"),
                "reason": f"Tampered entry hash at sequence {d.get('sequence_num')}",
            }
        expected_prev = d["entry_hash"]

    return {
        "valid": True,
        "checked_entries": len(records),
        "broken_at_sequence": None,
        "head_hash": expected_prev,
        "reason": "Audit-the-Auditor hash chain verified",
    }


class AuditLogger:
    """Append-only Audit-the-Auditor service with in-process chain continuity fallback for tests."""

    def __init__(self) -> None:
        self._mem_sequence: int = 0
        self._mem_head_hash: str = GENESIS_AUDIT_LOG_HASH
        self._mem_entries: list[AuditTrailEntry] = []

    def recent_entries(self) -> list[AuditTrailEntry]:
        """Return copy of in-process recorded entries (useful for verification & diagnostics)."""
        return list(self._mem_entries)

    async def log_event(
        self,
        db: Optional[AsyncSession],
        *,
        actor_id: str,
        role: str,
        action: str,
        target_id: Optional[str] = None,
        correlation_id: Optional[str] = None,
        client_ip: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> AuditTrailEntry:
        """Append a sanitized, hash-chained entry to the Audit-the-Auditor log."""
        if action not in ALLOWED_AUDIT_ACTIONS:
            raise ValueError(f"Unsupported audit action: {action}")

        prev_hash = self._mem_head_hash
        next_seq = self._mem_sequence + 1
        is_real_session = isinstance(db, AsyncSession)

        if is_real_session:
            try:
                res = await db.execute(
                    select(AuditTrailEntry)
                    .order_by(AuditTrailEntry.sequence_num.desc())
                    .limit(1)
                )
                last_entry = res.scalar_one_or_none()
                if isinstance(last_entry, AuditTrailEntry):
                    prev_hash = last_entry.entry_hash
                    next_seq = last_entry.sequence_num + 1
            except Exception:
                # Fall back to process chain head if table is uninitialized
                pass

        ts = datetime.now(timezone.utc)
        corr = correlation_id or uuid.uuid4().hex[:12]
        ip_digest = hash_client_ip(client_ip)
        safe_meta_json = canonical_json_bytes(sanitize_audit_metadata(metadata)).decode("utf-8")

        entry_hash = compute_entry_hash(
            sequence_num=next_seq,
            timestamp_utc_iso=ts.isoformat(),
            actor_id=actor_id,
            role=role,
            action=action,
            target_id=target_id,
            correlation_id=corr,
            ip_hash=ip_digest,
            metadata_json=safe_meta_json,
            prev_log_hash=prev_hash,
        )

        entry = AuditTrailEntry(
            id=uuid.uuid4(),
            sequence_num=next_seq,
            timestamp_utc=ts,
            actor_id=actor_id,
            role=role,
            action=action,
            target_id=target_id,
            correlation_id=corr,
            ip_hash=ip_digest,
            metadata_json=safe_meta_json,
            prev_log_hash=prev_hash,
            entry_hash=entry_hash,
        )

        self._mem_sequence = next_seq
        self._mem_head_hash = entry_hash
        self._mem_entries.append(entry)

        if is_real_session:
            db.add(entry)
            try:
                await db.flush()
            except Exception:
                pass

        logger.info(
            "Audit-the-Auditor event recorded",
            extra={
                "action": action,
                "actor_id": actor_id,
                "sequence_num": next_seq,
                "correlation_id": corr,
            },
        )
        return entry


audit_logger = AuditLogger()

