import { expect, test } from '@playwright/test'

test.describe('Lambda create + code editor', () => {
  test('create function, format code, deploy', async ({ page }) => {
    test.setTimeout(180_000)
    const name = `awsbox-ui-create-${Date.now()}`

    await page.goto('/lambda')
    await expect(
      page.getByRole('heading', { name: 'Functions', exact: true }),
    ).toBeVisible()

    await page.getByRole('link', { name: 'Create function' }).click()
    await expect(
      page.getByRole('heading', { name: 'Create function', exact: true }),
    ).toBeVisible()

    await page.getByTestId('lambda-create-name').fill(name)
    await page.getByTestId('lambda-create-submit').click()

    await expect(
      page.getByRole('heading', { name, exact: true }),
    ).toBeVisible({ timeout: 90_000 })

    await page.getByTestId('lambda-tab-code').click()
    const editor = page.locator('.monaco-editor').first()
    await expect(editor).toBeVisible({ timeout: 60_000 })

    const textarea = page.locator('.monaco-editor textarea').first()
    await textarea.click()
    await page.keyboard.press(
      process.platform === 'darwin' ? 'Meta+KeyA' : 'Control+KeyA',
    )
    const messy =
      'exports.handler=async(event)=>{return{statusCode:200,body:"ok"}}'
    await page.keyboard.insertText(messy)

    await page.getByTestId('lambda-format-code').click()
    await expect(
      page.getByRole('status').filter({ hasText: 'Formatted source' }),
    ).toBeVisible({ timeout: 30_000 })
    // Minified one-liner should expand across multiple Monaco view lines.
    await expect(page.locator('.view-line')).not.toHaveCount(1, {
      timeout: 10_000,
    })

    await page.getByTestId('lambda-deploy-code').click()
    await expect(
      page.getByRole('status').filter({ hasText: `Deployed` }),
    ).toBeVisible({ timeout: 90_000 })
  })
})
