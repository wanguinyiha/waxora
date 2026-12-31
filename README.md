# Waxora

Single-business marketing + booking site built with **Next.js 16 (App Router, standalone output)**, **Supabase** (PostgreSQL + Auth + Storage) and **Tailwind CSS 4**.

- Public site: home, services, gallery, blog, reviews, FAQ, contact
- Booking: request flow, confirmation and management links (email via SMTP)
- Admin app at `/admin` (auth-protected via `middleware.ts`)

```mermaid
flowchart LR
  B[Browser] --> I[Ingress / TLS] --> W["Waxora (Next.js)"]
  W --> S[(Supabase)]
  W --> M[SMTP]
```

---

## 1. Local development (no Docker)

```bash
npm ci
cp .env.example .env.local      # fill in real values
npm run dev                      # http://localhost:3000
```

Other scripts:

```bash
npm run build      # production build
npm run start      # serve the production build
npm run lint       # eslint (Next 16 removed `next lint`)
npm run test:e2e   # Playwright smoke test (first run: npx playwright install chromium)
npm run seed:admin # creates/updates the admin user (needs SEED_ADMIN_* env vars)
```

Supabase schema/seed SQL lives in `supabase/`; apply new migrations before deploying the code that relies on them.

The smoke test builds the app and runs it against a local Supabase stub with mail pointed at a closed port, so it needs no credentials and touches no real data. It leaves that stub build in `.next/`; run `npm run build` again before `npm run start`.

### Environment variables

`.env*` files are git-ignored; `.env.example` documents every key.

| Variable | When it is read | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | **build time** | inlined into the JS bundle and `middleware` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | **build time** | inlined (safe, publishable by design) |
| `SITE_URL` | **runtime** | canonical origin for booking links in emails. Never derived from request headers; if unset in production, emails carry no management link |
| `NEXT_DEPLOYMENT_ID` | build time | optional build id. Must be alphanumeric, `-` or `_` (**no dots** — `1.0.1` is rejected by Next) |
| `SUPABASE_SERVICE_ROLE_KEY` | **runtime** | server-only secret, never a build arg |
| `SMTP_*`, `ADMIN_NOTIFICATION_EMAIL` | runtime | optional; contact-form emails are skipped if unset |
| `CRON_SECRET` | runtime | secret for the email retry job; the retry endpoint is disabled if unset |
| `BUSINESS_TIMEZONE` | runtime | fallback timezone for booking policy |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | `npm run seed:admin` only | never present in an image |

Build-time vs runtime matters for containers: `NEXT_PUBLIC_*` must be passed as **Docker build args**, everything else is injected at **run time** (env file / ConfigMap / Secret). One image can therefore move between environments that share a Supabase project; a different Supabase project still needs its own build.

---

## 2. Docker

### Build

`.dockerignore` excludes `.git`, `.next`, `node_modules`, `.env*`, docs and scripts, so secrets can never enter the build context.

```bash
docker build -t waxora:latest \
  --build-arg NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co \
  --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_... \
  --build-arg NEXT_DEPLOYMENT_ID=$(git rev-parse --short HEAD) \
  .
```

The multi-stage build (`deps` → `builder` → `runner`) produces a `node:24-alpine` image of ~333 MB containing only `next/standalone`, `.next/static` and `public/`. The builder stage fails fast if a required `NEXT_PUBLIC_*` arg is missing.

### Run

```bash
docker run --rm -p 3000:3000 \
  --env-file .env \
  -e SITE_URL=http://localhost:3000 \
  waxora:latest
```

Runtime-only values (`SUPABASE_SERVICE_ROLE_KEY`, `SMTP_*`) come from `--env-file` / `-e`; they are **not** baked into the image (verified: the image contains no secret values).

Container hardening already in the `Dockerfile`:

- `USER node` (uid 1000), no root at runtime
- read-only root filesystem works (validated with `--read-only --tmpfs /tmp --tmpfs /app/.next/cache`)
- `HEALTHCHECK` hits `/api/health` with a Node one-liner (no `curl` in the image)
- graceful `SIGTERM` shutdown (Next standalone responds correctly)

### Docker Compose

```bash
cp .env.example .env        # compose reads build args + runtime env from .env
docker compose up --build -d
docker compose logs -f web
docker compose down
```

`docker-compose.yml` defines a single `web` service (build args from `.env`, `env_file: .env`, port `3000:3000`, `restart: unless-stopped`). It is intentionally **not** a dev loop — use `npm run dev` for development.

### Health endpoints

| Endpoint | Answers | Used by |
| --- | --- | --- |
| `GET /api/health` | `200` while the process is up | Docker `HEALTHCHECK`, Kubernetes startup and liveness probes |
| `GET /api/ready` | `200` if Supabase answers within 2s, else `503` | Kubernetes readiness probe |

All replicas share one Supabase, so a database outage marks every pod unready and takes the whole site offline, including pages that could otherwise still be served. To keep serving through outages, point `readinessProbe` back at `/api/health`.

### Form abuse protection

Booking, contact and review forms have a hidden honeypot field and allow 5 submissions per 10 minutes per client IP. The counter is in memory (per replica, reset on restart) and reads the last `X-Forwarded-For` entry, so it assumes exactly one trusted proxy in front of the app. Without a proxy the header can be spoofed; behind two, all visitors share one limit. Use a shared store or an edge/WAF limit for stronger guarantees.

### Email retries

A booking email that fails to send is queued in `email_outbox` (migration `010`), encrypted with a key derived from `SUPABASE_SERVICE_ROLE_KEY`; rotating that key drops whatever is pending. `POST /api/email/retry` with `Authorization: Bearer $CRON_SECRET` resends what is due, up to 5 attempts (waiting 5, 15, 60 and 240 minutes between them), and discards emails whose booking has since changed. A send that times out after the mail server accepted it can arrive twice. Contact-form emails are not queued.

Kubernetes runs this every 5 minutes (`k8s/base/cronjob.yaml`). Docker and Compose have no scheduler, so call the endpoint from cron:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/email/retry
```

---

## 3. Kubernetes

Manifests use Kustomize:

| Path | Purpose |
| --- | --- |
| `k8s/base/` | namespace, ConfigMap, 2-replica `Deployment` (probes, resources, security context), `ClusterIP` Service `80 → 3000`, email retry `CronJob` |
| `k8s/overlays/local/` | `SITE_URL` for `kubectl port-forward` |
| `k8s/overlays/prod/` | production `SITE_URL` and image tag (edit both before applying) |

**No Secret manifest is committed on purpose.** Create it out-of-band:

```bash
kubectl create secret generic waxora-secrets -n waxora \
  --from-literal=SUPABASE_SERVICE_ROLE_KEY=... \
  --from-literal=SMTP_PASSWORD=... \
  --from-literal=CRON_SECRET=...
```

### Local (Docker Desktop) smoke test

```bash
kubectl apply -k k8s/overlays/local   # image ghcr.io/wanguinyiha/waxora:latest pulls anonymously (package is Public)
kubectl create secret generic waxora-secrets -n waxora \
  --from-literal=SUPABASE_SERVICE_ROLE_KEY=... --from-literal=SMTP_PASSWORD=... \
  --from-literal=CRON_SECRET=...
kubectl rollout status deployment/waxora -n waxora
kubectl port-forward svc/waxora 8080:80 -n waxora
```

To iterate on a local build instead, add `newName: waxora` under `images:` in the local overlay and re-apply — Docker Desktop shares its image store with the cluster, so `waxora:latest` is usable with `imagePullPolicy: IfNotPresent`.

### Production notes

- **Registry**: CI publishes to `ghcr.io/<owner>/<repo>` (see §4), then set `newTag` in `k8s/overlays/prod` and `kubectl apply -k k8s/overlays/prod`. This package is currently **Public** (anonymous pull verified from the cluster); if you make it private, add an `imagePullSecret` — a commented example is in `k8s/base/deployment.yaml`.
- **Ingress/TLS**: no Ingress manifest is shipped — add one for your controller (`nginx-ingress`, `traefik`, cloud LB) terminating TLS and forwarding to `svc/waxora`. Set `SITE_URL` in the prod overlay to the public `https://` origin so booking links work.
- **Secrets**: use your platform's secret store (Sealed Secrets, External Secrets, cloud KMS) — never commit `waxora-secrets`.
- **HPA**: not enabled. The cluster used for testing has no `metrics-server`, and CPU-based autoscaling is not yet justified at this scale.
- **Rolling updates**: `maxUnavailable: 0` / `maxSurge: 1` — verified zero-downtime (Service never dropped below 2 ready endpoints during an image update).

### Manifest/security characteristics (verified)

- 2 replicas, `maxUnavailable: 0` → rolling update with no dropped requests
- probes: `startupProbe` 5s×30 and `livenessProbe` 20s×3 on `/api/health`, `readinessProbe` 10s×3 on `/api/ready`
- `securityContext`: `runAsNonRoot`, `runAsUser/Group: 1000`, `fsGroup: 1000`, `seccompProfile: RuntimeDefault`
- container: `allowPrivilegeEscalation: false`, `readOnlyRootFilesystem: true`, `capabilities.drop: [ALL]`
- writable paths are `emptyDir` volumes at `/app/.next/cache` (256Mi) and `/tmp` (64Mi)
- resources: requests `100m/192Mi`, limits `500m/512Mi`
- failure modes behave as expected: missing Secret → `CreateContainerConfigError`; unknown image tag → `ErrImagePull`; deleted pods are replaced automatically (~6s)

### Operational commands

```bash
kubectl logs -n waxora -l app=waxora --tail=100
kubectl get endpoints waxora -n waxora
kubectl rollout history deployment/waxora -n waxora
kubectl delete ns waxora       # full teardown
```

---

## 4. CI: build & publish (GitHub Actions)

`.github/workflows/docker.yml` runs on every push to `main`, on `v*` tags, and on pull requests:

1. `verify` — `npm ci` → `npm run lint` → `npx tsc --noEmit`
2. `smoke` — Playwright smoke test (home, health, booking, `/admin` redirect)
3. `image` — multi-stage Docker build, pushed to `ghcr.io/<owner>/<repo>` (build cache in the Actions cache), then a Trivy scan that fails the run on fixable HIGH/CRITICAL findings (after the image is already published)

Tags produced by `docker/metadata-action`:

| Trigger | Tags |
| --- | --- |
| push to `main` | `latest`, `sha-<short>` |
| tag `v1.2.3` | `v1.2.3`, `latest`, `sha-<short>` |
| pull request | *(built, not pushed — validates the Dockerfile)* |

### One-time setup (required)

The `NEXT_PUBLIC_*` values are inlined into the bundle, so they must exist as **Actions variables** —
GitHub → *Settings → Secrets and variables → Actions → Variables* → add:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

Until they are set, the `image` job fails fast with a message naming the missing variables
(`verify` still passes — release builds must never publish with empty public config).
Auth uses the built-in `GITHUB_TOKEN` (`packages: write`); no PAT is needed.

### Release

```bash
git tag v1.0.0 && git push origin v1.0.0     # -> ghcr.io/<owner>/waxora:v1.0.0
# set newTag: v1.0.0 in k8s/overlays/prod/kustomization.yaml, then
kubectl apply -k k8s/overlays/prod
kubectl rollout status deployment/waxora -n waxora
```

---

## 5. Known follow-ups

- **Dependencies**: `next` 16.3.8 and `nodemailer` 10.0.16 clear the previous security advisories (verified with `lint`, `tsc`, `next build`, Docker image build and a container smoke test). `npm audit` still reports `braces` (high) — **dev-only**, pulled in through `eslint-config-next` → `fast-glob`; it is absent from `next/standalone` and from the image, and no fixed release exists yet, so the only "fix" npm offers is downgrading `eslint-config-next` to 14.x, which would break Next 16 linting. Left in place deliberately.
- **Admin seed credentials**: `scripts/seed-admin.ts` now reads `SEED_ADMIN_*` from the environment; rotate any credentials that were ever committed historically.
- **Images**: the seeded gallery/hero photos (from Unsplash) ship in `public/images/studio/`; migration `011` points the database at them, and must run only after that release is deployed. Any other remote Unsplash image is still optimized on the fly, where slow egress can exceed Next's ~7s upstream timeout (`504` on `/_next/image`).
