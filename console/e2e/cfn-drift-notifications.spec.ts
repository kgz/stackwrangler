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

test.describe('CloudFormation drift + notification chrome (#564)', () => {
  test('create form shows disabled notification ARN field', async ({ page }) => {
    await page.goto('/cloudformation')
    await expect(
      page.getByRole('heading', { name: /^Stacks \(/ }),
    ).toBeVisible()
    await page.locator('.aws-main a.btn-primary', { hasText: 'Create stack' }).click()
    await expect(
      page.getByRole('heading', { name: 'Create stack', exact: true }),
    ).toBeVisible()

    const section = page.getByTestId('cfn-create-notifications')
    await expect(section).toBeVisible()
    await expect(section.getByText('Notification options — SNS topic ARN')).toBeVisible()
    const arn = page.getByTestId('cfn-create-notification-arn')
    await expect(arn).toBeDisabled()
    await expect(arn).toHaveAttribute('title', 'To implement')
  })

  test('stack detail shows drift status, notifications, disabled drift actions', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const ts = Date.now()
    const stack = `e2e-cfn-drift-${ts}`
    const template = JSON.stringify({
      AWSTemplateFormatVersion: '2010-09-09',
      Description: 'e2e cfn drift chrome',
      Resources: {
        DemoTopic: { Type: 'AWS::SNS::Topic' },
      },
    })

    aws(['cloudformation', 'create-stack', '--stack-name', stack, '--template-body', template])
    try {
      for (let i = 0; i < 60; i++) {
        const st = aws([
          'cloudformation',
          'describe-stacks',
          '--stack-name',
          stack,
          '--query',
          'Stacks[0].StackStatus',
          '--output',
          'text',
        ]).trim()
        if (st.endsWith('_COMPLETE') || st.endsWith('_FAILED')) break
        await new Promise((r) => setTimeout(r, 2000))
      }

      await page.goto(`/cloudformation/stacks/${encodeURIComponent(stack)}`)
      await expect(page.getByRole('heading', { name: stack })).toBeVisible({
        timeout: 15000,
      })

      await expect(page.getByTestId('cfn-drift-status')).toHaveText('NOT_CHECKED')
      await expect(page.getByTestId('cfn-drift-last-check')).toBeVisible()

      const notifications = page.getByTestId('cfn-notification-arns')
      await expect(notifications).toBeVisible()
      await expect(notifications.getByText('No notifications configured')).toBeVisible()
      const add = page.getByTestId('cfn-add-notification')
      await expect(add).toBeDisabled()
      await expect(add).toHaveAttribute('title', 'To implement')

      await page.getByTestId('cfn-stack-actions').click()
      await expect(page.getByTestId('cfn-stack-actions-menu')).toBeVisible()
      for (const id of ['cfn-detect-drift', 'cfn-view-drift']) {
        const item = page.getByTestId(id)
        await expect(item).toBeDisabled()
        await expect(item).toHaveAttribute('title', 'To implement')
      }
      await expect(page.getByTestId('cfn-detect-drift')).toHaveText('Detect drift')
      await expect(page.getByTestId('cfn-view-drift')).toHaveText('View drift results')
    } finally {
      try {
        aws(['cloudformation', 'delete-stack', '--stack-name', stack])
      } catch {
        /* ignore */
      }
    }
  })
})
