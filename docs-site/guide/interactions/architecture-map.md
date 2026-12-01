# Architecture map (console)

Live account topology in the local grey-rose console — VPC / compute / data nodes and edges for the stack you just created. Not the AWS Management Console.

**Status:** gap · Console page: [#389](https://github.com/kgz/stackwrangler/issues/389) (experimental; not on `main` yet). Doc ticket [#483](https://github.com/kgz/stackwrangler/issues/483) stays **open** until `docs/assets/console/architecture-map.png` is captured from the local console.

## Sequence

1. `./bin/stackwrangler up` then `./bin/stackwrangler console` — open http://127.0.0.1:3000 on the Linux host (ports bind on `127.0.0.1`).
2. Open `/architecture` (nav: Architecture map) once [#389](https://github.com/kgz/stackwrangler/issues/389) lands on `main`.
3. Optional dense demo graph: `./bin/architecture-map-seed.sh` (on the #389 branch until merge).
4. Capture: `./bin/docs-capture.sh` → `docs/assets/console/architecture-map.png`.

## Prove it

Headless (no LocalEmu): alerts fixture + ELK layout matrix + sibling ×N collapse across platform / classic / org shapes.

```bash
./bin/architecture-map-alerts-smoke.sh
./bin/architecture-map-layout-matrix.sh
./bin/architecture-map-node-tree-smoke.sh
./bin/architecture-map-collapse-smoke.sh
```

Live seed + screenshot (needs stack up; after #389 merges to `main`):

```bash
./bin/architecture-map-seed.sh
./bin/docs-capture.sh
# or: yarn playwright test --project=docs-capture e2e/docs/capture.spec.ts
```

Layout matrix + ×N collapse: [architecture-map-org.md](https://github.com/kgz/stackwrangler/blob/main/docs/architecture-map-org.md#testing-approach) · [#912](https://github.com/kgz/stackwrangler/issues/912) · [#917](https://github.com/kgz/stackwrangler/issues/917).

## Console

Shot deferred — no product PNG until `/architecture` is on `main`. Do not substitute AWS recon images from `design/**/refs/`.

Registry row: [console-shots.md](https://github.com/kgz/stackwrangler/blob/main/docs/console-shots.md) · file `architecture-map.png` · URL `/architecture` · seed `architecture-map-seed.sh`.

See also: [Console tour](../console-tour#architecture-map) · [Completeness](../completeness) · [Vision](../vision).
