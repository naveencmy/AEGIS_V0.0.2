"""Authentication, JWT tokens, and strict RBAC security."""

from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
from fastapi import Depends
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from passlib.context import CryptContext

from backend.config import get_settings
from backend.core.exceptions import ForbiddenException, UnauthorizedException

pwd_context = CryptContext(schemes=["pbkdf2_sha256"], deprecated="auto")
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login", auto_error=False)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    if hashed_password.startswith(("$2a$", "$2b$", "$2y$")):
        try:
            return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
        except ValueError:
            return False
    return pwd_context.verify(plain_password, hashed_password)


def get_password_hash(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def create_access_token(data: dict[str, Any], expires_delta: timedelta | None = None) -> str:
    settings = get_settings()
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + (
        expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    to_encode.update({"exp": expire, "type": "access"})
    return jwt.encode(to_encode, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM)


def create_refresh_token(data: dict[str, Any]) -> str:
    settings = get_settings()
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    to_encode.update({"exp": expire, "type": "refresh"})
    return jwt.encode(to_encode, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM)


def decode_token(token: str, expected_type: str = "access") -> dict[str, Any]:
    settings = get_settings()
    try:
        payload = jwt.decode(
            token, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM]
        )
    except JWTError as exc:
        raise UnauthorizedException("Invalid or expired authentication token") from exc

    if payload.get("type") != expected_type or not payload.get("sub"):
        raise UnauthorizedException("Invalid authentication token claims")
    return payload


async def get_current_user_optional(token: str | None = Depends(oauth2_scheme)) -> dict[str, Any] | None:
    if not token:
        return None
    try:
        return decode_token(token, expected_type="access")
    except UnauthorizedException:
        return None


def require_role(allowed_roles: list[str]):
    """FastAPI dependency enforcing authenticated JWT + explicit RBAC role membership."""
    allowed_set = {r.lower() for r in allowed_roles}

    async def role_checker(token: str | None = Depends(oauth2_scheme)) -> dict[str, Any]:
        if not token:
            raise UnauthorizedException("Authentication required")
        payload = decode_token(token, expected_type="access")
        user_role = str(payload.get("role", "")).strip().lower()
        if user_role not in allowed_set and user_role != "admin":
            raise ForbiddenException(f"Requires one of roles: {', '.join(allowed_roles)}")
        return payload

    return role_checker
