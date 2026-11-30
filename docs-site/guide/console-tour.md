# Console tour

Screenshots from the **local** stackwrangler console (real data after `./bin/stackwrangler up`). Not the AWS Management Console.

Assets live in shared [`docs/assets/console/`](https://github.com/kgz/stackwrangler/tree/main/docs/assets/console) (also used by the public README work).

## Home — S3 buckets

General purpose buckets UI talks to **LocalEmu S3** (same org-path brain as `aws --profile local`).

![S3 buckets](/assets/console/home-s3-buckets.png)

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

## Step Functions

State machines list is captured as [sfn-state-machines](/assets/console/sfn-state-machines.png). Detail **Start execution** modal shot (`sfn-start-execution.png`) seeds `docs-demo-sfn` then `./bin/docs-capture.sh` — see [console-shots](https://github.com/kgz/stackwrangler/blob/main/docs/console-shots.md) and [sfn-start-execution](./interactions/sfn-start-execution) ([#635](https://github.com/kgz/stackwrangler/issues/635)).

## Honest empty chrome

Specialty bucket types are **console chrome** only — empty states, not a fake data plane.

![Specialty buckets empty state](/assets/console/empty-specialty-buckets.png)

## Architecture map

Experimental live topology map — coming with [#389](https://github.com/kgz/stackwrangler/issues/389) (not on `main` yet). Add a screenshot here once that console page ships; do not substitute AWS recon PNGs from `design/.../refs/`.

## Try it

```bash
./bin/stackwrangler up
./bin/stackwrangler console
```

Then open http://127.0.0.1:3000 and walk S3 → Lambda → ECS / EC2 → an empty specialty page.
