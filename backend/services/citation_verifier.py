"""Post-Generation Citation Verifier ('Citation or Silence') and Multi-Framework Crosswalk."""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field

_STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "into", "must",
    "shall", "should", "all", "any", "are", "not", "use", "only", "when",
}

# Crosswalk across NIST SP 800-53 Rev 5, DISA STIG, CIS v8, ISO/IEC 27001:2022, PCI-DSS v4.0
FRAMEWORK_CROSSWALKS: Dict[str, Dict[str, List[str]]] = {
    "SC-7": {
        "DISA STIG": ["NET-FW-000010", "NET-DEV-000080"],
        "CIS v8": ["CIS-12.2", "CIS-4.4"],
        "ISO 27001": ["ISO-A.8.20", "ISO-A.8.22"],
        "PCI-DSS": ["PCI-1.2.1", "PCI-1.3.1"],
    },
    "AC-4": {
        "DISA STIG": ["NET-FW-000010", "NET-FW-000025"],
        "CIS v8": ["CIS-12.2"],
        "ISO 27001": ["ISO-A.8.22"],
        "PCI-DSS": ["PCI-1.2.1"],
    },
    "IA-5(1)": {
        "DISA STIG": ["NET-DEV-000030", "NET-DEV-000050"],
        "CIS v8": ["CIS-4.5", "CIS-5.2"],
        "ISO 27001": ["ISO-A.8.5", "ISO-A.8.24"],
        "PCI-DSS": ["PCI-2.2.7", "PCI-8.3.1"],
    },
    "IA-5": {
        "DISA STIG": ["NET-DEV-000120"],
        "CIS v8": ["CIS-4.1", "CIS-5.2"],
        "ISO 27001": ["ISO-A.8.5"],
        "PCI-DSS": ["PCI-2.2.6"],
    },
    "IA-2": {
        "DISA STIG": ["NET-DEV-000010", "NET-DEV-000020"],
        "CIS v8": ["CIS-5.4", "CIS-6.3"],
        "ISO 27001": ["ISO-A.8.5"],
        "PCI-DSS": ["PCI-8.2.1"],
    },
    "SC-8": {
        "DISA STIG": ["NET-DEV-000040", "NET-DEV-000140"],
        "CIS v8": ["CIS-3.10"],
        "ISO 27001": ["ISO-A.8.24"],
        "PCI-DSS": ["PCI-2.2.7", "PCI-4.2.1"],
    },
    "SC-13": {
        "DISA STIG": ["NET-DEV-000140", "NET-VPN-000010"],
        "CIS v8": ["CIS-3.10"],
        "ISO 27001": ["ISO-A.8.24"],
        "PCI-DSS": ["PCI-2.2.7", "PCI-4.2.1"],
    },
    "AU-2": {
        "DISA STIG": ["NET-DEV-000100"],
        "CIS v8": ["CIS-8.2"],
        "ISO 27001": ["ISO-A.8.15"],
        "PCI-DSS": ["PCI-10.2"],
    },
    "AU-12": {
        "DISA STIG": ["NET-FW-000090"],
        "CIS v8": ["CIS-8.5"],
        "ISO 27001": ["ISO-A.8.15"],
        "PCI-DSS": ["PCI-10.2.1"],
    },
}

# Reverse lookup from any framework control ID (e.g., NET-FW-000010, CIS-12.2) back to sibling controls
_REVERSE_CROSSWALK_SETS: Dict[str, set[str]] = {}
for base_ctrl, mapping in FRAMEWORK_CROSSWALKS.items():
    all_siblings = [base_ctrl] + [cid for ids in mapping.values() for cid in ids]
    for cid in all_siblings:
        bucket = _REVERSE_CROSSWALK_SETS.setdefault(cid.upper(), set())
        for other in all_siblings:
            if other.upper() != cid.upper():
                bucket.add(other)
_REVERSE_CROSSWALK: Dict[str, List[str]] = {
    k: sorted(v) for k, v in _REVERSE_CROSSWALK_SETS.items()
}


def get_crosswalk_ids(control_id: str) -> List[str]:
    """Return related framework control IDs across NIST, DISA STIG, CIS v8, ISO 27001, PCI-DSS."""
    return list(_REVERSE_CROSSWALK.get(control_id.upper().strip(), []))


def _tokenize(text: str) -> set[str]:
    return {
        tok
        for tok in re.findall(r"[a-z0-9\-/]{3,}", text.lower())
        if tok not in _STOPWORDS
    }


def _quote_matches_chunk(quote: str, chunk_text: str) -> tuple[bool, float]:
    """Return (matched, overlap_score) by checking normalized substring or token overlap."""
    q_norm = re.sub(r"\s+", " ", (quote or "").lower()).strip()
    c_norm = re.sub(r"\s+", " ", (chunk_text or "").lower()).strip()
    if not q_norm or not c_norm:
        return False, 0.0

    # Exact substring match (for quoted directives >= 12 chars)
    if len(q_norm) >= 12 and q_norm in c_norm:
        return True, 1.0

    q_tokens = _tokenize(q_norm)
    c_tokens = _tokenize(c_norm)
    if not q_tokens or not c_tokens:
        return False, 0.0

    overlap = len(q_tokens & c_tokens) / max(len(q_tokens), 1)
    # Require meaningful lexical grounding (>= 45% of quote tokens present, or >= 3 matching content tokens)
    matched = overlap >= 0.45 or len(q_tokens & c_tokens) >= 3
    return matched, round(overlap, 3)


class VerifiedCitationResult(BaseModel):
    """Structured audit finding output after Citation-or-Silence verification."""

    verification_status: str  # DETERMINISTIC_VERIFIED | VERIFIED | UNVERIFIED_ABSTAIN
    verified_chunk_id: Optional[str] = None
    overlap_score: float = 0.0
    crosswalk_ids: List[str] = Field(default_factory=list)
    confidence: float = 0.0
    reason: str = ""


class CitationVerifier:
    """Enforces zero-hallucination invariant on LLM-produced compliance findings."""

    def verify_single(
        self,
        finding: Dict[str, Any],
        retrieved_chunks: List[Dict[str, Any]],
    ) -> VerifiedCitationResult:
        source = str(finding.get("source", "")).lower()
        control_id = str(finding.get("control_id", "")).strip()
        crosswalks = get_crosswalk_ids(control_id)

        if source == "symbolic_engine" or finding.get("verification_status") == "DETERMINISTIC_VERIFIED":
            return VerifiedCitationResult(
                verification_status="DETERMINISTIC_VERIFIED",
                overlap_score=1.0,
                crosswalk_ids=finding.get("crosswalk_ids") or crosswalks,
                confidence=1.0,
                reason="Deterministic CPG invariant match",
            )

        if not control_id or not retrieved_chunks:
            return VerifiedCitationResult(
                verification_status="UNVERIFIED_ABSTAIN",
                crosswalk_ids=crosswalks,
                confidence=0.0,
                reason="Missing control_id or empty retrieved RAG context",
            )

        # Match retrieved chunks by control_id (or optional chunk_id when provided)
        requested_chunk_id = finding.get("chunk_id") or finding.get("retrieved_chunk_id")
        ctrl_upper = control_id.upper()
        candidates: List[Dict[str, Any]] = []
        for ch in retrieved_chunks:
            ch_ctrl = str(ch.get("control_id", "")).upper().strip()
            ch_id = str(ch.get("chunk_id") or ch.get("id") or "").strip()
            if requested_chunk_id and ch_id and str(requested_chunk_id).strip() != ch_id:
                continue
            if ch_ctrl == ctrl_upper:
                candidates.append(ch)

        if not candidates:
            return VerifiedCitationResult(
                verification_status="UNVERIFIED_ABSTAIN",
                crosswalk_ids=crosswalks,
                confidence=0.0,
                reason=f"Hallucinated or unretrieved control_id '{control_id}' not in retrieved PostgreSQL chunks",
            )

        quote_text = str(
            finding.get("quoted_directive")
            or finding.get("citation_quote")
            or finding.get("quote")
            or finding.get("description")
            or ""
        ).strip()

        best_chunk_id: Optional[str] = None
        best_score = 0.0
        for ch in candidates:
            chunk_body = " ".join(
                str(part)
                for part in [ch.get("title", ""), ch.get("description", ""), ch.get("full_text", ""), ch.get("chunk_text", "")]
                if part
            )
            matched, score = _quote_matches_chunk(quote_text, chunk_body)
            if score >= best_score:
                best_score = score
                best_chunk_id = str(ch.get("chunk_id") or ch.get("id") or control_id)
            if matched:
                orig_conf = float(finding.get("confidence", 0.85) or 0.85)
                return VerifiedCitationResult(
                    verification_status="VERIFIED",
                    verified_chunk_id=best_chunk_id,
                    overlap_score=score,
                    crosswalk_ids=finding.get("crosswalk_ids") or crosswalks,
                    confidence=max(0.75, min(1.0, orig_conf)),
                    reason=f"Verified against retrieved chunk '{best_chunk_id}' (overlap={score})",
                )

        return VerifiedCitationResult(
            verification_status="UNVERIFIED_ABSTAIN",
            crosswalk_ids=crosswalks,
            overlap_score=best_score,
            confidence=0.0,
            reason=f"Quoted directive failed lexical verification against retrieved chunk (overlap={best_score})",
        )

    def verify_findings(
        self,
        findings: List[Dict[str, Any]],
        retrieved_chunks: List[Dict[str, Any]],
        drop_unverified: bool = False,
    ) -> List[Dict[str, Any]]:
        """Verify all findings; drop or abstain any finding lacking exact chunk provenance."""
        verified_out: List[Dict[str, Any]] = []
        for item in findings:
            res = self.verify_single(item, retrieved_chunks)
            if drop_unverified and res.verification_status == "UNVERIFIED_ABSTAIN":
                continue
            enriched = dict(item)
            enriched["verification_status"] = res.verification_status
            enriched["confidence"] = res.confidence
            enriched["verified_chunk_id"] = res.verified_chunk_id
            enriched["overlap_score"] = res.overlap_score
            enriched["verification_reason"] = res.reason
            if res.crosswalk_ids:
                enriched["crosswalk_ids"] = res.crosswalk_ids
            if res.verification_status == "UNVERIFIED_ABSTAIN":
                enriched["is_verified"] = False
            else:
                enriched["is_verified"] = True
            verified_out.append(enriched)
        return verified_out


citation_verifier = CitationVerifier()

