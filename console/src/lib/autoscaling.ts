import {
  AutoScalingClient,
  DescribeAutoScalingGroupsCommand,
  type AutoScalingGroup,
} from '@aws-sdk/client-auto-scaling'
import { emuCreds, emuSendOpts } from './emu'

let cached: AutoScalingClient | undefined
function client() {
  if (!cached) cached = new AutoScalingClient(emuCreds())
  return cached
}

export async function listAutoScalingGroups(
  signal?: AbortSignal,
): Promise<AutoScalingGroup[]> {
  const groups: AutoScalingGroup[] = []
  let nextToken: string | undefined
  do {
    const out = await client().send(
      new DescribeAutoScalingGroupsCommand({
        NextToken: nextToken,
        MaxRecords: 100,
      }),
      emuSendOpts(signal),
    )
    groups.push(...(out.AutoScalingGroups ?? []))
    nextToken = out.NextToken
  } while (nextToken)
  return groups
}

export type { AutoScalingGroup }
