import {
  CreateTableCommand,
  DeleteTableCommand,
  DescribeTableCommand,
  DynamoDBClient,
  ListTablesCommand,
  type ScalarAttributeType,
} from '@aws-sdk/client-dynamodb'
import { emuCreds } from './emu'

export type DynamoDBTableRow = {
  name: string
  status: string
  partitionKey: string
  sortKey: string
  indexes: string
  capacityMode: string
}

export type AttrType = 'S' | 'N' | 'B'

export type CapacityMode = 'PAY_PER_REQUEST' | 'PROVISIONED'

export type CreateTableInput = {
  name: string
  partitionKeyName: string
  partitionKeyType: AttrType
  sortKeyName?: string
  sortKeyType?: AttrType
  capacityMode: CapacityMode
  readCapacityUnits?: number
  writeCapacityUnits?: number
}

export type DynamoDBTableDetail = {
  name: string
  status: string
  arn: string
  partitionKey: string
  sortKey: string
  capacityMode: string
  itemCount: string
  tableSize: string
  created: Date | undefined
  readCapacityUnits: string
  writeCapacityUnits: string
  gsiCount: number
  lsiCount: number
}

function dynamodbClient(): DynamoDBClient {
  return new DynamoDBClient(emuCreds())
}

function attrLabel(
  name: string | undefined,
  type: string | undefined,
): string {
  if (!name) return '—'
  if (!type) return name
  return `${name} (${type})`
}

function keySchemaLabels(
  keySchema: { AttributeName?: string; KeyType?: string }[] | undefined,
  attrTypes: Map<string, string>,
): { partitionKey: string; sortKey: string } {
  let partitionKey = '—'
  let sortKey = '—'
  for (const k of keySchema ?? []) {
    const name = k.AttributeName
    if (!name) continue
    const label = attrLabel(name, attrTypes.get(name))
    if (k.KeyType === 'HASH') partitionKey = label
    if (k.KeyType === 'RANGE') sortKey = label
  }
  return { partitionKey, sortKey }
}

function indexesLabel(
  gsiCount: number,
  lsiCount: number,
  gsiNames: string[],
): string {
  const total = gsiCount + lsiCount
  if (total === 0) return '0'
  if (gsiNames.length === 1 && lsiCount === 0) return gsiNames[0] ?? '1'
  return String(total)
}

function capacityLabel(mode: string | undefined): string {
  if (mode === 'PAY_PER_REQUEST') return 'On-demand'
  if (mode === 'PROVISIONED') return 'Provisioned'
  if (!mode) return 'Provisioned'
  return mode
}

function statusLabel(status: string | undefined): string {
  if (!status) return '—'
  if (status === 'ACTIVE') return 'Active'
  if (status === 'CREATING') return 'Creating'
  if (status === 'UPDATING') return 'Updating'
  if (status === 'DELETING') return 'Deleting'
  return status
}

function formatSize(bytes: number | undefined): string {
  if (bytes === undefined || Number.isNaN(bytes)) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

async function listTableNames(): Promise<string[]> {
  const names: string[] = []
  let exclusiveStartTableName: string | undefined
  for (;;) {
    const out = await dynamodbClient().send(
      new ListTablesCommand({
        Limit: 100,
        ExclusiveStartTableName: exclusiveStartTableName,
      }),
    )
    for (const name of out.TableNames ?? []) {
      if (name) names.push(name)
    }
    exclusiveStartTableName = out.LastEvaluatedTableName
    if (!exclusiveStartTableName) break
  }
  return names
}

function attrMap(
  defs:
    | { AttributeName?: string; AttributeType?: string }[]
    | undefined,
): Map<string, string> {
  const attrTypes = new Map<string, string>()
  for (const a of defs ?? []) {
    if (a.AttributeName && a.AttributeType) {
      attrTypes.set(a.AttributeName, a.AttributeType)
    }
  }
  return attrTypes
}

export async function listTables(): Promise<DynamoDBTableRow[]> {
  const names = await listTableNames()
  const rows = await Promise.all(
    names.map(async (name) => {
      try {
        const out = await dynamodbClient().send(
          new DescribeTableCommand({ TableName: name }),
        )
        const table = out.Table
        const attrTypes = attrMap(table?.AttributeDefinitions)
        const { partitionKey, sortKey } = keySchemaLabels(
          table?.KeySchema,
          attrTypes,
        )
        const gsis = table?.GlobalSecondaryIndexes ?? []
        const lsis = table?.LocalSecondaryIndexes ?? []
        const gsiNames = gsis
          .map((g) => g.IndexName)
          .filter((n): n is string => Boolean(n))
        return {
          name: table?.TableName ?? name,
          status: statusLabel(table?.TableStatus),
          partitionKey,
          sortKey,
          indexes: indexesLabel(gsis.length, lsis.length, gsiNames),
          capacityMode: capacityLabel(table?.BillingModeSummary?.BillingMode),
        } satisfies DynamoDBTableRow
      } catch {
        return {
          name,
          status: '—',
          partitionKey: '—',
          sortKey: '—',
          indexes: '—',
          capacityMode: '—',
        } satisfies DynamoDBTableRow
      }
    }),
  )
  return rows.sort((a, b) => a.name.localeCompare(b.name))
}

export async function describeTable(
  name: string,
): Promise<DynamoDBTableDetail> {
  const out = await dynamodbClient().send(
    new DescribeTableCommand({ TableName: name }),
  )
  const table = out.Table
  if (!table?.TableName) {
    throw new Error(`Table not found: ${name}`)
  }
  const attrTypes = attrMap(table.AttributeDefinitions)
  const { partitionKey, sortKey } = keySchemaLabels(
    table.KeySchema,
    attrTypes,
  )
  const billing = table.BillingModeSummary?.BillingMode
  const mode = capacityLabel(billing)
  const pt = table.ProvisionedThroughput
  const gsis = table.GlobalSecondaryIndexes ?? []
  const lsis = table.LocalSecondaryIndexes ?? []
  return {
    name: table.TableName,
    status: statusLabel(table.TableStatus),
    arn: table.TableArn?.trim() ? table.TableArn : '—',
    partitionKey,
    sortKey,
    capacityMode: mode,
    itemCount:
      table.ItemCount === undefined ? '—' : String(table.ItemCount),
    tableSize: formatSize(table.TableSizeBytes),
    created: table.CreationDateTime,
    readCapacityUnits:
      mode === 'Provisioned' && pt?.ReadCapacityUnits !== undefined
        ? String(pt.ReadCapacityUnits)
        : '—',
    writeCapacityUnits:
      mode === 'Provisioned' && pt?.WriteCapacityUnits !== undefined
        ? String(pt.WriteCapacityUnits)
        : '—',
    gsiCount: gsis.length,
    lsiCount: lsis.length,
  }
}

export async function createTable(input: CreateTableInput): Promise<string> {
  const name = input.name.trim()
  const pk = input.partitionKeyName.trim()
  if (!name) throw new Error('Table name is required')
  if (!pk) throw new Error('Partition key name is required')

  const attributeDefinitions: {
    AttributeName: string
    AttributeType: ScalarAttributeType
  }[] = [
    { AttributeName: pk, AttributeType: input.partitionKeyType },
  ]
  const keySchema: { AttributeName: string; KeyType: 'HASH' | 'RANGE' }[] =
    [{ AttributeName: pk, KeyType: 'HASH' }]

  const sk = input.sortKeyName?.trim() ?? ''
  if (sk) {
    const skType = input.sortKeyType ?? 'S'
    if (sk === pk) {
      throw new Error('Sort key must differ from partition key')
    }
    attributeDefinitions.push({
      AttributeName: sk,
      AttributeType: skType,
    })
    keySchema.push({ AttributeName: sk, KeyType: 'RANGE' })
  }

  if (input.capacityMode === 'PROVISIONED') {
    const rcu = Math.floor(Number(input.readCapacityUnits ?? 0))
    const wcu = Math.floor(Number(input.writeCapacityUnits ?? 0))
    if (!Number.isFinite(rcu) || rcu < 1) {
      throw new Error('Read capacity units must be at least 1')
    }
    if (!Number.isFinite(wcu) || wcu < 1) {
      throw new Error('Write capacity units must be at least 1')
    }
    await dynamodbClient().send(
      new CreateTableCommand({
        TableName: name,
        AttributeDefinitions: attributeDefinitions,
        KeySchema: keySchema,
        BillingMode: 'PROVISIONED',
        ProvisionedThroughput: {
          ReadCapacityUnits: rcu,
          WriteCapacityUnits: wcu,
        },
      }),
    )
  } else {
    await dynamodbClient().send(
      new CreateTableCommand({
        TableName: name,
        AttributeDefinitions: attributeDefinitions,
        KeySchema: keySchema,
        BillingMode: 'PAY_PER_REQUEST',
      }),
    )
  }
  return name
}

export async function deleteTable(name: string): Promise<void> {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Table name is required')
  await dynamodbClient().send(
    new DeleteTableCommand({ TableName: trimmed }),
  )
}
