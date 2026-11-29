import asyncio

import pytest

from app.trading import worker


@pytest.mark.asyncio
async def test_worker_honors_graceful_stop_event(monkeypatch):
    stop = asyncio.Event()
    calls = 0

    async def fake_tick(_factory):
        nonlocal calls
        calls += 1
        stop.set()
        return 0

    monkeypatch.setattr(worker, "session_factory", lambda: object())
    monkeypatch.setattr(worker, "tick", fake_tick)

    await worker.run_worker(1, stop)

    assert calls == 1
