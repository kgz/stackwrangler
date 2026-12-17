export type AppId =
  | 's3'
  | 'iam'
  | 'lambda'
  | 'logs'
  | 'apigw'
  | 'cfn'
  | 'transfer'
  | 'rds'
  | 'ecs'
  | 'ec2'
  | 'sfn'
  | 'secretsmanager'
  | 'kinesis'
  | 'sqs'
  | 'eventbridge'
  | 'kms'
  | 'sns'
  | 'dynamodb'
  | 'ecr'
  | 'wafv2'
  | 'fms'
  | 'cloudtrail'
  | 'networkfirewall'
  | 'acm'
  | 'route53'
  | 'architecture'

export type ServiceDef = {
  id: AppId
  abbr: string
  name: string
  desc: string
  to: string
}

export const SERVICES: ServiceDef[] = [
  { id: 's3', abbr: 'S3', name: 'S3', desc: 'Scalable Storage in the Cloud', to: '/' },
  { id: 'iam', abbr: 'IAM', name: 'IAM', desc: 'Manage access to StackWrangler resources', to: '/iam' },
  { id: 'lambda', abbr: 'λ', name: 'Lambda', desc: 'Run code without thinking about servers', to: '/lambda' },
  { id: 'apigw', abbr: 'API', name: 'API Gateway', desc: 'Build, deploy and manage APIs', to: '/apigateway' },
  { id: 'logs', abbr: 'CW', name: 'CloudWatch', desc: 'Monitor logs and metrics', to: '/logs' },
  { id: 'cfn', abbr: 'CFN', name: 'CloudFormation', desc: 'Model and provision resources', to: '/cloudformation' },
  { id: 'transfer', abbr: 'TF', name: 'Transfer Family', desc: 'Managed SFTP, FTPS and FTP', to: '/transfer' },
  { id: 'rds', abbr: 'RDS', name: 'RDS', desc: 'Managed relational databases', to: '/rds' },
  { id: 'ecs', abbr: 'ECS', name: 'Elastic Container Service', desc: 'Run containerized applications', to: '/ecs' },
  { id: 'ec2', abbr: 'EC2', name: 'EC2', desc: 'Virtual servers in the cloud', to: '/ec2' },
  {
    id: 'sfn',
    abbr: 'SFN',
    name: 'Step Functions',
    desc: 'Coordinate distributed applications',
    to: '/stepfunctions',
  },
  {
    id: 'secretsmanager',
    abbr: 'SM',
    name: 'Secrets Manager',
    desc: 'Manage secrets and credentials',
    to: '/secretsmanager',
  },
  {
    id: 'kinesis',
    abbr: 'KIN',
    name: 'Kinesis',
    desc: 'Real-time data streams',
    to: '/kinesis',
  },
  {
    id: 'sqs',
    abbr: 'SQS',
    name: 'SQS',
    desc: 'Managed message queues',
    to: '/sqs',
  },
  {
    id: 'eventbridge',
    abbr: 'EB',
    name: 'EventBridge',
    desc: 'Event bus and rules',
    to: '/events',
  },
  {
    id: 'kms',
    abbr: 'KMS',
    name: 'Key Management Service',
    desc: 'Create and manage encryption keys',
    to: '/kms',
  },
  {
    id: 'sns',
    abbr: 'SNS',
    name: 'SNS',
    desc: 'Pub/sub notifications',
    to: '/sns',
  },
  {
    id: 'dynamodb',
    abbr: 'DDB',
    name: 'DynamoDB',
    desc: 'NoSQL key-value and document store',
    to: '/dynamodb',
  },
  {
    id: 'ecr',
    abbr: 'ECR',
    name: 'ECR',
    desc: 'Store and manage container images',
    to: '/ecr',
  },
  {
    id: 'wafv2',
    abbr: 'WAF',
    name: 'AWS WAF',
    desc: 'Web ACLs and associations',
    to: '/wafv2',
  },
  {
    id: 'fms',
    abbr: 'FMS',
    name: 'Firewall Manager',
    desc: 'Security policies across accounts',
    to: '/fms',
  },
  {
    id: 'cloudtrail',
    abbr: 'CT',
    name: 'CloudTrail',
    desc: 'API call log (local CloudTrail-lite)',
    to: '/cloudtrail',
  },
  {
    id: 'networkfirewall',
    abbr: 'NFW',
    name: 'Network Firewall',
    desc: 'VPC network traffic filtering (control plane)',
    to: '/network-firewall/firewalls',
  },
  {
    id: 'acm',
    abbr: 'ACM',
    name: 'Certificate Manager',
    desc: 'Provision and manage SSL/TLS certificates',
    to: '/acm',
  },
  {
    id: 'route53',
    abbr: 'R53',
    name: 'Route 53',
    desc: 'Scalable DNS and domain name registration',
    to: '/route53/hosted-zones',
  },
  {
    id: 'architecture',
    abbr: 'Map',
    name: 'Architecture',
    desc: 'Live account topology map',
    to: '/architecture',
  },
]

export function currentApp(pathname: string): AppId {
  if (pathname.startsWith('/iam')) return 'iam'
  if (pathname.startsWith('/lambda')) return 'lambda'
  if (pathname.startsWith('/logs')) return 'logs'
  if (pathname.startsWith('/apigateway')) return 'apigw'
  if (pathname.startsWith('/cloudformation')) return 'cfn'
  if (pathname.startsWith('/transfer')) return 'transfer'
  if (pathname.startsWith('/rds')) return 'rds'
  if (pathname.startsWith('/ecs')) return 'ecs'
  if (pathname.startsWith('/ec2')) return 'ec2'
  if (pathname.startsWith('/stepfunctions')) return 'sfn'
  if (pathname.startsWith('/secretsmanager')) return 'secretsmanager'
  if (pathname.startsWith('/kinesis')) return 'kinesis'
  if (pathname.startsWith('/sqs')) return 'sqs'
  if (pathname.startsWith('/events')) return 'eventbridge'
  if (pathname.startsWith('/kms')) return 'kms'
  if (pathname.startsWith('/sns')) return 'sns'
  if (pathname.startsWith('/dynamodb')) return 'dynamodb'
  if (pathname.startsWith('/ecr')) return 'ecr'
  if (pathname.startsWith('/wafv2')) return 'wafv2'
  if (pathname.startsWith('/fms')) return 'fms'
  if (pathname.startsWith('/network-firewall')) return 'networkfirewall'
  if (pathname.startsWith('/acm')) return 'acm'
  if (pathname.startsWith('/route53')) return 'route53'
  if (pathname.startsWith('/architecture')) return 'architecture'
  if (pathname.startsWith('/cloudtrail')) return 'cloudtrail'
  return 's3'
}

export type SearchItem = {
  type: 'Service' | 'Feature'
  label: string
  to: string
}

export const SEARCH_INDEX: SearchItem[] = [
  ...SERVICES.flatMap((s): SearchItem[] => {
    const items: SearchItem[] = [{ type: 'Service', label: s.name, to: s.to }]
    if (s.abbr.toLowerCase() !== s.name.toLowerCase()) {
      items.push({ type: 'Service', label: s.abbr, to: s.to })
    }
    return items
  }),
  { type: 'Feature', label: 'General purpose buckets', to: '/' },
  { type: 'Feature', label: 'Directory buckets', to: '/directory-buckets' },
  { type: 'Feature', label: 'Table buckets', to: '/table-buckets' },
  { type: 'Feature', label: 'Vector buckets', to: '/vector-buckets' },
  { type: 'Feature', label: 'Access Points', to: '/access-points' },
  { type: 'Feature', label: 'Access Points for FSx', to: '/access-points-fsx' },
  { type: 'Feature', label: 'Access Grants', to: '/access-grants' },
  { type: 'Feature', label: 'Storage Lens', to: '/storage-lens' },
  { type: 'Feature', label: 'Batch Operations', to: '/batch-operations' },
  { type: 'Feature', label: 'IAM Access Analyzer', to: '/access-analyzer' },
  { type: 'Feature', label: 'File systems', to: '/file-systems' },
  { type: 'Feature', label: 'Account and organization settings', to: '/account-settings' },
  { type: 'Feature', label: 'AWS Marketplace for S3', to: '/marketplace' },
  { type: 'Feature', label: 'IAM Users', to: '/iam' },
  { type: 'Feature', label: 'Lambda Functions', to: '/lambda' },
  { type: 'Feature', label: 'State machines', to: '/stepfunctions' },
  { type: 'Feature', label: 'Secrets', to: '/secretsmanager' },
  { type: 'Service', label: 'Kinesis Data Streams', to: '/kinesis' },
  { type: 'Feature', label: 'Data streams', to: '/kinesis' },
  { type: 'Service', label: 'Simple Queue Service', to: '/sqs' },
  { type: 'Feature', label: 'Queues', to: '/sqs' },
  { type: 'Service', label: 'Amazon EventBridge', to: '/events' },
  { type: 'Service', label: 'EventBridge Scheduler', to: '/events/schedules' },
  { type: 'Feature', label: 'Rules', to: '/events' },
  { type: 'Feature', label: 'Event buses', to: '/events/buses' },
  { type: 'Feature', label: 'Schedules', to: '/events/schedules' },
  { type: 'Feature', label: 'Schedule groups', to: '/events/schedule-groups' },
  { type: 'Feature', label: 'Customer managed keys', to: '/kms' },
  { type: 'Service', label: 'Simple Notification Service', to: '/sns' },
  { type: 'Feature', label: 'Topics', to: '/sns' },
  { type: 'Feature', label: 'Tables', to: '/dynamodb' },
  { type: 'Service', label: 'Elastic Container Registry', to: '/ecr' },
  { type: 'Feature', label: 'Private repositories', to: '/ecr' },
  { type: 'Feature', label: 'Log groups', to: '/logs' },
  { type: 'Feature', label: 'API call log', to: '/cloudtrail' },
  { type: 'Service', label: 'CloudTrail', to: '/cloudtrail' },
  { type: 'Feature', label: 'HTTP APIs', to: '/apigateway' },
  { type: 'Feature', label: 'REST APIs', to: '/apigateway/rest-apis' },
  { type: 'Feature', label: 'Stacks', to: '/cloudformation' },
  { type: 'Feature', label: 'Create stack', to: '/cloudformation/create' },
  { type: 'Feature', label: 'StackSets', to: '/cloudformation/stacksets' },
  { type: 'Feature', label: 'Transfer servers', to: '/transfer' },
  { type: 'Feature', label: 'Transfer connectors', to: '/transfer/connectors' },
  { type: 'Feature', label: 'Databases', to: '/rds' },
  { type: 'Feature', label: 'Create database', to: '/rds/create' },
  { type: 'Feature', label: 'Parameter groups', to: '/rds/parameter-groups' },
  {
    type: 'Feature',
    label: 'Create parameter group',
    to: '/rds/parameter-groups/create',
  },
  { type: 'Feature', label: 'Clusters', to: '/ecs' },
  { type: 'Feature', label: 'Instances', to: '/ec2' },
  { type: 'Feature', label: 'VPCs', to: '/ec2/vpcs' },
  { type: 'Feature', label: 'Load balancers', to: '/ec2/load-balancers' },
  { type: 'Service', label: 'AWS WAF', to: '/wafv2' },
  { type: 'Feature', label: 'Web ACLs', to: '/wafv2' },
  { type: 'Service', label: 'Firewall Manager', to: '/fms' },
  { type: 'Service', label: 'AWS Firewall Manager', to: '/fms' },
  { type: 'Feature', label: 'Security policies', to: '/fms' },
  { type: 'Feature', label: 'Firewalls', to: '/network-firewall/firewalls' },
  { type: 'Feature', label: 'Firewall policies', to: '/network-firewall/policies' },
  { type: 'Feature', label: 'Network firewall rule groups', to: '/network-firewall/rule-groups' },
  { type: 'Service', label: 'Certificate Manager', to: '/acm' },
  { type: 'Feature', label: 'Certificates', to: '/acm' },
  { type: 'Service', label: 'Route 53', to: '/route53/hosted-zones' },
  { type: 'Feature', label: 'Hosted zones', to: '/route53/hosted-zones' },

]

const CRUMBS: Record<string, string> = {
  '/': 'Buckets',
  '/directory-buckets': 'Buckets',
  '/table-buckets': 'Table buckets',
  '/vector-buckets': 'Vector buckets',
  '/file-systems': 'File systems',
  '/access-points': 'Access Points',
  '/access-points-fsx': 'Access Points for FSx',
  '/access-grants': 'Access Grants',
  '/access-analyzer': 'IAM Access Analyzer',
  '/storage-lens': 'Storage Lens',
  '/batch-operations': 'Batch Operations',
  '/account-settings': 'Account and organization settings',
  '/marketplace': 'AWS Marketplace for S3',
  '/iam': 'Users',
  '/lambda': 'Functions',
  '/lambda/create': 'Create function',
  '/logs': 'Log groups',
  '/cloudtrail': 'API call log',
  '/stepfunctions': 'State machines',
  '/stepfunctions/create': 'Create state machine',
  '/secretsmanager': 'Secrets',
  '/secretsmanager/store': 'Store a new secret',
  '/kinesis': 'Data streams',
  '/kinesis/create': 'Create data stream',
  '/sqs': 'Queues',
  '/events': 'Rules',
  '/events/buses': 'Event buses',
  '/events/schedules': 'Schedules',
  '/events/schedule-groups': 'Schedule groups',
  '/kms': 'Customer managed keys',
  '/kms/create': 'Create key',
  '/sns': 'Topics',
  '/sns/create': 'Create topic',
  '/dynamodb': 'Tables',
  '/ecr': 'Private repositories',
  '/apigateway': 'HTTP APIs',
  '/apigateway/rest-apis': 'REST APIs',
  '/cloudformation': 'Stacks',
  '/cloudformation/create': 'Create stack',
  '/cloudformation/stacksets': 'StackSets',
  '/transfer': 'Servers',
  '/transfer/connectors': 'Connectors',
  '/transfer/connectors/create': 'Create connector',
  '/rds': 'Databases',
  '/rds/create': 'Create database',
  '/rds/parameter-groups': 'Parameter groups',
  '/rds/parameter-groups/create': 'Create parameter group',
  '/ecs': 'Clusters',
  '/ecs/create': 'Create cluster',
  '/ec2': 'Instances',
  '/ec2/vpcs': 'Your VPCs',
  '/ec2/load-balancers': 'Load balancers',
  '/architecture': 'Architecture map',
}

export function crumbFor(pathname: string): string {
  const exact = CRUMBS[pathname]
  if (exact) return exact
  const bucket = /^\/buckets\/([^/]+)/.exec(pathname)
  if (bucket?.[1]) return decodeURIComponent(bucket[1])
  const pgEdit = /^\/rds\/parameter-groups\/(?:db|cluster)\/([^/]+)\/edit$/.exec(
    pathname,
  )
  if (pgEdit?.[1]) return 'Edit parameters'
  const pgDetail = /^\/rds\/parameter-groups\/(?:db|cluster)\/([^/]+)$/.exec(
    pathname,
  )
  if (pgDetail?.[1]) return decodeURIComponent(pgDetail[1])
  const parts = pathname.split('/').filter(Boolean)
  const last = parts[parts.length - 1]
  return last ? decodeURIComponent(last) : 'Buckets'
}

export function formatAccountId(id: string): string {
  const digits = id.replace(/\D/g, '')
  if (digits.length !== 12) return id
  return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`
}

/** Favorites rail folders — replaces a flat 20+ chip strip. */
export type FavoriteFolder = {
  id: string
  label: string
  serviceIds: AppId[]
}

export const FAVORITE_FOLDERS: FavoriteFolder[] = [
  { id: 'storage', label: 'Storage', serviceIds: ['s3', 'transfer'] },
  { id: 'compute', label: 'Compute', serviceIds: ['ec2', 'lambda'] },
  {
    id: 'containers',
    label: 'Containers',
    serviceIds: ['ecs', 'ecr'],
  },
  {
    id: 'database',
    label: 'Database',
    serviceIds: ['rds', 'dynamodb'],
  },
  {
    id: 'security',
    label: 'Security',
    serviceIds: ['iam', 'kms', 'secretsmanager', 'acm', 'wafv2', 'fms', 'networkfirewall'],
  },
  { id: 'networking', label: 'Networking', serviceIds: ['route53'] },
  {
    id: 'integration',
    label: 'App Integration',
    serviceIds: ['sqs', 'sns', 'eventbridge', 'sfn', 'kinesis', 'apigw'],
  },
  {
    id: 'management',
    label: 'Management',
    serviceIds: ['cfn', 'logs', 'cloudtrail', 'architecture'],
  },
]

export function servicesInFolder(folder: FavoriteFolder): ServiceDef[] {
  const byId = new Map(SERVICES.map((s) => [s.id, s]))
  const out: ServiceDef[] = []
  for (const id of folder.serviceIds) {
    const svc = byId.get(id)
    if (svc) out.push(svc)
  }
  return out
}

export function folderForApp(app: AppId): FavoriteFolder | undefined {
  return FAVORITE_FOLDERS.find((f) => f.serviceIds.includes(app))
}
