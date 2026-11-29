import asyncio
import contextlib
import logging
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.api.routes import router
from app.core.config import get_settings
from app.core.http import clean_request_id
from app.core.ratelimit import SlidingWindowLimiter
from app.db.session import close_database, database_is_ready, database_schema_is_ready
from app.trading.worker import run_worker

settings = get_settings()
logging.basicConfig(level=settings.log_level.upper())
logger = logging.getLogger("jp_ai.request")
client_limiter = SlidingWindowLimiter()


@asynccontextmanager
async def lifespan(_: FastAPI):
    worker = None
    if settings.trading_worker_enabled and settings.database_url:
        worker = asyncio.create_task(run_worker(settings.trading_poll_seconds))
    try:
        yield
    finally:
        if worker:
            worker.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await worker
        await close_database()


app = FastAPI(title=settings.app_name, version="0.1.0", lifespan=lifespan)
app.include_router(router, prefix="/api/v1")


def _reject(request: Request) -> JSONResponse | None:
    if not request.url.path.startswith("/api/"):
        return None
    client = request.client.host if request.client else "unknown"
    wait = client_limiter.retry_after(client, settings.rate_limit_per_minute)
    if wait:
        return JSONResponse({"detail": "Too many requests"}, status_code=429,
                            headers={"Retry-After": str(wait)})
    if request.method in {"POST", "PUT", "PATCH"}:
        length = request.headers.get("content-length")
        if length is None or not length.isdigit():
            return JSONResponse({"detail": "Content-Length required"}, status_code=411)
        if int(length) > settings.max_body_bytes:
            return JSONResponse({"detail": "Request body too large"}, status_code=413)
    return None


@app.middleware("http")
async def request_context(request: Request, call_next):
    request_id = clean_request_id(request.headers.get("X-Request-ID"))
    request.state.request_id = request_id
    started = time.perf_counter()
    response = _reject(request) or await call_next(request)
    response.headers["X-Request-ID"] = request_id
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    if settings.app_env == "production":
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    # The path only: query strings can contain search terms.
    logger.info("request_id=%s method=%s path=%s status=%s duration_ms=%.1f", request_id,
                request.method, request.url.path, response.status_code,
                (time.perf_counter() - started) * 1000)
    return response


# Added last so it is outermost and rejected requests still carry CORS headers.
if settings.cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "X-Request-ID"],
        expose_headers=["Retry-After", "X-Request-ID"],
    )


@app.get("/health", tags=["operations"])
async def health() -> dict[str, str]:
    return {"status": "ok", "service": "jp-ai-api"}


@app.get("/ready", tags=["operations"])
async def readiness() -> dict[str, str]:
    database_ok = await database_is_ready()
    migrations_ok = await database_schema_is_ready() if database_ok else False
    checks = {
        "database": "ok" if database_ok else "unavailable",
        "migrations": "ok" if migrations_ok else "pending_or_unavailable",
        "redis": "not_configured",
    }
    if settings.redis_url:
        client = Redis.from_url(settings.redis_url, socket_connect_timeout=2)
        try:
            await client.ping()
            checks["redis"] = "ok"
        except (RedisError, ValueError):
            checks["redis"] = "unavailable"
        finally:
            await client.aclose()
    if checks["database"] != "ok" or checks["migrations"] != "ok" or checks["redis"] == "unavailable":
        raise HTTPException(status_code=503, detail={"status": "not_ready", "checks": checks})
    return {"status": "ready", **checks}
