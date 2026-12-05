# Doqto API — NestJS. Build from the monorepo root:
#   docker build -f apps/api/Dockerfile -t doqto-api .
#
# Runtime talks to MongoDB Atlas and (in live mode) Cloudflare R2 via env vars.
# Do not bake secrets into this image.

FROM node:22-bookworm-slim AS base
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
# Skip lifecycle scripts until sources are present (shared `prepare` needs tsconfig).
RUN pnpm install --frozen-lockfile --filter @doqto/api... --ignore-scripts

FROM deps AS build
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @doqto/shared build && pnpm --filter @doqto/api build

FROM node:22-bookworm-slim AS runner
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate \
  && useradd --system --uid 10001 --create-home doqto
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/api/dist apps/api/dist
# Prod deps only (includes workspace link to shared dist via package exports).
RUN pnpm install --frozen-lockfile --filter @doqto/api... --prod --ignore-scripts \
  && chown -R doqto:doqto /app
USER doqto
WORKDIR /app/apps/api
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
