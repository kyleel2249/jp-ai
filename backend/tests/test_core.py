from app.core.http import async_database_url, clean_request_id, like_pattern, payload_hash
from app.core.ratelimit import SlidingWindowLimiter


def test_limiter_blocks_then_recovers():
    now = [0.0]
    limiter = SlidingWindowLimiter(window_seconds=60, clock=lambda: now[0])
    assert [limiter.retry_after("a", 2) for _ in range(2)] == [0, 0]
    assert limiter.retry_after("a", 2) > 0
    assert limiter.retry_after("b", 2) == 0
    now[0] = 61
    assert limiter.retry_after("a", 2) == 0


def test_limiter_can_be_disabled_and_is_bounded():
    limiter = SlidingWindowLimiter(max_keys=2)
    assert all(limiter.retry_after("a", 0) == 0 for _ in range(10))
    for key in "abcd":
        limiter.retry_after(key, 5)
    assert len(limiter._hits) == 2


def test_request_id_rejects_unsafe_values():
    assert clean_request_id("abc-123") == "abc-123"
    for bad in (None, "", "x" * 65, "line\nbreak", "a b"):
        assert clean_request_id(bad) != bad


def test_database_url_uses_async_driver():
    assert async_database_url("postgres://u@h/d") == "postgresql+asyncpg://u@h/d"
    assert async_database_url("postgresql://u@h/d") == "postgresql+asyncpg://u@h/d"
    assert async_database_url("postgresql+asyncpg://u@h/d") == "postgresql+asyncpg://u@h/d"
    assert async_database_url("") == ""


def test_payload_hash_is_stable_and_scoped():
    assert payload_hash("a", {"x": 1, "y": 2}) == payload_hash("a", {"y": 2, "x": 1})
    assert payload_hash("a", {"x": 1}) != payload_hash("b", {"x": 1})


def test_like_pattern_escapes_wildcards():
    assert like_pattern("50%_\\") == "%50\\%\\_\\\\%"
