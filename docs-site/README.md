# StackWrangler docs site

Maintainer notes for the VitePress site under `docs-site/`. Product guide pages live in `guide/` — do not put deploy/meta instructions there.

Public URL: https://stackwrangler.dev/

SEO / Search Console: `google-site-verification` + Open Graph / Twitter / JSON-LD live in `.vitepress/config.mts`. `public/robots.txt` and the VitePress `sitemap` ship into the build. In GSC use a **Domain** property for `stackwrangler.dev` and submit `https://stackwrangler.dev/sitemap.xml`.

Short paths (`/completeness`, `/why`, `/compare…`) are Cloudflare Single Redirects → `/guide/…`. Trailing-slash forms (`/completeness/`, `/guide/completeness/`) are build stubs (`buildEnd` in `.vitepress/config.mts`) so they do not 404 under `cleanUrls`.

```bash
pnpm install
pnpm dev      # http://127.0.0.1:5173/  (base `/`)
pnpm build    # docs-site/.vitepress/dist
pnpm preview
```

Production and local both use `base: '/'` (custom domain serves at site root).

```bash
# Match Pages base locally (optional)
pnpm build && pnpm preview
# → http://127.0.0.1:4173/StackWrangler/
```

If the browser shows **workbox** / stale module errors on `:5173`, unregister service workers for that origin (DevTools → Application → Service Workers) and hard-refresh — VitePress does not ship Workbox.

## Deploy

1. **GitHub Actions (preferred)** — on push to `main`, `pnpm build` in `docs-site/` and upload `.vitepress/dist` (tracked as Debt [#425](https://github.com/kgz/stackwrangler/issues/425)).
2. **Manual** — Settings → Pages → `gh-pages` branch or copied build output.

Screenshots: [`docs/assets/console/`](../docs/assets/console/) via `public/assets` symlink (shared with README).
