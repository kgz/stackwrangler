import { expect, test } from '@playwright/test'

test.describe('IAM console + AccessDenied lab', () => {
  test('lists users and AccessDenied lab shows denial', async ({ page }) => {
    await page.goto('/iam')
    await expect(page.getByRole('heading', { name: 'Users', exact: true })).toBeVisible()
    await page
      .getByRole('navigation', { name: 'Favorite service folders' })
      .getByRole('button', { name: 'Security' })
      .click()
    await expect(page.getByRole('link', { name: /IAM/ }).first()).toBeVisible()

    await page.getByRole('button', { name: 'Run AccessDenied lab' }).click()
    await expect(
      page.getByRole('status').filter({ hasText: 'AccessDenied' }),
    ).toBeVisible({ timeout: 45_000 })
    await expect(page.getByText('Failed to fetch')).toHaveCount(0)
  })
})
