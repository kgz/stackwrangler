import { expect, test, type Page } from '@playwright/test'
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
  ).trim()
}

function tryAws(args: string[]) {
  try {
    aws(args)
  } catch {
    /* ignore */
  }
}

async function expectDecodedPath(page: Page, path: string) {
  await expect
    .poll(() => {
      const url = new URL(page.url())
      return decodeURIComponent(url.pathname)
    })
    .toBe(path)
}

test.describe('Transfer connectors console (#313)', () => {
  const ts = Date.now()
  const roleName = `e2e-xfer-conn-role-${ts}`
  const secretName = `e2e/transfer-connector/${ts}/sftp`
  const seededUrl = 'sftp://sftp:22'
  let roleArn = ''
  let secretId = ''
  let seededConnectorId = ''
  const createdIds: string[] = []

  test.beforeAll(() => {
    aws([
      'iam',
      'create-role',
      '--role-name',
      roleName,
      '--assume-role-policy-document',
      JSON.stringify({
        Version: '2012-10-17',
        Statement: [
          {
            Effect: 'Allow',
            Principal: { Service: 'transfer.amazonaws.com' },
            Action: 'sts:AssumeRole',
          },
        ],
      }),
    ])
    roleArn = aws([
      'iam',
      'get-role',
      '--role-name',
      roleName,
      '--query',
      'Role.Arn',
      '--output',
      'text',
    ])
    secretId = aws([
      'secretsmanager',
      'create-secret',
      '--name',
      secretName,
      '--secret-string',
      JSON.stringify({
        Username: 'stackwrangler',
        Password: 'stackwranglerpass',
      }),
      '--query',
      'ARN',
      '--output',
      'text',
    ])
    seededConnectorId = aws([
      'transfer',
      'create-connector',
      '--url',
      seededUrl,
      '--access-role',
      roleArn,
      '--sftp-config',
      `UserSecretId=${secretId},TrustedHostKeys=ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDemoE2eHostKeyForTransferConnectors`,
      '--query',
      'ConnectorId',
      '--output',
      'text',
    ])
  })

  test.afterAll(() => {
    for (const id of [...createdIds, seededConnectorId]) {
      if (id) tryAws(['transfer', 'delete-connector', '--connector-id', id])
    }
    if (secretId) {
      tryAws([
        'secretsmanager',
        'delete-secret',
        '--secret-id',
        secretId,
        '--force-delete-without-recovery',
      ])
    }
    tryAws(['iam', 'delete-role', '--role-name', roleName])
  })

  test('lists CLI-created connector fields and opens detail', async ({
    page,
  }) => {
    await page.goto('/transfer/connectors')
    await expect(
      page.getByRole('heading', { level: 1, name: 'Connectors' }),
    ).toBeVisible()
    await expect(page.getByTestId('transfer-connectors-table')).toBeVisible()
    await expect(page.getByTestId('transfer-connector-create')).toBeVisible()
    await expect(page.getByTestId('transfer-connector-delete')).toBeDisabled()
    await expect(page.getByTestId('transfer-connector-delete')).toHaveAttribute(
      'title',
      'Select a row',
    )

    await expect(
      page.getByRole('link', { name: seededConnectorId, exact: true }),
    ).toBeVisible({ timeout: 15000 })
    await expect(page.getByText(seededUrl).first()).toBeVisible()
    await expect(page.getByText(roleName).first()).toBeVisible()
    await expect(page.getByText(secretName).first()).toBeVisible()
    await expect(page.getByText('1', { exact: true }).first()).toBeVisible()

    await page
      .getByRole('link', { name: seededConnectorId, exact: true })
      .click()
    await expectDecodedPath(
      page,
      `/transfer/connectors/${seededConnectorId}`,
    )
    await expect(
      page.getByRole('heading', { level: 1, name: seededConnectorId }),
    ).toBeVisible()
    await expect(page.getByTestId('transfer-connector-detail')).toBeVisible()
    await expect(page.getByTestId('transfer-connector-test')).toBeEnabled()
    await expect(page.getByTestId('transfer-connector-delete')).toBeEnabled()
    await expect(page.getByText(seededUrl).first()).toBeVisible()
    await expect(page.getByText(roleArn).first()).toBeVisible()
    await expect(page.getByText(secretName).first()).toBeVisible()
    await expect(
      page.getByText('ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDemoE2eHostKeyForTransferConnectors'),
    ).toBeVisible()
  })

  test('creates, tests connection, and deletes from the UI', async ({
    page,
  }) => {
    const createUrl = `sftp://sftp:2222`
    await page.goto('/transfer/connectors')
    await page.getByTestId('transfer-connector-create').click()
    await expectDecodedPath(page, '/transfer/connectors/create')
    await expect(
      page.getByRole('heading', { level: 1, name: 'Create connector' }),
    ).toBeVisible()

    await page.getByTestId('transfer-connector-url').fill(createUrl)
    await page.getByTestId('transfer-connector-access-role').fill(roleArn)
    await page.getByTestId('transfer-connector-secret').fill(secretId)
    await page
      .getByTestId('transfer-connector-host-keys')
      .fill(
        'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQCCreateConnectorHostKeyE2e',
      )
    await page.getByTestId('transfer-connector-create-submit').click()

    await expect
      .poll(() => {
        const url = new URL(page.url())
        return decodeURIComponent(url.pathname)
      })
      .toMatch(/^\/transfer\/connectors\/c-/)

    const createdPath = decodeURIComponent(new URL(page.url()).pathname)
    const createdId = createdPath.split('/').pop() ?? ''
    expect(createdId.startsWith('c-')).toBeTruthy()
    createdIds.push(createdId)

    await expect(
      page.getByRole('heading', { level: 1, name: createdId }),
    ).toBeVisible()
    await expect(page.getByText(createUrl).first()).toBeVisible()

    await page.getByTestId('transfer-connector-test').click()
    await expect(
      page.getByText(/Test connection:/i).first(),
    ).toBeVisible({ timeout: 20000 })

    await page.getByTestId('transfer-connector-delete').click()
    await expectDecodedPath(page, '/transfer/connectors')
    await expect(
      page.getByRole('link', { name: createdId, exact: true }),
    ).toHaveCount(0)
  })
})
