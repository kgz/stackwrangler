import {
  CreateQueueCommand,
  DeleteMessageCommand,
  DeleteQueueCommand,
  GetQueueAttributesCommand,
  GetQueueUrlCommand,
  ListQueuesCommand,
  PurgeQueueCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs'
import { emuCreds, emuSendOpts } from './emu'

export type SqsQueueType = 'Standard' | 'FIFO'

/** Topology / map-friendly queue shape (arn optional). */
export type SqsQueue = {
  url: string
  name: string
  arn?: string
}

export type SqsQueueRow = {
  name: string
  url: string
  type: SqsQueueType
  createdOn: Date | undefined
  messagesAvailable: string
  messagesInFlight: string
}

export type SqsQueueDetail = {
  name: string
  url: string
  arn: string
  type: SqsQueueType
  createdOn: Date | undefined
  messagesAvailable: string
  messagesInFlight: string
  messagesDelayed: string
  visibilityTimeout: string
  messageRetentionPeriod: string
  delaySeconds: string
  receiveMessageWaitTimeSeconds: string
  maximumMessageSize: string
  fifoQueue: boolean
  contentBasedDeduplication: string | undefined
}

export type CreateQueueInput = {
  name: string
  type: SqsQueueType
  contentBasedDeduplication?: boolean
  visibilityTimeout?: string
  messageRetentionPeriod?: string
  delaySeconds?: string
  receiveMessageWaitTimeSeconds?: string
  maximumMessageSize?: string
}

export type SendQueueMessageInput = {
  queueUrl: string
  body: string
  delaySeconds?: number
  messageGroupId?: string
  messageDeduplicationId?: string
}

let cachedSqs: SQSClient | undefined
function sqsClient(): SQSClient {
  if (!cachedSqs) cachedSqs = new SQSClient(emuCreds())
  return cachedSqs
}

function queueNameFromUrl(url: string): string {
  const trimmed = url.replace(/\/$/, '')
  const parts = trimmed.split('/')
  const name = parts[parts.length - 1]
  return name || url
}

function typeFromName(name: string): SqsQueueType {
  return name.endsWith('.fifo') ? 'FIFO' : 'Standard'
}

function typeFromAttrs(
  name: string,
  attrs: Record<string, string>,
): SqsQueueType {
  if (attrs.FifoQueue === 'true') return 'FIFO'
  if (attrs.FifoQueue === 'false') return 'Standard'
  return typeFromName(name)
}

function createdFromAttrs(
  attrs: Record<string, string>,
): Date | undefined {
  const createdRaw = attrs.CreatedTimestamp
  const createdSec = createdRaw ? Number(createdRaw) : NaN
  return Number.isFinite(createdSec)
    ? new Date(createdSec * 1000)
    : undefined
}

async function listQueueUrls(signal?: AbortSignal): Promise<string[]> {
  const urls: string[] = []
  let nextToken: string | undefined
  for (;;) {
    const out = await sqsClient().send(
      new ListQueuesCommand({ MaxResults: 1000, NextToken: nextToken }),
      emuSendOpts(signal),
    )
    for (const url of out.QueueUrls ?? []) {
      if (url) urls.push(url)
    }
    nextToken = out.NextToken
    if (!nextToken) break
  }
  return urls
}

/** Names + URLs only — no GetQueueAttributes (topology / map hot path). */
export async function listQueueRefs(
  signal?: AbortSignal,
): Promise<Array<{ name: string; url: string }>> {
  const urls = await listQueueUrls(signal)
  return urls.map((url) => ({ name: queueNameFromUrl(url), url }))
}

export async function listQueues(): Promise<SqsQueueRow[]> {
  const urls = await listQueueUrls()
  const rows = await Promise.all(
    urls.map(async (url) => {
      const name = queueNameFromUrl(url)
      try {
        const out = await sqsClient().send(
          new GetQueueAttributesCommand({
            QueueUrl: url,
            AttributeNames: [
              'FifoQueue',
              'CreatedTimestamp',
              'ApproximateNumberOfMessages',
              'ApproximateNumberOfMessagesNotVisible',
            ],
          }),
        )
        const attrs = out.Attributes ?? {}
        return {
          name,
          url,
          type: typeFromAttrs(name, attrs),
          createdOn: createdFromAttrs(attrs),
          messagesAvailable: attrs.ApproximateNumberOfMessages ?? '—',
          messagesInFlight:
            attrs.ApproximateNumberOfMessagesNotVisible ?? '—',
        } satisfies SqsQueueRow
      } catch {
        return {
          name,
          url,
          type: typeFromName(name),
          createdOn: undefined,
          messagesAvailable: '—',
          messagesInFlight: '—',
        } satisfies SqsQueueRow
      }
    }),
  )
  return rows.sort((a, b) => a.name.localeCompare(b.name))
}

export async function getQueueUrl(name: string): Promise<string> {
  const out = await sqsClient().send(
    new GetQueueUrlCommand({ QueueName: name }),
  )
  if (!out.QueueUrl) throw new Error(`Queue URL missing for ${name}`)
  return out.QueueUrl
}

export async function describeQueue(name: string): Promise<SqsQueueDetail> {
  const url = await getQueueUrl(name)
  const out = await sqsClient().send(
    new GetQueueAttributesCommand({
      QueueUrl: url,
      AttributeNames: [
        'QueueArn',
        'FifoQueue',
        'ContentBasedDeduplication',
        'CreatedTimestamp',
        'ApproximateNumberOfMessages',
        'ApproximateNumberOfMessagesNotVisible',
        'ApproximateNumberOfMessagesDelayed',
        'VisibilityTimeout',
        'MaximumMessageSize',
        'MessageRetentionPeriod',
        'DelaySeconds',
        'ReceiveMessageWaitTimeSeconds',
      ],
    }),
  )
  const attrs = out.Attributes ?? {}
  const type = typeFromAttrs(name, attrs)
  return {
    name,
    url,
    arn: attrs.QueueArn ?? '',
    type,
    createdOn: createdFromAttrs(attrs),
    messagesAvailable: attrs.ApproximateNumberOfMessages ?? '—',
    messagesInFlight: attrs.ApproximateNumberOfMessagesNotVisible ?? '—',
    messagesDelayed: attrs.ApproximateNumberOfMessagesDelayed ?? '—',
    visibilityTimeout: attrs.VisibilityTimeout ?? '—',
    messageRetentionPeriod: attrs.MessageRetentionPeriod ?? '—',
    delaySeconds: attrs.DelaySeconds ?? '—',
    receiveMessageWaitTimeSeconds:
      attrs.ReceiveMessageWaitTimeSeconds ?? '—',
    maximumMessageSize: attrs.MaximumMessageSize ?? '—',
    fifoQueue: type === 'FIFO',
    contentBasedDeduplication:
      type === 'FIFO' ? (attrs.ContentBasedDeduplication ?? 'false') : undefined,
  }
}

export async function createQueue(input: CreateQueueInput): Promise<string> {
  const name = input.name.trim()
  if (!name) throw new Error('Queue name is required')

  if (input.type === 'FIFO' && !name.endsWith('.fifo')) {
    throw new Error('FIFO queue names must end with .fifo')
  }
  if (input.type === 'Standard' && name.endsWith('.fifo')) {
    throw new Error('Standard queue names must not end with .fifo')
  }

  const attributes: Record<string, string> = {}
  if (input.type === 'FIFO') {
    attributes.FifoQueue = 'true'
    if (input.contentBasedDeduplication) {
      attributes.ContentBasedDeduplication = 'true'
    }
  }
  if (input.visibilityTimeout != null && input.visibilityTimeout !== '') {
    attributes.VisibilityTimeout = input.visibilityTimeout
  }
  if (
    input.messageRetentionPeriod != null &&
    input.messageRetentionPeriod !== ''
  ) {
    attributes.MessageRetentionPeriod = input.messageRetentionPeriod
  }
  if (input.delaySeconds != null && input.delaySeconds !== '') {
    attributes.DelaySeconds = input.delaySeconds
  }
  if (
    input.receiveMessageWaitTimeSeconds != null &&
    input.receiveMessageWaitTimeSeconds !== ''
  ) {
    attributes.ReceiveMessageWaitTimeSeconds =
      input.receiveMessageWaitTimeSeconds
  }
  if (input.maximumMessageSize != null && input.maximumMessageSize !== '') {
    attributes.MaximumMessageSize = input.maximumMessageSize
  }

  const out = await sqsClient().send(
    new CreateQueueCommand({
      QueueName: name,
      Attributes: Object.keys(attributes).length > 0 ? attributes : undefined,
    }),
  )
  if (!out.QueueUrl) throw new Error('CreateQueue did not return a QueueUrl')
  return out.QueueUrl
}

export async function deleteQueue(queueUrl: string): Promise<void> {
  await sqsClient().send(new DeleteQueueCommand({ QueueUrl: queueUrl }))
}

export async function sendQueueMessage(
  input: SendQueueMessageInput,
): Promise<string | undefined> {
  const body = input.body
  if (!body) throw new Error('Message body is required')

  const out = await sqsClient().send(
    new SendMessageCommand({
      QueueUrl: input.queueUrl,
      MessageBody: body,
      DelaySeconds: input.delaySeconds,
      MessageGroupId: input.messageGroupId,
      MessageDeduplicationId: input.messageDeduplicationId,
    }),
  )
  return out.MessageId
}

export type SqsReceivedMessage = {
  messageId: string
  body: string
  receiptHandle: string
  md5OfBody: string | undefined
  approximateReceiveCount: string | undefined
  sentTimestamp: string | undefined
}

export type ReceiveQueueMessagesInput = {
  queueUrl: string
  maxNumberOfMessages?: number
  waitTimeSeconds?: number
}

export async function receiveQueueMessages(
  input: ReceiveQueueMessagesInput,
): Promise<SqsReceivedMessage[]> {
  let max = input.maxNumberOfMessages ?? 10
  if (!Number.isFinite(max)) max = 10
  max = Math.min(10, Math.max(1, Math.trunc(max)))
  let wait = input.waitTimeSeconds ?? 1
  if (!Number.isFinite(wait)) wait = 1
  wait = Math.min(20, Math.max(0, Math.trunc(wait)))

  const out = await sqsClient().send(
    new ReceiveMessageCommand({
      QueueUrl: input.queueUrl,
      MaxNumberOfMessages: max,
      WaitTimeSeconds: wait,
      // AWS console peeks so messages remain available to other consumers.
      VisibilityTimeout: 0,
      AttributeNames: ['All'],
    }),
  )

  return (out.Messages ?? []).flatMap((msg) => {
    if (!msg.MessageId || !msg.ReceiptHandle) return []
    const attrs = msg.Attributes ?? {}
    return [
      {
        messageId: msg.MessageId,
        body: msg.Body ?? '',
        receiptHandle: msg.ReceiptHandle,
        md5OfBody: msg.MD5OfBody,
        approximateReceiveCount: attrs.ApproximateReceiveCount,
        sentTimestamp: attrs.SentTimestamp,
      } satisfies SqsReceivedMessage,
    ]
  })
}

export async function deleteQueueMessage(
  queueUrl: string,
  receiptHandle: string,
): Promise<void> {
  if (!receiptHandle) throw new Error('Receipt handle is required')
  await sqsClient().send(
    new DeleteMessageCommand({
      QueueUrl: queueUrl,
      ReceiptHandle: receiptHandle,
    }),
  )
}

export async function purgeQueue(queueUrl: string): Promise<void> {
  await sqsClient().send(new PurgeQueueCommand({ QueueUrl: queueUrl }))
}
