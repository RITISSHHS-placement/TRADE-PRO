# TradePro — AWS Copilot deployment runbook

This runbook deploys the whole project with the open-source AWS Copilot CLI
(github.com/aws/copilot-cli): frontend (nginx + Vite SPA), backend (Spring
Boot), PostgreSQL (RDS addon) and optionally Redis (ElastiCache addon), fronted
by the Copilot-managed Application Load Balancer. It deploys the exact same
Docker images as the raw-CloudFormation path documented in `aws/deploy.md`;
nothing under `backend/`, `frontend/` or `aws/` (CFN files) changes.

## Layout and CLI conventions (read this first)

Copilot normally keeps its manifests in a `copilot/` directory at the root of
your workspace. This repo keeps them under `aws/copilot/` instead, so every
command below runs **from the repo root** and passes `--app-dir aws/copilot`.
Copilot records that location in a `.workspace` marker file at the repo root,
which is gitignored along with an optional `copilot` symlink fallback (see the
"AWS Copilot local artifacts" block in `.gitignore`).

```
aws/copilot/
├── backend/
│   ├── manifest.yml              Backend Service (Spring Boot, port 8080)
│   └── addons/
│       ├── postgres.yml           RDS PostgreSQL 16 addon (required)
│       └── redis.yml.disabled     ElastiCache Redis addon (optional)
├── frontend/
│   └── manifest.yml               Load Balanced Web Service (nginx, port 80)
└── environments/
    └── manifest.yml               environment skeleton; env init adds prod/
```

Manifest paths (`image.build.dockerfile` / `image.build.context`) are resolved
by Copilot **relative to the workspace root** — the repo root when the CLI is
run from the repo — not relative to each manifest's own directory. That is why
the manifests say `backend/Dockerfile` and `frontend/Dockerfile`, not
`../../backend/Dockerfile`. Keep running the CLI from the repo root.

The routing model is the same single-path model as the CFN stack:

```
browser ──HTTPS──▶ Copilot ALB ──▶ frontend service (nginx, port 80)
                                    ├── /backend/auth/login|register → ${BACKEND_UPSTREAM}/api/auth/*
                                    ├── /backend/auth/*              → ${BACKEND_UPSTREAM}/auth/*
                                    ├── /backend/health              → ${BACKEND_UPSTREAM}/health
                                    ├── /backend/*                   → ${BACKEND_UPSTREAM}/api/*
                                    ├── /yf/*                        → https://query1.finance.yahoo.com
                                    └── everything else              → static SPA bundle (index.html)
```

The ALB listener forwards ALL traffic to the frontend target group; there are
no path-based listener rules, because nginx is the sole router and the ALB
cannot rewrite paths. The backend is reachable only from inside the
environment, through Copilot service discovery: `http://backend:8080`.

HTTPS is required, not cosmetic: the backend runs with
`APP_COOKIES_SECURE=true`, so login/session cookies are `Secure` and browsers
only send them over HTTPS. Until the frontend manifest carries an `alias` (a
real domain plus a Copilot-provisioned ACM certificate), login and OTP flows
silently fail even though pages load.

## Step 1 — Prerequisites

- Install the Copilot CLI (v1.34 or newer):

```bash
brew install aws/tap/copilot-cli
# or the official curl one-liner:
curl -Ls https://github.com/aws/copilot-cli/releases/latest/download/copilot-darwin-v2.tgz | tar xz
mv copilot /usr/local/bin/copilot && copilot --version
```

- AWS CLI v2 configured (`aws configure` — pick one region, e.g. `us-east-1`,
  and stick to it for every Copilot command).
- Docker Desktop running (Copilot builds both images through it).
- A GitHub repo you administer (needed only for the Step 8 pipeline).

## Step 2 — Bootstrap the application and environment

```bash
copilot app init tradepro --app-dir aws/copilot
copilot env init --name prod --default-config --profile default --app-dir aws/copilot
```

`copilot app init` registers the application `tradepro` (SSM bookkeeping plus
an app-level stack holding IAM roles; it also writes the `.workspace` marker at
the repo root because the app directory is `aws/copilot`). `copilot env init`
creates the shared environment stack named `tradepro-prod`: a VPC with two
public and two private subnets across two AZs, NAT/IGW routing, the ECS
cluster, an internet-facing ALB (created when the first Load Balanced Web
Service deploys) and the shared environment security group used by services
and addons. It also generates `aws/copilot/environments/prod/manifest.yml`,
which you can edit later to import a VPC, enable container insights, etc.
ECR repositories are NOT created here — each `copilot svc init` creates the
service's ECR repository, and `copilot svc deploy` builds and pushes into it.

## Step 3 — Register the services

Because the manifests already exist on disk, `svc init` imports them: it
creates each service's ECR repository, registers the service in SSM and keeps
the checked-in manifest as the source of truth. Confirm afterwards that the
manifest files were not overwritten (Copilot leaves existing manifests alone).

```bash
copilot svc init --name backend  --svc-type "Backend Service" \
  --dockerfile backend/Dockerfile --app-dir aws/copilot
copilot svc init --name frontend --svc-type "Load Balanced Web Service" \
  --dockerfile frontend/Dockerfile --app-dir aws/copilot
```

Notes:
- The backend is a `Backend Service` on purpose: no load balancer of its own,
  no public exposure. The frontend's nginx container proxies to it via service
  discovery (`BACKEND_UPSTREAM=http://backend:8080`).
- The frontend manifest keeps only the root `http.path`; never add listener
  rules for `/backend/*` or `/api/*`.

## Step 4 — Storage and secrets (before the first deploy)

### SSM parameters

Run these once; every value is consumed either by the backend manifest's
`secrets:` block (full-name references such as `/copilot/tradepro/db_password`)
or by the postgres addon's CloudFormation dynamic references.

```bash
aws ssm put-parameter --name /copilot/tradepro/db_username \
  --type String --value 'tradepro'
aws ssm put-parameter --name /copilot/tradepro/db_password \
  --type SecureString --value '<your RDS master password>'
aws ssm put-parameter --name /copilot/tradepro/jwt_secret \
  --type SecureString --value '<your JWT signing secret>'
aws ssm put-parameter --name /copilot/tradepro/mail_username \
  --type String --value '<SMTP username, e.g. you@gmail.com>'
aws ssm put-parameter --name /copilot/tradepro/mail_password \
  --type SecureString --value '<Gmail app password for OTP mail>'

# Optional, only when taking real payments:
aws ssm put-parameter --name /copilot/tradepro/razorpay_key_id \
  --type SecureString --value '<rzp_live_...>'
aws ssm put-parameter --name /copilot/tradepro/razorpay_key_secret \
  --type SecureString --value '<razorpay key secret>'
```

`db_host` needs no parameter: the postgres addon outputs the RDS endpoint and
Copilot injects it into the backend container as `DB_HOST`. Only if you later
point the backend at an externally managed database do you create
`/copilot/tradepro/db_host`, delete the postgres addon and add that secret to
the backend manifest.

Optional belt-and-braces: Copilot's bring-your-own-secret convention lets you
reference parameters by bare name once they carry `copilot-application` /
`copilot-environment` tags. The manifests reference parameters by full name
so this is not strictly required, but tagging costs nothing:

```bash
for p in db_username db_password jwt_secret mail_username mail_password; do
  aws ssm add-tags-to-resource --resource-type Parameter \
    --resource-id /copilot/tradepro/$p \
    --tags Key=copilot-application,Value=tradepro Key=copilot-environment,Value=prod
done
```

### Addons

The addons are plain CloudFormation files under
`aws/copilot/backend/addons/`, deployed automatically with the backend stack
by `copilot svc deploy`:

- `postgres.yml` — RDS PostgreSQL 16, `db.t3.micro`, 20 GB gp3,
  `DBName=tradeprodb`, `PubliclyAccessible=false`, private subnets,
  `DeletionPolicy: Snapshot` (stack deletion takes a final snapshot instead of
  destroying data). Master username/password resolve from the two SSM
  parameters above via CloudFormation dynamic references. Outputs `DB_HOST`
  (and an informational `DB_ENDPOINT`) are injected into the backend container
  as environment variables.
- `redis.yml.disabled` — OPTIONAL ElastiCache Redis 7.0 `cache.t3.micro`
  single-node addon outputting `REDIS_HOST`. The backend's rate limiter
  degrades gracefully without it, so it ships disabled. Enable with:

```bash
mv aws/copilot/backend/addons/redis.yml.disabled aws/copilot/backend/addons/redis.yml
```

  Disable again by renaming back to `redis.yml.disabled` (Copilot only picks
  up `*.yml`/`*.yaml` files in that directory) and redeploying the backend.
  The backend manifest always sets `REDIS_PORT=6379`; an unset `REDIS_HOST` is
  harmless.

There is no separate `svc package` step in this flow — `copilot svc deploy`
renders and deploys the addon and service stacks in one go.

## Step 5 — Deploy

```bash
copilot svc deploy --name backend --env prod --app-dir aws/copilot
```

The backend deploy builds/pushes the backend image to its ECR repo, deploys
the postgres addon stack (RDS creation takes several minutes), then deploys
the backend service. Expect the backend tasks to crash-loop or stay
`PROGRESSING`/unhealthy until the RDS instance exists and the addon outputs
are wired in — that is harmless. Once the addon stack finishes, redeploy so a
healthy task comes up with `DB_HOST` present:

```bash
copilot svc deploy --name backend --env prod --app-dir aws/copilot
```

Then bring the router up:

```bash
copilot svc deploy --name frontend --env prod --app-dir aws/copilot
```

This creates the internet-facing ALB with an HTTP listener and routes
everything to the frontend target group.

## Step 6 — Public URL and HTTPS

```bash
copilot svc show --name frontend --env prod --app-dir aws/copilot
```

The `Route`/endpoint line is the ALB DNS name (also exported as
`COPILOT_LB_DNS` into the containers). Use `http://<alb-dns>` only for HTTP
smoke tests of `/backend/health`. For the real app, add the alias to the
frontend manifest:

```yaml
# aws/copilot/frontend/manifest.yml
environments:
  prod:
    http:
      alias: tradepro.example.com
```

With an alias configured, Copilot manages TLS end-to-end: it provisions the
ACM certificate for the domain, records the DNS validation records, attaches
the certificate to the ALB listener (443 + HTTP→HTTPS redirect) and keeps them
in sync on deploys. Point your DNS at the ALB (Route53 alias record, or a
CNAME at any provider). Then update the backend manifest's
`CORS_ALLOWED_ORIGINS` to the final origin (`https://tradepro.example.com`) and
redeploy the backend. Same warning as the CFN runbook: cookies are `Secure`
because `APP_COOKIES_SECURE=true`, so the register → OTP → login flow silently
fails without HTTPS.

## Step 7 — Verify

```bash
DOMAIN=https://tradepro.example.com   # or http://<alb-dns> for HTTP smoke tests
curl -i $DOMAIN/                       # SPA index served by nginx
curl -i $DOMAIN/backend/health         # nginx → backend /health
curl -i $DOMAIN/api/health             # NOT routed (expected): SPA fallback serves index.html
```

Functional checks, in order:

1. Register a new account — the OTP email arrives (mail creds + SSM wiring).
2. Log in with the OTP — the session cookie is set (confirms HTTPS +
   `APP_COOKIES_SECURE`).
3. Market data page loads quotes through the `/yf/*` proxy.
4. A Razorpay checkout reaches the order endpoint via `/backend/payments/*`
   (only meaningful once the Razorpay SSM parameters exist).

Backend container health: `copilot svc status --name backend --env prod`
should show the task healthy (the manifest's container health check curls
`/api/health` inside the task).

## Step 8 — Pipeline (push to main deploys prod)

```bash
copilot pipeline init --app-dir aws/copilot
```

Answer the prompts with the GitHub source provider and your repo URL (e.g.
`https://github.com/<you>/tradepro`), main branch, and `prod` as the stage
(environment). Copilot writes `aws/copilot/pipeline.yml` plus a workflow file
under `.github/workflows/` named `<pipeline-name>-pipeline.yml`, and creates
the pipeline stack (build roles, an ECR push role, a pipeline bucket). The
pipeline builds both Docker images, pushes them to the services' ECR repos and
runs `copilot svc deploy` for the `prod` stage on every push to `main`.

GitHub repo secrets the generated workflow consumes:

| Secret | Purpose |
|---|---|
| `PIPELINE_ACCESS_KEY_ID` | Access key of the IAM user/role the GitHub Actions job uses to assume Copilot's pipeline deploy roles |
| `PIPELINE_SECRET_ACCESS_KEY` | Matching secret access key |
| `PIPELINE_GITHUB_TOKEN` (private repos only) | PAT with repo access, for checkout/webhooks when the source repo is private |

Copilot names these secrets in the generated workflow file — open
`.github/workflows/<pipeline-name>-pipeline.yml` after `pipeline init` and add
exactly the `secrets:` entries it references to the repo's settings; IAM keys
belong to the user allowed to assume the pipeline's deploy role (least
privilege: no console access). With the pipeline in place, pushes to `main`
auto-deploy `prod`; `copilot pipeline status` / `copilot pipeline show` track
runs. Prefer adding fresh secrets values over ever committing them.

## Step 9 — Operations

```bash
copilot svc logs --name backend --env prod --follow --app-dir aws/copilot
copilot svc logs --name frontend --env prod --follow --app-dir aws/copilot
copilot svc status --name backend --env prod --app-dir aws/copilot
copilot svc deploy --name backend --env prod --app-dir aws/copilot   # manual rollout / env change
copilot svc deploy --name frontend --env prod --app-dir aws/copilot
copilot app show --app-dir aws/copilot                               # every env, service and URL
copilot env show --name prod --app-dir aws/copilot
copilot secret init --app-dir aws/copilot    # optional: guided SSM secret creation helper
```

Rolling out new code without the pipeline: push to `main` (or commit locally)
and rerun the two `copilot svc deploy` commands — Copilot rebuilds the images
and force-rolls the services. Teardown, in order, is
`copilot svc delete --name frontend`, `copilot svc delete --name backend`
(confirm when prompted that you want the postgres addon's final snapshot),
`copilot env delete --name prod`, `copilot app delete`; the RDS
`DeletionPolicy: Snapshot` keeps a final snapshot of the database.

## Backend environment checklist

Every variable the backend container needs and where its value comes from.
"manifest" = `aws/copilot/backend/manifest.yml`, "addon output" = value
injected automatically by Copilot from an addon stack output.

| Variable | Value / source |
|---|---|
| `SPRING_PROFILES_ACTIVE` | `prod` (manifest `variables`) |
| `DB_HOST` | addon output `DB_HOST` of `postgres.yml` (RDS endpoint) |
| `DB_PORT` | `5432` (manifest `variables`) |
| `DB_NAME` | `tradeprodb` (manifest `variables`; matches the addon's `DBName`) |
| `DB_USERNAME` | SSM String `/copilot/tradepro/db_username` (manifest `secrets`; also feeds the addon's `MasterUsername`) |
| `DB_PASSWORD` | SSM SecureString `/copilot/tradepro/db_password` (manifest `secrets`; also resolves the addon's `MasterUserPassword`) |
| `JWT_SECRET` | SSM SecureString `/copilot/tradepro/jwt_secret` (manifest `secrets`) |
| `REDIS_HOST` | addon output `REDIS_HOST` of `redis.yml` when enabled; unset when disabled — backend degrades gracefully |
| `REDIS_PORT` | `6379` (manifest `variables`; harmless without `REDIS_HOST`) |
| `CORS_ALLOWED_ORIGINS` | manifest `variables` placeholder; set to the final `https://` origin per environment once the alias is live |
| `MAIL_USERNAME` | SSM String `/copilot/tradepro/mail_username` (manifest `secrets`) |
| `MAIL_PASSWORD` | SSM SecureString `/copilot/tradepro/mail_password` (manifest `secrets`) |
| `APP_COOKIES_SECURE` | `true` (manifest `variables`) — requires the HTTPS alias to be live |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Optional; commented-out manifest `secrets` entries backed by `/copilot/tradepro/razorpay_key_id` and `/copilot/tradepro/razorpay_key_secret` |

Frontend container: `BACKEND_UPSTREAM=http://backend:8080` (manifest
`variables`; Copilot service discovery resolves `backend` inside the
environment).

## TODO for you (decisions this runbook does not make)

- Domain name (`tradepro.example.com` is a placeholder) and the DNS record
  pointing it at the ALB, then the `alias` entry in the frontend manifest.
- Whether the Redis addon starts enabled (it ships disabled) — enable by
  renaming `redis.yml.disabled` to `redis.yml`.
- Razorpay key id/secret (and webhook secret) if real payments go live; create
  the SSM parameters and uncomment the backend manifest `secrets` entries.
- The RDS master password value and the JWT secret value (length ≥ 32 random
  bytes recommended).
- Mail credentials are already known from the previous setup; store them in
  the two `mail_*` SSM parameters rather than anywhere in the repo.
- Per-environment `CORS_ALLOWED_ORIGINS` once the final origin exists.

## Copilot vs CloudFormation path

Both paths deploy the identical, unmodified Docker images
(`backend/Dockerfile`, `frontend/Dockerfile`) with the same routing model —
ALB → nginx → backend via service discovery — and the same data layer (RDS
PostgreSQL 16 + optional Redis). Use the Copilot path (`aws/copilot/` +
this runbook) as the ongoing, recommended path: it owns the stacks, roles,
ALB/ACM lifecycle, image builds and the pipeline in one tool, upgrades
convergently on each deploy, and addons stay small purpose-built templates
rather than a monolithic stack. Use the raw-CloudFormation path
(`aws/ecs-cluster.yml`, `aws/rds-redis.yml`, `aws/ecr-push.sh`,
`aws/task-definitions/`, `.github/workflows/deploy-aws.yml`, runbook
`aws/deploy.md`) when you need explicit, one-off control over every resource
or must deploy into a pre-existing stack layout Copilot does not model.
Do not run both paths against the same environment simultaneously — pick one
per environment, since each creates its own VPC/ALB/cluster and would double
the bill. Migrating between them means standing up the other path and
repointing DNS, not converting stacks.
