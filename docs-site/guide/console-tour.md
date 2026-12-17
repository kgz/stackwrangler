# Console tour

Screenshots from the **local** StackWrangler console (real data after `./bin/stackwrangler up`). Not the AWS Management Console.

Assets live in shared [`docs/assets/console/`](https://github.com/kgz/stackwrangler/tree/main/docs/assets/console) (also used by the public README work).

## Home — S3 buckets

General purpose buckets UI talks to **LocalEmu S3** (same org-path brain as `aws --profile local`).

![S3 buckets](/assets/console/home-s3-buckets.png)

## Architecture map

A live map of the account that flags networking mistakes automatically (fake-public subnets, NAT blackholes, SG mismatches, LB loopbacks) and traces a path hop by hop. Full page: [Architecture map](/guide/architecture-map).

![Architecture map](/assets/console/architecture-map.png)

## Lambda

Functions list against LocalEmu (`:4566`). Create and detail (Monaco) are wired for the happy path.

![Lambda functions](/assets/console/lambda-functions.png)

## CloudFormation

Stacks list/detail plus Create stack (upload or paste template, then poll status) for the local CFN path used by CDK / SAM / examples. Update stack (template replace) and change sets (list / detail / execute / delete) are wired.

![CloudFormation stacks](/assets/console/cloudformation-stacks.png)

## ECS

Clusters / services / tasks — **Partial** depth; good enough to see what is running locally.

![ECS clusters](/assets/console/ecs-clusters.png)

## EC2

Instances list — **Partial** console depth.

![EC2 instances](/assets/console/ec2-instances.png)

## SQS

Create queue and queue detail against LocalEmu (`:4566`). List / create / send-receive / purge / delete are wired (#548 / #627).

![SQS create queue](/assets/console/sqs-create-queue.png)

![SQS queue detail](/assets/console/sqs-queue-detail.png)

## Step Functions

State machines list and detail **Start execution** modal (seed `docs-demo-sfn`).

![Step Functions Start execution](/assets/console/sfn-start-execution.png)

## Honest empty chrome

Specialty bucket types are **console chrome** only — empty states, not a fake data plane.

![Specialty buckets empty state](/assets/console/empty-specialty-buckets.png)

## Architecture map

Experimental live topology at `/architecture` — [#389](https://github.com/kgz/stackwrangler/issues/389) (not on `main` yet). Product shot `architecture-map.png` is **deferred** (seed `./bin/architecture-map-seed.sh` on the #389 branch). Catalog: [architecture-map](./interactions/architecture-map). Do not substitute AWS recon PNGs from `design/.../refs/`.

## Try it

```bash
./bin/stackwrangler up
./bin/stackwrangler console
```

Then open http://127.0.0.1:3000 and walk S3 → Lambda → ECS / EC2 → an empty specialty page.
