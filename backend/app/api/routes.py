from fastapi import APIRouter, Depends
from app.security.auth import require_user
router = APIRouter()
@router.get("/me")
async def me(user: dict = Depends(require_user)) -> dict:
    return {"user_id": user["uid"]}
