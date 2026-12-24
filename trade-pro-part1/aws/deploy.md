# TradePro — AWS deployment runbook

This runbook deploys the whole project to AWS ECS Fargate: frontend (nginx +
Vite SPA), backend (Spring Boot), PostgreSQL (RDS) and Redis (ElastiCache),
fronted by an Application Load Balancer.

## Architecture (read this first)

The routing model is deliberately single-path:

```
browser ──HTTPS──▶ ALB ──▶ frontend service (nginx, port 80)
                          ├── /backend/auth/login|register  ─▶ ${BACKEND_UPSTREAM}/api/auth/*
                          ├── /backend/auth/*                ─▶ ${BACKEND_UPSTREAM}/auth/*
                          ├── /backend/health                ─▶ ${BACKEND_UPSTREAM}/health
                          ├── /backend/*                     ─▶ ${BACKEND_UPSTREAM}/api/*
                          ├── /yf/*                          ─▶ https://query1.finance.yahoo.com
                          └── everything else                ─▶ static SPA bundle (index.html)
```

The ALB forwards ALL traffic to the frontend target group. The backend is
reached only through the nginx proxy inside the frontend container, so the
browser talks to a single origin and no CORS preflight dance is needed. The ALB
cannot rewrite paths, so never route `/backend/*` directly at the backend
target group — nginx already performs the `/backend/* → /api/*` rewrite, and a
direct ALB rule would bypass it and break the SPA's `BASE_URL '/backend'`.
The `tradepro-backend-tg` target group exists only as a health-check surface
for the backend service (ALB probes `/api/health`) and as the target of an
optional, disabled `/api/*` listener rule (commented out in
`aws/ecs-cluster.yml`).

Service-to-service discovery uses CloudMap: the ECS stack creates a private
DNS namespace `tradepro.local` with a service `backend` registered on port
8080, so the frontend container runs with
`BACKEND_UPSTREAM=http://backend.tradepro.local:8080` (set in both
`aws/task-definitions/frontend.json` and the CloudFormation task definition).
That DNS name resolves only inside the VPC.

The images are the existing `backend/Dockerfile` and `frontend/Dockerfile`,
consumed as-is (backend listens on 8080, frontend nginx on 80). Docker cannot
build outside its build context, so no `aws/Dockerfile.backend` wrapper is
needed or created: images are built with context `./backend` /
`./frontend` and the corresponding Dockerfile path, exactly what
`aws/ecr-push.sh` does.

HTTPS is required, not cosmetic: the backend runs with
`APP_COOKIES_SECURE=true`, so login/session cookies are `Secure` and are only
sent by browsers over HTTPS. Without the ACM certificate and the 443 listener,
login and OTP flows will silently fail even though pages load. Use the
HTTP-only stack variant only for throwaway smoke tests of target-group health.

## Files

| File | Purpose |
|---|---|
| `aws/ecr-push.sh` | Create ECR repos (idempotent), build both images, push `:latest` and `:git-<sha>` |
| `aws/rds-redis.yml` | CloudFormation stack `tradepro-data`: RDS PostgreSQL 16 + ElastiCache Redis 7.0 |
| `aws/ecs-cluster.yml` | CloudFormation stack `tradepro-ecs`: cluster, SGs, ALB, task defs, services, CloudMap, autoscaling |
| `aws/task-definitions/backend.json` | Reference task definition (documented contract; placeholders to replace) |
| `aws/task-definitions/frontend.json` | Reference task definition (documented contract; placeholders to replace) |
| `.github/workflows/deploy-aws.yml` | CI/CD: build+push images, deploy both stacks, force new service deployments |

## Step 1 — Prerequisites

- AWS CLI v2, configured: `aws configure` (set region, e.g. `us-east-1`, and credentials).
- Docker Desktop running.
- Node/Maven are optional (both images build their dependencies inside Docker).
- Check VPC readiness (default VPC qualifies):

```bash
aws ec2 describe-vpcs --filters Name=isDefault,Values=true \
  --query 'Vpcs[0].[VpcId,EnableDnsHostnames,EnableDnsSupport]' --output text
```

Both flags must be `True` for CloudMap DNS (`backend.tradepro.local`) to
resolve. If not:

```bash
VPC_ID=vpc-xxxx
aws ec2 modify-vpc-attribute --vpc-id $VPC_ID --enable-dns-hostnames
aws ec2 modify-vpc-attribute --vpc-id $VPC_ID --enable-dns-support
```

## Step 2 — Build and push images

```bash
export AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export AWS_REGION=$(aws configure get region)
bash aws/ecr-push.sh
```

The script creates `tradepro-backend` and `tradepro-frontend` ECR repositories
if missing, builds `backend/Dockerfile` (context `./backend`) and
`frontend/Dockerfile` (context `./frontend`), logs in to ECR, and pushes both
`:latest` and `:git-<sha>` tags. It prints the pushed URIs; keep them for
Step 5.

## Step 3 — Deploy the data stack (RDS + Redis)

Deploy order note: the data stack needs the backend security group (so
PostgreSQL/Redis accept backend traffic), and the ECS stack needs the
DB/Redis endpoints. Break the cycle by deploying the ECS stack first with
placeholder endpoints (Step 5 run A), then the data stack, then the ECS stack
again with the real endpoints (Step 5 run B). Backend tasks crash-loop
harmlessly between runs A and B.

```bash
aws cloudformation deploy \
  --template-file aws/rds-redis.yml \
  --stack-name tradepro-data \
  --capabilities CAPABILITY_NAMED_IAM \
  --parameter-overrides \
    VpcId=vpc-xxxx \
    SubnetIds=subnet-aaaa,subnet-bbbb \
    BackendSecurityGroupId=<BackendSecurityGroupId output of tradepro-ecs> \
    MasterUsername=tradepro \
    MasterUserPassword='<your RDS password>'
```

`SubnetIds` must be two subnets in the same VPC. The two public subnets you
use for the tasks work for a test setup (the DB stays `PubliclyAccessible:
false`); use dedicated private subnets for production. Capture the outputs:

```bash
aws cloudformation describe-stacks --stack-name tradepro-data \
  --query 'Stacks[0].Outputs' --output table
```

Note `DBEndpoint`, `DBPort`, `RedisEndpoint`, `RedisPort`.

The RDS instance carries `DeletionPolicy: Snapshot`, so deleting the stack
takes a final snapshot instead of destroying data outright.

## Step 4 — ACM certificate (required for login)

Either manage a domain in Route53, or validate by email. HTTPS is required for
the app to function (see "Architecture"): request the certificate in
`us-east-1` only if the ALB is there; otherwise use the ALB's region.

```bash
aws acm request-certificate \
  --domain-name tradepro.example.com \
  --validation-method DNS \
  --key-algorithm RSA_2048
```

Then either add the returned CNAME validation record in Route53 (fastest:
certificate status flips to `ISSUED` within minutes) or, for a smoke test
only, deploy the ECS stack with `CertificateArn=` empty — the template then
serves plain HTTP on port 80 with no redirect. Do not run the real app this
way; cookies are `Secure`.

## Step 5 — Deploy the ECS + ALB stack

Run A (first pass, creates security groups and services; placeholder
endpoints):

```bash
aws cloudformation deploy \
  --template-file aws/ecs-cluster.yml \
  --stack-name tradepro-ecs \
  --capabilities CAPABILITY_NAMED_IAM \
  --parameter-overrides \
    VpcId=vpc-xxxx \
    PublicSubnetIds=subnet-aaaa,subnet-bbbb \
    CertificateArn=<acm cert arn or empty> \
    BackendImage=$AWS_ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com/tradepro-backend:latest \
    FrontendImage=$AWS_ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com/tradepro-frontend:latest \
    DbEndpoint=placeholder \
    DbPassword='<RDS password>' \
    DbUsername=tradepro \
    RedisEndpoint=placeholder \
    JwtSecret='<jwt secret>' \
    MailUsername='<mail username>' \
    MailPassword='<mail password>' \
    CorsAllowedOrigins=https://tradepro.example.com,http://localhost:3000
```

Record the `BackendSecurityGroupId` output for Step 3.

Run B (after the data stack exists; same command with the real endpoints):

```bash
    DbEndpoint=<DBEndpoint output of tradepro-data> \
    RedisEndpoint=<RedisEndpoint output of tradepro-data> \
```

Notes on the stack:

- Tasks run in the public subnets with `AssignPublicIp: ENABLED` so Fargate can
  pull from ECR without a NAT gateway (cheapest workable setup). For
  production, move tasks to private subnets behind a NAT gateway and flip
  `AssignPublicIp` to `DISABLED`.
- Autoscaling: both services scale 1→3 tasks on average CPU ≥ 70%.
- The optional direct `/api/*` listener rule is present in the template but
  commented out; leave it off unless you remove the nginx rewrite.

## Step 6 — Point your domain at the ALB

```bash
aws cloudformation describe-stacks --stack-name tradepro-ecs \
  --query 'Stacks[0].Outputs[?OutputKey==`ALBDnsName`].OutputValue' --output text
```

Route53 alias A record (preferred) or a plain CNAME at your DNS provider,
pointing `tradepro.example.com` at that DNS name. Then update
`CORS_ALLOWED_ORIGINS` (Step 5 rerun) to the final origin.

## Step 7 — Verify

```bash
DOMAIN=https://tradepro.example.com   # or http://<alb-dns> for HTTP smoke tests
curl -i $DOMAIN/                       # SPA index served by nginx
curl -i $DOMAIN/backend/health         # nginx → backend /health
curl -i $DOMAIN/api/health             # NOT routed (expected): SPA fallback serves index.html
```

Backend target-group health (direct surface, bypassing nginx):

```bash
aws elbv2 describe-target-health --target-group-arn \
  $(aws elbv2 describe-target-groups --names tradepro-backend-tg --query 'TargetGroups[0].TargetGroupArn' --output text)
```

Functional checks: register (OTP email arrives), login with OTP (session cookie
set — confirms HTTPS + `APP_COOKIES_SECURE`), market data page loads quotes
(`/yf/*` proxy), and a Razorpay payment attempt reaches the order endpoint
(`/backend/payments/...` via nginx).

## Step 8 — Operations

```bash
aws logs tail /ecs/tradepro-backend --follow
aws logs tail /ecs/tradepro-frontend --follow
aws ecs describe-services --cluster tradepro-cluster \
  --services tradepro-backend-service tradepro-frontend-service \
  --query 'services[].{name:serviceName,running:runningCount,desired:desiredCount,status:status}'
aws ecs update-service --cluster tradepro-cluster --service tradepro-backend-service --force-new-deployment
aws application-autoscaling describe-scaling-policies \
  --service-namespace ecs --resource-ids cluster/tradepro-cluster
```

Rolling out new code = push to `main` (the GitHub Actions workflow rebuilds,
pushes `git-<sha>` images, deploys both stacks with the new tags and forces a
new deployment of both services). Re-run `bash aws/ecr-push.sh` for manual
rollouts, then update the `BackendImage`/`FrontendImage` stack parameters.

## Backend environment checklist

Every variable the backend container needs, and where its value comes from.
The CloudFormation stack injects all of these into the task definition; the
reference JSON templates carry `${...}` placeholders you must replace if you
register task definitions by hand.

| Variable | Value / source |
|---|---|
| `SPRING_PROFILES_ACTIVE` | `prod` (fixed in stack/task def) |
| `DB_HOST` | `DBEndpoint` output of the `tradepro-data` stack |
| `DB_PORT` | `5432` (`DBPort` output; fixed in stack) |
| `DB_NAME` | `tradeprodb` (RDS `DatabaseName` parameter) |
| `DB_USERNAME` | `tradepro` (RDS `MasterUsername`; keep both stacks in sync) |
| `DB_PASSWORD` | `MasterUserPassword` of the data stack. Today passed as a CloudFormation parameter; recommended: SSM SecureString `/tradepro/db_password` and switch the task definition entry from `environment` to `secrets: [{name: DB_PASSWORD, valueFrom: <ssm arn>}]` |
| `REDIS_HOST` | `RedisEndpoint` output of the `tradepro-data` stack |
| `REDIS_PORT` | `6379` (`RedisPort` output; fixed in stack) |
| `JWT_SECRET` | Your signing secret. Recommended: SSM SecureString `/tradepro/jwt_secret`, wired as a task-def `secrets` entry |
| `CORS_ALLOWED_ORIGINS` | Your final site origin, e.g. `https://tradepro.example.com` (same-origin via nginx makes CORS mostly a non-issue, but keep it accurate) |
| `MAIL_USERNAME` / `MAIL_PASSWORD` | SMTP credentials used for OTP mail; mail password is another SSM SecureString candidate |
| `APP_COOKIES_SECURE` | `true` (fixed) — requires the HTTPS listener/ACM cert to be live |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Optional; not set by the stack. If you take real payments, add SSM SecureString entries and `secrets` blocks in the backend task definition |

## TODO for you (decisions this runbook does not make)

- Domain choice (`tradepro.example.com` is a placeholder throughout).
- ACM certificate ARN once requested/validated.
- VPC and subnet IDs (default VPC + two of its public subnets is fine to start).
- RDS master password.
- JWT secret.
- Mail (SMTP) credentials.
- Razorpay key id/secret, if enabling real payments.
- Whether to later move tasks to private subnets + NAT gateway, and secrets
  migration to SSM SecureString as recommended above.
