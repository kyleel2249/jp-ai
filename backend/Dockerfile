FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/srv/backend

WORKDIR /srv
COPY backend/pyproject.toml /srv/backend/pyproject.toml
COPY backend/app /srv/backend/app
COPY backend/migrations /srv/backend/migrations
COPY backend/alembic.ini /srv/backend/alembic.ini

RUN pip install --no-cache-dir /srv/backend \
    && useradd --system --uid 10001 --create-home appuser

USER 10001
EXPOSE 8080
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8080"]
