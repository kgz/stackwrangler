import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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

function deleteQuiet(policyId: string) {
  try {
    aws(['fms', 'delete-policy', '--policy-id', policyId])
  } catch {
    /* ignore */
  }
}

test.describe('Firewall Manager policies UI (#439)', () => {
  test('lists a seeded FMS policy and opens detail', async ({ page }) => {
    const ts = Date.now()
    const name = `e2e-fms-ui-${ts}`
    const policyFile = join(tmpdir(), `e2e-fms-${ts}.json`)
    let policyId = ''
    try {
      writeFileSync(
        policyFile,
        JSON.stringify({
          PolicyName: name,
          RemediationEnabled: false,
          ExcludeResourceTags: false,
          ResourceType: 'AWS::EC2::Instance',
          SecurityServicePolicyData: {
            Type: 'WAFV2',
            ManagedServiceData: '{"type":"WAFV2"}',
          },
        }),
      )
      const created = JSON.parse(
        aws([
          'fms',
          'put-policy',
          '--policy',
          `file://${policyFile}`,
          '--output',
          'json',
        ]),
      )
      policyId = created.Policy.PolicyId

      await page.goto('/fms')
      await expect(
        page.getByRole('heading', { level: 1, name: 'Security policies' }),
      ).toBeVisible()
      await expect(page.getByTestId('fms-policies-table')).toBeVisible()
      await expect(
        page.getByRole('link', { name, exact: true }),
      ).toBeVisible({ timeout: 15000 })
      await expect(
        page.getByRole('button', { name: 'Create policy' }),
      ).toBeDisabled()
      await expect(
        page.getByRole('button', { name: 'Create policy' }),
      ).toHaveAttribute('title', 'To implement')
      await expect(page.getByTestId('fms-delete')).toBeDisabled()
      await expect(page.getByTestId('fms-delete')).toHaveAttribute(
        'title',
        'Select a row',
      )

      await page.getByRole('link', { name, exact: true }).click()
      await expect(
        page.getByRole('heading', { level: 1, name }),
      ).toBeVisible({ timeout: 15000 })
      await expect(page.getByTestId('fms-back-list')).toBeVisible()
      await expect(page.getByText(policyId, { exact: true })).toBeVisible()
      await expect(page.getByTestId('fms-detail-edit')).toBeDisabled()
      await expect(page.getByTestId('fms-detail-delete')).toBeDisabled()
      await page.getByTestId('fms-tab-settings').click()
      await expect(page.getByText('WAFV2').first()).toBeVisible()
    } finally {
      try {
        unlinkSync(policyFile)
      } catch {
        /* ignore */
      }
      if (policyId) deleteQuiet(policyId)
    }
  })
})
