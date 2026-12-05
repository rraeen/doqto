# AWS EC2 Docker Deploy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run Doqto’s three apps as separate Docker images on an AWS Linux EC2, with MongoDB on Atlas and files on R2, so each app can redeploy without restarting the others.

**Architecture:** Multi-stage Dockerfiles for `api`, `web`, and `console` (repo-root build context). `docker-compose.apps.yml` runs the three services plus Caddy for HTTPS. Atlas and R2 stay outside Docker. Local laptop uses the same compose with localhost URLs.

**Tech Stack:** Node 22, pnpm 10, Docker Compose v2, Caddy 2, MongoDB Atlas, Cloudflare R2, Ubuntu 22.04 on EC2 (`t3.medium` recommended).

**Spec:** Conversation design — separate containers per app; Atlas not in Docker; AWS Linux VM; independent rebuilds.

## Global Constraints

- Node `>=22`, pnpm `10.28.0` (from root `package.json`)
- Do not put Mongo in production Compose
- Secrets via env files / host env, never baked into images
- Demo vs live: `PROVIDER_MODE` and separate Atlas DB names (`doqto_demo*` / `doqto_prod`)
- Cookie isolation: demo must not share `doqto.in` cookie domain (see `infra/ENVIRONMENTS.md`)

## Review Focus

- API starts with Atlas URI and `/api/v1/health` returns ok
- Web/console reach API on the Docker network (proxy or public URL)
- Rebuilding only `api` does not recreate `web`/`console` containers
- HTTPS via Caddy with Let’s Encrypt when domains point at the EC2
- Image size / build: Next `output: 'standalone'`; API runs `node dist/main.js` only

---

### Task 1: Dockerignore + Next standalone

**Files:**
- Create: `.dockerignore`
- Modify: `apps/web/next.config.ts` — add `output: 'standalone'`
- Modify: `apps/console/next.config.ts` — add `output: 'standalone'`

- [x] Add root `.dockerignore` excluding `node_modules`, `.next`, `.git`, `.demo-storage`, `docs`, e2e caches
- [x] Set `output: 'standalone'` (+ `outputFileTracingRoot`) on web and console Next configs

### Task 2: API Dockerfile

**Files:**
- Create: `apps/api/Dockerfile`

- [x] Multi-stage: deps → build `@doqto/shared` + `@doqto/api` → prod install → `node dist/main.js`
- [x] Non-root user, `PORT=4000`, healthcheck

### Task 3: Web + Console Dockerfiles

**Files:**
- Create: `apps/web/Dockerfile`
- Create: `apps/console/Dockerfile`

- [x] Multi-stage Next standalone builds from monorepo root
- [x] Copy `.next/standalone`, `.next/static`, `public` as required
- [x] Ports 3000 / 3010

### Task 4: Compose + Caddy + env + docs

**Files:**
- Create: `docker-compose.apps.yml`
- Create: `infra/aws/Caddyfile`
- Create: `infra/aws/.env.aws.example`
- Create: `infra/aws/DEPLOY.md`
- Modify: root `package.json` — `docker:apps` / `docker:api` / `docker:web` / `docker:console`

- [x] Compose services: `api`, `web`, `console`, `caddy` (profile, no mongo)
- [x] Document EC2 setup, Atlas network access, independent rebuilds
