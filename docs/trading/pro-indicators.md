# Jopearl AI Pro Trader and Pro Scalper analysis

These are original, explainable signal profiles implemented in `backend/app/trading/pro_indicators.py`. They are not reverse-engineered copies of any third-party product named Pro Trader or Pro Scalper.

## Shared market context

The API analyzes completed OHLCV candles and reports:
- EMA 9 / 21 / 50 alignment and trend classification.
- RSI(14) momentum state.
- ATR(14) absolute and percentage volatility.
- VWAP and volume expansion.
- Recent 20-candle support and resistance bands.
- Directional efficiency to distinguish trend from chop.
- Multi-timeframe confirmation across the selected interval, 5m and 15m when automatic Binance data is available.

Only closed candles are accepted from the automatic feed. The engine already fills simulated orders no earlier than the next candle open; the indicator endpoint itself is advisory and never places orders.

## Pro Trader profile

A slower, trend-following confluence score weights:
- EMA alignment and price relative to EMA 50: 30 points.
- RSI momentum regime: 20.
- Directional efficiency: 15.
- VWAP side: 15.
- Volume expansion: 10.
- Latest candle direction/close progression: 10.

A directional signal is emitted only at a score of 65 or more and only when one side clearly beats the other. Otherwise it says WAIT.

## Pro Scalper profile

A faster micro-trend score weights:
- EMA alignment: 25.
- RSI regime: 20.
- Fast-EMA pullback proximity or range breakout: 20.
- VWAP side: 15.
- Latest candle direction: 10.
- Directional efficiency: 10.

A directional signal requires at least 60 points. It also reports ATR-based illustrative entry, stop and two target levels (1R and 2R).

## API

Authenticated endpoint:
- `POST /api/v1/trading/indicators/analyze`

Request accepts the same market/symbol/interval/config fields as paper trading, optional completed `candles`, optional `timeframes` map, and `risk_pct` (0–2%). Without supplied candles, automatic Binance data is used for crypto and perpetual markets.

The Android Auto trading screen includes an **Analyze Pro indicators** action and displays the two profiles, trend/momentum/volatility context, levels, and timeframe confirmations. The bot's strategy selector also exposes **Pro Trader** and **Pro Scalper** as selectable deterministic strategies, so users can include either profile in paper-bot voting. The original three strategies remain the safe default; the new profiles are opt-in.

## Safety and limitations

- Scores are confluence points, not probabilities of winning.
- Stop/target levels are illustrative; actual execution costs, spread, slippage, liquidity, funding, contract multipliers and broker constraints must be included before any real order.
- No indicator can guarantee a profitable trade. Sideways markets and news shocks can invalidate signals.
- This feature does not activate live trading. The existing engine remains paper-only.
- The formulas are deterministic and use supplied closed candles only; no look-ahead data is used.
