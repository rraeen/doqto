# Deploy Doqto on AWS EC2 (Docker)

Three containers — **api**, **web** (patient), **console**.  
**MongoDB stays on Atlas.** Files in live mode use **Cloudflare R2**.

**Use Ubuntu 22.04 or 24.04 LTS.** Do not use Amazon Linux for this guide.

**No domain required for the first deploy.** Open the apps by EC2 public IP on ports **3000 / 3010 / 4000**. Add DNS + Caddy later (section 5).

Recommended first box: **Ubuntu 22.04**, **t3.medium**, **30 GB gp3**, security group **22**, **3000**, **3010**, **4000** (add **80 / 443** only when you enable Caddy).

SSH user is **`ubuntu`**:

```powershell
ssh -i "path\to\your.pem" ubuntu@YOUR_EC2_PUBLIC_IP
```

Approx cost: **~$35–50/month** EC2 + disk with **Atlas M0** (demo).

## 1. One-time: Atlas

1. Create a cluster (same region as EC2 when possible).
2. Database user + password.
3. Network Access: add the EC2 public IP (or temporarily `0.0.0.0/0` for a first smoke test).
4. Copy the `mongodb+srv://…` URI.
5. Use a database name starting with `doqto_demo` for demo mode, or `doqto_prod` for live.

## 2. One-time: Ubuntu EC2 (Docker)

```bash
sudo apt update && sudo apt install -y git ca-certificates curl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu
```

Log out of SSH and reconnect as `ubuntu`, then verify:

```bash
docker compose version
```

## 2b. Clone / pull the code

First time:

```bash
sudo mkdir -p /opt/doqto
sudo chown ubuntu:ubuntu /opt/doqto
cd /opt/doqto
git clone -b ui/glass-neumorphic https://github.com/rraeen/doqto.git .
```

If the repo is private, use a PAT or SSH deploy key, e.g.:

```bash
git clone -b ui/glass-neumorphic https://GITHUB_USER:GITHUB_PAT@github.com/rraeen/doqto.git .
```

Later updates:

```bash
cd /opt/doqto
git fetch origin
git checkout ui/glass-neumorphic
git pull origin ui/glass-neumorphic
```

## 3. Env file (IP only — no domain)

```bash
cd /opt/doqto
cp infra/aws/.env.aws.example .env.aws
nano .env.aws
chmod 600 .env.aws
```

Replace `YOUR_EC2_IP` everywhere with the instance public IP (example `54.253.180.213`). Required values:

| Variable | Example (no domain) |
| --- | --- |
| `MONGODB_URI` | Atlas `mongodb+srv://…` |
| `MONGODB_DB_NAME` | `doqto_demo` |
| `PROVIDER_MODE` | `demo` |
| `JWT_ACCESS_SECRET` / `HASH_PEPPER` | long random strings |
| `NEXT_PUBLIC_SITE_URL` | `http://YOUR_EC2_IP:3000` |
| `NEXT_PUBLIC_CONSOLE_URL` | `http://YOUR_EC2_IP:3010` |
| `API_PUBLIC_URL` | `http://YOUR_EC2_IP:4000` |
| `WEB_PUBLIC_URL` | `http://YOUR_EC2_IP:3000` |
| `CORS_ORIGINS` | `http://YOUR_EC2_IP:3000,http://YOUR_EC2_IP:3010` |
| `TRUST_PROXY` | `0` |
| `COOKIE_DOMAIN` | leave empty |
| `WEB_DOMAIN` / `CONSOLE_DOMAIN` / `API_DOMAIN` | leave as placeholders; unused without Caddy |

Do **not** start the Caddy profile until you have a real domain.

## 4. Start apps (IP access)

```bash
cd /opt/doqto
docker compose -f docker-compose.apps.yml --env-file .env.aws up -d --build
```

Check:

```bash
curl -s http://127.0.0.1:4000/api/v1/health
# browser: http://YOUR_EC2_IP:3000  (patient)
# browser: http://YOUR_EC2_IP:3010  (console)
```

Security group must allow inbound **TCP 3000, 3010, 4000** from your IP (or `0.0.0.0/0` while testing).

## 5. Later: HTTPS with a domain (optional)

Skip this until you own a domain and point DNS at the EC2 elastic IP.

1. Set `WEB_DOMAIN`, `CONSOLE_DOMAIN`, `API_DOMAIN`, `ACME_EMAIL` in `.env.aws`.
2. Switch public URLs to `https://…` and set `CORS_ORIGINS` to those HTTPS origins.
3. Set `TRUST_PROXY=1`.
4. Open security group **80** and **443**.
5. Start with Caddy:

```bash
docker compose -f docker-compose.apps.yml --env-file .env.aws --profile caddy up -d --build
```

Rebuild **web** and **console** after any `NEXT_PUBLIC_*` change.

## 6. Update one app only

```bash
docker compose -f docker-compose.apps.yml --env-file .env.aws up -d --build api
docker compose -f docker-compose.apps.yml --env-file .env.aws up -d --build web
docker compose -f docker-compose.apps.yml --env-file .env.aws up -d --build console
```

## 7. Useful commands

```bash
docker compose -f docker-compose.apps.yml --env-file .env.aws ps
docker compose -f docker-compose.apps.yml --env-file .env.aws logs -f api
docker compose -f docker-compose.apps.yml --env-file .env.aws restart api
```

## Layout

| File | Role |
| --- | --- |
| `apps/api/Dockerfile` | API image |
| `apps/web/Dockerfile` | Patient image |
| `apps/console/Dockerfile` | Console image |
| `docker-compose.apps.yml` | Orchestration (no Mongo) |
| `docker-compose.yml` | Local Mongo only (`pnpm db:up`) |
| `infra/aws/Caddyfile` | HTTPS reverse proxy (optional, needs domain) |
| `infra/aws/.env.aws.example` | Env template (IP-first defaults) |

## Live mode checklist

Before `PROVIDER_MODE=live`:

- [ ] Atlas DB name is **not** a demo name (`doqto_prod`)
- [ ] `R2_*` buckets and keys set (private bucket name, not the endpoint URL)
- [ ] Razorpay / WhatsApp / MSG91 secrets set
- [ ] `NEXT_PUBLIC_DEMO_MODE=false` and rebuild web + console
- [ ] Separate demo EC2 or project so demo OTP cannot touch prod cookies
