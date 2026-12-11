# syntax=docker/dockerfile:1
# AgentLab knowledge-mcp (spec 017): one container per client, Streamable HTTP on 8080, MAS Slide 9/10.
# Build from the repository root: docker build -f packages/knowledge-mcp/Dockerfile -t agentlab-knowledge-mcp .
# No secret is copied or baked in (.dockerignore drops .env*, deploy/staging.env and .agentlab/); the bearer
# token arrives at run time from SSM/Secrets Manager through the deploy environment. The corpus is mounted
# read-only at run time, never copied into the image.
FROM node:26-alpine AS build
WORKDIR /repo
# Node 26 images no longer ship corepack: install the pinned pnpm from package.json "packageManager".
RUN npm install -g pnpm@12.18.0
COPY . .
RUN pnpm install --frozen-lockfile --filter @agentlab/knowledge-mcp... \
 && pnpm --filter @agentlab/knowledge-mcp build \
 && pnpm --filter @agentlab/knowledge-mcp deploy --prod --legacy /out \
 && cp -r packages/knowledge-mcp/dist /out/dist

FROM node:26-alpine
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -g 10001 -S agentlab \
 && adduser -u 10001 -S -G agentlab -H agentlab
COPY --from=build --chown=root:root /out /app
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then((r)=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/main.js"]
