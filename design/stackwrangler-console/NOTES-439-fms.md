# Firewall Manager console screens — clone notes (Issue #439)

## Mode
Hand-landed grey-rose mocks under `design/stackwrangler-console/`. Default `./bin/od-design-run.sh` targets OD project `stackwrangler-console` whose `baseDir` is still `/home/mat/projects/awsl/design/awsbox-console` (parent checkout). This worktree is `/home/mat/projects/awsl-wt-439` and is not mounted in the OD daemon — writing via OD would touch the parent tree, which this ticket forbids. Layout mirrors existing `screens/kms-*.html` / `screens/ecr-*.html` + shared `assets/` chrome (not an invented palette).

## Brand
- Spec: `design/stackwrangler/DESIGN.md` + `tokens.css` → project `brand-spec.md`
- Paint: grey rose `#B48AA0`; links `#E6D0DA`; page `#141414`; chrome `#1C1C1C`
- Forbidden: AWS orange, sky-blue links, Amazon smile, Ember

## Dead controls
Visible, `disabled` + `aria-disabled="true"` + `title="To implement"`: Refresh, Create policy, Delete, Edit, Actions, Accounts / Tags tabs, pager, table settings. Selection-gated Delete uses `title="Select a row"` until a row is chosen. No toast-only / enabled no-ops.

## Files
- `screens/fms-policies.html` (+ `.artifact.json`) — security policies list sample
- `screens/fms-policies-empty.html` (+ `.artifact.json`) — empty panel
- `screens/fms-policy-detail.html` (+ `.artifact.json`) — overview + policy settings

## Known gaps
- OD `web-clone` against live AWS Firewall Manager console not run (would write parent checkout).
- Create / delete / edit remain stubs in React until a follow-up.
- Org enforcement / account fan-out is not real → [#442](https://github.com/kgz/stackwrangler/issues/442).
