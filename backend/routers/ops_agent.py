"""Autonomous Ops Agent router (Panic-Mode Triage & Human-in-the-Loop Remediation Sign-Off)."""

from __future__ import annotations

import uuid
from typing import List

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.core.exceptions import PromptInjectionException
from backend.core.security import require_role
from backend.dependencies import get_db, limiter
from backend.models.audit import AuditJob
from backend.models.device import DeviceConfig
from backend.services.audit_logger import audit_logger
from backend.services.ops_agent import (
    OpsApproveRequest,
    OpsApproveResponse,
    OpsTriageRequest,
    OpsTriageResponse,
    ops_agent,
)
from backend.services.parser_service import parser_service
from backend.utils.validators import sanitize_untrusted_config

router = APIRouter(prefix="/ops", tags=["Autonomous Ops Agent"])


@router.post("/triage", response_model=OpsTriageResponse)
@limiter.limit("15/minute")
async def panic_mode_triage(
    request: Request,
    body: OpsTriageRequest,
    db: AsyncSession = Depends(get_db),
    user: dict = Depends(require_role(["auditor", "admin"])),
) -> OpsTriageResponse:
    """Analyze fleet/device blast radius and return calm panic-mode mitigation steps (read-only proposal mode)."""
    device_rows: List[DeviceConfig] = []
    if body.device_ids:
        res = await db.execute(select(DeviceConfig).where(DeviceConfig.id.in_(body.device_ids)))
        device_rows = list(res.scalars().all())
    elif body.audit_job_id:
        job_res = await db.execute(select(AuditJob).where(AuditJob.id == body.audit_job_id))
        job = job_res.scalar_one_or_none()
        if not job:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audit job not found")
        # Include fleet devices so cross-device blast radius can detect lateral paths
        res = await db.execute(select(DeviceConfig).order_by(DeviceConfig.created_at.desc()).limit(50))
        device_rows = list(res.scalars().all())
    else:
        res = await db.execute(select(DeviceConfig).order_by(DeviceConfig.created_at.desc()).limit(50))
        device_rows = list(res.scalars().all())

    if not device_rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No devices found to triage. Upload device configs first.",
        )

    cpg_devices = [
        parser_service.parse_cpg(d.vendor, sanitize_untrusted_config(d.raw_config))
        for d in device_rows
    ]

    try:
        response = ops_agent.analyze_devices(
            devices=cpg_devices,
            incident_context=body.incident_context,
            actor_id=str(user.get("sub", "auditor")),
        )
    except PromptInjectionException as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=exc.detail)

    await audit_logger.log_event(
        db,
        actor_id=str(user.get("sub", "unknown")),
        role=str(user.get("role", "auditor")),
        action="OPS_AGENT_TRIAGE",
        target_id=response.triage_id,
        client_ip=request.client.host if request.client else None,
        metadata={
            "severity_tier": response.severity_tier,
            "devices_analyzed": len(cpg_devices),
            "requires_human_approval": True,
        },
    )
    return response


@router.post("/approve", response_model=OpsApproveResponse)
@limiter.limit("10/minute")
async def approve_remediation_plan(
    request: Request,
    body: OpsApproveRequest,
    db: AsyncSession = Depends(get_db),
    user: dict = Depends(require_role(["auditor", "admin"])),
) -> OpsApproveResponse:
    """Explicit Human-in-the-Loop approval recording sign-off in Audit-the-Auditor hash chain."""
    actor = str(user.get("sub", "unknown"))
    role = str(user.get("role", "auditor"))
    try:
        result = ops_agent.verify_approval(body, actor_id=actor)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    await audit_logger.log_event(
        db,
        actor_id=actor,
        role=role,
        action="REMEDIATION_APPROVED",
        target_id=result.triage_id,
        client_ip=request.client.host if request.client else None,
        metadata={
            "plan_hash": result.plan_hash,
            "operator_note": (body.operator_note or "")[:120],
            "status": result.status,
        },
    )
    return result

