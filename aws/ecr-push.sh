#!/usr/bin/env bash
# TradePro — build and push the backend and frontend images to Amazon ECR.
#
# Usage (from the repository root or anywhere; the script resolves the root):
#   AWS_ACCOUNT_ID=123456789012 AWS_REGION=us-east-1 bash aws/ecr-push.sh
#
# Images are built from the existing Dockerfiles as-is:
#   backend:  docker build -f backend/Dockerfile  ./backend
#   frontend: docker build -f frontend/Dockerfile ./frontend
# Each image is tagged :latest and :git-<sha> and pushed to its ECR repository.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

AWS_REGION="${AWS_REGION:-$(aws configure get region 2>/dev/null || true)}"
if [[ -z "${AWS_REGION}" ]]; then
  echo "error: AWS_REGION is not set and no default region is configured" >&2
  exit 1
fi

AWS_ACCOUNT_ID="${AWS_ACCOUNT_ID:-$(aws sts get-caller-identity --query Account --output text)}"
if [[ -z "${AWS_ACCOUNT_ID}" ]]; then
  echo "error: could not determine AWS account id (AWS_ACCOUNT_ID or sts get-caller-identity)" >&2
  exit 1
fi

GIT_SHA="$(git -C "${ROOT_DIR}" rev-parse --short HEAD 2>/dev/null || echo latest)"

ensure_repository() {
  local repo="$1"
  if aws ecr describe-repositories --repository-names "${repo}" >/dev/null 2>&1; then
    echo "ecr repository exists: ${repo}"
  else
    aws ecr create-repository --repository-name "${repo}" >/dev/null
    echo "created ecr repository: ${repo}"
  fi
}

build_and_push() {
  local repo="$1"
  local context="$2"
  local dockerfile="$3"
  local uri="${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/${repo}"

  ensure_repository "${repo}"

  echo "==> building ${repo} (context ${context}, dockerfile ${dockerfile})"
  docker build -f "${ROOT_DIR}/${dockerfile}" -t "${repo}" "${ROOT_DIR}/${context}"

  docker tag "${repo}" "${uri}:latest"
  docker tag "${repo}" "${uri}:git-${GIT_SHA}"

  docker push "${uri}:latest"
  docker push "${uri}:git-${GIT_SHA}"

  echo "pushed image URIs:"
  echo "  ${uri}:latest"
  echo "  ${uri}:git-${GIT_SHA}"
}

echo "==> logging in to ECR (${AWS_ACCOUNT_ID}, ${AWS_REGION})"
aws ecr get-login-password --region "${AWS_REGION}" \
  | docker login --username AWS --password-stdin "${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"

build_and_push tradepro-backend  backend  backend/Dockerfile
build_and_push tradepro-frontend frontend frontend/Dockerfile

echo
echo "Done. Use these URIs as the BackendImage/FrontendImage parameters of aws/ecs-cluster.yml:"
echo "  ${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/tradepro-backend:latest"
echo "  ${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/tradepro-frontend:latest"
