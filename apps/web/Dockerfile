# Doqto patient web (Next.js). Build from the monorepo root:
#   docker build -f apps/web/Dockerfile -t doqto-web \
#     --build-arg NEXT_PUBLIC_SITE_URL=https://doqto.in \
#     --build-arg NEXT_PUBLIC_API_URL=/api/v1 \
#     --build-arg NEXT_PUBLIC_CONSOLE_URL=https://console.doqto.in \
#     --build-arg NEXT_PUBLIC_DEMO_MODE=false \
#     .

FROM node:22-bookworm-slim AS base
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/ui/package.json packages/ui/
COPY packages/api-client/package.json packages/api-client/
COPY packages/i18n/package.json packages/i18n/
# Skip lifecycle scripts until sources are present (shared `prepare` needs tsconfig).
RUN pnpm install --frozen-lockfile --filter @doqto/web... --ignore-scripts

FROM deps AS build
# NEXT_PUBLIC_* are inlined at build time — pass them as build-args in compose/CI.
ARG NEXT_PUBLIC_SITE_URL=http://localhost:3000
ARG NEXT_PUBLIC_API_URL=/api/v1
ARG NEXT_PUBLIC_CONSOLE_URL=http://localhost:3010
ARG NEXT_PUBLIC_DEMO_MODE=true
ARG NEXT_PUBLIC_API_MOCKS=false
ARG NEXT_PUBLIC_BOOKING_API=true
ARG NEXT_PUBLIC_PHARMACY_ENABLED=true
ARG API_PROXY_TARGET=http://api:4000
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_PUBLIC_CONSOLE_URL=$NEXT_PUBLIC_CONSOLE_URL \
    NEXT_PUBLIC_DEMO_MODE=$NEXT_PUBLIC_DEMO_MODE \
    NEXT_PUBLIC_API_MOCKS=$NEXT_PUBLIC_API_MOCKS \
    NEXT_PUBLIC_BOOKING_API=$NEXT_PUBLIC_BOOKING_API \
    NEXT_PUBLIC_PHARMACY_ENABLED=$NEXT_PUBLIC_PHARMACY_ENABLED \
    API_PROXY_TARGET=$API_PROXY_TARGET \
    NEXT_TELEMETRY_DISABLED=1
COPY packages packages
COPY apps/web apps/web
RUN pnpm --filter @doqto/shared build \
  && pnpm --filter @doqto/web build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV NEXT_TELEMETRY_DISABLED=1
RUN useradd --system --uid 10001 --create-home doqto
COPY --from=build --chown=doqto:doqto /app/apps/web/public ./apps/web/public
COPY --from=build --chown=doqto:doqto /app/apps/web/.next/standalone ./
COPY --from=build --chown=doqto:doqto /app/apps/web/.next/static ./apps/web/.next/static
USER doqto
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
