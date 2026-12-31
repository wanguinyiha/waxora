# Waxora

[![CI/CD](https://github.com/wanguinyiha/waxora/actions/workflows/docker.yml/badge.svg)](https://github.com/wanguinyiha/waxora/actions/workflows/docker.yml)
![Next.js 16](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%7C%20Auth%20%7C%20Storage-3ECF8E?logo=supabase)
![Tailwind CSS 4](https://img.shields.io/badge/Tailwind%20CSS-4-06B6D4?logo=tailwindcss)

A single-business marketing and booking platform built with **Next.js 16** (App Router, standalone output), **Supabase**, and **Tailwind CSS 4**.

- **Public site:** Home, services, gallery, blog, reviews, FAQ, and contact
- **Booking flow:** Request submission, confirmation emails, and self-service management links (SMTP)
- **Admin dashboard:** Protected `/admin` area enforced via `middleware.ts`

```text
Browser ──► Ingress / TLS ──► Waxora (Next.js standalone, :3000)
                                 ├──► Supabase (Postgres, Auth, Storage)
                                 └──► SMTP Server (booking & contact emails)
```

---

## Quick Start

### Local Development

```bash
npm ci
cp .env.example .env.local   # fill in Supabase and optional SMTP values
npm run dev                  # http://localhost:3000
```

Database schema and seed SQL live in `supabase/`.

| Command | Description |
| --- | --- |
| `npm run dev` | Start the local dev server |
| `npm run build` | Build production output (`next/standalone`) |
| `npm run start` | Serve the production build |
| `npm run lint` | Run ESLint (`next lint` was removed in Next 16) |
| `npm run seed:admin` | Create or update the admin user (requires `SEED_ADMIN_*`) |

---

## Configuration

`.env*` files are git-ignored; `.env.example` lists every key. For containerized deployments, note **when** each variable is evaluated:

- **Build-time** (`NEXT_PUBLIC_*`, `NEXT_DEPLOYMENT_ID`): Inlined into the JS bundle and `middleware`. Pass as Docker `--build-arg` / GitHub Actions variables.
- **Runtime** (all others): Injected via `--env-file`, ConfigMap, or Secret. Never bake secrets into an image.

| Variable | Stage | Required | Notes |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Build | Yes | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Build | Yes | Public client key |
| `NEXT_PUBLIC_SITE_URL` | Build | Prod | Canonical origin for booking email links (falls back to `Host` header if unset — host-header injection risk) |
| `NEXT_DEPLOYMENT_ID` | Build | No | Alphanumeric, `-`, or `_` only (**no dots** — e.g. `1.0.1` is rejected by Next) |
| `SUPABASE_SERVICE_ROLE_KEY` | Runtime | Yes | Server-only secret |
| `SMTP_*`, `ADMIN_NOTIFICATION_EMAIL` | Runtime | No | Emails are skipped gracefully if unset |
| `BUSINESS_TIMEZONE` | Runtime | No | Fallback timezone for booking policy |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | Script | Seed only | Used solely by `npm run seed:admin` |

---

## Docker

Multi-stage build (`deps` → `builder` → `runner`) producing a ~333 MB `node:24-alpine` image containing only `next/standalone`, `.next/static`, and `public/`.

```bash
# Build (fails fast if required NEXT_PUBLIC_* args are missing)
docker build -t waxora:latest \
  --build-arg NEXT_PUBLIC_SUPABASE_URL=[https://xxxx.supabase.co](https://xxxx.supabase.co) \
  --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_... \
  --build-arg NEXT_PUBLIC_SITE_URL=[https://waxora.example.com](https://waxora.example.com) \
  --build-arg NEXT_DEPLOYMENT_ID=$(git rev-parse --short HEAD) \
  .

# Run
docker run --rm -p 3000:3000 \
  --env-file .env \
  -e NEXT_PUBLIC_SITE_URL=http://localhost:3000 \
  waxora:latest
```

Or with Docker Compose (for local container testing, not live dev):

```bash
cp .env.example .env
docker compose up --build -d
docker compose logs -f web
docker compose down
```

**Hardening & Health**
- Non-root `USER node` (uid `1000`) and read-only root FS compatible (`--read-only --tmpfs /tmp --tmpfs /app/.next/cache`)
- Graceful `SIGTERM` shutdown via Next standalone server
- `GET /api/health` → `200 {"status":"ok","uptime":<seconds>}` (`cache-control: no-store`), used by Docker `HEALTHCHECK` and Kubernetes probes

---

## Kubernetes

Manifests are in `k8s/` (apply order enforced by numeric prefixes):

| File | Purpose |
| --- | --- |
| `k8s/00-namespace.yaml` | `waxora` namespace |
| `k8s/configmap.yaml` | Non-secret runtime config |
| `k8s/deployment.yaml` | 2-replica `Deployment`, probes, limits, security context |
| `k8s/service.yaml` | `ClusterIP` Service (`80 → 3000`) |

> **Note:** No Secret manifest is committed. Create `waxora-secrets` out-of-band (or via Sealed Secrets, External Secrets, or cloud KMS).

### Deploy

```bash
kubectl apply -f k8s/

kubectl create secret generic waxora-secrets -n waxora \
  --from-literal=SUPABASE_SERVICE_ROLE_KEY=... \
  --from-literal=SMTP_PASSWORD=...

kubectl rollout status deployment/waxora -n waxora
kubectl port-forward svc/waxora 8080:80 -n waxora
```

To test a local Docker Desktop image (`imagePullPolicy: IfNotPresent`):

```bash
kubectl set image deployment/waxora waxora=waxora:latest -n waxora
```

### Production Specs

- **Rollouts:** 2 replicas, `maxUnavailable: 0`, `maxSurge: 1` (zero-downtime updates)
- **Probes:** `/api/health` — `startupProbe` (5s×30), `readinessProbe` (10s×3), `livenessProbe` (20s×3)
- **Security:** `runAsNonRoot`, uid/gid/fsGroup `1000`, `seccompProfile: RuntimeDefault`, `allowPrivilegeEscalation: false`, `readOnlyRootFilesystem: true`, `capabilities.drop: [ALL]`, writable `emptyDir` at `/app/.next/cache` (256Mi) and `/tmp` (64Mi)
- **Resources:** Requests `100m / 192Mi`, limits `500m / 512Mi`
- **Ingress / TLS:** Bring your own Ingress (`nginx-ingress`, `traefik`, cloud LB) targeting `svc/waxora:80`
- **Registry:** `ghcr.io/wanguinyiha/waxora` is currently public; add an `imagePullSecret` (commented template in `deployment.yaml`) if made private

### Useful Commands

```bash
kubectl logs -n waxora -l app=waxora --tail=100
kubectl get endpoints waxora -n waxora
kubectl rollout history deployment/waxora -n waxora
kubectl delete ns waxora
```

---

## CI/CD & Releases

`.github/workflows/docker.yml` runs on pushes to `main`, `v*` tags, and PRs:

1. **`verify`** — `npm ci` → `npm run lint` → `npx tsc --noEmit`
2. **`image`** — Multi-stage build pushed to `ghcr.io/<owner>/<repo>` using `GITHUB_TOKEN` (`packages: write`)

| Trigger | Tags |
| --- | --- |
| Push to `main` | `latest`, `sha-<short>` |
| Tag `v1.2.3` | `v1.2.3`, `latest`, `sha-<short>` |
| Pull request | Built only (not pushed) |

### Required GitHub Actions Variables

Set under *Settings → Secrets and variables → Actions → Variables* (otherwise the `image` job fails fast):

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `NEXT_PUBLIC_SITE_URL` *(production `https://` origin)*

### Cutting a Release

```bash
git tag v1.0.0 && git push origin v1.0.0
kubectl set image deployment/waxora \
  waxora=ghcr.io/<owner>/waxora:v1.0.0 -n waxora
kubectl rollout status deployment/waxora -n waxora
```

---

## Known Notes

- **Audit:** `next@16.3.8` and `nodemailer@10.0.16` resolve previous advisories. `npm audit` still flags `braces` (high, dev-only via `eslint-config-next` → `fast-glob`); it is absent from `next/standalone` and the image, and no non-breaking patch exists yet.
- **Seed credentials:** `scripts/seed-admin.ts` reads `SEED_ADMIN_*` from env; rotate any credentials committed historically.
- **Images:** Remote Unsplash URLs optimized by `next/image` can hit Next's ~7s timeout (`504` on `/_next/image`) on slow egress; move static assets to Supabase Storage/CDN for production.
