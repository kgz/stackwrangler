# WAFv2 console screens — clone notes (Issue #324)

## Mode
Hand-landed grey-rose mocks — Open Design daemon was not reachable at `http://127.0.0.1:7456` during this ticket (`./bin/od-design-run.sh --issue 324` → connection refused). Layout mirrors existing `screens/ecr-*.html` / shared `assets/` chrome (not invented palette).

## Brand
- Spec: `design/stackwrangler/DESIGN.md` + `tokens.css` → project `brand-spec.md`
- Paint: grey rose `#B48AA0`; links `#E6D0DA`; page `#141414`; chrome `#1C1C1C`
- Forbidden: AWS orange, sky-blue links, Amazon smile, Ember

## Dead controls
Visible, `disabled` + `aria-disabled="true"` + `title="To implement"`: Refresh, Create web ACL, Delete, Associate / Disassociate, Actions, Tags / Logging tabs, pager, table settings. Selection-gated Delete uses `title="Select a row"` until a row is chosen. No toast-only / enabled no-ops.

## Files
- `screens/wafv2-web-acls.html` (+ `.artifact.json`) — REGIONAL Web ACLs list sample
- `screens/wafv2-web-acls-empty.html` (+ `.artifact.json`) — empty panel
- `screens/wafv2-web-acl-detail.html` (+ `.artifact.json`) — overview + rules + associated resources

## Known gaps
- OD web-clone against live AWS WAF console not run (daemon down).
- CloudFront-scoped Web ACL list not mocked as a separate screen (Regional only; matches LocalEmu smoke).
- Create / associate / delete remain stubs in React until a follow-up.
