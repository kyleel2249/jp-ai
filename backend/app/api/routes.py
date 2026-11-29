from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.agents import router as agents_router
from app.api.ai import router as ai_router
from app.api.conversations import router as conversations_router
from app.api.jp_alpha import router as jp_alpha_router
from app.api.memory import router as memory_router
from app.api.provider_keys import router as provider_keys_router
from app.api.trading import router as trading_router
from app.security.auth import require_user

router = APIRouter()
router.include_router(conversations_router)
router.include_router(ai_router)
router.include_router(agents_router)
router.include_router(jp_alpha_router)
router.include_router(memory_router)
router.include_router(provider_keys_router)
router.include_router(trading_router)


@router.get("/me")
async def me(user: Annotated[dict, Depends(require_user)]) -> dict:
    return {"user_id": user["uid"], "email": user.get("email"),
            "email_verified": user.get("email_verified", False)}
