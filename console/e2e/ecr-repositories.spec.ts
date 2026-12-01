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

function deleteQuiet(name: string) {
  try {
    aws(['ecr', 'delete-repository', '--repository-name', name, '--force'])
  } catch {
    /* ignore */
  }
}

test.describe('ECR private repositories UI (#822)', () => {
  test('lists a seeded repository and opens detail', async ({ page }) => {
    const ts = Date.now()
    const name = `e2e-ecr-ui-${ts}`
    try {
      aws(['ecr', 'create-repository', '--repository-name', name])

      await page.goto('/ecr')
      await expect(
        page.getByRole('heading', { level: 1, name: 'Private repositories' }),
      ).toBeVisible()
      await expect(page.getByTestId('ecr-repositories-table')).toBeVisible()
      await expect(
        page.getByRole('link', { name, exact: true }),
      ).toBeVisible({ timeout: 15000 })
      await expect(page.getByTestId('ecr-create')).toBeVisible()
      await expect(page.getByTestId('ecr-delete')).toBeDisabled()
      await expect(page.getByTestId('ecr-delete')).toHaveAttribute(
        'title',
        'Select a row',
      )

      await page.getByRole('link', { name, exact: true }).click()
      await expect(page).toHaveURL(
        new RegExp(`/ecr/repositories/${name}$`),
      )
      await expect(
        page.getByRole('heading', { level: 1, name }),
      ).toBeVisible()
      await expect(page.getByTestId('ecr-tab-details')).toBeVisible()
      await expect(page.getByText('Repository URI').first()).toBeVisible()
      await expect(page.getByTestId('ecr-back-list')).toBeVisible()
      await expect(page.getByTestId('ecr-detail-delete')).toBeEnabled()
      await expect(page.getByTestId('ecr-push-commands')).toBeEnabled()
    } finally {
      deleteQuiet(name)
    }
  })

  test('creates a repository from the console and deletes it', async ({
    page,
  }) => {
    const name = `e2e-ecr-create-${Date.now()}`
    try {
      await page.goto('/ecr')
      await page.getByTestId('ecr-create').click()
      await expect(page).toHaveURL(/\/ecr\/create$/)
      await expect(
        page.getByRole('heading', { level: 1, name: 'Create repository' }),
      ).toBeVisible()

      await page.getByTestId('ecr-create-name').fill(name)
      await page.getByTestId('ecr-mutability-immutable').check()
      await page.getByTestId('ecr-scan-on-push').uncheck()
      await page.getByTestId('ecr-create-submit').click()

      await expect(page).toHaveURL(
        new RegExp(`/ecr/repositories/${name}$`),
        { timeout: 15000 },
      )
      await expect(
        page.getByRole('heading', { level: 1, name }),
      ).toBeVisible()
      await expect(page.getByText('Immutable').first()).toBeVisible()

      await page.getByTestId('ecr-push-commands').click()
      await expect(page.getByTestId('ecr-push-modal')).toBeVisible()
      await expect(page.getByTestId('ecr-push-cmd-login')).toContainText(
        'get-login-password',
      )
      await expect(page.getByTestId('ecr-push-cmd-push')).toContainText(name)
      await page.getByTestId('ecr-push-close').click()

      await page.getByTestId('ecr-detail-delete').click()
      await expect(page.getByTestId('ecr-delete-modal')).toBeVisible()
      await page.getByTestId('ecr-confirm-delete').click()
      await expect(page).toHaveURL(/\/ecr$/, { timeout: 15000 })
      await page
        .getByPlaceholder('Filter repositories by name or URI')
        .fill(name)
      await expect(page.getByText('No private repositories')).toBeVisible({
        timeout: 15000,
      })
    } finally {
      deleteQuiet(name)
    }
  })

  test('deletes a selected repository from the list', async ({ page }) => {
    const name = `e2e-ecr-list-del-${Date.now()}`
    try {
      aws(['ecr', 'create-repository', '--repository-name', name])
      await page.goto('/ecr')
      await expect(
        page.getByRole('link', { name, exact: true }),
      ).toBeVisible({ timeout: 15000 })

      await page
        .locator('tr.selectable', { hasText: name })
        .getByRole('radio')
        .check()
      await expect(page.getByTestId('ecr-delete')).toBeEnabled()
      await page.getByTestId('ecr-delete').click()
      await page.getByTestId('ecr-force-delete').check()
      await page.getByTestId('ecr-confirm-delete').click()

      await page
        .getByPlaceholder('Filter repositories by name or URI')
        .fill(name)
      await expect(page.getByText('No private repositories')).toBeVisible({
        timeout: 15000,
      })
    } finally {
      deleteQuiet(name)
    }
  })

  test('empty state when no repositories match', async ({ page }) => {
    const missing = `e2e-ecr-empty-${Date.now()}-missing`
    await page.goto('/ecr')
    await expect(
      page.getByRole('heading', { level: 1, name: 'Private repositories' }),
    ).toBeVisible()
    await page
      .getByPlaceholder('Filter repositories by name or URI')
      .fill(missing)
    await expect(page.getByText('No private repositories')).toBeVisible({
      timeout: 15000,
    })
    await expect(
      page.getByText(
        'You do not have any private repositories in this region.',
      ),
    ).toBeVisible()
    await expect(page.getByTestId('ecr-create')).toBeVisible()
  })
})
