"""Authentication router providing JWT login and token refresh endpoints."""

import logging
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.core.exceptions import UnauthorizedException
from backend.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    verify_password,
)
from backend.dependencies import get_db, limiter
from backend.models.user import User
from backend.services.audit_logger import audit_logger

router = APIRouter(prefix="/auth", tags=["Authentication"])
logger = logging.getLogger("aegis.router.auth")


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=100)
    password: str = Field(..., min_length=1, max_length=256)


class RefreshRequest(BaseModel):
    refresh_token: str = Field(..., min_length=10)


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    username: str
    role: str


@router.post("/login", response_model=TokenResponse)
@limiter.limit("10/minute")
async def login(
    request: Request,
    body: LoginRequest,
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    """Authenticate an active user and issue access + refresh JWTs."""
    identifier = body.username.strip()
    result = await db.execute(
        select(User).where(or_(User.username == identifier, User.email == identifier))
    )
    user: Optional[User] = result.scalar_one_or_none()

    if not user or not user.is_active or not verify_password(body.password, user.hashed_password):
        logger.warning("Failed login attempt", extra={"username": identifier})
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )

    claims = {"sub": user.username, "user_id": str(user.id), "role": user.role}
    access_token = create_access_token(claims)
    refresh_token = create_refresh_token(claims)
    await audit_logger.log_event(
        db,
        actor_id=user.username,
        role=user.role,
        action="LOGIN",
        target_id=str(user.id),
        client_ip=request.client.host if request.client else None,
        metadata={"method": "password"},
    )
    logger.info("User authenticated", extra={"username": user.username, "role": user.role})

    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        username=user.username,
        role=user.role,
    )


@router.post("/refresh", response_model=TokenResponse)
@limiter.limit("20/minute")
async def refresh_access_token(
    request: Request,
    body: RefreshRequest,
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    """Issue a new access + refresh token pair using a valid refresh token."""
    try:
        payload = decode_token(body.refresh_token, expected_type="refresh")
    except UnauthorizedException as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=exc.detail,
            headers={"WWW-Authenticate": "Bearer"},
        )

    subject = payload.get("sub")
    if not subject:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token subject",
            headers={"WWW-Authenticate": "Bearer"},
        )

    query = select(User).where(User.username == subject)
    try:
        uid = uuid.UUID(str(subject))
        query = select(User).where(or_(User.username == subject, User.id == uid))
    except ValueError:
        pass

    result = await db.execute(query)
    user: Optional[User] = result.scalar_one_or_none()
    if not user or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account inactive or not found",
            headers={"WWW-Authenticate": "Bearer"},
        )

    claims = {"sub": user.username, "user_id": str(user.id), "role": user.role}
    return TokenResponse(
        access_token=create_access_token(claims),
        refresh_token=create_refresh_token(claims),
        username=user.username,
        role=user.role,
    )

