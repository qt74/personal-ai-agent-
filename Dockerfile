# Personal AI OS — single image running the cloud backend and serving the PWA.
# The office must stay up when the CEO's computer is off, so this image is
# designed to restart cleanly and keep its state in a mounted volume.

FROM node:22-bookworm-slim AS build
WORKDIR /app

# better-sqlite3 needs a toolchain only if no prebuild matches this platform.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
 && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
RUN npm ci

COPY tsconfig.base.json ./
COPY packages ./packages
RUN npm run build

# Drop dev dependencies from the runtime layer.
RUN npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/server/package.json ./packages/server/package.json
COPY --from=build /app/packages/server/dist ./packages/server/dist
COPY --from=build /app/packages/web/dist ./packages/web/dist

# State lives on a volume: the database, the access token and the
# encryption key are generated on first start and must survive restarts.
ENV AI_OS_DATA_DIR=/data
ENV AI_OS_HOST=0.0.0.0
ENV AI_OS_PORT=8787
VOLUME ["/data"]
EXPOSE 8787

# Run unprivileged. The image never needs to write outside /data.
RUN mkdir -p /data && chown -R node:node /data
USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.AI_OS_PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

WORKDIR /app/packages/server
CMD ["node", "dist/index.js"]
