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

Database schema and seed SQL live in `supabase/`. Apply new migrations before deploying the code that relies on them (`011` is the exception, see [Known Notes](#known-notes)).

| Command | Description |
| --- | --- |
| `npm run dev` | Start the local dev server |
| `npm run build` | Build production output (`next/standalone`) |
| `npm run start` | Serve the production build |
| `npm run lint` | Run ESLint (`next lint` was removed in Next 16) |
| `npm run test:e2e` | Playwright smoke test (first run: `npx playwright install chromium`) |
| `npm run seed:admin` | Create or update the admin user (requires `SEED_ADMIN_*`) |

The smoke test builds the app and runs it against a local Supabase stub with mail pointed at a closed port, so it needs no credentials and touches no real data. It leaves that stub build in `.next/`; run `npm run build` again before `npm run start`.

---

## Configuration

`.env*` files are git-ignored; `.env.example` lists every key. For containerized deployments, note **when** each variable is evaluated:

- **Build-time** (`NEXT_PUBLIC_*`, `NEXT_DEPLOYMENT_ID`): Inlined into the JS bundle and `middleware`. Pass as Docker `--build-arg` / GitHub Actions variables.
- **Runtime** (all others): Injected via `--env-file`, ConfigMap, or Secret. Never bake secrets into an image.

| Variable | Stage | Required | Notes |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Build | Yes | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Build | Yes | Public client key |
| `SITE_URL` | Runtime | Prod | Canonical origin for booking email links. Never derived from request headers; if unset in production, emails carry no management link |
| `NEXT_DEPLOYMENT_ID` | Build | No | Alphanumeric, `-`, or `_` only (**no dots** — e.g. `1.0.1` is rejected by Next) |
| `SUPABASE_SERVICE_ROLE_KEY` | Runtime | Yes | Server-only secret |
| `SMTP_*`, `ADMIN_NOTIFICATION_EMAIL` | Runtime | No | Emails are skipped gracefully if unset |
| `BUSINESS_TIMEZONE` | Runtime | No | Fallback timezone for booking policy |
| `CRON_SECRET` | Runtime | No | Secret for the email retry job; the retry endpoint is disabled if unset |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | Script | Seed only | Used solely by `npm run seed:admin` |

One image can move between environments that share a Supabase project; a different Supabase project needs its own build.

---

## Docker

Multi-stage build (`deps` → `builder` → `runner`) producing a ~333 MB `node:24-alpine` image containing only `next/standalone`, `.next/static`, and `public/`.

```bash
# Build (fails fast if required NEXT_PUBLIC_* args are missing)
docker build -t waxora:latest \
  --build-arg NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co \
  --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_... \
  --build-arg NEXT_DEPLOYMENT_ID=$(git rev-parse --short HEAD) \
  .

# Run
docker run --rm -p 3000:3000 \
  --env-file .env \
  -e SITE_URL=http://localhost:3000 \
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
- `GET /api/health` → `200` while the process is up; used by Docker `HEALTHCHECK` and the Kubernetes startup and liveness probes
- `GET /api/ready` → `200` if Supabase answers within 2s, else `503`; used by the Kubernetes readiness probe. A database outage therefore takes every pod out of service

---

## Kubernetes

Manifests use Kustomize:

| Path | Purpose |
| --- | --- |
| `k8s/base/` | Namespace, ConfigMap, 2-replica `Deployment`, `ClusterIP` Service (`80 → 3000`), email retry `CronJob` |
| `k8s/overlays/local/` | `SITE_URL` for `kubectl port-forward` |
| `k8s/overlays/prod/` | Production `SITE_URL` and image tag (edit both before applying) |

The SMTP settings in `k8s/base/configmap.yaml` are placeholders; set your own before expecting email.

> **Note:** No Secret manifest is committed. Create `waxora-secrets` out-of-band (or via Sealed Secrets, External Secrets, or cloud KMS).

### Deploy

```bash
kubectl apply -k k8s/overlays/local   # or k8s/overlays/prod

kubectl create secret generic waxora-secrets -n waxora \
  --from-literal=SUPABASE_SERVICE_ROLE_KEY=... \
  --from-literal=SMTP_PASSWORD=... \
  --from-literal=CRON_SECRET=...

kubectl rollout status deployment/waxora -n waxora
kubectl port-forward svc/waxora 8080:80 -n waxora
```

To test a local Docker Desktop image, add `newName: waxora` under `images:` in the local overlay and re-apply (`imagePullPolicy: IfNotPresent`).

### Production Specs

- **Rollouts:** 2 replicas, `maxUnavailable: 0`, `maxSurge: 1` (zero-downtime updates)
- **Probes:** `startupProbe` (5s×30) and `livenessProbe` (20s×3) on `/api/health`, `readinessProbe` (10s×3) on `/api/ready`
- **Security:** `runAsNonRoot`, uid/gid/fsGroup `1000`, `seccompProfile: RuntimeDefault`, `allowPrivilegeEscalation: false`, `readOnlyRootFilesystem: true`, `capabilities.drop: [ALL]`, writable `emptyDir` at `/app/.next/cache` (256Mi) and `/tmp` (64Mi)
- **Resources:** Requests `100m / 192Mi`, limits `500m / 512Mi`
- **Ingress / TLS:** Bring your own Ingress (`nginx-ingress`, `traefik`, cloud LB) targeting `svc/waxora:80`
- **Registry:** `ghcr.io/wanguinyiha/waxora` is currently public; add an `imagePullSecret` (commented template in `k8s/base/deployment.yaml`) if made private

### Useful Commands

```bash
kubectl logs -n waxora -l app=waxora --tail=100
kubectl get endpoints waxora -n waxora
kubectl rollout history deployment/waxora -n waxora
kubectl delete ns waxora
```

---

## Netlify

Netlify builds the app from the repository, so the Docker image and Kubernetes manifests are not used there.

- Set in the site's environment variables: the `NEXT_PUBLIC_SUPABASE_*` pair, `SITE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SMTP_*`, `ADMIN_NOTIFICATION_EMAIL` and `CRON_SECRET`. Redeploy after changing them.
- `netlify/functions/email-retry.mts` retries failed booking emails every 15 minutes, on published deploys only.
- The form rate limit uses Netlify's client IP header. It is counted per function instance, so treat it as a light deterrent.

---

## Forms & Email

**Abuse protection:** booking, contact and review forms have a hidden honeypot field and allow 5 submissions per 10 minutes per client IP. The counter is in memory (per replica, reset on restart) and reads the last `X-Forwarded-For` entry, so it assumes exactly one trusted proxy in front of the app. Without a proxy the header can be spoofed; behind two, all visitors share one limit.

**Email retries:** a booking email that fails to send is queued in `email_outbox` (migration `010`), encrypted with a key derived from `SUPABASE_SERVICE_ROLE_KEY`; rotating that key drops whatever is pending. `POST /api/email/retry` with `Authorization: Bearer $CRON_SECRET` resends what is due, up to 5 attempts (waiting 5, 15, 60 and 240 minutes between them), and discards emails whose booking has since changed. A send that times out after the mail server accepted it can arrive twice. Contact-form emails are not queued.

Netlify and Kubernetes schedule the retry themselves. Docker and Compose have no scheduler, so call it from cron:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/email/retry
```

---

## CI/CD & Releases

`.github/workflows/docker.yml` runs on pushes to `main`, `v*` tags, and PRs:

1. **`verify`** — `npm ci` → `npm run lint` → `npx tsc --noEmit`
2. **`smoke`** — Playwright smoke test (home, health, booking, `/admin` redirect)
3. **`image`** — Multi-stage build pushed to `ghcr.io/<owner>/<repo>` using `GITHUB_TOKEN` (`packages: write`), then a Trivy scan that fails the run on fixable HIGH/CRITICAL findings (after the image is already published)

| Trigger | Tags |
| --- | --- |
| Push to `main` | `latest`, `sha-<short>` |
| Tag `v1.2.3` | `v1.2.3`, `latest`, `sha-<short>` |
| Pull request | Built only (not pushed) |

### Required GitHub Actions Variables

Set under *Settings → Secrets and variables → Actions → Variables* (otherwise the `image` job fails fast):

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

### Cutting a Release

```bash
git tag v1.0.0 && git push origin v1.0.0
# set newTag: v1.0.0 in k8s/overlays/prod/kustomization.yaml, then
kubectl apply -k k8s/overlays/prod
kubectl rollout status deployment/waxora -n waxora
```

---

## Known Notes

- **Audit:** `next@16.3.8` and `nodemailer@10.0.16` resolve previous advisories. `npm audit` still flags `braces` (high, dev-only via `eslint-config-next` → `fast-glob`); it is absent from `next/standalone` and the image, and no non-breaking patch exists yet.
- **Seed credentials:** `scripts/seed-admin.ts` reads `SEED_ADMIN_*` from env; rotate any credentials committed historically.
- **Images:** the seeded gallery/hero photos (from Unsplash) ship in `public/images/studio/`; migration `011` points the database at them, and must run only after that release is deployed. Other remote Unsplash images are still optimized on the fly and can hit Next's ~7s timeout (`504` on `/_next/image`).
