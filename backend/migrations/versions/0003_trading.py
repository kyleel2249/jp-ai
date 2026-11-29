"""Paper trading bots and their closed trades."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0003_trading"
down_revision = "0002_provider_credentials"
branch_labels = None
depends_on = None


def _user_id(**kwargs):
    return sa.Column("user_id", sa.String(128),
                     sa.ForeignKey("user_profiles.id", ondelete="CASCADE"), nullable=False,
                     **kwargs)


def _stamp(name: str):
    return sa.Column(name, sa.DateTime(timezone=True), nullable=False,
                     server_default=sa.func.now())


def upgrade() -> None:
    # 0001 creates every current model on a new database, so each table is checked first.
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table("trading_bots"):
        op.create_table(
            "trading_bots",
            sa.Column("id", sa.Uuid(), primary_key=True),
            _user_id(),
            sa.Column("name", sa.String(80), nullable=False),
            sa.Column("symbol", sa.String(20), nullable=False),
            sa.Column("asset_class", sa.String(16), nullable=False),
            sa.Column("interval", sa.String(8), nullable=False),
            sa.Column("feed", sa.String(16), nullable=False),
            sa.Column("status", sa.String(16), nullable=False),
            sa.Column("config", postgresql.JSONB(), nullable=False),
            sa.Column("cost_overrides", postgresql.JSONB(), nullable=False),
            sa.Column("state", postgresql.JSONB(), nullable=False),
            sa.Column("last_error", sa.String(240)),
            sa.Column("last_checked_at", sa.DateTime(timezone=True)),
            _stamp("created_at"),
            _stamp("updated_at"),
            sa.CheckConstraint("status IN ('stopped','running')", name="ck_trading_bots_status"),
        )
        op.create_index("ix_trading_bots_user", "trading_bots", ["user_id"])
        op.create_index("ix_trading_bots_status_feed", "trading_bots", ["status", "feed"])
    if not inspector.has_table("trading_trades"):
        op.create_table(
            "trading_trades",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("bot_id", sa.Uuid(),
                      sa.ForeignKey("trading_bots.id", ondelete="CASCADE"), nullable=False),
            _user_id(),
            sa.Column("closed_at", sa.BigInteger(), nullable=False),
            sa.Column("data", postgresql.JSONB(), nullable=False),
            _stamp("created_at"),
        )
        op.create_index("ix_trading_trades_bot_closed", "trading_trades", ["bot_id", "closed_at"])
        op.create_index("ix_trading_trades_user_id", "trading_trades", ["user_id"])


def downgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    for table in ("trading_trades", "trading_bots"):
        if inspector.has_table(table):
            op.drop_table(table)
