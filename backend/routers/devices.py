"""Device upload, listing, retrieval, and configuration drift router."""

import logging
import uuid
from typing import List, Optional

from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.config import get_settings
from backend.core.security import require_role
from backend.dependencies import get_db, limiter
from backend.models.device import DeviceConfig
from backend.schemas.audit import (
    DeviceUploadResponse,
    DriftAnalysisResponse,
    DriftAnalyzeRequest,
    DriftLineResponse,
    SemanticDriftResponse,
)
from backend.services.audit_logger import audit_logger
from backend.services.drift_service import drift_service
from backend.utils.validators import sanitize_untrusted_config

router = APIRouter(prefix="/devices", tags=["Devices"])
logger = logging.getLogger("aegis.router.devices")

ALLOWED_VENDORS = {
    "cisco_ios", "cisco_asa", "cisco",
    "palo_alto", "paloalto",
    "juniper", "junos",
    "fortinet", "fortigate", "fortios",
    "checkpoint", "check_point", "gaia",
    "cloud_sg", "aws_sg", "azure_nsg", "gcp_fw",
}


@router.post("/upload", response_model=DeviceUploadResponse, status_code=status.HTTP_201_CREATED)
@limiter.limit("30/minute")
async def upload_device_config(
    request: Request,
    file: UploadFile = File(...),
    vendor: str = Form(...),
    device_name: str = Form(default=None),
    device_type: str = Form(default="firewall"),
    db: AsyncSession = Depends(get_db),
    _user: dict = Depends(require_role(["auditor", "admin"])),
) -> DeviceUploadResponse:
    """Upload and store a raw device configuration file."""
    vendor_normalized = vendor.lower().strip().replace("-", "_").replace(" ", "_")
    if vendor_normalized not in ALLOWED_VENDORS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Unsupported vendor '{vendor}'. Supported: {sorted(ALLOWED_VENDORS)}",
        )

    # Read config content
    content_bytes = await file.read()
    if len(content_bytes) > 10 * 1024 * 1024:  # 10 MB limit
        raise HTTPException(status_code=413, detail="Config file too large (max 10 MB)")

    try:
        raw_config = sanitize_untrusted_config(content_bytes.decode("utf-8", errors="replace"))
    except Exception:
        raise HTTPException(status_code=400, detail="Unable to decode file as UTF-8")

    device = DeviceConfig(
        vendor=vendor_normalized,
        device_name=device_name or file.filename,
        device_type=device_type,
        raw_config=raw_config,
        filename=file.filename,
    )
    db.add(device)
    await db.flush()

    await audit_logger.log_event(
        db,
        actor_id=str(_user.get("sub", "unknown")),
        role=str(_user.get("role", "auditor")),
        action="UPLOAD_CONFIG",
        target_id=str(device.id),
        client_ip=request.client.host if request.client else None,
        metadata={"vendor": vendor_normalized, "device_type": device_type},
    )
    logger.info("Device config uploaded", extra={"vendor": vendor_normalized, "id": str(device.id)})

    return DeviceUploadResponse(
        id=device.id,
        vendor=device.vendor,
        device_name=device.device_name,
        device_type=device.device_type,
        filename=device.filename,
        created_at=device.created_at,
    )


@router.get("", response_model=List[DeviceUploadResponse])
async def list_devices(
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    _user: dict = Depends(require_role(["auditor", "admin"])),
) -> List[DeviceUploadResponse]:
    """List all registered device configurations."""
    result = await db.execute(
        select(DeviceConfig)
        .order_by(DeviceConfig.created_at.desc())
        .offset(skip)
        .limit(limit)
    )
    devices = result.scalars().all()
    return [
        DeviceUploadResponse(
            id=d.id,
            vendor=d.vendor,
            device_name=d.device_name,
            device_type=d.device_type,
            filename=d.filename,
            created_at=d.created_at,
        )
        for d in devices
    ]


@router.post("/seed-demo", response_model=List[DeviceUploadResponse], status_code=status.HTTP_201_CREATED)
async def seed_demo_devices(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: dict = Depends(require_role(["admin"])),
) -> List[DeviceUploadResponse]:
    """Dev-only one-click loader for the 5-device golden mock fixture pack (admin + AEGIS_ENABLE_DEMO_SEED=true)."""
    settings = get_settings()
    if not settings.AEGIS_ENABLE_DEMO_SEED:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Demo fixture seeding is disabled (set AEGIS_ENABLE_DEMO_SEED=true in development).",
        )

    fixture_dir = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "golden_configs"
    specs = [
        ("cisco_ios_core.cfg", "cisco_ios", "CORE-CISCO-RTR-01", "router_firewall"),
        ("palo_alto_edge.xml", "palo_alto", "PA-PERIMETER-FW01", "firewall"),
        ("fortinet_branch.conf", "fortinet", "FGT-BRANCH-01", "firewall"),
        ("juniper_srx_dc.conf", "juniper", "SRX-DC-GW01", "firewall"),
        ("cloud_sg_aws.json", "aws_sg", "aws-dmz-ingress-sg", "cloud_firewall"),
    ]
    created: List[DeviceConfig] = []
    for filename, vendor, name, dtype in specs:
        fpath = fixture_dir / filename
        if not fpath.is_file():
            continue
        safe_cfg = sanitize_untrusted_config(fpath.read_text(encoding="utf-8"))
        dev = DeviceConfig(
            vendor=vendor,
            device_name=name,
            device_type=dtype,
            raw_config=safe_cfg,
            filename=filename,
        )
        db.add(dev)
        created.append(dev)
    await db.flush()

    await audit_logger.log_event(
        db,
        actor_id=str(current_user.get("sub", "admin")),
        role=str(current_user.get("role", "admin")),
        action="UPLOAD_CONFIG",
        target_id="seed-demo-5-devices",
        client_ip=request.client.host if request.client else None,
        metadata={"seeded_count": len(created)},
    )

    return [
        DeviceUploadResponse(
            id=d.id,
            vendor=d.vendor,
            device_name=d.device_name,
            device_type=d.device_type,
            filename=d.filename,
            created_at=d.created_at,
        )
        for d in created
    ]


@router.get("/{device_id}", response_model=DeviceUploadResponse)
async def get_device(
    device_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _user: dict = Depends(require_role(["auditor", "admin"])),
) -> DeviceUploadResponse:
    """Retrieve a device config by ID."""
    result = await db.execute(select(DeviceConfig).where(DeviceConfig.id == device_id))
    device = result.scalar_one_or_none()
    if not device:
        raise HTTPException(status_code=404, detail=f"Device '{device_id}' not found")

    return DeviceUploadResponse(
        id=device.id,
        vendor=device.vendor,
        device_name=device.device_name,
        device_type=device.device_type,
        filename=device.filename,
        created_at=device.created_at,
    )


@router.post("/drift", response_model=DriftAnalysisResponse)
@limiter.limit("20/minute")
async def analyze_config_drift(
    request: Request,
    body: DriftAnalyzeRequest,
    _user: dict = Depends(require_role(["auditor", "admin"])),
) -> DriftAnalysisResponse:
    """Analyze configuration drift between baseline and current configuration."""
    report = drift_service.analyze_drift(
        vendor=body.vendor,
        baseline_config=body.baseline_config,
        current_config=body.current_config,
        hostname=body.hostname or "network-device",
    )
    return DriftAnalysisResponse(
        vendor=report.vendor,
        hostname=report.hostname,
        total_added_lines=report.total_added_lines,
        total_removed_lines=report.total_removed_lines,
        drift_severity=report.drift_severity,
        security_regressions_detected=report.security_regressions_detected,
        security_improvements_detected=report.security_improvements_detected,
        semantic_drift=[
            SemanticDriftResponse(
                category=s.category,
                action=s.action,
                severity=s.severity,
                description=s.description,
                remediation_advice=s.remediation_advice,
            )
            for s in report.semantic_drift
        ],
        line_diff=[
            DriftLineResponse(
                change_type=l.change_type,
                line_number=l.line_number,
                content=l.content,
                security_impact=l.security_impact,
                impact_description=l.impact_description,
            )
            for l in report.line_diff
        ],
        summary=report.summary,
    )
