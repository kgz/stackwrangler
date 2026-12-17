import type { TargetHealthDescription } from '@aws-sdk/client-elastic-load-balancing-v2'

export type TargetHealthReader = (
  targetGroupArn: string,
) => Promise<TargetHealthDescription[] | null>

export type CollectedTargetHealth = {
  tgTargets: Record<string, string[]>
  tgTargetStates: Record<string, Record<string, string>>
  /** Short names of TGs whose health was not available. */
  misses: string[]
}

/** Instance targets per TG with their health state; unreadable TGs are reported, not dropped. */
export async function collectTargetHealth(
  tgArns: readonly string[],
  read: TargetHealthReader,
): Promise<CollectedTargetHealth> {
  const tgTargets: Record<string, string[]> = {}
  const tgTargetStates: Record<string, Record<string, string>> = {}
  const misses: string[] = []
  await Promise.all(
    tgArns.map(async (arn) => {
      let health: TargetHealthDescription[] | null
      try {
        health = await read(arn)
      } catch {
        health = null
      }
      if (health === null) {
        misses.push(arn.split('/')[1] ?? arn)
        return
      }
      const ids: string[] = []
      const states: Record<string, string> = {}
      for (const h of health) {
        const id = h.Target?.Id
        if (!id || !id.startsWith('i-')) continue
        ids.push(id)
        if (h.TargetHealth?.State) states[id] = h.TargetHealth.State
      }
      if (ids.length > 0) {
        tgTargets[arn] = ids
        tgTargetStates[arn] = states
      }
    }),
  )
  return { tgTargets, tgTargetStates, misses }
}
