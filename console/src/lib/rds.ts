import {
  CreateDBClusterParameterGroupCommand,
  CreateDBInstanceCommand,
  CreateDBParameterGroupCommand,
  DeleteDBClusterParameterGroupCommand,
  DeleteDBInstanceCommand,
  DeleteDBParameterGroupCommand,
  DescribeDBClusterParameterGroupsCommand,
  DescribeDBClusterParametersCommand,
  DescribeDBInstancesCommand,
  DescribeDBParameterGroupsCommand,
  DescribeDBParametersCommand,
  ModifyDBClusterParameterGroupCommand,
  ModifyDBParameterGroupCommand,
  RDSClient,
  type ApplyMethod,
  type DBClusterParameterGroup,
  type DBInstance,
  type DBParameterGroup,
  type Parameter,
} from '@aws-sdk/client-rds'
import { emuCreds, emuSendOpts } from './emu'

let cached: RDSClient | undefined
function client() {
  if (!cached) cached = new RDSClient(emuCreds())
  return cached
}

export async function listDbInstances(
  signal?: AbortSignal,
): Promise<DBInstance[]> {
  const out = await client().send(
    new DescribeDBInstancesCommand({}),
    emuSendOpts(signal),
  )
  return out.DBInstances ?? []
}

export async function describeDbInstance(
  id: string,
): Promise<DBInstance | null> {
  const out = await client().send(
    new DescribeDBInstancesCommand({ DBInstanceIdentifier: id }),
  )
  return out.DBInstances?.[0] ?? null
}

export async function deleteDbInstance(id: string): Promise<void> {
  await client().send(
    new DeleteDBInstanceCommand({
      DBInstanceIdentifier: id,
      SkipFinalSnapshot: true,
    }),
  )
}

export type CreateDbInstanceInput = {
  identifier: string
  engine: 'postgres' | 'mysql'
  engineVersion: string
  instanceClass: string
  allocatedStorage: number
  masterUsername: string
  masterUserPassword: string
  dbName?: string
}

export async function createDbInstance(
  input: CreateDbInstanceInput,
): Promise<void> {
  await client().send(
    new CreateDBInstanceCommand({
      DBInstanceIdentifier: input.identifier,
      Engine: input.engine,
      EngineVersion: input.engineVersion,
      DBInstanceClass: input.instanceClass,
      AllocatedStorage: input.allocatedStorage,
      MasterUsername: input.masterUsername,
      MasterUserPassword: input.masterUserPassword,
      DBName: input.dbName || undefined,
    }),
  )
}

export type ParameterGroupKind = 'db' | 'cluster'

export type ParameterGroupRow = {
  kind: ParameterGroupKind
  name: string
  family: string
  description: string
  arn: string
}

function mapDbGroup(g: DBParameterGroup): ParameterGroupRow {
  return {
    kind: 'db',
    name: g.DBParameterGroupName ?? '',
    family: g.DBParameterGroupFamily ?? '',
    description: g.Description ?? '',
    arn: g.DBParameterGroupArn ?? '',
  }
}

function mapClusterGroup(g: DBClusterParameterGroup): ParameterGroupRow {
  return {
    kind: 'cluster',
    name: g.DBClusterParameterGroupName ?? '',
    family: g.DBParameterGroupFamily ?? '',
    description: g.Description ?? '',
    arn: g.DBClusterParameterGroupArn ?? '',
  }
}

export function isDefaultParameterGroup(name: string): boolean {
  return name.toLowerCase().startsWith('default.')
}

export function parameterGroupKindLabel(kind: ParameterGroupKind): string {
  return kind === 'cluster' ? 'DB cluster parameter group' : 'DB parameter group'
}

export async function listParameterGroups(): Promise<ParameterGroupRow[]> {
  const [dbOut, clusterOut] = await Promise.all([
    client().send(new DescribeDBParameterGroupsCommand({})),
    client().send(new DescribeDBClusterParameterGroupsCommand({})),
  ])
  const rows: ParameterGroupRow[] = [
    ...(dbOut.DBParameterGroups ?? []).map(mapDbGroup),
    ...(clusterOut.DBClusterParameterGroups ?? []).map(mapClusterGroup),
  ]
  return rows.filter((r) => r.name.length > 0)
}

export async function describeParameterGroup(
  kind: ParameterGroupKind,
  name: string,
): Promise<ParameterGroupRow | null> {
  if (kind === 'cluster') {
    const out = await client().send(
      new DescribeDBClusterParameterGroupsCommand({
        DBClusterParameterGroupName: name,
      }),
    )
    const g = out.DBClusterParameterGroups?.[0]
    return g ? mapClusterGroup(g) : null
  }
  const out = await client().send(
    new DescribeDBParameterGroupsCommand({ DBParameterGroupName: name }),
  )
  const g = out.DBParameterGroups?.[0]
  return g ? mapDbGroup(g) : null
}

export async function listParameters(
  kind: ParameterGroupKind,
  name: string,
  source?: string,
): Promise<Parameter[]> {
  if (kind === 'cluster') {
    const out = await client().send(
      new DescribeDBClusterParametersCommand({
        DBClusterParameterGroupName: name,
        Source: source,
      }),
    )
    return out.Parameters ?? []
  }
  const out = await client().send(
    new DescribeDBParametersCommand({
      DBParameterGroupName: name,
      Source: source,
    }),
  )
  return out.Parameters ?? []
}

export type CreateParameterGroupInput = {
  kind: ParameterGroupKind
  name: string
  family: string
  description: string
}

export async function createParameterGroup(
  input: CreateParameterGroupInput,
): Promise<void> {
  if (input.kind === 'cluster') {
    await client().send(
      new CreateDBClusterParameterGroupCommand({
        DBClusterParameterGroupName: input.name,
        DBParameterGroupFamily: input.family,
        Description: input.description,
      }),
    )
    return
  }
  await client().send(
    new CreateDBParameterGroupCommand({
      DBParameterGroupName: input.name,
      DBParameterGroupFamily: input.family,
      Description: input.description,
    }),
  )
}

export async function deleteParameterGroup(
  kind: ParameterGroupKind,
  name: string,
): Promise<void> {
  if (kind === 'cluster') {
    await client().send(
      new DeleteDBClusterParameterGroupCommand({
        DBClusterParameterGroupName: name,
      }),
    )
    return
  }
  await client().send(
    new DeleteDBParameterGroupCommand({ DBParameterGroupName: name }),
  )
}

export type ParameterEdit = {
  name: string
  value: string
  applyMethod: ApplyMethod
}

export async function modifyParameterGroup(
  kind: ParameterGroupKind,
  name: string,
  parameters: ParameterEdit[],
): Promise<void> {
  const payload = parameters.map((p) => ({
    ParameterName: p.name,
    ParameterValue: p.value,
    ApplyMethod: p.applyMethod,
  }))
  if (kind === 'cluster') {
    await client().send(
      new ModifyDBClusterParameterGroupCommand({
        DBClusterParameterGroupName: name,
        Parameters: payload,
      }),
    )
    return
  }
  await client().send(
    new ModifyDBParameterGroupCommand({
      DBParameterGroupName: name,
      Parameters: payload,
    }),
  )
}

export type { DBInstance, Parameter, ApplyMethod }
