from fastapi import Header, HTTPException
from firebase_admin import auth, credentials, get_app, initialize_app
from firebase_admin.exceptions import FirebaseError

from app.core.config import get_settings


def _firebase_app():
    settings = get_settings()
    try:
        return get_app()
    except ValueError:
        if not settings.firebase_project_id:
            raise RuntimeError("Firebase project is not configured")
        return initialize_app(
            credentials.ApplicationDefault(),
            {"projectId": settings.firebase_project_id},
        )


async def require_user(authorization: str | None = Header(default=None)) -> dict:
    if not authorization:
        raise HTTPException(status_code=401, detail="Bearer token required")
    scheme, separator, token = authorization.partition(" ")
    if not separator or scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(status_code=401, detail="Bearer token required")
    try:
        claims = auth.verify_id_token(
            token.strip(),
            app=_firebase_app(),
            check_revoked=True,
        )
        return {
            "uid": claims["uid"],
            "email": claims.get("email"),
            "email_verified": claims.get("email_verified", False),
        }
    except (FirebaseError, ValueError, RuntimeError, KeyError) as exc:
        raise HTTPException(
            status_code=401,
            detail="Invalid or unverifiable identity token",
        ) from exc
