import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'

const outDir =
  process.env.DOCS_CAPTURE_OUT ||
  path.resolve(__dirname, '../../../docs/assets/console')

mkdirSync(outDir, { recursive: true })

async function shot(
  page: import('@playwright/test').Page,
  name: string,
  url: string,
  ready: () => Promise<void>,
): Promise<void> {
  await page.goto(url)
  await ready()
  await page.screenshot({
    path: path.join(outDir, name),
    fullPage: false,
  })
}

test.describe('docs-capture', () => {
  test('home S3 buckets', async ({ page }) => {
    await shot(page, 'home-s3-buckets.png', '/', async () => {
      await expect(
        page.getByRole('heading', { name: 'Buckets', exact: true }),
      ).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText('Loading')).toHaveCount(0, {
        timeout: 30_000,
      })
      // Prefer seeded docs buckets when present (see docs/console-shots.md).
      await expect(page.getByText('docs-demo-bucket')).toBeVisible({
        timeout: 30_000,
      })
    })
  })

  test('lambda functions list', async ({ page }) => {
    await shot(page, 'lambda-functions.png', '/lambda', async () => {
      await expect(
        page.getByRole('heading', { name: /function/i }).first(),
      ).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText('Loading functions…')).toHaveCount(0, {
        timeout: 30_000,
      })
      await expect(page.getByText('docs-demo-fn')).toBeVisible({
        timeout: 30_000,
      })
    })
  })

  test('cloudformation stacks', async ({ page }) => {
    await shot(page, 'cloudformation-stacks.png', '/cloudformation', async () => {
      await expect(
        page.getByRole('heading', { name: /stack/i }).first(),
      ).toBeVisible({ timeout: 30_000 })
    })
  })

  test('cloudformation stacksets', async ({ page }) => {
    await shot(
      page,
      'cloudformation-stacksets.png',
      '/cloudformation/stacksets',
      async () => {
        await expect(
          page.getByRole('heading', { name: 'StackSets' }),
        ).toBeVisible({ timeout: 30_000 })
      },
    )
  })

  test('ecs clusters', async ({ page }) => {
    await shot(page, 'ecs-clusters.png', '/ecs', async () => {
      await expect(
        page.getByRole('heading', { name: /cluster/i }).first(),
      ).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText('No clusters')).toHaveCount(0, {
        timeout: 30_000,
      })
      await expect(page.getByText('docs-demo-cluster')).toBeVisible({
        timeout: 30_000,
      })
    })
  })

  test('api call log (cloudtrail)', async ({ page }) => {
    await page.goto('/cloudtrail')
    await expect(
      page.getByRole('heading', { name: 'API call log' }),
    ).toBeVisible({ timeout: 30_000 })
    await page.locator('select').filter({ hasText: 'denied' }).selectOption('denied')
    await page.getByRole('button', { name: /Apply filters/i }).click()
    await expect(page.getByText('docs-deny-user').first()).toBeVisible({
      timeout: 30_000,
    })
    await page.screenshot({
      path: path.join(outDir, 'api-call-log.png'),
      fullPage: false,
    })
  })

  test('ec2 instances', async ({ page }) => {
    await shot(page, 'ec2-instances.png', '/ec2', async () => {
      await expect(
        page.getByRole('heading', { name: /instance/i }).first(),
      ).toBeVisible({ timeout: 30_000 })
    })
  })

  test('step functions state machines', async ({ page }) => {
    await shot(page, 'sfn-state-machines.png', '/stepfunctions', async () => {
      await expect(
        page.getByRole('heading', { level: 1, name: 'State machines' }),
      ).toBeVisible({ timeout: 30_000 })
    })
  })

  test('secrets manager secrets list', async ({ page }) => {
    await shot(page, 'secrets-list.png', '/secretsmanager', async () => {
      await expect(
        page.getByRole('heading', { level: 1, name: 'Secrets' }),
      ).toBeVisible({ timeout: 30_000 })
    })
  })

  test('kms customer managed keys', async ({ page }) => {
    await shot(page, 'kms-keys.png', '/kms', async () => {
      await expect(
        page.getByRole('heading', { level: 1, name: 'Customer managed keys' }),
      ).toBeVisible({ timeout: 30_000 })
      await expect(
        page.getByText('Loading customer managed keys…'),
      ).toHaveCount(0, { timeout: 30_000 })
    })
  })

  test('eventbridge rules list', async ({ page }) => {
    await shot(page, 'eventbridge-rules.png', '/events', async () => {
      await expect(
        page.getByRole('heading', { level: 1, name: 'Rules' }),
      ).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText('Loading rules…')).toHaveCount(0, {
        timeout: 30_000,
      })
    })
  })

  test('eventbridge create rule', async ({ page }) => {
    await shot(page, 'eventbridge-create-rule.png', '/events/create', async () => {
      await expect(
        page.getByRole('heading', { name: 'Create rule', exact: true }),
      ).toBeVisible({ timeout: 30_000 })
      await expect(page.getByTestId('events-create-rule-name')).toBeVisible({
        timeout: 30_000,
      })
    })
  })

  test('eventbridge create event bus', async ({ page }) => {
    await shot(
      page,
      'eventbridge-create-bus.png',
      '/events/buses/create',
      async () => {
        await expect(
          page.getByRole('heading', { name: 'Create event bus', exact: true }),
        ).toBeVisible({ timeout: 30_000 })
        await expect(page.getByTestId('events-create-bus-name')).toBeVisible({
          timeout: 30_000,
        })
      },
    )
  })

  test('eventbridge rule detail', async ({ page }) => {
    await shot(
      page,
      'eventbridge-rule-detail.png',
      '/events/rules/docs-632-rule?bus=default',
      async () => {
        await expect(
          page.getByRole('heading', { level: 1, name: 'docs-632-rule' }),
        ).toBeVisible({ timeout: 30_000 })
        await expect(page.getByTestId('events-tab-details')).toBeVisible({
          timeout: 30_000,
        })
        await expect(page.getByText('Loading…')).toHaveCount(0, {
          timeout: 30_000,
        })
        await expect(page.getByTestId('events-rule-pattern')).toContainText(
          'stackwrangler.docs',
          { timeout: 30_000 },
        )
      },
    )
  })

  test('specialty buckets empty chrome', async ({ page }) => {
    await shot(
      page,
      'empty-specialty-buckets.png',
      '/directory-buckets',
      async () => {
        await expect(page.locator('main').first()).toBeVisible({
          timeout: 30_000,
        })
      },
    )
  })

  test('rds databases list', async ({ page }) => {
    await shot(page, 'rds-databases.png', '/rds', async () => {
      await expect(
        page.getByRole('heading', { level: 1, name: 'Databases' }),
      ).toBeVisible({ timeout: 30_000 })
    })
  })

  test('apigateway rest apis list', async ({ page }) => {
    await shot(
      page,
      'apigateway-rest-apis.png',
      '/apigateway/rest-apis',
      async () => {
        await expect(
          page.getByRole('heading', { level: 1, name: 'APIs' }),
        ).toBeVisible({ timeout: 30_000 })
        await expect(page.getByText('Loading REST APIs…')).toHaveCount(0, {
          timeout: 30_000,
        })
      },
    )
  })

  test('sns topics list', async ({ page }) => {
    await shot(page, 'sns-topics.png', '/sns', async () => {
      await expect(
        page.getByRole('heading', { level: 1, name: 'Topics' }),
      ).toBeVisible({ timeout: 30_000 })
    })
  })

  test('sqs queues list', async ({ page }) => {
    await shot(page, 'sqs-queues.png', '/sqs', async () => {
      await expect(
        page.getByRole('heading', { level: 1, name: 'Queues' }),
      ).toBeVisible({ timeout: 30_000 })
    })
  })

  test('sqs create queue', async ({ page }) => {
    await shot(page, 'sqs-create-queue.png', '/sqs/create', async () => {
      await expect(
        page.getByRole('heading', { name: 'Create queue', exact: true }),
      ).toBeVisible({ timeout: 30_000 })
      await expect(page.getByTestId('sqs-create-name')).toBeVisible({
        timeout: 30_000,
      })
    })
  })

  test('sqs queue detail', async ({ page }) => {
    const name = 'docs-demo-sqs-625'
    await shot(
      page,
      'sqs-queue-detail.png',
      `/sqs/queues/${encodeURIComponent(name)}`,
      async () => {
        await expect(
          page.getByRole('heading', { level: 1, name }),
        ).toBeVisible({ timeout: 30_000 })
        await expect(page.getByTestId('sqs-tab-details')).toBeVisible({
          timeout: 30_000,
        })
        await expect(page.getByText('Loading…')).toHaveCount(0, {
          timeout: 30_000,
        })
      },
    )
  })

  test('kinesis data streams list', async ({ page }) => {
    await shot(page, 'kinesis-streams.png', '/kinesis', async () => {
      await expect(
        page.getByRole('heading', { level: 1, name: 'Data streams' }),
      ).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText('Loading data streams…')).toHaveCount(0, {
        timeout: 30_000,
      })
    })
  })

  // Unskip when #389 lands on main; seed with ./bin/architecture-map-seed.sh
  test.skip('architecture map (deferred until #389 on main)', async ({
    page,
  }) => {
    await shot(page, 'architecture-map.png', '/architecture', async () => {
      await expect(page.getByTestId('architecture-map')).toBeVisible({
        timeout: 30_000,
      })
    })
  })
})


