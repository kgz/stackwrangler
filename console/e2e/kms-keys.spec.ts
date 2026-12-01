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

function scheduleQuiet(keyId: string) {
  try {
    aws([
      'kms',
      'schedule-key-deletion',
      '--key-id',
      keyId,
      '--pending-window-in-days',
      '7',
    ])
  } catch {
    /* ignore */
  }
}

function deleteAliasQuiet(alias: string) {
  try {
    aws(['kms', 'delete-alias', '--alias-name', alias])
  } catch {
    /* ignore */
  }
}

test.describe('KMS customer managed keys UI (#177 / #540)', () => {
  test('lists a seeded customer managed key and opens detail', async ({
    page,
  }) => {
    const ts = Date.now()
    const alias = `alias/e2e-kms-ui-${ts}`
    let keyId = ''
    try {
      keyId = aws([
        'kms',
        'create-key',
        '--description',
        `e2e kms console ${ts}`,
        '--query',
        'KeyMetadata.KeyId',
        '--output',
        'text',
      ]).trim()
      aws([
        'kms',
        'create-alias',
        '--alias-name',
        alias,
        '--target-key-id',
        keyId,
      ])

      await page.goto('/kms')
      await expect(
        page.getByRole('heading', {
          level: 1,
          name: 'Customer managed keys',
        }),
      ).toBeVisible()
      await expect(page.getByTestId('kms-keys-table')).toBeVisible()
      await expect(
        page.getByRole('link', { name: alias, exact: true }),
      ).toBeVisible({ timeout: 15000 })
      await expect(page.getByText(keyId, { exact: true })).toBeVisible()
      await expect(
        page.getByRole('link', { name: 'Create key' }),
      ).toBeVisible()
      await expect(page.getByTestId('kms-schedule-deletion')).toBeDisabled()
      await expect(page.getByTestId('kms-schedule-deletion')).toHaveAttribute(
        'title',
        'Select a row',
      )

      await page.getByRole('link', { name: alias, exact: true }).click()
      await expect(page).toHaveURL(new RegExp(`/kms/keys/${keyId}`))
      await expect(
        page.getByRole('heading', { level: 1, name: alias }),
      ).toBeVisible()
      await expect(page.getByText(keyId, { exact: true }).first()).toBeVisible()
      await expect(page.getByRole('button', { name: 'Key policy' })).toBeVisible()
      await page.getByRole('button', { name: 'Key policy' }).click()
      await expect(page.getByTestId('kms-detail-policy')).toBeVisible()
      await page.getByRole('button', { name: 'Aliases' }).click()
      await expect(page.getByTestId('kms-aliases-table')).toContainText(alias)
    } finally {
      deleteAliasQuiet(alias)
      if (keyId) scheduleQuiet(keyId)
    }
  })

  test('creates a key through the wizard and opens detail', async ({
    page,
  }) => {
    const ts = Date.now()
    const aliasName = `e2e-kms-create-${ts}`
    const alias = `alias/${aliasName}`
    let keyId = ''
    try {
      await page.goto('/kms')
      await page.getByRole('link', { name: 'Create key' }).click()
      await expect(page).toHaveURL(/\/kms\/create$/)
      await expect(
        page.getByRole('heading', { level: 1, name: 'Create key' }),
      ).toBeVisible()

      await page.getByTestId('kms-create-next').click()
      await page.getByTestId('kms-create-alias').fill(aliasName)
      await page
        .getByTestId('kms-create-description')
        .fill(`e2e create wizard ${ts}`)
      await page.getByTestId('kms-create-next').click()
      await expect(page.getByTestId('kms-create-policy')).toBeVisible()
      await page.getByTestId('kms-create-next').click()
      await page.getByTestId('kms-create-rotation').check()
      await page.getByTestId('kms-create-finish').click()

      await expect(page).toHaveURL(/\/kms\/keys\//, { timeout: 20000 })
      await expect(
        page.getByRole('heading', { level: 1, name: alias }),
      ).toBeVisible({ timeout: 15000 })
      const url = page.url()
      const match = /\/kms\/keys\/([^/?#]+)/.exec(url)
      keyId = match?.[1] ? decodeURIComponent(match[1]) : ''
      expect(keyId).toBeTruthy()

      await page.getByRole('button', { name: 'Key rotation' }).click()
      await expect(page.getByText('Enabled').first()).toBeVisible()

      await page.goto('/kms')
      await expect(
        page.getByRole('link', { name: alias, exact: true }),
      ).toBeVisible({ timeout: 15000 })
    } finally {
      deleteAliasQuiet(alias)
      if (keyId) scheduleQuiet(keyId)
    }
  })
})
