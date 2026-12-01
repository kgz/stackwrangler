# Network Firewall console screens — Issue #438

## Mode
Open Design `cursor-agent` failed (`GLIBC_2.36`). Retry with `opencode` produced the `screens/network-firewall-*.html` mocks + `assets/console.js` / `NOTES.md` / `index.html` updates before the run was canceled to freeze the landing. Grey-rose chrome; static sample data only.

## Dead controls
Create / Actions / Refresh / pager / select-all → `disabled` + `title="To implement"`. List→detail and cross-links wired for `lab-edge-*`.

## React
Shipped under `console/` at `/network-firewall/{firewalls,policies,rule-groups}` (+ detail). Create remains stubbed.
