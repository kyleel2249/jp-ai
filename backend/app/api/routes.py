from typing import Annotated

from fastapi import APIRouter, Depends

from app.security.auth import require_user

router = APIRouter()


@router.get("/me")
async def me(user: Annotated[dict, Depends(require_user)]) -> dict:
    return {
        "user_id": user["uid"],
        "email": user.get("email"),
        "email_verified": user.get("email_verified", False),
    }
