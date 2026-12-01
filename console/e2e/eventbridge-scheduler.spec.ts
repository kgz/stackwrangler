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

function deleteScheduleQuiet(name: string, group: string) {
  try {
    aws([
      'scheduler',
      'delete-schedule',
      '--name',
      name,
      '--group-name',
      group,
    ])
  } catch {
    /* ignore */
  }
}

function deleteGroupQuiet(name: string) {
  try {
    aws(['scheduler', 'delete-schedule-group', '--name', name])
  } catch {
    /* ignore */
  }
}

test.describe('EventBridge Scheduler console (#670)', () => {
  test('lists schedule groups and schedules', async ({ page }) => {
    const ts = Date.now()
    const group = `e2e-sched-group-${ts}`
    const schedule = `e2e-sched-${ts}`
    const queue = `e2e-sched-q-${ts}`
    let queueUrl = ''
    let roleArn = ''

    try {
      aws(['scheduler', 'create-schedule-group', '--name', group])
      const qOut = aws(['sqs', 'create-queue', '--queue-name', queue])
      queueUrl = JSON.parse(qOut).QueueUrl as string
      const qAttrs = JSON.parse(
        aws([
          'sqs',
          'get-queue-attributes',
          '--queue-url',
          queueUrl,
          '--attribute-names',
          'QueueArn',
        ]),
      )
      const queueArn = qAttrs.Attributes.QueueArn as string

      const trust =
        '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"scheduler.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
      const roleName = `e2e-sched-role-${ts}`
      const roleOut = aws([
        'iam',
        'create-role',
        '--role-name',
        roleName,
        '--assume-role-policy-document',
        trust,
      ])
      roleArn = JSON.parse(roleOut).Role.Arn as string
      aws([
        'iam',
        'put-role-policy',
        '--role-name',
        roleName,
        '--policy-name',
        'sqs-send',
        '--policy-document',
        JSON.stringify({
          Version: '2012-10-17',
          Statement: [
            {
              Effect: 'Allow',
              Action: 'sqs:SendMessage',
              Resource: queueArn,
            },
          ],
        }),
      ])

      const at = new Date(Date.now() + 3600_000)
        .toISOString()
        .replace(/\.\d{3}Z$/, '')
      aws([
        'scheduler',
        'create-schedule',
        '--name',
        schedule,
        '--group-name',
        group,
        '--schedule-expression',
        `at(${at})`,
        '--flexible-time-window',
        'Mode=OFF',
        '--target',
        `Arn=${queueArn},RoleArn=${roleArn},Input="e2e"`,
      ])

      await page.goto('/events/schedule-groups')
      await expect(
        page.getByTestId('eventbridge-scheduler-schedule-groups-table'),
      ).toBeVisible()
      await expect(page.getByText(group, { exact: true })).toBeVisible()

      await page.goto('/events/schedules')
      await expect(
        page.getByTestId('eventbridge-scheduler-schedules-table'),
      ).toBeVisible()
      await expect(page.getByText(schedule, { exact: true })).toBeVisible()
      await expect(page.getByText(group, { exact: true }).first()).toBeVisible()

      await expect(
        page.getByRole('button', { name: 'Create schedule' }),
      ).toBeDisabled()
      await expect(
        page.getByRole('button', { name: 'Create schedule' }),
      ).toHaveAttribute('title', 'To implement')
    } finally {
      deleteScheduleQuiet(schedule, group)
      deleteGroupQuiet(group)
      if (queueUrl) {
        try {
          aws(['sqs', 'delete-queue', '--queue-url', queueUrl])
        } catch {
          /* ignore */
        }
      }
      if (roleArn) {
        const roleName = roleArn.split('/').pop() ?? ''
        try {
          aws([
            'iam',
            'delete-role-policy',
            '--role-name',
            roleName,
            '--policy-name',
            'sqs-send',
          ])
        } catch {
          /* ignore */
        }
        try {
          aws(['iam', 'delete-role', '--role-name', roleName])
        } catch {
          /* ignore */
        }
      }
    }
  })

  test('empty schedules and schedule groups render', async ({ page }) => {
    await page.goto('/events/schedules')
    await expect(
      page.getByTestId('eventbridge-scheduler-schedules-table'),
    ).toBeVisible()
    await page.goto('/events/schedule-groups')
    await expect(
      page.getByTestId('eventbridge-scheduler-schedule-groups-table'),
    ).toBeVisible()
  })
})
