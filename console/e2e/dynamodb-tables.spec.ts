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

function waitActive(name: string) {
  for (let i = 0; i < 60; i++) {
    try {
      const st = aws([
        'dynamodb',
        'describe-table',
        '--table-name',
        name,
        '--query',
        'Table.TableStatus',
        '--output',
        'text',
      ]).trim()
      if (st === 'ACTIVE') return
    } catch {
      /* creating */
    }
    execFileSync('sleep', ['1'])
  }
  throw new Error(`table not ACTIVE: ${name}`)
}

function deleteQuiet(name: string) {
  try {
    aws(['dynamodb', 'delete-table', '--table-name', name])
  } catch {
    /* ignore */
  }
}

test.describe('DynamoDB tables UI (#174 / #549)', () => {
  test('lists a seeded table and opens detail', async ({ page }) => {
    const ts = Date.now()
    const name = `e2e-ddb-ui-${ts}`
    try {
      aws([
        'dynamodb',
        'create-table',
        '--table-name',
        name,
        '--attribute-definitions',
        'AttributeName=pk,AttributeType=S',
        '--key-schema',
        'AttributeName=pk,KeyType=HASH',
        '--billing-mode',
        'PAY_PER_REQUEST',
      ])
      waitActive(name)

      await page.goto('/dynamodb')
      await expect(
        page.getByRole('heading', { level: 1, name: 'Tables' }),
      ).toBeVisible()
      await expect(page.getByTestId('dynamodb-tables-table')).toBeVisible()
      await expect(
        page.getByRole('link', { name, exact: true }),
      ).toBeVisible({ timeout: 15000 })
      await expect(page.getByTestId('dynamodb-create')).toBeVisible()
      await expect(page.getByTestId('dynamodb-delete')).toBeDisabled()
      await expect(page.getByTestId('dynamodb-delete')).toHaveAttribute(
        'title',
        'Select a row',
      )

      await page.getByRole('link', { name, exact: true }).click()
      await expect(page).toHaveURL(
        new RegExp(`/dynamodb/tables/${name}$`),
      )
      await expect(
        page.getByRole('heading', { level: 1, name }),
      ).toBeVisible()
      await expect(page.getByTestId('dynamodb-tab-overview')).toBeVisible()
      await expect(page.getByText('On-demand').first()).toBeVisible()
      await expect(page.getByTestId('dynamodb-detail-delete')).toBeEnabled()
    } finally {
      deleteQuiet(name)
    }
  })

  test('creates an on-demand table from the console', async ({ page }) => {
    const ts = Date.now()
    const name = `e2e-ddb-create-${ts}`
    try {
      await page.goto('/dynamodb')
      await page.getByTestId('dynamodb-create').click()
      await expect(page).toHaveURL(/\/dynamodb\/create$/)
      await expect(
        page.getByRole('heading', { level: 1, name: 'Create table' }),
      ).toBeVisible()
      await page.getByTestId('dynamodb-create-name').fill(name)
      await page.getByTestId('dynamodb-create-pk-name').fill('pk')
      await page.getByTestId('dynamodb-mode-on-demand').check()
      await page.getByTestId('dynamodb-create-submit').click()
      await expect(page).toHaveURL(
        new RegExp(`/dynamodb/tables/${name}$`),
        { timeout: 20000 },
      )
      await expect(
        page.getByRole('heading', { level: 1, name }),
      ).toBeVisible({ timeout: 15000 })
      await expect(page.getByText('pk (S)').first()).toBeVisible()
      await expect(page.getByText('On-demand').first()).toBeVisible()
    } finally {
      deleteQuiet(name)
    }
  })
})
