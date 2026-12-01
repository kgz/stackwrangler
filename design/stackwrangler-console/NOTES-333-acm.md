# Issue #333 — ACM console (hand-land)

## Why hand-land
`./bin/od-design-run.sh --issue 333 --new-conversation` started run
`0d0082c2-1750-4b38-8c58-55e33821b1ba` then failed:
`AGENT_EXECUTION_FAILED` — `bash: … GLIBC_2.36 not found` (cursor-agent in OD daemon).
Mocks landed by hand to grey-rose patterns (`kms-keys.html` / `secrets-detail.html`).

## Deliverables
| File | Covers |
|---|---|
| `screens/acm-certificates.html` | List · Domain / Type / Status / In use / Renewal · 3 sample rows |
| `screens/acm-certificates-empty.html` | Empty twin · Refresh + Import + Request |
| `screens/acm-certificate-detail.html` | Detail · ARN, domain, status, type, algorithms, renewal, created |

## Dead controls
- `title="To implement"`: Request, Import, Refresh, table settings, Tags tab, Actions, detail Delete
- `title="Select a row"`: list Delete
- Working: domain → detail href, empty → sample link, Services/search → ACM
