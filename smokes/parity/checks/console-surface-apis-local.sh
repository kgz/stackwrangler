#!/usr/bin/env bash
# Local-only: shipped-surface APIs under v0.1.5 console create/detail still work.
#
# Source (cut): docs/version-plan.md — v0.1.5 console create/detail on shipped services.
# Source (AWS APIs exercised by the wrapped smokes):
#   DynamoDB CreateTable / PutItem — https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_CreateTable.html
#   Secrets Manager CreateSecret — https://docs.aws.amazon.com/secretsmanager/latest/apireference/API_CreateSecret.html
#   KMS CreateKey (local ephemeral) — https://docs.aws.amazon.com/kms/latest/APIReference/API_CreateKey.html
#   ECR CreateRepository — https://docs.aws.amazon.com/AmazonECR/latest/APIReference/API_CreateRepository.html
# Console UI itself is e2e/green-room; this check locks the API contracts those pages call.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
# shellcheck disable=SC1091
source "$ROOT/smokes/parity/lib/parity-common.sh"
parity_setup
[[ "$PARITY_TARGET" == "local" ]] || parity_die "console-surface-apis is local-only"

run_one() {
	local label="$1" script="$2"
	echo "---- $label ----"
	"$script"
	parity_pass "$label"
}

run_one "dynamodb-smoke" "$ROOT/smokes/data/dynamodb-smoke.sh"
run_one "secrets-smoke" "$ROOT/smokes/security/secrets-smoke.sh"
run_one "kms-smoke" "$ROOT/smokes/security/kms-smoke.sh"
run_one "ecr-smoke" "$ROOT/smokes/compute/ecr-smoke.sh"
