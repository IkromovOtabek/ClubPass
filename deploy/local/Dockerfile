# Internetsiz klub serveri: API va admin panel image'lari (deploy/local/build.sh yig'adi).
FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/* && npm i -g pnpm@12.23.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY packages packages

FROM base AS api
COPY apps/api apps/api
RUN pnpm install --frozen-lockfile --filter "@clubpass/api..." \
  && pnpm --filter @clubpass/shared build && pnpm --filter @clubpass/api build
ENV NODE_ENV=production
WORKDIR /app/apps/api
EXPOSE 4000
# Yangilanishda sxema ham shu yerda yangilanadi (update.sh undan oldin zaxira oladi)
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && exec node dist/main.js"]

FROM base AS admin
COPY apps/admin/package.json apps/admin/package.json
RUN pnpm install --frozen-lockfile --filter "@clubpass/admin..." && pnpm --filter @clubpass/shared build
COPY apps/admin apps/admin
# Panel desktop ilova versiyasini shu fayldan o'qiydi
COPY apps/desktop/package.json apps/desktop/package.json
# Next rewrites yig'ish paytida yoziladi; WS bo'sh — panel ochilgan manzilning o'ziga (Caddy) ulanadi
ENV API_URL=http://api:4000 MEDIA_URL=http://mediamtx:8889 NEXT_PUBLIC_API_WS_URL= NEXT_TELEMETRY_DISABLED=1
RUN cd apps/admin && node_modules/.bin/next build
ENV NODE_ENV=production
WORKDIR /app/apps/admin
EXPOSE 3100
CMD ["node_modules/.bin/next", "start", "--port", "3100"]
