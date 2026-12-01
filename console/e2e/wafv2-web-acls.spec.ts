import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { e2eCreds } from './helpers/env'

const EP = e2eCreds.iamEndpoint
const KEY = e2eCreds.accessKey
const SECRET = e2eCreds.secretKey
const REGION = e2eCreds.region

function aws(args: string[]): string {
  return execFileSync(
    'aws',
    ['--endpoint-url', EP, '--region', REGION, ...args],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        AWS_ACCESS_KEY_ID: KEY,
        AWS_SECRET_ACCESS_KEY: SECRET,
        AWS_DEFAULT_REGION: REGION,
      },
    },
  )
}

function deleteQuiet(name: string, id: string, lockToken: string) {
  try {
    aws([
      'wafv2',
      'delete-web-acl',
      '--name',
      name,
      '--scope',
      'REGIONAL',
      '--id',
      id,
      '--lock-token',
      lockToken,
    ])
  } catch {
    /* ignore */
  }
}

test.describe('WAFv2 Web ACLs UI (#324)', () => {
  test('lists a seeded Web ACL and opens detail', async ({ page }) => {
    const ts = Date.now()
    const name = `e2e-waf-ui-${ts}`
    let id = ''
    let lockToken = ''
    try {
      const created = JSON.parse(
        aws([
          'wafv2',
          'create-web-acl',
          '--name',
          name,
          '--scope',
          'REGIONAL',
          '--default-action',
          'Allow={}',
          '--visibility-config',
          `SampledRequestsEnabled=true,CloudWatchMetricsEnabled=true,MetricName=${name}`,
          '--description',
          'e2e waf console',
          '--output',
          'json',
        ]),
      )
      id = created.Summary.Id
      lockToken = created.Summary.LockToken

      await page.goto('/wafv2')
      await expect(
        page.getByRole('heading', { level: 1, name: 'Web ACLs' }),
      ).toBeVisible()
      await expect(page.getByTestId('wafv2-web-acls-table')).toBeVisible()
      await expect(
        page.getByRole('link', { name, exact: true }),
      ).toBeVisible({ timeout: 15000 })
      await expect(
        page.getByRole('button', { name: 'Create web ACL' }),
      ).toBeDisabled()
      await expect(
        page.getByRole('button', { name: 'Create web ACL' }),
      ).toHaveAttribute('title', 'To implement')
      await expect(page.getByTestId('wafv2-delete')).toBeDisabled()
      await expect(page.getByTestId('wafv2-delete')).toHaveAttribute(
        'title',
        'Select a row',
      )

      await page.getByRole('link', { name, exact: true }).click()
      await expect(page).toHaveURL(
        new RegExp(`/wafv2/web-acls/${name}/${id}$`),
      )
      await expect(
        page.getByRole('heading', { level: 1, name }),
      ).toBeVisible()
      await expect(page.getByTestId('wafv2-tab-overview')).toBeVisible()
      await expect(page.getByText('Web ACL details').first()).toBeVisible()
      await expect(page.getByTestId('wafv2-back-list')).toBeVisible()
      await expect(page.getByTestId('wafv2-detail-delete')).toBeDisabled()
      await expect(page.getByTestId('wafv2-detail-delete')).toHaveAttribute(
        'title',
        'To implement',
      )

      await page.getByTestId('wafv2-tab-rules').click()
      await expect(page.getByTestId('wafv2-rules-table')).toBeVisible()
      await page.getByTestId('wafv2-tab-associated').click()
      await expect(page.getByTestId('wafv2-associated-table')).toBeVisible()
    } finally {
      if (id && lockToken) {
        try {
          lockToken = aws([
            'wafv2',
            'get-web-acl',
            '--name',
            name,
            '--scope',
            'REGIONAL',
            '--id',
            id,
            '--query',
            'LockToken',
            '--output',
            'text',
          ]).trim()
        } catch {
          /* keep create lock */
        }
        deleteQuiet(name, id, lockToken)
      }
    }
  })

  test('empty state when no Web ACLs match', async ({ page }) => {
    const missing = `e2e-waf-empty-${Date.now()}-missing`
    await page.goto('/wafv2')
    await expect(
      page.getByRole('heading', { level: 1, name: 'Web ACLs' }),
    ).toBeVisible()
    await page
      .getByPlaceholder('Filter Web ACLs by name or description')
      .fill(missing)
    await expect(page.getByText('No Web ACLs')).toBeVisible({
      timeout: 15000,
    })
    await expect(
      page.getByText(
        'You do not have any regional Web ACLs in this region.',
      ),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Create web ACL' }),
    ).toBeDisabled()
  })
})
