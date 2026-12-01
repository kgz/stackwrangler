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

test.describe('ACM certificates UI (#333)', () => {
  test('lists a seeded certificate and opens detail', async ({ page }) => {
    const ts = Date.now()
    const domain = `e2e-acm-${ts}.example.test`
    let certArn = ''
    try {
      certArn = aws([
        'acm',
        'request-certificate',
        '--domain-name',
        domain,
        '--validation-method',
        'DNS',
        '--query',
        'CertificateArn',
        '--output',
        'text',
      ]).trim()

      const certId = certArn.split('/').pop() ?? ''
      expect(certId.length).toBeGreaterThan(0)

      await page.goto('/acm')
      await expect(
        page.getByRole('heading', { level: 1, name: 'Certificates' }),
      ).toBeVisible()
      await expect(page.getByTestId('acm-certificates-table')).toBeVisible()
      await expect(page.getByRole('link', { name: domain })).toBeVisible({
        timeout: 15000,
      })
      await expect(page.getByRole('button', { name: 'Request' })).toBeDisabled()
      await expect(page.getByRole('button', { name: 'Request' })).toHaveAttribute(
        'title',
        'To implement',
      )
      await expect(page.getByRole('button', { name: 'Import' })).toBeDisabled()
      await expect(page.getByRole('button', { name: 'Import' })).toHaveAttribute(
        'title',
        'To implement',
      )
      await expect(page.getByRole('button', { name: 'Delete' })).toBeDisabled()

      await page.getByRole('link', { name: domain }).click()
      await expect(page).toHaveURL(new RegExp(`/acm/certificates/${certId}`))
      await expect(
        page.getByRole('heading', { level: 1, name: domain }),
      ).toBeVisible({ timeout: 15000 })
      await expect(page.getByText(certArn, { exact: true })).toBeVisible()
      await expect(page.getByTestId('acm-detail-request')).toBeDisabled()
      await expect(page.getByTestId('acm-detail-request')).toHaveAttribute(
        'title',
        'To implement',
      )
      await expect(page.getByTestId('acm-detail-import')).toBeDisabled()
      await expect(page.getByTestId('acm-back-list')).toBeVisible()
    } finally {
      if (certArn) {
        try {
          aws(['acm', 'delete-certificate', '--certificate-arn', certArn])
        } catch {
          /* ignore */
        }
      }
    }
  })
})
