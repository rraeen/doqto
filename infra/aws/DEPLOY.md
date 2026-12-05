# Deploy Doqto on AWS EC2 (Docker)

Three containers — **api**, **web** (patient), **console** — plus optional **Caddy** for HTTPS.  
**MongoDB stays on Atlas.** Files in live mode use **Cloudflare R2**.

**Use Ubuntu 22.04 or 24.04 LTS.** Do not use Amazon Linux for this guide.

Recommended first box: **Ubuntu 22.04**, **t3.medium**, **ap-south-1 (Mumbai)** or **ap-southeast-2**, **30 GB gp3**, security group **22 / 80 / 443** (and **3000 / 3010 / 4000** only while testing without Caddy).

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

## 3. Env file

```bash
cd /opt/doqto
cp infra/aws/.env.aws.example .env.aws
nano .env.aws   # set MONGODB_URI, secrets, domains, PROVIDER_MODE
chmod 600 .env.aws
```

For a **first smoke test** by public IP (no domains / no Caddy):

- `NEXT_PUBLIC_SITE_URL=http://YOUR_EC2_IP:3000`
- `NEXT_PUBLIC_CONSOLE_URL=http://YOUR_EC2_IP:3010`
- `API_PUBLIC_URL=http://YOUR_EC2_IP:4000`
- `WEB_PUBLIC_URL=http://YOUR_EC2_IP:3000`
- `CORS_ORIGINS=http://YOUR_EC2_IP:3000,http://YOUR_EC2_IP:3010`
- `PROVIDER_MODE=demo`
- Skip the Caddy profile

## 4. Start apps

```bash
cd /opt/doqto
docker compose -f docker-compose.apps.yml --env-file .env.aws up -d --build
```

Check:

```bash
curl -s http://127.0.0.1:4000/api/v1/health
# open http://YOUR_EC2_IP:3000  (patient)
# open http://YOUR_EC2_IP:3010  (console)
```

## 5. HTTPS with Caddy (EC2 + DNS)

1. Point DNS A records for `WEB_DOMAIN`, `CONSOLE_DOMAIN`, `API_DOMAIN` at the EC2 elastic IP.
2. Security group: allow **80** and **443** from the internet.
3. Set `ACME_EMAIL` in `.env.aws`.
4. Start with the Caddy profile:

```bash
docker compose -f docker-compose.apps.yml --env-file .env.aws --profile caddy up -d --build
```

Patients use `https://doqto.in`, console `https://console.…`, API `https://api.…`.

## 6. Update one app only (no downtime for the others)

```bash
# API only
docker compose -f docker-compose.apps.yml --env-file .env.aws up -d --build api

# Patient web only (rebuild needed when NEXT_PUBLIC_* change)
docker compose -f docker-compose.apps.yml --env-file .env.aws up -d --build web

# Console only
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
| `infra/aws/Caddyfile` | HTTPS reverse proxy |
| `infra/aws/.env.aws.example` | Env template |

## Live mode checklist

Before `PROVIDER_MODE=live`:

- [ ] Atlas DB name is **not** a demo name (`doqto_prod`)
- [ ] `R2_*` buckets and keys set (private bucket name, not the endpoint URL)
- [ ] Razorpay / WhatsApp / MSG91 secrets set
- [ ] `NEXT_PUBLIC_DEMO_MODE=false` and rebuild web + console
- [ ] Separate demo EC2 or project so demo OTP cannot touch prod cookies
