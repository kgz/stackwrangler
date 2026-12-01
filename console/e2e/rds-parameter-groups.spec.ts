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

function deletePg(name: string) {
  try {
    aws(['rds', 'delete-db-parameter-group', '--db-parameter-group-name', name])
  } catch {
    /* ignore */
  }
}

test.describe('RDS parameter groups console (#733)', () => {
  test('create, list, detail, edit against LocalEmu', async ({ page }) => {
    const name = `e2e-pg-${Date.now()}`
    try {
      await page.goto('/rds/parameter-groups')
      await expect(
        page.getByRole('heading', { level: 1, name: 'Parameter groups' }),
      ).toBeVisible()
      await expect(page.getByTestId('rds-parameter-groups-table')).toBeVisible()

      await page.getByRole('link', { name: 'Create parameter group' }).click()
      await expect(
        page.getByRole('heading', { name: 'Create parameter group', exact: true }),
      ).toBeVisible()
      await page.getByTestId('rds-pg-create-name').fill(name)
      await page.getByTestId('rds-pg-create-desc').fill('e2e parameter group')
      await page.getByTestId('rds-pg-create-family').selectOption('mysql8.0')
      await page.getByTestId('rds-pg-create-submit').click()

      await expect(page).toHaveURL(
        new RegExp(`/rds/parameter-groups/db/${name}$`),
      )
      await expect(page.getByRole('heading', { name })).toBeVisible({
        timeout: 15000,
      })

      await page.goto('/rds/parameter-groups')
      await expect(page.getByRole('link', { name, exact: true })).toBeVisible({
        timeout: 15000,
      })

      aws([
        'rds',
        'modify-db-parameter-group',
        '--db-parameter-group-name',
        name,
        '--parameters',
        'ParameterName=max_connections,ParameterValue=120,ApplyMethod=immediate',
      ])

      await page.getByRole('link', { name, exact: true }).click()
      await expect(page.getByTestId('rds-parameters-table')).toBeVisible()
      await expect(page.getByText('max_connections')).toBeVisible({
        timeout: 15000,
      })

      await page.getByRole('link', { name: 'Edit', exact: true }).click()
      await expect(page).toHaveURL(/\/edit$/)
      await expect(page.getByTestId('rds-edit-parameters-table')).toBeVisible()
      const valueInput = page.getByTestId('rds-param-value-max_connections')
      await expect(valueInput).toBeVisible()
      await valueInput.fill('150')
      await page.getByTestId('rds-param-save').click()
      await expect(page).toHaveURL(
        new RegExp(`/rds/parameter-groups/db/${name}$`),
      )
      await expect(page.getByText('150')).toBeVisible({ timeout: 15000 })
    } finally {
      deletePg(name)
    }
  })
})
