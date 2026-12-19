#!/usr/bin/env bash
# Skip heavy CI jobs when the same inputs already passed.
#
#   ci-pass-cache.sh key   <commit> [--only ERE] [--exclude ERE]
#   ci-pass-cache.sh prior <check-name> [--only ERE] [--exclude ERE]
#
# key   prints a hash of the tracked blobs at <commit> that can affect the job
#       (paths filtered by --only / --exclude). Same hash ⇒ same test inputs.
# prior (push events) finds the PR merged into $GITHUB_SHA; if <check-name>
#       succeeded on that PR's head in the current UTC ISO week and its key
#       matches HEAD's, prints hit=true.
#       Squash-merges land in a scope that can't read the PR's cache, so this
#       covers the main run right after a merge.
#
# CI_PASS_SALT busts every key (bump to force full reruns). The UTC ISO week is
# also hashed so floating base images (FROM tags, apt) get a full rerun weekly.
set -euo pipefail

cmd="${1:?usage: $0 key|prior …}"
shift

key_for() {
	local commit="$1" only="$2" exclude="$3"
	# ENVIRON, not -v: awk -v would eat the regex backslashes.
	git ls-tree -r "$commit" |
		PASS_ONLY="$only" PASS_EX="$exclude" awk -F'\t' '
			{ only = ENVIRON["PASS_ONLY"]; ex = ENVIRON["PASS_EX"] }
			(only == "" || $2 ~ only) && (ex == "" || $2 !~ ex) { print }' |
		{ cat; printf 'salt:%s week:%s\n' "${CI_PASS_SALT:-1}" "$(date -u +%G-W%V)"; } |
		sha256sum | cut -c1-40
}

parse_filters() {
	ONLY=""
	EXCLUDE=""
	while [[ $# -gt 0 ]]; do
		case "$1" in
		--only) ONLY="$2"; shift 2 ;;
		--exclude) EXCLUDE="$2"; shift 2 ;;
		*) echo "unknown arg: $1" >&2; exit 2 ;;
		esac
	done
}

case "$cmd" in
key)
	commit="${1:?commit}"
	shift
	parse_filters "$@"
	key_for "$commit" "$ONLY" "$EXCLUDE"
	;;
prior)
	check="${1:?check name}"
	shift
	parse_filters "$@"
	repo="${GITHUB_REPOSITORY:?}"
	sha="${GITHUB_SHA:?}"
	head=$(gh api "repos/$repo/commits/$sha/pulls" --jq '[.[] | select(.merged_at != null)][0].head.sha // empty' 2>/dev/null || true)
	if [[ -z "$head" ]]; then
		echo "hit=false"
		exit 0
	fi
	week="$(date -u +%G-W%V)"
	ok=0
	while IFS= read -r done_at; do
		[[ -n "$done_at" ]] || continue
		[[ "$(date -u -d "$done_at" +%G-W%V 2>/dev/null || true)" == "$week" ]] && { ok=1; break; }
	done < <(gh api "repos/$repo/commits/$head/check-runs?check_name=$(jq -rn --arg c "$check" '$c|@uri')" \
		--jq '.check_runs[] | select(.conclusion == "success") | .completed_at // empty' 2>/dev/null || true)
	if [[ "$ok" == "0" ]]; then
		echo "hit=false"
		exit 0
	fi
	git fetch -q --depth=1 origin "$head" 2>/dev/null || { echo "hit=false"; exit 0; }
	if [[ "$(key_for "$head" "$ONLY" "$EXCLUDE")" == "$(key_for HEAD "$ONLY" "$EXCLUDE")" ]]; then
		echo "hit=true"
		echo "prior pass: '$check' on PR head $head with identical inputs" >&2
	else
		echo "hit=false"
	fi
	;;
*)
	echo "usage: $0 key|prior …" >&2
	exit 2
	;;
esac
