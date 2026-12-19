# shellcheck shell=bash
# Shared helpers for dual-target parity checks (local LocalEmu + real AWS).
# Usage (near top of a check, after ROOT=):
#   PARITY_TARGET=local|real   # required (bin/parity sets this)
#   source "$ROOT/smokes/parity/lib/parity-common.sh"
#   parity_setup
#
# Provides: aws(), pass/fail, on_cleanup/run_cleanup, parity_account,
#           parity_resolve_kms_fixture (sets KEY_ID/KEY_ARN/CREATED_EPHEMERAL_CMK),
#           parity_run_id <check> (PARITY_RUN_ID / PARITY_TAGS), parity_retry,
#           parity_eip_snapshot / parity_eip_leftovers, parity_ec2_tag_leftovers,
#           PARITY_LEFTOVER_CHECK=<fn> (runs after teardown; non-zero fails the run).
#
# PARITY_TARGET=real requires PARITY_COST_APPROVED=1 (bin/parity exports it only
# with --approve-cost). A direct real call must opt in explicitly the same way.

: "${ROOT:?ROOT must be set to the repo root}"
: "${PARITY_TARGET:?PARITY_TARGET must be local or real}"

PARITY_KEEP="${AWSBOX_PARITY_KEEP:-${PARITY_KEEP:-0}}"
PARITY_CLEANUP_CMDS=()
PARITY_FAIL=0
CREATED_EPHEMERAL_CMK=0
KEY_ID=""
KEY_ARN=""
PARITY_ACCOUNT=""
PARITY_REGION=""
PARITY_EP=""

parity_pass() { echo "OK: $*"; }
parity_fail() { echo "FAIL: $*" >&2; PARITY_FAIL=1; }

parity_die() {
	echo "FAIL: $*" >&2
	exit 1
}

on_cleanup() {
	PARITY_CLEANUP_CMDS+=("$*")
}

run_cleanup() {
	local rc=$?
	[[ "$PARITY_KEEP" == "1" ]] && {
		echo "KEEP=1 — skipped cleanup (${#PARITY_CLEANUP_CMDS[@]} cmds)"
		return 0
	}
	local i
	for ((i = ${#PARITY_CLEANUP_CMDS[@]} - 1; i >= 0; i--)); do
		eval "${PARITY_CLEANUP_CMDS[i]}" >/dev/null 2>&1 || true
	done
	# Billable checks set PARITY_LEFTOVER_CHECK to a function that prints what
	# survived teardown and returns non-zero; that must fail the run.
	if [[ -n "${PARITY_LEFTOVER_CHECK:-}" ]]; then
		set +e
		if ! "$PARITY_LEFTOVER_CHECK"; then
			echo "FAIL: LEFTOVER resources after teardown (run ${PARITY_RUN_ID:-?}) — delete them by hand" >&2
			rc=1
		else
			echo "OK: no leftovers for run ${PARITY_RUN_ID:-?}"
		fi
	fi
	exit "$rc"
}

# Unique per-run id + EC2 TagSpecifications list for leftover sweeps.
# Args: <check_id>
parity_run_id() {
	PARITY_RUN_ID="sw-par-$(date +%s)-$((RANDOM % 9000 + 1000))"
	PARITY_TAGS="[{Key=sw-parity-run,Value=${PARITY_RUN_ID}},{Key=sw-parity-check,Value=${1:-unknown}}]"
}

parity_eip_ids() {
	aws ec2 describe-addresses --query 'Addresses[].AllocationId' --output text 2>/dev/null | tr '\t' '\n' | sort
}

parity_eip_snapshot() {
	PARITY_EIP_BEFORE="$(parity_eip_ids)"
}

# Fails when an EIP was allocated after parity_eip_snapshot.
parity_eip_leftovers() {
	local out
	out="$(comm -13 <(echo "${PARITY_EIP_BEFORE:-}") <(parity_eip_ids) | tr '\n' ' ')"
	[[ -z "${out// /}" ]] && return 0
	echo "LEFTOVER EIP allocated during run: ${out}" >&2
	return 1
}

# Non-terminated instance ids tagged with this run (teardown fallback when an id was not captured).
parity_tagged_instances() {
	aws ec2 describe-instances --filters "Name=tag:sw-parity-run,Values=${PARITY_RUN_ID}" \
		"Name=instance-state-name,Values=pending,running,stopping,stopped" \
		--query 'Reservations[].Instances[].InstanceId' --output text 2>/dev/null | grep -v '^None$' || true
}

# Live instances / volumes / VPCs / IGWs tagged sw-parity-run=$PARITY_RUN_ID.
parity_ec2_tag_leftovers() {
	local bad=0 out filter="Name=tag:sw-parity-run,Values=${PARITY_RUN_ID}"
	out="$(aws ec2 describe-instances --filters "$filter" \
		"Name=instance-state-name,Values=pending,running,stopping,stopped,shutting-down" \
		--query 'Reservations[].Instances[].InstanceId' --output text 2>/dev/null || true)"
	[[ -z "$out" || "$out" == "None" ]] || { echo "LEFTOVER instance: ${out}" >&2; bad=1; }
	out="$(aws ec2 describe-volumes --filters "$filter" --query 'Volumes[].VolumeId' --output text 2>/dev/null || true)"
	[[ -z "$out" || "$out" == "None" ]] || { echo "LEFTOVER EBS volume: ${out}" >&2; bad=1; }
	out="$(aws ec2 describe-vpcs --filters "$filter" --query 'Vpcs[].VpcId' --output text 2>/dev/null || true)"
	[[ -z "$out" || "$out" == "None" ]] || { echo "LEFTOVER VPC: ${out}" >&2; bad=1; }
	out="$(aws ec2 describe-internet-gateways --filters "$filter" \
		--query 'InternetGateways[].InternetGatewayId' --output text 2>/dev/null || true)"
	[[ -z "$out" || "$out" == "None" ]] || { echo "LEFTOVER IGW: ${out}" >&2; bad=1; }
	return "$bad"
}

# Subnet → route table → IGW → VPC. Internet-facing NLB / public-IP ENIs linger
# after delete, so DetachInternetGateway and subnet delete must retry.
parity_delete_vpc_stack() {
	local vpc="$1" sub="${2:-}" rtb="${3:-}" igw="${4:-}"
	[[ -n "$sub" ]] && parity_retry 30 10 aws ec2 delete-subnet --subnet-id "$sub"
	[[ -n "$rtb" ]] && parity_retry 6 10 aws ec2 delete-route-table --route-table-id "$rtb"
	if [[ -n "$igw" ]]; then
		[[ -n "$vpc" ]] && parity_retry 30 10 aws ec2 detach-internet-gateway --internet-gateway-id "$igw" --vpc-id "$vpc"
		parity_retry 6 10 aws ec2 delete-internet-gateway --internet-gateway-id "$igw"
	fi
	[[ -n "$vpc" ]] && parity_retry 30 10 aws ec2 delete-vpc --vpc-id "$vpc"
	return 0
}

# parity_retry <tries> <sleep_s> cmd... — for delete paths with AWS lag (ENIs, IAM).
parity_retry() {
	local tries="$1" pause="$2" i
	shift 2
	for ((i = 1; i <= tries; i++)); do
		"$@" && return 0
		((i < tries)) && sleep "$pause"
	done
	return 1
}

parity_setup() {
	trap run_cleanup EXIT

	case "$PARITY_TARGET" in
	local)
		# shellcheck disable=SC1091
		[[ -f "$ROOT/.env" ]] && set -a && source "$ROOT/.env" && set +a
		# shellcheck disable=SC1091
		source "$ROOT/smokes/lib/local-emu-env.sh"
		PARITY_EP="${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}"
		PARITY_REGION="${STACKWRANGLER_REGION:-${AWSBOX_REGION:-us-east-1}}"
		export AWS_ACCESS_KEY_ID="${STACKWRANGLER_ACCESS_KEY:-${AWSBOX_ACCESS_KEY:-stackwrangler}}"
		export AWS_SECRET_ACCESS_KEY="${STACKWRANGLER_SECRET_KEY:-${AWSBOX_SECRET_KEY:-stackwranglerstackwrangler}}"
		export AWS_DEFAULT_REGION="$PARITY_REGION"
		unset AWS_SESSION_TOKEN || true
		;;
	real)
		[[ "${PARITY_COST_APPROVED:-0}" == "1" ]] || parity_die \
			"real AWS needs cost approval: ./bin/parity run --id <id> --target real --approve-cost (sets PARITY_COST_APPROVED=1)"
		# Drop local stack creds so ~/.aws / env default principal is used.
		unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_SECURITY_TOKEN || true
		unset AWS_PROFILE AWS_DEFAULT_PROFILE AWS_ENDPOINT_URL || true
		export AWS_EC2_METADATA_DISABLED="${AWS_EC2_METADATA_DISABLED:-false}"
		PARITY_EP=""
		PARITY_REGION="${AWSBOX_PARITY_REGION:-${STACKWRANGLER_PARITY_REGION:-ap-southeast-2}}"
		export AWS_DEFAULT_REGION="$PARITY_REGION"
		export AWS_PAGER=""
		;;
	*)
		parity_die "PARITY_TARGET must be local or real (got '${PARITY_TARGET}')"
		;;
	esac

	PARITY_ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
	[[ "$PARITY_ACCOUNT" =~ ^[0-9]{12}$ ]] || parity_die "caller account '${PARITY_ACCOUNT}' is not 12 digits"
	echo "==> parity target=${PARITY_TARGET} region=${PARITY_REGION} account=${PARITY_ACCOUNT}"
}

# aws wrapper: endpoint only for local.
aws() {
	if [[ "$PARITY_TARGET" == "local" ]]; then
		command aws --endpoint-url "$PARITY_EP" --region "$PARITY_REGION" "$@"
	else
		command aws --region "$PARITY_REGION" "$@"
	fi
}

# Resolve a customer CMK for checks that need kms:ResourceAliases / ViaService.
# Prefers fixture alias on real; creates ephemeral CMK on local (always) or when
# fixture missing on real (sets CREATED_EPHEMERAL_CMK=1 → 7d residual).
# Args: [fixture_alias_or_id]  default alias/sw-parity-fixture-trust-via
parity_resolve_kms_fixture() {
	local ref="${1:-alias/sw-parity-fixture-trust-via}"
	CREATED_EPHEMERAL_CMK=0
	KEY_ID=""
	KEY_ARN=""

	if [[ "$PARITY_TARGET" == "local" ]]; then
		KEY_ID="$(aws kms create-key --description "parity-local-${PARITY_TARGET}-$$" --query 'KeyMetadata.KeyId' --output text)"
		KEY_ARN="$(aws kms describe-key --key-id "$KEY_ID" --query 'KeyMetadata.Arn' --output text)"
		CREATED_EPHEMERAL_CMK=1
		on_cleanup "aws kms schedule-key-deletion --key-id '$KEY_ID' --pending-window-in-days 7"
		echo "NOTE: local ephemeral CMK ${KEY_ID}"
		return 0
	fi

	if aws kms describe-key --key-id "$ref" >/dev/null 2>&1; then
		KEY_ID="$(aws kms describe-key --key-id "$ref" --query 'KeyMetadata.KeyId' --output text)"
		KEY_ARN="$(aws kms describe-key --key-id "$ref" --query 'KeyMetadata.Arn' --output text)"
		echo "NOTE: reusing fixture CMK ${ref} → ${KEY_ID} (no create / no schedule-deletion)"
		return 0
	fi

	echo "NOTE: fixture missing (${ref}); creating ephemeral CMK (7d residual)"
	KEY_ID="$(aws kms create-key --description "parity-ephemeral-$$" --query 'KeyMetadata.KeyId' --output text)"
	KEY_ARN="$(aws kms describe-key --key-id "$KEY_ID" --query 'KeyMetadata.Arn' --output text)"
	CREATED_EPHEMERAL_CMK=1
	on_cleanup "aws kms schedule-key-deletion --key-id '$KEY_ID' --pending-window-in-days 7; echo \"NOTE: KMS ${KEY_ID} PendingDeletion 7d\""
}

parity_finish() {
	[[ "$PARITY_FAIL" -eq 0 ]] || exit 1
}

# Real AWS IAM is eventually consistent after CreateRole / PutRolePolicy.
# Scheduler CreateSchedule validates trust immediately and fails until it propagates.
parity_wait_iam() {
	local seconds="${1:-10}"
	[[ "$PARITY_TARGET" == "real" ]] || return 0
	echo "NOTE: waiting ${seconds}s for IAM propagation (real)" >&2
	sleep "$seconds"
}

# Restore the pre-assume admin principal (default chain when env keys were unset).
parity_restore_admin() {
	local key="${1-}"
	local secret="${2-}"
	local token="${3-}"
	unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN || true
	if [[ -n "$key" ]]; then
		export AWS_ACCESS_KEY_ID="$key"
		export AWS_SECRET_ACCESS_KEY="$secret"
		[[ -n "$token" ]] && export AWS_SESSION_TOKEN="$token" || true
	fi
}
