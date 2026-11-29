import asyncio
import logging
from threading import Lock

from fastapi import Header, HTTPException
from firebase_admin import auth, credentials, get_app, initialize_app
from firebase_admin.exceptions import FirebaseError
from google.auth.credentials import AnonymousCredentials
from google.auth.exceptions import GoogleAuthError

from app.core.config import get_settings

logger = logging.getLogger(__name__)
_init_lock = Lock()


class _PublicVerificationCredential(credentials.Base):
    """ID tokens are checked against public certificates, so no Google secret is needed.

    Without this, the SDK looks for Application Default Credentials, which a non-Google
    host does not have.
    """

    def get_credential(self):
        return AnonymousCredentials()


def _firebase_app():
    settings = get_settings()
    with _init_lock:
        try:
            return get_app()
        except ValueError:
            if not settings.firebase_project_id:
                raise RuntimeError("Firebase project is not configured") from None
            return initialize_app(_PublicVerificationCredential(),
                                  options={"projectId": settings.firebase_project_id})


def _verify(token: str) -> dict:
    return auth.verify_id_token(token, app=_firebase_app(), check_revoked=False)


def _unavailable(exc: Exception) -> HTTPException:
    logger.error("Identity verification unavailable: %s", type(exc).__name__)
    return HTTPException(status_code=503, detail="Identity verification is temporarily unavailable",
                         headers={"Retry-After": "30"})


async def require_user(authorization: str | None = Header(default=None)) -> dict:
    if not authorization:
        raise HTTPException(status_code=401, detail="Bearer token required")
    scheme, separator, token = authorization.partition(" ")
    if not separator or scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(status_code=401, detail="Bearer token required")
    try:
        # Verification can fetch certificates over the network; keep the event loop free.
        claims = await asyncio.to_thread(_verify, token.strip())
        return {"uid": claims["uid"], "email": claims.get("email"),
                "email_verified": claims.get("email_verified", False)}
    except auth.CertificateFetchError as exc:
        raise _unavailable(exc) from exc
    except (FirebaseError, ValueError, KeyError) as exc:
        raise HTTPException(status_code=401,
                            detail="Invalid or unverifiable identity token") from exc
    except (GoogleAuthError, RuntimeError) as exc:
        # A server-side fault must not look like a bad token and sign users out.
        raise _unavailable(exc) from exc
