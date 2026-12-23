"""Protected compliance export router (Proof Bundle JSON, Signed PDF, DISA STIG .ckl, NIST OSCAL JSON, SARIF v2.1.0)."""

from __future__ import annotations

import uuid
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import JSONResponse, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.core.security import require_role
from backend.dependencies import get_db, limiter
from backend.models.audit import AuditJob
from backend.services.audit_logger import audit_logger
from backend.services.exporters import compliance_exporter
from backend.services.parser_service import parser_service
from backend.utils.validators import sanitize_untrusted_config

router = APIRouter(prefix="/exports", tags=["Compliance Exporters"])


async def _load_audit_export_context(
    db: AsyncSession,
    audit_job_id: uuid.UUID,
) -> tuple[Dict[str, Any], Any, List[Dict[str, Any]], str]:
    res = await db.execute(
        select(AuditJob)
        .options(selectinload(AuditJob.findings), selectinload(AuditJob.device_config))
        .where(AuditJob.id == audit_job_id)
    )
    job = res.scalar_one_or_none()
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audit job not found")

    device = job.device_config
    safe_raw = sanitize_untrusted_config(device.raw_config) if device else ""
    vendor = device.vendor if device else "unknown"
    hostname = device.device_name if device else "unknown-device"
    cpg_device = parser_service.parse_cpg(vendor, safe_raw) if device else {"vendor": vendor, "hostname": hostname}

    findings: List[Dict[str, Any]] = [
        {
            "control_id": f.control_id,
            "framework": f.framework,
            "severity": f.severity,
            "finding_title": f.finding_title,
            "finding_description": f.finding_description,
            "device_rule_reference": f.device_rule_reference or "",
            "remediation": f.remediation or "",
            "remediation_steps": list(f.remediation_steps or []),
            "verification_command": f.verification_command or "",
            "rollback_steps": list(f.rollback_steps or []),
            "citation_source": f.citation_source or "",
            "citation_section": f.citation_section or "",
            "confidence_score": f.confidence_score,
        }
        for f in (job.findings or [])
    ]

    metadata = {
        "audit_job_id": str(job.id),
        "device_config_id": str(job.device_config_id),
        "vendor": vendor,
        "hostname": cpg_device.hostname if hasattr(cpg_device, "hostname") else hostname,
        "filename": device.filename if device else f"{hostname}.cfg",
        "frameworks": list(job.framework_filter or []),
        "compliance_score_percent": job.compliance_score_percent,
    }
    return metadata, cpg_device, findings, safe_raw


async def _log_export(
    request: Request,
    db: AsyncSession,
    user: dict,
    audit_job_id: uuid.UUID,
    fmt: str,
) -> None:
    await audit_logger.log_event(
        db,
        actor_id=str(user.get("sub", "unknown")),
        role=str(user.get("role", "auditor")),
        action="EXPORT_BUNDLE",
        target_id=str(audit_job_id),
        client_ip=request.client.host if request.client else None,
        metadata={"format": fmt},
    )


@router.get("/{audit_job_id}/proof-bundle")
@limiter.limit("20/minute")
async def export_proof_bundle(
    request: Request,
    audit_job_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user: dict = Depends(require_role(["auditor", "admin"])),
) -> JSONResponse:
    """Export Ed25519-signed offline JSON proof bundle."""
    meta, cpg, findings, _ = await _load_audit_export_context(db, audit_job_id)
    bundle = compliance_exporter.build_proof(meta, cpg, findings)
    await _log_export(request, db, user, audit_job_id, "proof-bundle-json")
    return JSONResponse(content=bundle)


@router.get("/{audit_job_id}/pdf")
@limiter.limit("20/minute")
async def export_pdf_report(
    request: Request,
    audit_job_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user: dict = Depends(require_role(["auditor", "admin"])),
) -> Response:
    """Export executive signed PDF report."""
    meta, cpg, findings, _ = await _load_audit_export_context(db, audit_job_id)
    pdf_bytes = compliance_exporter.export_signed_pdf(meta, cpg, findings)
    await _log_export(request, db, user, audit_job_id, "signed-pdf")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="aegis-audit-{audit_job_id}.pdf"'},
    )


@router.get("/{audit_job_id}/ckl")
@limiter.limit("20/minute")
async def export_ckl_checklist(
    request: Request,
    audit_job_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user: dict = Depends(require_role(["auditor", "admin"])),
) -> Response:
    """Export DISA STIG Viewer compatible .ckl XML checklist."""
    meta, _, findings, _ = await _load_audit_export_context(db, audit_job_id)
    ckl_xml = compliance_exporter.export_disa_stig_ckl(meta, findings)
    await _log_export(request, db, user, audit_job_id, "disa-stig-ckl")
    return Response(
        content=ckl_xml,
        media_type="application/xml",
        headers={"Content-Disposition": f'attachment; filename="aegis-audit-{audit_job_id}.ckl"'},
    )


@router.get("/{audit_job_id}/oscal")
@limiter.limit("20/minute")
async def export_oscal_results(
    request: Request,
    audit_job_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user: dict = Depends(require_role(["auditor", "admin"])),
) -> JSONResponse:
    """Export NIST OSCAL assessment-results JSON."""
    meta, cpg, findings, _ = await _load_audit_export_context(db, audit_job_id)
    oscal = compliance_exporter.export_nist_oscal_json(meta, cpg, findings)
    await _log_export(request, db, user, audit_job_id, "nist-oscal-json")
    return JSONResponse(content=oscal)


@router.get("/{audit_job_id}/sarif")
@limiter.limit("20/minute")
async def export_sarif_report(
    request: Request,
    audit_job_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user: dict = Depends(require_role(["auditor", "admin"])),
) -> JSONResponse:
    """Export OASIS SARIF v2.1.0 report."""
    meta, _, findings, safe_raw = await _load_audit_export_context(db, audit_job_id)
    sarif = compliance_exporter.export_sarif_v21(meta, findings, safe_raw)
    await _log_export(request, db, user, audit_job_id, "sarif-v2.1.0")
    return JSONResponse(content=sarif, media_type="application/sarif+json")

