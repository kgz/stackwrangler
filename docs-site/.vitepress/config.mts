import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vitepress'
import { withMermaid } from 'vitepress-plugin-mermaid'

// Production: https://stackwrangler.dev (GitHub Pages custom domain; base `/`).
// Local `pnpm dev` / `pnpm preview` → same base `/` at http://127.0.0.1:5173/
const require = createRequire(import.meta.url)
const dayjsRoot = path.dirname(require.resolve('dayjs/package.json'))
const dayjsEsm = path.join(dayjsRoot, 'esm/index.js')

/** Production origin for canonical / OG / sitemap. */
const siteHostname = 'https://stackwrangler.dev'
const siteBasePath = '/'
const siteUrl = `${siteHostname}/`
const siteDescription =
  'Local AWS emulator with IAM that denies (AccessDenied). OpenTofu and Terraform pre-flight, local console, then deploy the same shape to real AWS.'

/** Root short aliases (Cloudflare 301s bare paths → /guide/…; slash forms hit Pages). */
const shortGuideAliases = [
  'why',
  'getting-started',
  'vision',
  'completeness',
  'console-tour',
  'architecture-map',
  'concepts',
  'changelog',
  'architecture',
  'fidelity',
] as const

function pagePathFromRelative(relativePath: string): string {
  if (relativePath === 'index.md') return siteBasePath
  const bare = relativePath.replace(/\.md$/, '').replace(/\/index$/, '/')
  const withSlash = bare.endsWith('/') ? bare : `${bare}`
  return `${siteBasePath}${withSlash}`.replace(/\/{2,}/g, '/')
}

function redirectHtml(toPath: string): string {
  const abs = `${siteHostname}${toPath}`
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Redirecting…</title>
<link rel="canonical" href="${abs}">
<meta http-equiv="refresh" content="0;url=${toPath}">
<script>location.replace(${JSON.stringify(toPath)})</script>
</head>
<body><p><a href="${toPath}">Redirecting…</a></p></body>
</html>
`
}

async function collectHtmlPages(dir: string, base = dir): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const out: string[] = []
  for (const ent of entries) {
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) {
      out.push(...(await collectHtmlPages(full, base)))
      continue
    }
    if (!ent.name.endsWith('.html') || ent.name === 'index.html') continue
    if (ent.name === '404.html') continue
    out.push(path.relative(base, full))
  }
  return out
}

/** cleanUrls pages 404 on a trailing slash; emit index stubs + short-alias /foo/ stubs. */
function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_#>]+/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function clipDescription(text: string): string {
  if (text.length <= 160) return text
  const cut = text.slice(0, 157)
  const at = cut.lastIndexOf(' ')
  const clipped = (at > 80 ? cut.slice(0, at) : cut).trim()
  return `${clipped}…`
}

/** Unique meta description from the first prose paragraph when frontmatter has none. */
function descriptionFromSource(srcDir: string, relativePath: string): string | undefined {
  const full = path.join(srcDir, relativePath)
  if (!existsSync(full)) return undefined
  const raw = readFileSync(full, 'utf8')
  const withoutFm = raw.startsWith('---') ? raw.replace(/^---[\s\S]*?---\s*/, '') : raw
  const lines = withoutFm.split(/\r?\n/)
  const paras: string[] = []
  let buf = ''
  let inFence = false
  for (const line of lines) {
    if (line.startsWith('```')) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const trimmed = line.trim()
    if (
      trimmed === '' ||
      trimmed.startsWith('#') ||
      trimmed.startsWith('<') ||
      trimmed.startsWith('|') ||
      trimmed.startsWith(':::') ||
      trimmed.startsWith('![')
    ) {
      if (buf.trim()) {
        paras.push(buf.trim())
        buf = ''
      }
      continue
    }
    buf += ` ${line}`
  }
  if (buf.trim()) paras.push(buf.trim())
  const first = paras.find((p) => stripMarkdown(p).length > 40)
  if (!first) return undefined
  return clipDescription(stripMarkdown(first))
}

async function collectMarkdownFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const out: string[] = []
  for (const ent of entries) {
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) {
      out.push(...(await collectMarkdownFiles(full)))
      continue
    }
    if (ent.name.endsWith('.md')) out.push(full)
  }
  return out
}

async function writeLlmsFull(srcDir: string, outDir: string): Promise<void> {
  const files = (await collectMarkdownFiles(path.join(srcDir, 'guide'))).sort()
  const chunks = [
    '# StackWrangler full documentation',
    '',
    '> Local AWS-shaped account with IAM that denies (`IAM_ENFORCEMENT=1`). Full text of the public docs for agents.',
    '',
    `Short index: ${siteHostname}/llms.txt`,
    '',
    '## Home',
    '',
    await fs.readFile(path.join(srcDir, 'index.md'), 'utf8'),
    '',
  ]
  for (const file of files) {
    const rel = path.relative(srcDir, file).split(path.sep).join('/')
    chunks.push(`## ${rel}`, '', await fs.readFile(file, 'utf8'), '')
  }
  await fs.writeFile(path.join(outDir, 'llms-full.txt'), chunks.join('\n'))
}

async function writeTrailingSlashRedirects(outDir: string): Promise<void> {
  const pages = await collectHtmlPages(outDir)
  for (const rel of pages) {
    const bare = rel.replace(/\.html$/, '').split(path.sep).join('/')
    const toPath = `/${bare}`
    const stubDir = path.join(outDir, bare)
    await fs.mkdir(stubDir, { recursive: true })
    await fs.writeFile(path.join(stubDir, 'index.html'), redirectHtml(toPath))
  }
  for (const alias of shortGuideAliases) {
    const stubDir = path.join(outDir, alias)
    await fs.mkdir(stubDir, { recursive: true })
    await fs.writeFile(
      path.join(stubDir, 'index.html'),
      redirectHtml(`/guide/${alias}`),
    )
  }
}

export default withMermaid(
  defineConfig({
    title: 'StackWrangler',
    description: siteDescription,
    lang: 'en-US',
    titleTemplate: ':title | StackWrangler',
    base: '/',
    ignoreDeadLinks: true,
    lastUpdated: true,
    cleanUrls: true,
    async buildEnd(siteConfig) {
      await writeTrailingSlashRedirects(siteConfig.outDir)
      await writeLlmsFull(siteConfig.srcDir, siteConfig.outDir)
    },
    // Drop maintainer README from the public map; locs are already on siteHostname.
    sitemap: {
      hostname: siteHostname,
      transformItems(items) {
        const mapped = items
          .filter((item) => !/README(?:\.html)?\/?$/i.test(item.url))
          .map((item) => {
            const path = item.url.replace(siteHostname, '')
            return {
              ...item,
              url: `${siteHostname}${path.startsWith('/') ? path : `/${path}`}`.replace(
                /([^:]\/)\/+/g,
                '$1',
              ),
            }
          })
        const llms = `${siteHostname}/llms.txt`
        if (!mapped.some((item) => item.url === llms)) {
          mapped.push({ url: llms })
        }
        const llmsFull = `${siteHostname}/llms-full.txt`
        if (!mapped.some((item) => item.url === llmsFull)) {
          mapped.push({ url: llmsFull })
        }
        return mapped
      },
    },
    head: [
      [
        'meta',
        {
          name: 'google-site-verification',
          content: '97g4GEkc7U6apxN5WY3aj2s4u8_7Ji9KrxFscrKxnaQ',
        },
      ],
      ['meta', { name: 'robots', content: 'index, follow, max-image-preview:large' }],
      ['meta', { name: 'googlebot', content: 'index, follow' }],
      ['meta', { name: 'author', content: 'StackWrangler contributors' }],
      [
        'meta',
        {
          name: 'keywords',
          content:
            'StackWrangler, local AWS, LocalEmu, AWS emulator, AWS Emulator, IAM enforcement, OpenTofu, Terraform local, serverless, IaC, localstack alternative, Floci alternative',
        },
      ],
      ['meta', { property: 'og:type', content: 'website' }],
      ['meta', { property: 'og:site_name', content: 'StackWrangler' }],
      ['meta', { property: 'og:locale', content: 'en_US' }],
      ['meta', { property: 'og:title', content: 'StackWrangler' }],
      ['meta', { property: 'og:description', content: siteDescription }],
      ['meta', { name: 'twitter:card', content: 'summary' }],
      ['meta', { name: 'twitter:title', content: 'StackWrangler' }],
      ['meta', { name: 'twitter:description', content: siteDescription }],
      // per-page canonical / og:url / titles via transformHead
      [
        'script',
        { type: 'application/ld+json' },
        JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: 'StackWrangler',
          url: siteUrl,
          description: siteDescription,
          publisher: {
            '@type': 'Organization',
            name: 'StackWrangler',
            url: 'https://github.com/kgz/stackwrangler',
          },
        }),
      ],
      [
        'script',
        { type: 'application/ld+json' },
        JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'SoftwareApplication',
          name: 'StackWrangler',
          applicationCategory: 'DeveloperApplication',
          operatingSystem: 'Linux',
          license: 'https://opensource.org/licenses/MIT',
          url: siteUrl,
          codeRepository: 'https://github.com/kgz/stackwrangler',
          description: siteDescription,
        }),
      ],
    ],
    transformHead({ pageData, siteConfig }) {
      const pagePath = pagePathFromRelative(pageData.relativePath)
      const url = `${siteHostname}${pagePath}`
      const isHome = pageData.relativePath === 'index.md'
      const title = isHome
        ? 'Local AWS emulator with IAM enforcement | StackWrangler'
        : pageData.title
          ? `${pageData.title} | StackWrangler`
          : 'StackWrangler'
      const fromFrontmatter =
        pageData.description && pageData.description.length > 0
          ? pageData.description
          : undefined
      const description =
        fromFrontmatter ??
        descriptionFromSource(siteConfig.srcDir, pageData.relativePath) ??
        siteDescription
      return [
        ['link', { rel: 'canonical', href: url }],
        ['meta', { property: 'og:url', content: url }],
        ['meta', { property: 'og:title', content: title }],
        ['meta', { property: 'og:description', content: description }],
        ['meta', { name: 'twitter:title', content: title }],
        ['meta', { name: 'twitter:description', content: description }],
      ]
    },
    themeConfig: {
      siteTitle: 'StackWrangler',
      nav: [
        { text: 'Home', link: '/' },
        { text: 'Why', link: '/guide/why' },
        { text: 'Getting Started', link: '/guide/getting-started' },
        { text: 'Vision', link: '/guide/vision' },
        { text: 'Completeness', link: '/guide/completeness' },
        { text: 'Console tour', link: '/guide/console-tour' },
        { text: 'Architecture map', link: '/guide/architecture-map' },
        { text: 'Concepts', link: '/guide/concepts' },
        { text: 'Interactions', link: '/guide/interactions/' },
        { text: 'Changelog', link: '/guide/changelog' },
        {
          text: 'GitHub',
          link: 'https://github.com/kgz/stackwrangler',
        },
      ],
      sidebar: {
        '/guide/': [
          {
            text: 'Guide',
            items: [
              { text: 'Why', link: '/guide/why' },
              { text: 'Getting Started', link: '/guide/getting-started' },
              { text: 'Vision', link: '/guide/vision' },
              { text: 'Completeness / status', link: '/guide/completeness' },
              { text: 'Console tour', link: '/guide/console-tour' },
              { text: 'Architecture map', link: '/guide/architecture-map' },
              { text: 'Concepts', link: '/guide/concepts' },
              { text: 'Interactions', link: '/guide/interactions/' },
              { text: 'Use cases', link: '/guide/use-cases/' },
              { text: 'Changelog', link: '/guide/changelog' },
            ],
          },
          {
            text: 'Compare',
            items: [
              { text: 'Index', link: '/guide/compare/' },
              { text: 'vs AWS Emulator', link: '/guide/compare/vs-aws-emulator' },
              { text: 'vs LocalEmu', link: '/guide/compare/vs-localemu' },
              { text: 'vs LocalStack', link: '/guide/compare/vs-localstack' },
              { text: 'vs Moto', link: '/guide/compare/vs-moto' },
              { text: 'vs real AWS', link: '/guide/compare/vs-real-aws' },
              {
                text: 'vs other free emulators',
                link: '/guide/compare/vs-other-emulators',
              },
            ],
          },
          {
            text: 'Use cases',
            items: [
              { text: 'Index', link: '/guide/use-cases/' },
              {
                text: 'OpenTofu → Expo + IAM',
                link: '/guide/use-cases/opentofu-expo-iam',
              },
              {
                text: 'Prowler / Steampipe',
                link: '/guide/use-cases/scanners-diagrammers',
              },
              {
                text: 'Org path (Transfer → RDS)',
                link: '/guide/use-cases/org-path',
              },
            ],
          },
          {
            text: 'Interactions',
            items: [
              { text: 'Catalog', link: '/guide/interactions/' },
              {
                text: 'Architecture map',
                link: '/guide/interactions/architecture-map',
              },
              {
                text: 'Trace Path / reachability',
                link: '/guide/interactions/architecture-map-trace-path',
              },
              {
                text: 'Serverless → LocalEmu',
                link: '/guide/interactions/serverless-local-deploy',
              },
              { text: 'SNS → SQS', link: '/guide/interactions/sns-to-sqs' },
              {
                text: 'EventBridge → Lambda',
                link: '/guide/interactions/events-to-lambda',
              },
              {
                text: 'API GW → NLB → ECS',
                link: '/guide/interactions/apigw-nlb-ecs',
              },
              {
                text: 'API GW REST create / deploy',
                link: '/guide/interactions/apigw-rest-create-deploy',
              },
              {
                text: 'Lambda → Secrets → HTTP',
                link: '/guide/interactions/lambda-secrets-http',
              },
              {
                text: 'Transfer SFTP → S3',
                link: '/guide/interactions/transfer-sftp-s3',
              },
              { text: 'Dual S3', link: '/guide/interactions/dual-s3' },
              { text: 'IAM deny', link: '/guide/interactions/iam-deny' },
              {
                text: 'Lambda VPC → host',
                link: '/guide/interactions/lambda-vpc-host',
              },
              {
                text: 'SQS → Lambda',
                link: '/guide/interactions/sqs-to-lambda',
              },
              {
                text: 'ECS → ECR pull',
                link: '/guide/interactions/ecs-ecr-pull',
              },
              {
                text: 'SNS large topic',
                link: '/guide/interactions/sns-large-topic',
              },
              {
                text: 'Transfer connector',
                link: '/guide/interactions/transfer-connector',
              },
              {
                text: 'Kinesis put / get',
                link: '/guide/interactions/kinesis-put-get',
              },
              {
                text: 'Step Functions Pass',
                link: '/guide/interactions/sfn-pass-execution',
              },
              {
                text: 'DynamoDB put / get',
                link: '/guide/interactions/dynamodb-put-get',
              },
            ],
          },
        ],
      },
      socialLinks: [
        { icon: 'github', link: 'https://github.com/kgz/stackwrangler' },
      ],
      footer: {
        message:
          'Not affiliated with Amazon Web Services. Independent MIT-licensed OSS. · <a href="/llms.txt">llms.txt</a> · <a href="/llms-full.txt">llms-full.txt</a>',
        copyright: 'Copyright © StackWrangler contributors',
      },
      search: { provider: 'local' },
      editLink: {
        pattern:
          'https://github.com/kgz/stackwrangler/edit/main/docs-site/:path',
        text: 'Edit this page on GitHub',
      },
    },
    markdown: {
      theme: { light: 'github-light', dark: 'github-dark' },
      // Off: line gutters confuse copy-paste / crawler text extraction of bash fences.
      lineNumbers: false,
    },
    // mermaid@11 does `import dayjs from "dayjs"` against CJS dayjs.min.js — no default export for Vite.
    // Exact alias only (string find is a prefix and breaks dayjs/plugin/*).
    vite: {
      resolve: {
        alias: [{ find: /^dayjs$/, replacement: dayjsEsm }],
      },
      optimizeDeps: {
        include: ['dayjs', 'mermaid'],
      },
    },
    mermaid: {
      theme: 'neutral',
    },
  }),
)
