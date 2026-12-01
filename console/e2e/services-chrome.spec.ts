import { expect, test, type Page } from '@playwright/test'

const lists: Array<{
  path: string
  heading: string | RegExp
  columns: string[]
  disabled: string[]
  enabledLinks?: string[]
}> = [
  {
    path: '/iam',
    heading: 'Users',
    columns: ['User name', 'Groups', 'Last activity', 'MFA'],
    disabled: ['Delete', 'Create user'],
  },
  {
    path: '/lambda',
    heading: 'Functions',
    columns: ['Function name', 'Package type', 'Runtime', 'Last modified'],
    disabled: ['Actions ▾'],
    enabledLinks: ['Create function'],
  },
  {
    path: '/logs',
    heading: 'Log groups',
    columns: ['Log group', 'Retention', 'Stored bytes', 'Metric filters'],
    disabled: ['Actions ▾'],
    enabledLinks: ['Create log group'],
  },
  {
    path: '/stepfunctions',
    heading: 'State machines',
    columns: ['Name', 'Type', 'Creation date'],
    disabled: ['Actions ▾'],
    enabledLinks: ['Create state machine'],
  },
  {
    path: '/secretsmanager',
    heading: 'Secrets',
    columns: ['Name', 'Description', 'Last retrieved', 'Created on'],
    disabled: ['Delete', 'Rotate'],
    enabledLinks: ['Store a new secret'],
  },
  {
    path: '/kinesis',
    heading: 'Data streams',
    columns: ['Name', 'Status', 'Capacity mode', 'Monitoring', 'Created'],
    disabled: ['Delete'],
    enabledLinks: ['Create data stream'],
  },
  {
    path: '/sqs',
    heading: 'Queues',
    columns: [
      'Name',
      'Type',
      'Created',
      'Messages available',
      'Messages in flight',
    ],
    disabled: ['Delete'],
    enabledLinks: ['Create queue'],
  },
  {
    path: '/events',
    heading: 'Rules',
    columns: ['Name', 'Status', 'Event bus', 'Type', 'Updated'],
    disabled: ['Delete'],
    enabledLinks: ['Create rule'],
  },
  {
    path: '/events/buses',
    heading: 'Event buses',
    columns: ['Name', 'Type', 'Description'],
    disabled: ['Delete'],
    enabledLinks: ['Create event bus'],
  },
  {
    path: '/fms',
    heading: 'Security policies',
    columns: [
      'Policy name',
      'Policy type',
      'Resource type',
      'Remediation',
      'Status',
    ],
    disabled: ['Delete', 'Create policy'],
  },
  {
    path: '/kms',
    heading: 'Customer managed keys',
    columns: [
      'Alias',
      'Key ID',
      'Status',
      'Key spec',
      'Key usage',
      'Creation date',
    ],
    disabled: [],
    enabledLinks: ['Create key'],
  },
  {
    path: '/acm',
    heading: 'Certificates',
    columns: [
      'Domain name',
      'Type',
      'Status',
      'In use?',
      'Renewal eligibility',
    ],
    disabled: ['Request', 'Import', 'Delete'],
  },
  {
    path: '/sns',
    heading: 'Topics',
    columns: ['Name', 'Type', 'ARN'],
    disabled: ['Delete'],
    enabledLinks: ['Create topic'],
  },
  {
    path: '/dynamodb',
    heading: 'Tables',
    columns: [
      'Name',
      'Status',
      'Partition key',
      'Sort key',
      'Indexes',
      'Capacity mode',
    ],
    disabled: ['Create table'],
  },
  {
    path: '/apigateway',
    heading: 'APIs',
    columns: ['Name', 'API ID', 'Created date', 'Endpoint'],
    disabled: ['Delete', 'Create'],
  },
  {
    path: '/apigateway/rest-apis',
    heading: 'APIs',
    columns: [
      'Name',
      'API ID',
      'Description',
      'Created date',
      'Protocol',
      'Endpoint',
    ],
    disabled: ['Delete'],
    enabledLinks: ['Create'],
  },
  {
    path: '/cloudformation',
    heading: /^Stacks/,
    columns: ['Stack name', 'Status', 'Created time', 'Description'],
    // Update ▾ stays disabled until a row is selected (title Select a row); Create is a link.
    disabled: ['Update ▾', 'Stack actions ▾'],
    enabledLinks: ['Create stack ▾'],
  },
  {
    path: '/cloudformation/stacksets',
    heading: 'StackSets',
    columns: [
      'StackSet name',
      'Description',
      'Status',
      'Permission model',
    ],
    disabled: ['Create StackSet'],
  },
  {
    path: '/transfer',
    heading: 'Servers',
    columns: ['Server ID', 'Protocol', 'Endpoint type', 'State', 'Users'],
    disabled: [],
  },
  {
    path: '/rds',
    heading: 'Databases',
    columns: ['DB identifier', 'Role', 'Engine', 'Region & AZ', 'Size', 'VPC'],
    disabled: ['Actions ▾'],
  },
  {
    path: '/rds/parameter-groups',
    heading: 'Parameter groups',
    columns: ['Name', 'Description', 'Family', 'Type'],
    disabled: ['Actions ▾'],
    enabledLinks: ['Create parameter group'],
  },
  {
    path: '/ecs',
    heading: 'Clusters',
    columns: ['Cluster name', 'Registered container instances', 'Tasks running'],
    disabled: ['Delete Cluster'],
    enabledLinks: ['Create Cluster'],
  },
  {
    path: '/ec2',
    heading: 'Instances',
    columns: ['Name', 'Instance ID', 'Instance state', 'Private IPv4'],
    disabled: ['Instance state ▾', 'Actions ▾', 'Launch instance'],
  },
  {
    path: '/ec2/vpcs',
    heading: 'Your VPCs',
    columns: ['VPC ID', 'IPv4 CIDR', 'DHCP option set', 'Owner ID'],
    disabled: ['Actions ▾', 'Create VPC'],
  },
  {
    path: '/ec2/load-balancers',
    heading: 'Load balancers',
    columns: ['Name', 'DNS name', 'Availability Zones', 'Date created'],
    disabled: ['Actions ▾', 'Create load balancer'],
  },
  {
    path: '/route53/hosted-zones',
    heading: 'Hosted zones',
    columns: [
      'Hosted zone name',
      'Type',
      'Record count',
      'Description',
      'Hosted zone ID',
    ],
    disabled: ['Actions ▾', 'Create hosted zone'],
  },
]

async function expectDisabledControlsExplained(page: Page) {
  const titles = await page
    .locator('.aws-main button[disabled]:not(.aws-pager button)')
    .evaluateAll((els) => els.map((el) => el.getAttribute('title')))
  for (const t of titles) {
    expect([
      'To implement',
      'Select a row',
      'Create a Lambda function first',
      // wired RefreshButton while a list fetch is in flight
      'Refresh',
    ]).toContain(t)
  }
}

test.describe('Built service list chrome (#349)', () => {
  for (const spec of lists) {
    test(`${spec.path} matches mock chrome`, async ({ page }) => {
      await page.goto(spec.path)
      await expect(
        page.getByRole('heading', { level: 1, name: spec.heading }),
      ).toBeVisible()
      await expect(page.locator('.aws-card .aws-table').first()).toBeVisible()
      for (const col of spec.columns) {
        await expect(
          page.locator('.aws-table th').filter({ hasText: col }).first(),
        ).toBeVisible()
      }
      for (const label of spec.disabled) {
        const btn = page
          .locator('.aws-main button.btn')
          .filter({ hasText: new RegExp(`^${label}$`) })
          .first()
        await expect(btn).toBeDisabled()
        const title = await btn.getAttribute('title')
        expect(['To implement', 'Select a row']).toContain(title)
      }
      for (const label of spec.enabledLinks ?? []) {
        await expect(
          page.getByRole('link', { name: label, exact: true }),
        ).toBeVisible()
      }
      await expectDisabledControlsExplained(page)
    })
  }

  test('sidebar highlights the active service page', async ({ page }) => {
    await page.goto('/ec2/vpcs')
    await expect(
      page.locator('.aws-sidebar a[aria-current="page"]'),
    ).toContainText('VPCs')
  })
})
