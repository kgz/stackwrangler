# stackwrangler-console · clone notes

## Brand
- Spec: `design/stackwrangler/DESIGN.md` + `tokens.css` → project `brand-spec.md`
- Paint: grey rose `#B48AA0` Create / mark / focus; links `#E6D0DA`; page `#141414`; chrome `#1C1C1C`
- Forbidden: AWS orange, sky-blue links, blue-charcoal chrome, Amazon smile, Ember, earlier teal/green

## Dead controls

Rule: not wired yet → keep visible, `disabled` + `aria-disabled="true"` + `title="To implement"`. Never ship → omit. Selection-only gates → `title="Select a row"`. No toast-only / enabled no-ops. Palette unchanged (grey rose).

### Disabled (`title="To implement"`)
- All primary **Create** buttons; Refresh; table settings; Import; object Download / Open / Delete / Copy URI·URL; bucket detail tabs beyond Objects
- Shared chrome: CloudShell, notifications prefs, Help Info/Support, Settings, account menu links + multi-session / switch role / sign out, copy account ID, search settings, services rail Favorites / All apps / All services, service-category buttons, page-info

### Disabled (`title="Select a row"`)
- List toolbars: Copy ARN, Empty, Delete when selection-gated

### Omitted (never ship in this mock set)
- Red “insufficient permissions” / Access denied banners (refs show them; mocks use empty/no-data instead)
- Marketplace **see all** / **View product**
- Account menu **Agent Toolkit for AWS**

### Wired (kept enabled)
- Real `href` navigation (GP ↔ Directory tabs, S3 nav, favorites EC2/ECS/IAM/Lambda/S3, search hits, docs Learn more)
- Storage Lens **View dashboard** on GP side widget → `storage-lens.html`
- Region switcher (updates label)
- Working global search; Services menu open/close
- Bucket-objects **Actions ▾** opens menu (menu items disabled)

Regenerator: `node scripts/generate-screens.mjs` (S3) · `node scripts/generate-service-screens.mjs` (#319).

## Issue #304 — S3 missing UI

### Mode
- Visual console clone for S3 chrome + missing nav screens
- Designs only — HTML under `screens/`; React `console/` untouched
- Empty panels (table / vector / access points / FSx / grants / Storage Lens / Batch): heading + disabled Refresh + disabled Create + empty copy, **no table** (matches local-stack stubs)

### Shared chrome check
| Check | Result |
|---|---|
| Topnav mark `awsbox` | Pass |
| Create rose `#B48AA0` | Pass — `--awsbox-accent` |
| Links `#E6D0DA` | Pass |
| Page / chrome `#141414` / `#1C1C1C` | Pass |
| Services menu / search / region / account | Pass (menus open; unwired items disabled) |
| Favorites service icons | Pass (EC2 / ECS / IAM / Lambda / S3 linked — #319) |

### Deliverables
| File | Covers |
|---|---|
| Shared `assets/console.js` + CSS | Services, search, CloudShell/notify/help/settings, account, region, favorites icons, page info |
| `directory-buckets.html` | Tabs + All AWS Regions badge, latency copy, Copy ARN/Empty/Delete/Import, find, pager, columns |
| `general-purpose-buckets.html` | Copy ARN + Import, pager, Directory tab link, side widgets |
| `bucket-objects.html` | Permissions/Metrics/Management/Access Points tabs, Copy URL, Actions, Learn more, pager |
| `file-systems.html` / `iam-access-analyzer.html` / `account-organization-settings.html` / `marketplace-for-s3.html` | Nav placeholders |
| Empty panels listed above | Heading + Refresh + Create + no table |

### Refs
- `refs/aws-s3-*.png`, `refs/aws-console-*.png` — dark console captures
- Permission-error banners omitted on purpose

### Gaps
1. Empty-panel screens intentionally simpler than full AWS table chrome (ticket acceptance).
2. Non-S3 service screens: see Issue #319 below.
3. Create / many Actions disabled with `title="To implement"`.

## Issue #319 — built services (non-S3)

### Mode
- Grey-rose dark console mocks for shipped awsbox services (not S3 — that stays #304)
- Layout mirrors AWS console list/detail chrome via shared `assets/` + generator
- Designs only — React `console/` untouched

### Deliverables
| File | Covers |
|---|---|
| Shared chrome updates | Favorites + Services “Recently visited” + search index for IAM/Lambda/Logs/APIGW/CFN/Transfer/RDS/ECS/EC2 |
| `iam-users.html` (+ `-empty`) | Users list / empty panel |
| `lambda-functions.html` (+ `-empty`) | Functions list / empty |
| `logs-log-groups.html` (+ `-empty`) | Log groups list / empty |
| `apigateway-http-apis.html` (+ `-empty`) | HTTP APIs tab / empty |
| `cloudformation-stacks.html` + `cloudformation-stack-detail.html` | Stacks list + detail tabs (info/events/resources/outputs/parameters/template) |
| `transfer-servers.html` + `transfer-server-detail.html` | Servers list + users + data plane |
| `rds-databases.html` + `rds-instance-detail.html` | Databases list + connectivity/config |
| `ecs-clusters.html` + `ecs-cluster-detail.html` | Clusters list + services/tasks |
| `ecs-create-cluster.html` + `ecs-task-detail.html` | Create cluster + task depth (#146) |
| `ec2-instances.html` + `ec2-instance-detail.html` | Instances list + detail (#146) |
| `ec2-vpcs.html` + `ec2-vpc-detail.html` | VPCs list + detail tabs (details/CIDRs/subnets/tags) |
| `ec2-load-balancers.html` | Load balancers list |

### Gaps
1. Create / Actions / Refresh disabled with `title="To implement"` (design-only).
2. React follow-ups: #347 (S3), #349 (services), full Create/detail #350+.

## Issue #174 — DynamoDB Tables list

### Mode
- Web-clone of the AWS DynamoDB **Tables** list into grey-rose console chrome
- Designs only — LocalEmu-shaped sample rows; no real AWS resources / API writes
- Structure follows `kinesis-streams.html` / `kms-keys.html`: h1 + description + card toolbar + find/pager + table

### Deliverables
| File | Covers |
|---|---|
| `dynamodb-tables.html` | Name / Status / Partition key / Sort key / Indexes / Capacity mode · 3 rows (`orders`, `awsbox-ddb-demo`, `sessions`) |
| `dynamodb-tables-empty.html` | Empty twin · Refresh + Create table + empty panel · link to sample rows |

### Dead controls
- `title="To implement"`: Create table, Refresh, table settings, column filters, table name dead links
- `title="Select a row"`: Delete
- Working: find field (`data-find-table`), pager chrome, Services/search/favorites → `dynamodb-tables.html`

## Issue #176 — Secrets Manager list

### Mode
- Web-clone of the AWS Secrets Manager **Secrets** list into grey-rose console chrome
- Designs only — LocalEmu-shaped sample rows; no real AWS resources touched
- Structure follows existing thin lists (`iam-users.html` / `sfn-state-machines.html`): h1 + description + card toolbar + find/pager + table

### Deliverables
| File | Covers |
|---|---|
| `secrets-list.html` | Name / Description / Last retrieved / Created on · 3 rows (`app/oauth/client`, `rds!db-master`, `transfer/tenant/creds`) |
| `secrets-list-empty.html` | Empty twin · Refresh + Store a new secret + empty panel |

### Dead controls (`title="To implement"`)
- Rotate, Refresh, header filters, table settings (Store + name links wired in #535; Delete selection-gated in #606)
- Working: find field filters rows through shared `data-find-table` wiring; pager and nav links unchanged

## Issue #606 — Secrets Manager delete + rotate

### Mode
- Affordance update on existing Secrets list/detail mocks (grey rose unchanged)
- Delete: selection-gated on list (`title="Select a row"`); enabled on detail → force-delete confirm overlay
- Rotate: stays `disabled` + `title="To implement"` — LocalEmu/moto `RotateSecret` needs a rotation Lambda; without one it leaves empty `AWSPENDING`

### Deliverables
| File | Covers |
|---|---|
| `secrets-list.html` | Delete `title="Select a row"`; Rotate still To implement |
| `secrets-detail.html` | Delete links to confirm overlay mock |
| `secrets-delete-confirm.html` | Force-delete confirm (`ForceDeleteWithoutRecovery` copy) |

### Dead controls
- Rotate, Actions ▾, Rotation / Resource permission tabs — `title="To implement"`
- List Delete when no row selected — `title="Select a row"`

## Issue #178 — Kinesis Data streams list

### Mode
- Web-clone of the AWS Kinesis **Data streams** list into grey-rose console chrome
- Designs only — LocalEmu-shaped sample rows; no real AWS resources / API writes
- Structure follows `kms-keys.html` / `secrets-list.html` / `sfn-state-machines.html`: h1 + description + card toolbar + find/pager + table

### Deliverables
| File | Covers |
|---|---|
| `kinesis-streams.html` | Name / Status / Capacity mode / Monitoring / Created · 3 rows (`app-events`, `awsbox-kinesis-demo`, `orders-ingest`) |
| `kinesis-streams-empty.html` | Empty twin · Refresh + Create data stream + empty panel · link to sample rows |

### Dead controls
- `title="To implement"`: Create data stream, Refresh, table settings, column filters, stream name dead links
- `title="Select a row"`: Delete
- Working: find field (`data-find-table`), pager chrome, Services/search → `kinesis-streams.html`

## Issue #167 — SQS Queues list

### Mode
- Web-clone of the AWS SQS **Queues** list into grey-rose console chrome
- Designs only for OD pass — LocalEmu-shaped sample rows; no real AWS resources / API writes
- Structure follows `kinesis-streams.html` / `secrets-list.html` / `sns-topics.html`: h1 + description + card toolbar + find/pager + table

### Deliverables
| File | Covers |
|---|---|
| `sqs-queues.html` | Name / Type / Created / Messages available / Messages in flight · 3 rows (`awsbox-sqs-demo`, `notifications.fifo`, `orders-ingress`) |
| `sqs-queues-empty.html` | Empty twin · Refresh + Create queue + empty panel · link to sample rows |

### Dead controls
- `title="To implement"`: Create queue, Refresh, table settings, column filters, queue name dead links
- `title="Select a row"`: Delete
- Working: find field (`data-find-table`), pager chrome, Services/search → `sqs-queues.html`

## Issue #189 — API Gateway REST APIs

### Mode
- Web-clone of AWS API Gateway **REST APIs** (v1) list + detail into grey-rose console chrome
- Designs only — LocalEmu-shaped sample rows; no real AWS resources touched
- Structure mirrors `apigateway-http-apis.html` for the list; detail uses Lambda-style tab panels

### Deliverables
| File | Covers |
|---|---|
| `apigateway-rest-apis.html` | HTTP\|REST tabs · Name / API ID / Description / Created / Protocol / Endpoint · 2 rows (`demo-rest`, `orders-api`) · name → detail |
| `apigateway-rest-apis-empty.html` | Empty twin · Refresh + Create + empty panel · link to sample rows |
| `apigateway-rest-api-detail.html` | Overview · Invoke URL · Resources/methods · Authorizers · Stages (`demo-rest`) |
| HTTP list screens | Matching REST tab links (populated ↔ empty twins) |
| Shared chrome | Sidebar REST APIs · search Feature `REST APIs` / `demo-rest` |

### Dead controls
- List: `title="To implement"` Refresh, Create, table settings, column filters; `title="Select a row"` Delete
- Detail: Refresh, Deploy API, Actions, Create resource/method/authorizer/stage
- Working: HTTP ↔ REST tabs; name cells → detail; detail tab panels; find field; Services/search → REST list

## Issue #612 — REST authorizer create + Actions

### Mode
- Web-clone AWS API Gateway REST **Create authorizer** + detail **Actions ▾** into grey-rose chrome
- TOKEN + REQUEST Lambda authorizers (LocalEmu); Cognito / keys / usage plans stay out of scope (#310)
- Stages **Create** remains dead (Deploy API creates stages)

### Deliverables
| File | Covers |
|---|---|
| `apigateway-rest-api-detail.html` | Actions menu: Delete API enabled; Export/Import OpenAPI disabled · Create authorizer link |
| `apigateway-rest-api-create-authorizer.html` | Name · Lambda · TOKEN/REQUEST · identity/token fields · TTL |

### Dead controls
- Actions: Export OpenAPI, Import OpenAPI (`title="To implement"`)
- Stages Create; Cognito authorizer type
- Working: Actions ▾ open/close; Delete API item; Create authorizer → form screen

## Run

```bash
node scripts/generate-screens.mjs          # S3 (#304)
node scripts/generate-service-screens.mjs  # built services (#319) + index
```

Open `index.html` in Open Design preview or a static file server from this directory.

## License / trademark
AWS name, logo, and console UI are Amazon trademarks. Local design reference only — do not publish as an AWS product.

## Issue #217 — ECR private repositories

### Mode
- Web-clone of the AWS ECR **Private repositories** console into stackwrangler grey-rose chrome
- Designs only — LocalEmu-shaped sample rows; no real AWS resources / API writes
- Structure mirrors `kms-keys.html` / `dynamodb-tables.html` / `sns-topics.html`: h1 + description + card toolbar + find/pager + table; detail follows SNS topic detail
- Palette unchanged: brand-spec.md `#B48AA0` / `#E6D0DA` / `#141414` / `#1C1C1C`; no AWS orange, sky-blue links, or smile

### Deliverables
| File | Covers |
|---|---|
| `screens/ecr-repositories.html` | Repository name / URI / Image tag mutability / Scan on push / Created at · 3 rows (`awsbox-api`, `orders-worker`, `local-dev`) · name → detail |
| `screens/ecr-repositories-empty.html` | Empty twin · Refresh + Create repository + empty panel · link to sample rows |
| `screens/ecr-repository-detail.html` | Details (name, URI, ARN, created, registry, mutability, scan, encryption) + Images tab + breadcrumb back to list |
| Shared `assets/console.js` + CSS | `ecr` service definition / sidebar (Private repositories + detail); search index (ECR, Elastic Container Registry, Private repositories, `awsbox-api`); Services panel tile |
| `index.html` | ECR launcher section (#217) |

### Dead controls (superseded by #822)
- `title="To implement"` at #217: Create repository, Refresh, table settings, column filters, Delete/Delete repository on detail, View push commands, disabled detail tabs (Permissions / Lifecycle policy / Scan settings)
- `title="Select a row"`: Delete on populated list when no row selected
- Working: find field (`data-find-table`), images/detail tab panels, breadcrumb + back link, name cells → detail, Services/search/favorites → ECR list
- #822 wired Create repository, Delete, and View push commands; only Permissions / Lifecycle policy / Scan settings plus Refresh and table chrome stay disabled.

### Gaps
1. Create repository form, force-delete confirmation, and push-commands flow were intentionally disabled in #217 — delivered in #822.
2. Permissions / Lifecycle / Scan-settings detail tabs stubbed (disabled), matching the design-only scope.
3. No real AWS writes; all ARNs/URIs are LocalEmu-shaped placeholders.

## Issue #822 — ECR create / delete / push commands

### Mode
- Completes the #217 ECR private-repository depth in the same grey-rose console chrome
- Web-clone of AWS ECR **Create repository**, **Delete repository** (force images), and **View push commands**
- Structure follows `sqs-create-queue.html` (form + Cancel/Create) and `sns-delete-topic.html` (detail behind modal)
- Designs only — LocalEmu-shaped rows; no AWS writes

### Deliverables
| File | Covers |
|---|---|
| `screens/ecr-create-repository.html` | Repository name + live URI preview · Mutable / Immutable · Scan on push · AES-256 / AWS KMS + key · disabled Tags / pull-through cache |
| `screens/ecr-delete-repository.html` | `awsbox-api` details + 2 images · delete modal · Force delete checkbox gates **Delete repository** |
| `screens/ecr-push-commands.html` | Four push steps (login, build, tag, push) in a modal · working Copy buttons |
| `screens/ecr-repositories.html` / `-empty` / `ecr-repository-detail.html` | Create / Delete / View push commands now navigate |
| `index.html` | ECR launcher links for #822 |

### Dead controls
- `title="To implement"`: Tags, pull-through cache, Refresh, table settings, column filters on the ECR list; Permissions / Lifecycle policy / Scan settings tabs stay disabled
- Working: form name → URI preview, AES/KMS key reveal, force-delete gate, command copy, tab panels, find, breadcrumbs

### Gaps
1. KMS key list is sample data; no real KMS lookup.
2. Push commands are static strings for `ap-southeast-2` / `awsbox-api`; copy is client-side only.
3. Create navigates straight to the sample detail; no persistence or API validation.

## Issue #172 — SNS Topics list

### Mode
- Web-clone of the AWS SNS **Topics** list into grey-rose console chrome
- Designs only for OD pass — LocalEmu-shaped sample rows; no real AWS resources / API writes
- Structure follows `kinesis-streams.html` / `secrets-list.html`: h1 + description + card toolbar + find/pager + table

### Deliverables
| File | Covers |
|---|---|
| `sns-topics.html` | Name / Type / ARN · 3 rows (`orders-events`, `awsbox-sns-demo.fifo`, `app-alerts`) |
| `sns-topics-empty.html` | Empty twin · Refresh + Create topic + empty panel · link to sample rows |

### Dead controls
- `title="To implement"`: Create topic, Refresh, table settings, column filters, topic name dead links
- `title="Select a row"`: Delete
- Working: find field (`data-find-table`), pager chrome, Services/search → `sns-topics.html`

## Issue #146 — ECS/EC2 console depth

### Mode
- Web-clone depth for ECS create/cluster/task and EC2 instance detail into grey-rose chrome
- LocalEmu-shaped sample rows; no real AWS resources / API writes in design
- Create cluster is a thin name form (capacity providers / EC2 infra stay stubbed)
- Task Logs: clear stub — CloudWatch stream not wired in LocalEmu console

### Deliverables
| File | Covers |
|---|---|
| `ecs-create-cluster.html` | Cluster name + Fargate selected; EC2 infra disabled |
| `ecs-cluster-detail.html` | Overview (+ pending/registered) · richer services/tasks · task link |
| `ecs-task-detail.html` | Config · containers table · Logs stub |
| `ec2-instance-detail.html` | Summary + networking (VPC/subnet/SG/IAM) |
| `ecs-clusters.html` / `ec2-instances.html` | Create Cluster → create page; instance ID → detail |

### Dead controls
- `title="To implement"`: Launch instance, EC2 infra radio, task Stop / View in CloudWatch Logs, cluster Actions, instance state/Actions
- Working links: Create Cluster, cluster/task/instance detail navigation

## Issue #545 — ECS Run task / Create service / CloudWatch logs depth

### Mode
- Web-clone of AWS ECS **Run task**, **Create service**, and task **Logs** into stackwrangler grey-rose chrome
- LocalEmu-shaped subset only; no real AWS creates / API writes in these designs
- Thin forms: task definition required; Fargate selected; EC2 infrastructure disabled
- Enabled actions navigate to existing sample screens — no toast-only or dead enabled controls
- Task Logs: when task definition sets `awslogs`, show group/stream and enable View in CloudWatch Logs; otherwise keep the honest stub

### Deliverables
| File | Covers |
|---|---|
| `screens/ecs-run-task.html` | Task definition field (`required`) · Fargate radio · Cancel → cluster detail · Run → task detail |
| `screens/ecs-create-service.html` | Service name · task definition · desired count · Fargate · Cancel → cluster detail · Create → cluster detail |
| `screens/ecs-cluster-detail.html` | Enabled Run task + Create service links; Actions remains disabled |
| `screens/ecs-task-detail.html` | awslogs group/stream + View in CloudWatch Logs enabled; Stop enabled → cluster detail |
| `index.html` | Issue #545 launcher links for the two new screens |
| `assets/console.js` | Search index + ECS sidebar entries for Run task / Create service |

### Verification
- `data-od-id` on key fields/actions; `disabled` + `title="To implement"` only for unimplemented controls
- No AWS create/run/stop API calls — enabled actions navigate to existing mock screens only

### Dead controls (`title="To implement"`)
- Run task / Create service: Refresh, EC2 infrastructure radio
- Cluster detail: Refresh, Actions (unused)
- Task detail: Refresh (Stop is enabled — StopTask exists)
- Never-ship controls omitted: LB, capacity provider, advanced settings, tags

## Issue #177 — KMS Customer managed keys list

### Mode
- Web-clone of the AWS KMS **Customer managed keys** list into grey-rose console chrome
- Designs only — LocalEmu-shaped sample rows; no real AWS resources / API writes
- Structure follows `secrets-list.html`: h1 + description + card toolbar + find/pager + table

### Deliverables
| File | Covers |
|---|---|
| `kms-keys.html` | Alias / Key ID / Status / Key spec / Key usage / Creation date · 3 rows (`alias/app-data`, `alias/local-dev`, `alias/secrets-envelope`) |
| `kms-keys-empty.html` | Empty twin · Refresh + Create key + empty panel · link to sample rows |

### Dead controls (updated by #540)
- `title="To implement"`: Refresh, table settings (column filters removed in #540 list mock)
- `title="Select a row"`: Schedule key deletion when none selected
- Working: Create key → `kms-create-key.html`, alias → `kms-key-detail.html`, find field, pager

## Issue #145 — RDS Create database

### Mode
- Web-clone of AWS RDS **Create database** (Standard create) into grey-rose console chrome
- OD daemon runs failed here (`cursor-agent` GLIBC; `opencode` EACCES on `~/.config/opencode`); mock landed by hand against `lambda-create-function.html` + existing RDS list chrome
- LocalEmu-shaped subset only — no real AWS resources

### Deliverables
| File | Covers |
|---|---|
| `rds-create-database.html` | Standard create · Postgres/MySQL engines · settings/credentials · dead VPC/SG/Multi-AZ |
| `rds-databases.html` | Create database → enabled link to create screen |

### Dead controls (`title="To implement"`)
- Easy create, Aurora engine, VPC / subnet / SG / Multi-AZ selects
- Working in mock: engine toggle (Postgres/MySQL), Cancel, Create → detail sample

## Issue #93 — CloudFormation Create stack wizard

### Mode
- Web-clone of AWS CFN **Create stack** (template ready → upload/paste → stack name) into grey-rose console chrome
- Designs under `screens/`; React wires CreateStack + describe poll in `console/`
- OD agent runs failed (daemon GLIBC/opencode EACCES during batch); mocks landed to match `lambda-create-function.html` + CFN list chrome

### Deliverables
| File | Covers |
|---|---|
| `cloudformation-create-stack.html` | Prerequisite choices · template source (upload / paste / S3 stub) · stack name · parameters empty · Create |
| `cloudformation-stacks.html` | Create stack ▾ → create wizard (enabled link) |

### Dead controls
- `title="To implement"`: Use a sample template, Create template in Designer, Amazon S3 URL
- Working: Template is ready, Upload file, Paste body, Stack name, Cancel → stacks list, Create stack → detail mock

## Issue #94 — CloudFormation Update + change sets

### Mode
- Web-clone of AWS CFN **Update stack** / **Change sets** into grey-rose console chrome
- OD `./bin/od-design-run.sh --issue 94` started (project `stackwrangler-console-94`); container agents failed (cursor-agent GLIBC_2.36; opencode EACCES on `~/.config/opencode`). Mocks landed to match existing CFN screens + AWS tab layout.
- Designs under `screens/`; React follows in `console/`

### Deliverables
| File | Covers |
|---|---|
| `cloudformation-stack-detail.html` | Change sets tab + Update ▾ → update / create change set |
| `cloudformation-stacks.html` | Update ▾ menu links |
| `cloudformation-update-stack.html` | Template replace (paste / upload) |
| `cloudformation-create-change-set.html` | Name + description + template body |
| `cloudformation-change-set-detail.html` | Overview + changes table · Execute / Delete |
| `cloudformation-change-sets-empty.html` | Empty twin |

### Dead controls
- `title="To implement"`: Refresh, S3 template URL, Stack actions
- `title="Select a row"`: Execute / Delete on change-set list when none selected
- Working (mock hrefs): Update stack, Create change set, change set name → detail; Create stack ▾ → #93 wizard

## Issue #95 — StackSets + nested stacks chrome

### Mode
- Web-clone of AWS CloudFormation **StackSets** list + nested stack navigation into grey-rose console chrome
- Designs only for OD; React console wires ListStackSets (often empty) + ParentId/RootId / nested resource links
- Structure follows `kms-keys.html` / `cloudformation-stacks.html`

### Deliverables
| File | Covers |
|---|---|
| `cloudformation-stacksets.html` | Name / Description / Status / Permission model · 3 sample rows |
| `cloudformation-stacksets-empty.html` | Empty twin · honesty copy for LocalEmu ListStackSets |
| `cloudformation-stack-parent-detail.html` | Root stack · Resources `AWS::CloudFormation::Stack` links to nested |
| `cloudformation-stack-detail.html` | Nested child · Parent / Root overview links |

### Dead controls
- `title="To implement"`: Create StackSet, Refresh, table settings, StackSet name links
- `title="Select a row"`: Delete StackSet
- Working: find field, pager chrome, nav → StackSets, nested/parent hrefs between detail mocks

## Issue #173 — EventBridge rules + event buses lists

### Mode
- Web-clone of the AWS EventBridge **Rules** and **Event buses** lists into grey-rose console chrome
- Designs only — LocalEmu-shaped sample rows; no real AWS resources / API writes
- Structure follows `kinesis-streams.html` / `secrets-list.html`: h1 + description + card toolbar + find/pager + table

### Deliverables
| File | Covers |
|---|---|
| `eventbridge-rules.html` | Name / Status / Event bus / Type / Updated · 3 rows (`awsbox-events-demo`, `cleanup-schedule`, `orders-route`) |
| `eventbridge-rules-empty.html` | Empty twin · Refresh + Create rule + empty panel · link to sample rows |
| `eventbridge-buses.html` | Name / Type / Description · `default` + `app-domain` + `orders` |
| `eventbridge-buses-empty.html` | Empty twin · Refresh + Create event bus + empty panel · link to sample rows |

### Dead controls
- `title="To implement"`: Create rule / Create event bus, Refresh, table settings, column filters, name dead links
- `title="Select a row"`: Delete
- Working: find field (`data-find-table`), pager chrome, Services/search → `eventbridge-rules.html` / `eventbridge-buses.html`


## Issue #552 — EventBridge create + rule detail

### Mode
- Hand mocks (OD agents unavailable: cursor-agent conversation messages 404; opencode ENOENT)
- Screens: `eventbridge-create-rule.html`, `eventbridge-create-event-bus.html`, `eventbridge-rule-detail.html`
- List mocks: Create rule / Create event bus enabled; rule names link to detail; Delete stays selection-gated / stub

### Wired in React
- Create rule (pattern + schedule) → LocalEmu `PutRule`
- Create event bus → LocalEmu `CreateEventBus`
- Rule detail: pattern/schedule + targets via `DescribeRule` / `ListTargetsByRule`

## Issue #549 — DynamoDB create/detail

### Mode
- Web-clone of the AWS DynamoDB **Create table** form and **table detail** overview into grey-rose console chrome
- Designs only — LocalEmu-shaped sample table (`orders`); no real AWS resources or API writes
- Palette unchanged: `brand-spec.md` grey rose `#B48AA0` / link `#E6D0DA` / page `#141414` / chrome `#1C1C1C`; no AWS orange, sky blue, or smile
## Issue #540 — KMS create + key detail

- Web-clone of AWS KMS **Create key** wizard + **key detail** into grey-rose console chrome
- `./bin/od-design-run.sh --issue 540` started (conversation `#540 KMS create/detail`); mocks landed in worktree to match `kms-keys.html` / SQS create / secrets detail (OD agents historically slow/fail on GLIBC)
- Designs under `screens/`; React wires CreateKey / CreateAlias / PutKeyPolicy / EnableKeyRotation / DescribeKey / GetKeyPolicy / GetKeyRotationStatus / ListAliases / ScheduleKeyDeletion
## Issue #670 — EventBridge Scheduler schedules + schedule groups

- Web-clone of AWS EventBridge **Schedules** / **Schedule groups** into grey-rose console chrome
- `./bin/od-design-run.sh --issue 670` attempted; cursor-agent failed (`GLIBC_2.36`); OD project `baseDir` still points at empty `design/awsbox-console`. Mocks landed to match `eventbridge-buses.html` / KMS list patterns.
- Designs under `screens/`; React lists via LocalEmu `ListSchedules` / `ListScheduleGroups`

## Issue #733 — RDS parameter groups console

### Mode
- Open Design `web-clone` attempted (`./bin/od-design-run.sh --issue 733` on worktree project `stackwrangler-console-733-wt`). cursor-agent failed (`GLIBC_2.36`); opencode run lost on daemon recreate. Hand mocks match existing RDS grey-rose screens (`rds-databases.html` / create form patterns).

### Deliverables
| File | Covers |
|---|---|
| `screens/dynamodb-create-table.html` | Table name (required) · partition key name + S/N/B type · optional sort key name + S/N/B type · Default/Customize settings · On-demand/Provisioned (RCU/WCU) · Create → detail, Cancel → tables |
| `screens/dynamodb-table-detail.html` | `orders` · Active status · Overview KV (partition key, sort key, ARN, capacity mode, Item count —, Size —, Created) · Overview tab active · Delete → confirm overlay → tables · Refresh live in React |
| `screens/dynamodb-tables.html` | Create table enabled primary link → create; table names link → detail; column filter affordances removed (React PlainHeader); selection-gated Delete |
| `NOTES.md` | This section |

### Wired
- Create form: native `required` validation on name + partition key (sort key required only when enabled); Customize reveals table class; Provisioned reveals RCU/WCU; Create submits to the detail mock
- Detail: overview tab panel, Delete confirm overlay (Cancel returns to detail, Delete table returns to list), back link to Tables
- List: `data-find-table` filtering, pager chrome, Services/search/nav chrome

### Remaining controls marked `title="To implement"` (disabled)
- Create table: Secondary indexes, Encryption, Tags (and Streams if present)
- Table detail: Items tab, Indexes tab, Additional info tab
- Tables list: table settings gear; Delete while no row is selected (`title="Select a row"`)
- Column filters: removed from list (not left as dead To implement)
- Never-ship controls omitted: no auto-scaling editor, no IAM access policy, no backup/restore or point-in-time recovery picker
| `kms-create-key.html` | Wizard steps Configure → Labels → Policy → Review · rotation checkbox · Finish |
| `kms-key-detail.html` | Overview / Key policy / Key rotation / Aliases |
| `kms-keys.html` / `kms-keys-empty.html` | Create key link · alias → detail · column filter stubs removed · Schedule selection-gated |

### Dead controls
- `title="To implement"`: Asymmetric / HMAC key types, Disable, Edit policy/rotation, Create alias, table settings, detail Schedule key deletion
- `title="Select a row"`: Schedule key deletion on list when none selected
- Working (mock hrefs / wizard): Create key, alias links, Finish → detail, Cancel → list


## Issue #631 — EventBridge event bus detail

- Hand mocks (OD agents unavailable: cursor-agent `GLIBC_2.36` fail; opencode SIGTERM on daemon restart; OD workspace is parent `awsbox-console` — mocks land in worktree `stackwrangler-console`)
- Screens: `eventbridge-bus-detail.html`; bus names on `eventbridge-buses.html` link to detail
- Delete / Permissions / Archives / Schema discovery / Tags stay `disabled` + `title="To implement"`

### Wired in React
- Bus name → detail via LocalEmu `DescribeEventBus`
- Rules tab via `ListRules` for that bus; Create rule link; Delete stub
| `eventbridge-scheduler-schedules.html` | Name / Group / State / Target / Creation · 3 sample rows |
| `eventbridge-scheduler-schedules-empty.html` | Empty twin · Create schedule disabled |
| `eventbridge-scheduler-schedule-groups.html` | Name / State / Arn / Creation · `default` + custom groups |
| `eventbridge-scheduler-schedule-groups-empty.html` | Empty twin · Create schedule group disabled |

- `title="To implement"`: Create schedule / Create schedule group, Refresh (mock), table settings, column filters
- `title="Select a row"`: Delete
- Working: find field, pager chrome, EventBridge nav → Schedules / Schedule groups

## Issue #634 — Step Functions execution detail

### Mode
- Hand mocks (`./bin/od-design-run.sh --issue 634` → conversation messages 404 on default OD project; same as #552/#631)
- Screens: `sfn-execution-detail.html`; execution names on `sfn-state-machine-detail.html` link to detail
- Stop / Actions / Definition / Graph stay `disabled` + `title="To implement"`

### Wired in React
- Execution name → detail via LocalEmu `DescribeExecution` (input / output / status)
- Events tab via `GetExecutionHistory` when LocalEmu returns events (empty-ok)
- Route: `/stepfunctions/state-machines/:name/executions/:executionName`

## Issue #564 — CFN drift detection + stack notifications

- OD web-clone (`./bin/od-design-run.sh --issue 564`, worktree project `stackwrangler-console-564-wt`) extended existing CFN mocks
- Detect drift / View drift results / Add ARNs / create SNS ARN stay `disabled` + `title="To implement"` (LocalEmu lacks DetectStackDrift; NotificationARNs empty)

| Screen | Notes |
|--------|--------|
| `cloudformation-stack-detail.html` | Stack actions ▾ · Drift status / Last drift check · Notification options table + Add ARNs |
| `cloudformation-create-stack.html` | Configure stack options → Notification options (SNS ARN stub) |

Honesty: [docs/cfn-drift-notifications.md](../../docs/cfn-drift-notifications.md)

| `rds-parameter-groups.html` | List Name / Description / Family / Type · sample DB + cluster + default rows |
| `rds-parameter-group-detail.html` | Summary + parameters table (Source=user) · Edit link |
| `rds-parameter-group-edit.html` | Editable values + apply method · Save / Cancel |
| `rds-parameter-group-create.html` | Type / Name / Description / Family |
| `assets/console.js` + `index.html` | RDS Parameter groups nav + launcher links |

### Dead controls
- `title="To implement"`: Refresh, Copy, Actions, table settings, column filters
- `title="Select a row"`: Delete (list)
- Working: Create / Edit / Save / Cancel hrefs between mocks, find + pager chrome
