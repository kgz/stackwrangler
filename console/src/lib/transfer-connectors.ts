import {
  CreateConnectorCommand,
  DeleteConnectorCommand,
  DescribeConnectorCommand,
  ListConnectorsCommand,
  TestConnectionCommand,
  TransferClient,
  type DescribedConnector,
  type ListedConnector,
} from '@aws-sdk/client-transfer'
import { emuCreds } from './emu'

function client() {
  return new TransferClient(emuCreds())
}

export type ConnectorRow = {
  connectorId: string
  arn: string
  url: string
  accessRole: string
  loggingRole: string
  userSecretId: string
  trustedHostKeys: string[]
  status: string
}

export type TestConnectionResult = {
  connectorId: string
  status: string
  statusMessage: string
  hostKey: string
}

export type CreateConnectorInput = {
  url: string
  accessRole: string
  loggingRole?: string
  userSecretId: string
  trustedHostKeys: string[]
}

function fromDescribed(c: DescribedConnector): ConnectorRow {
  const sftp = c.SftpConfig
  return {
    connectorId: c.ConnectorId ?? '',
    arn: c.Arn ?? '',
    url: c.Url ?? '',
    accessRole: c.AccessRole ?? '',
    loggingRole: c.LoggingRole ?? '',
    userSecretId: sftp?.UserSecretId ?? '',
    trustedHostKeys: [...(sftp?.TrustedHostKeys ?? [])],
    status: c.Status ?? '',
  }
}

export async function listConnectors(): Promise<ConnectorRow[]> {
  const out = await client().send(new ListConnectorsCommand({}))
  const listed: ListedConnector[] = out.Connectors ?? []
  const rows: ConnectorRow[] = []
  for (const item of listed) {
    const id = item.ConnectorId
    if (!id) continue
    try {
      rows.push(await describeConnector(id))
    } catch {
      rows.push({
        connectorId: id,
        arn: item.Arn ?? '',
        url: item.Url ?? '',
        accessRole: '',
        loggingRole: '',
        userSecretId: '',
        trustedHostKeys: [],
        status: '',
      })
    }
  }
  return rows
}

export async function describeConnector(
  connectorId: string,
): Promise<ConnectorRow> {
  const out = await client().send(
    new DescribeConnectorCommand({ ConnectorId: connectorId }),
  )
  if (!out.Connector) {
    throw new Error(`Connector ${connectorId} not found`)
  }
  return fromDescribed(out.Connector)
}

export async function createConnector(
  input: CreateConnectorInput,
): Promise<string> {
  const logging = input.loggingRole?.trim()
  const out = await client().send(
    new CreateConnectorCommand({
      Url: input.url.trim(),
      AccessRole: input.accessRole.trim(),
      ...(logging ? { LoggingRole: logging } : {}),
      SftpConfig: {
        UserSecretId: input.userSecretId.trim(),
        TrustedHostKeys: input.trustedHostKeys,
      },
    }),
  )
  const id = out.ConnectorId
  if (!id) throw new Error('CreateConnector returned no ConnectorId')
  return id
}

export async function deleteConnector(connectorId: string): Promise<void> {
  await client().send(new DeleteConnectorCommand({ ConnectorId: connectorId }))
}

export async function testConnection(
  connectorId: string,
): Promise<TestConnectionResult> {
  const out = await client().send(
    new TestConnectionCommand({ ConnectorId: connectorId }),
  )
  return {
    connectorId: out.ConnectorId ?? connectorId,
    status: out.Status ?? '',
    statusMessage: out.StatusMessage ?? '',
    hostKey: out.SftpConnectionDetails?.HostKey ?? '',
  }
}
