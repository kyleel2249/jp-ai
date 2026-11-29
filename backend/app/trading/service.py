"""Bridges the pure engine and stored bots. Callers hold a row lock on the bot."""

from app.db.models import TradingBot, TradingTrade
from app.trading.config import BotConfig
from app.trading.engine import Engine
from app.trading.markets import INTERVALS, instrument


def engine_for(bot: TradingBot) -> Engine:
    # Copy the state so the ORM sees a new value when it is assigned back.
    state = {**bot.state_json, "rejections": dict(bot.state_json.get("rejections", {})),
             "position": dict(bot.state_json["position"])
             if bot.state_json.get("position") else None}
    return Engine(instrument(bot.symbol, bot.asset_class, bot.cost_overrides),
                  BotConfig.from_dict(bot.config_json), INTERVALS[bot.interval], state)


def save(db, bot: TradingBot, engine: Engine) -> None:
    bot.state_json = engine.state
    db.add_all([TradingTrade(bot_id=bot.id, user_id=bot.user_id, closed_at=t["closed_at"],
                             data_json=t) for t in engine.closed])
    engine.closed = []
