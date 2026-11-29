"""Unit tests for the browser worker's URL guard and session cleanup (no real browser)."""
import asyncio
import importlib.util
import socket
import sys
import types
from pathlib import Path

import pytest
from fastapi import HTTPException

# Playwright is only needed at runtime; stub it so the tests run without browsers installed.
_playwright = types.ModuleType("playwright")
_async_api = types.ModuleType("playwright.async_api")
_async_api.async_playwright = lambda: None
sys.modules.setdefault("playwright", _playwright)
sys.modules.setdefault("playwright.async_api", _async_api)

_spec = importlib.util.spec_from_file_location("browser_worker", Path(__file__).parents[1] / "app.py")
worker = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(worker)


@pytest.fixture(autouse=True)
def allow_everything(monkeypatch):
    monkeypatch.setattr(worker, "ALLOWED", {"*"})
    worker.sessions.clear()


def _resolve_to(monkeypatch, *addresses):
    monkeypatch.setattr(
        worker.socket, "getaddrinfo",
        lambda host, port, **kw: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (a, port)) for a in addresses],
    )


@pytest.mark.parametrize("url", [
    "http://example.com", "https://user:pw@example.com", "https://example.com:8443",
    "https://localhost", "https://printer.local", "https://127.0.0.1", "https://10.0.0.5",
])
def test_unsafe_urls_are_rejected(url, monkeypatch):
    _resolve_to(monkeypatch, "93.184.216.34")
    with pytest.raises(HTTPException):
        worker.safe_url(url)


def test_hostname_resolving_to_private_address_is_rejected(monkeypatch):
    _resolve_to(monkeypatch, "93.184.216.34", "192.168.1.10")
    with pytest.raises(HTTPException) as err:
        worker.safe_url("https://example.com")
    assert err.value.detail == "private_network_blocked"


def test_public_https_url_is_accepted(monkeypatch):
    _resolve_to(monkeypatch, "93.184.216.34")
    assert worker.safe_url("https://example.com/path") == "https://example.com/path"


def test_allowlist_is_enforced(monkeypatch):
    _resolve_to(monkeypatch, "93.184.216.34")
    monkeypatch.setattr(worker, "ALLOWED", {"example.com"})
    assert worker.safe_url("https://docs.example.com")
    with pytest.raises(HTTPException) as err:
        worker.safe_url("https://evil.test")
    assert err.value.detail == "host_not_allowlisted"


class _Closable:
    def __init__(self, fail=False):
        self.calls = 0
        self.fail = fail

    async def close(self):
        self.calls += 1
        if self.fail:
            raise RuntimeError("already closed")

    stop = close


def test_expired_session_releases_every_resource():
    async def scenario():
        session = {"owner": "u1", "context": _Closable(fail=True), "browser": _Closable(),
                   "playwright": _Closable(), "expires": asyncio.get_running_loop().time() - 1}
        worker.sessions["sid"] = session
        with pytest.raises(HTTPException) as err:
            await worker.owned("sid", "u1")
        assert err.value.status_code == 410
        assert "sid" not in worker.sessions
        # A failing context.close() must not stop the browser and playwright being released.
        assert session["browser"].calls == 1 and session["playwright"].calls == 1

    asyncio.run(scenario())


def test_session_is_hidden_from_other_owners():
    async def scenario():
        worker.sessions["sid"] = {"owner": "u1", "expires": asyncio.get_running_loop().time() + 60}
        with pytest.raises(HTTPException) as err:
            await worker.owned("sid", "someone-else")
        assert err.value.status_code == 404

    asyncio.run(scenario())
