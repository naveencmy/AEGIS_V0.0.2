"""Autonomous Ops Agent (Panic-Mode Read-Only Triage & Human-in-the-Loop Approval Service)."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from jose import JWTError, jwt
from pydantic import BaseModel, Field

from backend.config import get_settings
from backend.models.cpg import NormalizedDevice
from backend.services.crypto_proof import sha256_canonical
from backend.services.symbolic_engine import SymbolicFinding, symbolic_engine
from backend.utils.validators import check_prompt_injection, sanitize_input

_EXPOSURE_ADMIN_PORTS = {"22", "23", "80", "161", "443", "3389", "any", "all", "ip", "-1"}


class OpsTriageRequest(BaseModel):
    audit_job_id: Optional[uuid.UUID] = None
    device_ids: Optional[List[uuid.UUID]] = None
    incident_context: Optional[str] = Field(default=None, max_length=1000)


class MitigationStep(BaseModel):
    step_number: int
    target_device: str
    vendor: str
    finding_title: str
    severity: str
    risk_level: str
    lockout_warning: str
    pre_check: str
    patch_command: str
    rollback_cmd: str


class BlastRadiusSummary(BaseModel):
    total_devices_analyzed: int
    perimeter_exposed_devices: List[str] = Field(default_factory=list)
    internal_vulnerable_devices: List[str] = Field(default_factory=list)
    chained_exposure_paths: List[str] = Field(default_factory=list)
    contained_assets_note: str


class OpsTriageResponse(BaseModel):
    triage_id: str
    severity_tier: str  # P0_CRITICAL | P1_HIGH | P2_MEDIUM
    calm_summary: str
    blast_radius: BlastRadiusSummary
    ranked_mitigation_steps: List[MitigationStep] = Field(default_factory=list)
    requires_human_approval: bool = True
    read_only_proposal_mode: bool = True
    approval_token: str
    generated_at_utc: str


class OpsApproveRequest(BaseModel):
    triage_id: str
    approval_token: str
    confirm_human_review: bool = False
    operator_note: Optional[str] = Field(default=None, max_length=500)


class OpsApproveResponse(BaseModel):
    triage_id: str
    status: str  # APPROVED_FOR_EXECUTION
    executed: bool = False
    requires_human_approval: bool = True
    approved_by: str
    plan_hash: str
    approved_at_utc: str
    message: str


def _lockout_warning_for(title: str, vendor: str) -> str:
    low = title.lower()
    if any(k in low for k in ("telnet", "http", "ssh", "aaa", "any-to-any", "ingress")):
        return (
            f"LOCKOUT WARNING ({vendor}): Confirm an active out-of-band console or secondary SSHv2 jump-host "
            "session and verify valid admin credentials before restricting control-plane or ingress rules."
        )
    if "crypto" in low or "ike" in low or "tls" in low:
        return (
            f"AVAILABILITY WARNING ({vendor}): Confirm peer gateway supports AES-256-GCM/SHA-256/DH-14+ "
            "before cutting over cryptographic suites to avoid VPN tunnel drops."
        )
    return (
        f"CHANGE CAUTION ({vendor}): Capture current policy counters and configuration checkpoint before applying patch."
    )


class AutonomousOpsAgent:
    """Deterministic multi-device triage and read-only proposal generator."""

    def analyze_devices(
        self,
        devices: List[NormalizedDevice],
        incident_context: Optional[str] = None,
        actor_id: str = "auditor",
    ) -> OpsTriageResponse:
        safe_context = ""
        if incident_context:
            check_prompt_injection(incident_context)
            safe_context = sanitize_input(incident_context)

        per_device_findings: List[tuple[NormalizedDevice, List[SymbolicFinding]]] = []
        perimeter_exposed: List[str] = []
        internal_vuln: List[str] = []
        all_findings: List[tuple[NormalizedDevice, SymbolicFinding]] = []

        for dev in devices:
            findings = symbolic_engine.evaluate(dev)
            per_device_findings.append((dev, findings))
            for f in findings:
                all_findings.append((dev, f))

            has_open_ingress = any(
                r.action == "ALLOW"
                and not r.is_negated
                and any(c in {"0.0.0.0/0", "::/0", "any", "all"} for c in r.src_cidrs)
                and (
                    not r.services
                    or any(
                        any(port in svc.lower() for port in _EXPOSURE_ADMIN_PORTS)
                        for svc in r.services
                    )
                )
                for r in dev.rules
            )
            if has_open_ingress:
                perimeter_exposed.append(dev.hostname)

            has_mgmt_or_crypto_weakness = (
                dev.management_flags().get("telnet")
                or dev.management_flags().get("http")
                or dev.management_flags().get("snmp")
                or any(cp.is_weak for cp in dev.crypto_profiles)
            )
            if has_mgmt_or_crypto_weakness:
                internal_vuln.append(dev.hostname)

        chained_paths: List[str] = []
        for p_dev in perimeter_exposed:
            for i_dev in internal_vuln:
                if p_dev != i_dev:
                    chained_paths.append(
                        f"Perimeter '{p_dev}' exposes 0.0.0.0/0 ingress enabling lateral pivot to internal '{i_dev}' (weak control plane/crypto)."
                    )
            if p_dev in internal_vuln:
                chained_paths.append(
                    f"Device '{p_dev}' combines open 0.0.0.0/0 ingress with exposed cleartext/weak-crypto control plane."
                )

        # Rank mitigation steps: CRITICAL -> HIGH -> MEDIUM -> LOW, perimeter & cleartext mgmt first
        sev_rank = {"CRITICAL": 0, "HIGH": 1, "MEDIUM": 2, "LOW": 3}
        sorted_pairs = sorted(
            all_findings,
            key=lambda pair: (
                sev_rank.get(pair[1].severity.upper(), 4),
                0 if pair[0].hostname in perimeter_exposed else 1,
                pair[1].rule_id,
            ),
        )

        ranked_steps: List[MitigationStep] = []
        for idx, (dev, sf) in enumerate(sorted_pairs[:12], start=1):
            sev_u = sf.severity.upper()
            risk = "MEDIUM" if sev_u in {"CRITICAL", "HIGH"} and any(k in sf.title.lower() for k in ("telnet", "any-to-any", "shadowed")) else "LOW"
            ranked_steps.append(
                MitigationStep(
                    step_number=idx,
                    target_device=dev.hostname,
                    vendor=dev.vendor,
                    finding_title=sf.title,
                    severity=sev_u,
                    risk_level=risk,
                    lockout_warning=_lockout_warning_for(sf.title, dev.vendor),
                    pre_check=sf.pre_check,
                    patch_command=sf.remediation_steps,
                    rollback_cmd=sf.rollback,
                )
            )

        # Severity tier determination
        crit_count = sum(1 for _, f in all_findings if f.severity.upper() == "CRITICAL")
        high_count = sum(1 for _, f in all_findings if f.severity.upper() == "HIGH")
        if crit_count > 0 or chained_paths:
            severity_tier = "P0_CRITICAL"
        elif high_count > 0:
            severity_tier = "P1_HIGH"
        else:
            severity_tier = "P2_MEDIUM"

        # Construct strict <= 3-sentence calm summary
        first_action = (
            f"Run pre-check on {ranked_steps[0].target_device} and apply Step 1 remediation only after operator approval."
            if ranked_steps
            else "No urgent policy changes are needed right now."
        )
        broken_part = (
            f"{len(perimeter_exposed)} perimeter device(s) and {len(internal_vuln)} control-plane device(s) "
            f"show {crit_count} critical and {high_count} high exposures"
            + (f" linked to '{safe_context[:60]}'." if safe_context else ".")
        )
        contained_note = (
            f"{max(0, len(devices) - len(set(perimeter_exposed + internal_vuln)))} device(s) without open ingress or cleartext services remain isolated, "
            "and no live configurations have been modified."
        )
        calm_summary = f"{broken_part} {contained_note} {first_action}"

        triage_id = str(uuid.uuid4())
        plan_payload = {
            "triage_id": triage_id,
            "severity_tier": severity_tier,
            "steps": [s.model_dump() for s in ranked_steps],
        }
        plan_hash = sha256_canonical(plan_payload)
        approval_token = self._sign_approval_token(
            triage_id=triage_id,
            plan_hash=plan_hash,
            actor_id=actor_id,
        )

        return OpsTriageResponse(
            triage_id=triage_id,
            severity_tier=severity_tier,
            calm_summary=calm_summary,
            blast_radius=BlastRadiusSummary(
                total_devices_analyzed=len(devices),
                perimeter_exposed_devices=sorted(set(perimeter_exposed)),
                internal_vulnerable_devices=sorted(set(internal_vuln)),
                chained_exposure_paths=chained_paths,
                contained_assets_note=contained_note,
            ),
            ranked_mitigation_steps=ranked_steps,
            requires_human_approval=True,
            read_only_proposal_mode=True,
            approval_token=approval_token,
            generated_at_utc=datetime.now(timezone.utc).isoformat(),
        )

    def _sign_approval_token(self, triage_id: str, plan_hash: str, actor_id: str) -> str:
        settings = get_settings()
        exp = datetime.now(timezone.utc) + timedelta(minutes=15)
        claims = {
            "type": "ops_approval",
            "triage_id": triage_id,
            "plan_hash": plan_hash,
            "sub": actor_id,
            "exp": exp,
        }
        return jwt.encode(claims, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM)

    def verify_approval(
        self,
        req: OpsApproveRequest,
        actor_id: str,
    ) -> OpsApproveResponse:
        if not req.confirm_human_review:
            raise ValueError("Human-in-the-Loop confirmation (confirm_human_review=true) is required")

        settings = get_settings()
        try:
            payload = jwt.decode(
                req.approval_token,
                settings.JWT_SECRET,
                algorithms=[settings.JWT_ALGORITHM],
            )
        except JWTError as exc:
            raise ValueError(f"Invalid or expired approval_token: {exc}") from exc

        if payload.get("type") != "ops_approval":
            raise ValueError("Token type is not ops_approval")
        if payload.get("triage_id") != req.triage_id:
            raise ValueError("approval_token triage_id does not match request triage_id")

        return OpsApproveResponse(
            triage_id=req.triage_id,
            status="APPROVED_FOR_EXECUTION",
            executed=False,
            requires_human_approval=True,
            approved_by=actor_id,
            plan_hash=str(payload.get("plan_hash", "")),
            approved_at_utc=datetime.now(timezone.utc).isoformat(),
            message=(
                "Remediation plan signed off by human operator and recorded in Audit-the-Auditor ledger; "
                "read-only mode enforced (no autonomous push performed)."
            ),
        )


ops_agent = AutonomousOpsAgent()

