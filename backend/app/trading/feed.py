"""Public market data. Binance needs no key; availability depends on the server's region."""

import asyncio
import json
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

_ENDPOINTS = {
    "crypto": "https://data-api.binance.vision/api/v3/klines",
    "perpetual": "https://fapi.binance.com/fapi/v1/klines",
}
SUPPORTED = tuple(_ENDPOINTS)


class FeedError(RuntimeError):
    pass


def parse_klines(rows, now_ms: int) -> list[list[float]]:
    """Keep finished candles only: a forming candle would repaint signals."""
    try:
        return [[int(r[0]) // 1000, float(r[1]), float(r[2]), float(r[3]), float(r[4]),
                 float(r[5])] for r in rows if int(r[6]) < now_ms]
    except (TypeError, ValueError, IndexError) as exc:
        raise FeedError("Unexpected market data format") from exc


def _download(url: str):
    request = Request(url, headers={"User-Agent": "jp-ai-paper-trading"})
    with urlopen(request, timeout=10) as response:
        return json.load(response)


async def fetch_candles(asset_class: str, symbol: str, interval: str,
                        limit: int = 200) -> list[list[float]]:
    if asset_class not in _ENDPOINTS:
        raise FeedError("Automatic data is available for crypto and perpetual futures only")
    query = urlencode({"symbol": symbol, "interval": interval, "limit": min(limit + 1, 1000)})
    try:
        rows = await asyncio.to_thread(_download, f"{_ENDPOINTS[asset_class]}?{query}")
    except (OSError, ValueError) as exc:
        raise FeedError("Market data is temporarily unavailable") from exc
    return parse_klines(rows, int(time.time() * 1000))[-limit:]
