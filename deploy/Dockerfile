# syntax=docker/dockerfile:1.7
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app:/app/packages/repository-mapper/src \
    AGENTLAB_PLANE=mcp-gateway \
    AGENTLAB_PORT=8080

WORKDIR /app

RUN groupadd --gid 10001 agentlab \
    && useradd --uid 10001 --gid 10001 --shell /usr/sbin/nologin --create-home agentlab

COPY pyproject.toml ./
COPY backend/ ./backend/
COPY contracts/ ./contracts/
COPY deploy/ ./deploy/
COPY packages/ ./packages/

RUN mkdir -p /var/lib/agentlab && chown -R agentlab:agentlab /app /var/lib/agentlab

USER agentlab

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
    CMD python3 -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"AGENTLAB_PORT\", \"8080\")}/health/ready', timeout=2)"

ENTRYPOINT ["python3", "-m", "deploy.entrypoints"]
