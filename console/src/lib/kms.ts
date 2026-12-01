import {
  CreateAliasCommand,
  CreateKeyCommand,
  DescribeKeyCommand,
  EnableKeyRotationCommand,
  GetKeyPolicyCommand,
  GetKeyRotationStatusCommand,
  KMSClient,
  ListAliasesCommand,
  ListKeysCommand,
  PutKeyPolicyCommand,
  ScheduleKeyDeletionCommand,
  TagResourceCommand,
} from '@aws-sdk/client-kms'
import { config } from './config'
import { emuCreds } from './emu'

export type CustomerManagedKeyRow = {
  keyId: string
  alias: string
  status: string
  keySpec: string
  keyUsage: string
  creationDate: Date | undefined
}

export type KmsAliasRow = {
  aliasName: string
  aliasArn: string
  targetKeyId: string
}

export type KmsKeyDetail = {
  keyId: string
  arn: string
  description: string
  status: string
  keySpec: string
  keyUsage: string
  origin: string
  keyManager: string
  creationDate: Date | undefined
  deletionDate: Date | undefined
  aliases: KmsAliasRow[]
  policy: string
  rotationEnabled: boolean
  nextRotationDate: Date | undefined
}

export type KmsTag = { key: string; value: string }

export type CreateCustomerManagedKeyInput = {
  alias: string
  description?: string
  policy?: string
  enableRotation?: boolean
  tags?: KmsTag[]
}

function kmsClient(): KMSClient {
  return new KMSClient(emuCreds())
}

export function statusLabel(keyState: string | undefined): string {
  if (!keyState) return '—'
  if (keyState === 'Enabled') return 'Enabled'
  if (keyState === 'Disabled') return 'Disabled'
  if (keyState === 'PendingDeletion') return 'Pending deletion'
  if (keyState === 'PendingImport') return 'Pending import'
  if (keyState === 'Unavailable') return 'Unavailable'
  return keyState
}

export function normalizeAliasName(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  return trimmed.startsWith('alias/') ? trimmed : `alias/${trimmed}`
}

export function defaultKeyPolicy(): string {
  return `{
  "Version": "2012-10-17",
  "Id": "key-default-1",
  "Statement": [
    {
      "Sid": "Enable IAM User Permissions",
      "Effect": "Allow",
      "Principal": { "AWS": "arn:aws:iam::${config.accountId}:root" },
      "Action": "kms:*",
      "Resource": "*"
    }
  ]
}`
}

async function listAliasesByKey(): Promise<Map<string, KmsAliasRow[]>> {
  const aliasByKey = new Map<string, KmsAliasRow[]>()
  let marker: string | undefined
  do {
    const aliasesOut = await kmsClient().send(
      new ListAliasesCommand({ Limit: 100, Marker: marker }),
    )
    for (const a of aliasesOut.Aliases ?? []) {
      const target = a.TargetKeyId
      const name = a.AliasName
      if (!target || !name) continue
      if (name.startsWith('alias/aws/')) continue
      const row: KmsAliasRow = {
        aliasName: name,
        aliasArn: a.AliasArn ?? '',
        targetKeyId: target,
      }
      const list = aliasByKey.get(target) ?? []
      list.push(row)
      aliasByKey.set(target, list)
    }
    marker = aliasesOut.Truncated ? aliasesOut.NextMarker : undefined
  } while (marker)
  return aliasByKey
}

export async function listCustomerManagedKeys(): Promise<
  CustomerManagedKeyRow[]
> {
  const client = kmsClient()
  const keysOut = await client.send(new ListKeysCommand({ Limit: 100 }))
  const keyIds = (keysOut.Keys ?? [])
    .map((k) => k.KeyId)
    .filter((id): id is string => Boolean(id))

  const aliasByKey = await listAliasesByKey()

  const rows: CustomerManagedKeyRow[] = []
  for (const keyId of keyIds) {
    const described = await client.send(
      new DescribeKeyCommand({ KeyId: keyId }),
    )
    const meta = described.KeyMetadata
    if (!meta || meta.KeyManager !== 'CUSTOMER') continue
    const aliases =
      aliasByKey.get(keyId) ?? aliasByKey.get(meta.KeyId ?? '') ?? []
    const aliasNames = aliases.map((a) => a.aliasName).sort()
    const alias = aliasNames.length > 0 ? aliasNames[0]! : '—'
    rows.push({
      keyId: meta.KeyId ?? keyId,
      alias,
      status: statusLabel(meta.KeyState),
      keySpec: meta.KeySpec ?? '—',
      keyUsage: meta.KeyUsage ?? '—',
      creationDate: meta.CreationDate,
    })
  }

  rows.sort((a, b) => {
    const aa = a.alias === '—' ? a.keyId : a.alias
    const bb = b.alias === '—' ? b.keyId : b.alias
    return aa.localeCompare(bb)
  })
  return rows
}

export async function describeCustomerManagedKey(
  keyId: string,
): Promise<KmsKeyDetail> {
  const client = kmsClient()
  const described = await client.send(
    new DescribeKeyCommand({ KeyId: keyId }),
  )
  const meta = described.KeyMetadata
  if (!meta || !meta.KeyId) {
    throw new Error(`Key not found: ${keyId}`)
  }
  if (meta.KeyManager !== 'CUSTOMER') {
    throw new Error(`Not a customer managed key: ${keyId}`)
  }

  const aliasByKey = await listAliasesByKey()
  const aliases = (
    aliasByKey.get(meta.KeyId) ??
    aliasByKey.get(keyId) ??
    []
  ).slice()
  aliases.sort((a, b) => a.aliasName.localeCompare(b.aliasName))

  let policy = ''
  try {
    const policyOut = await client.send(
      new GetKeyPolicyCommand({ KeyId: meta.KeyId, PolicyName: 'default' }),
    )
    policy = policyOut.Policy ?? ''
  } catch {
    policy = ''
  }

  let rotationEnabled = false
  let nextRotationDate: Date | undefined
  try {
    const rotation = await client.send(
      new GetKeyRotationStatusCommand({ KeyId: meta.KeyId }),
    )
    rotationEnabled = Boolean(rotation.KeyRotationEnabled)
    nextRotationDate = rotation.NextRotationDate
  } catch {
    rotationEnabled = false
  }

  return {
    keyId: meta.KeyId,
    arn: meta.Arn ?? '',
    description: meta.Description ?? '',
    status: statusLabel(meta.KeyState),
    keySpec: meta.KeySpec ?? '—',
    keyUsage: meta.KeyUsage ?? '—',
    origin: meta.Origin ?? '—',
    keyManager: meta.KeyManager ?? '—',
    creationDate: meta.CreationDate,
    deletionDate: meta.DeletionDate,
    aliases,
    policy,
    rotationEnabled,
    nextRotationDate,
  }
}

export async function createCustomerManagedKey(
  input: CreateCustomerManagedKeyInput,
): Promise<string> {
  const alias = normalizeAliasName(input.alias)
  if (!alias || alias === 'alias/') {
    throw new Error('Alias is required')
  }

  const client = kmsClient()
  const created = await client.send(
    new CreateKeyCommand({
      Description: input.description?.trim() || undefined,
      KeyUsage: 'ENCRYPT_DECRYPT',
      CustomerMasterKeySpec: 'SYMMETRIC_DEFAULT',
      Origin: 'AWS_KMS',
      Policy: input.policy?.trim() || undefined,
    }),
  )
  const keyId = created.KeyMetadata?.KeyId
  if (!keyId) {
    throw new Error('CreateKey returned no KeyId')
  }

  if (input.policy?.trim()) {
    try {
      await client.send(
        new PutKeyPolicyCommand({
          KeyId: keyId,
          PolicyName: 'default',
          Policy: input.policy.trim(),
        }),
      )
    } catch {
      /* CreateKey already applied Policy when supported */
    }
  }

  await client.send(
    new CreateAliasCommand({
      AliasName: alias,
      TargetKeyId: keyId,
    }),
  )

  const tags = (input.tags ?? []).filter((t) => t.key.trim())
  if (tags.length > 0) {
    await client.send(
      new TagResourceCommand({
        KeyId: keyId,
        Tags: tags.map((t) => ({
          TagKey: t.key.trim(),
          TagValue: t.value,
        })),
      }),
    )
  }

  if (input.enableRotation) {
    await client.send(new EnableKeyRotationCommand({ KeyId: keyId }))
  }

  return keyId
}

export async function scheduleCustomerManagedKeyDeletion(
  keyId: string,
  pendingWindowInDays = 7,
): Promise<void> {
  await kmsClient().send(
    new ScheduleKeyDeletionCommand({
      KeyId: keyId,
      PendingWindowInDays: pendingWindowInDays,
    }),
  )
}
