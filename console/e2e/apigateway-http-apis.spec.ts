import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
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

test.describe('API Gateway HTTP API detail', () => {
  test('list links to detail tabs, routes, and invoke probe', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
    execFileSync(join(root, 'smokes', 'lambda', 'lambda-smoke.sh'), ['awsbox-hello'], {
      encoding: 'utf8',
      timeout: 120_000,
    })

    await page.goto('/apigateway')
    await expect(
      page.getByRole('heading', { name: 'APIs', exact: true }),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Create HTTP API → Lambda' }).click()
    await expect(
      page.getByRole('status').filter({ hasText: 'Created API' }),
    ).toBeVisible({ timeout: 60_000 })

    const created = await page
      .getByRole('status')
      .filter({ hasText: 'Created API' })
      .innerText()
    const apiId = /Created API\s+(\S+)/.exec(created)?.[1]
    expect(apiId).toBeTruthy()

    await page.getByTestId(`http-api-link-${apiId}`).click()
    await expect(page).toHaveURL(
      new RegExp(`/apigateway/apis/${apiId}`),
    )

    await expect(page.getByTestId('http-api-tab-overview')).toBeVisible()
    await page.getByTestId('http-api-tab-routes').click()
    await expect(page.getByTestId('http-api-routes-table')).toContainText(
      'GET /',
    )
    await page.getByTestId('http-api-tab-integrations').click()
    await expect(
      page.getByTestId('http-api-integrations-table'),
    ).toContainText('AWS_PROXY')
    await page.getByTestId('http-api-tab-stages').click()
    await expect(page.getByTestId('http-api-stages-table')).toContainText(
      '$default',
    )
    await page.getByTestId('http-api-tab-invoke').click()
    await page.getByTestId('http-api-probe').click()
    await expect(page.getByTestId('http-api-probe-result')).toContainText(
      /HTTP 2/,
      { timeout: 90_000 },
    )

    await expect(page.getByTestId('http-api-tab-settings')).toBeDisabled()

    if (apiId) {
      try {
        aws(['apigatewayv2', 'delete-api', '--api-id', apiId])
      } catch {
        /* best-effort cleanup */
      }
    }
  })
})
