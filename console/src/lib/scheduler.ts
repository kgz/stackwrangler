import {
  ListScheduleGroupsCommand,
  ListSchedulesCommand,
  SchedulerClient,
  type ScheduleGroupSummary,
  type ScheduleSummary,
} from '@aws-sdk/client-scheduler'
import { emuCreds } from './emu'

export type SchedulerScheduleRow = {
  name: string
  arn: string
  groupName: string
  state: string
  targetArn: string
  creationDate: Date | undefined
}

export type SchedulerScheduleGroupRow = {
  name: string
  arn: string
  state: string
  creationDate: Date | undefined
}

function schedulerClient(): SchedulerClient {
  return new SchedulerClient(emuCreds())
}

function mapSchedule(s: ScheduleSummary): SchedulerScheduleRow {
  return {
    name: s.Name ?? '',
    arn: s.Arn ?? '',
    groupName: s.GroupName ?? 'default',
    state: s.State ?? '—',
    targetArn: s.Target?.Arn ?? '—',
    creationDate: s.CreationDate,
  }
}

function mapGroup(g: ScheduleGroupSummary): SchedulerScheduleGroupRow {
  return {
    name: g.Name ?? '',
    arn: g.Arn ?? '',
    state: g.State ?? '—',
    creationDate: g.CreationDate,
  }
}

export async function listSchedules(): Promise<SchedulerScheduleRow[]> {
  const client = schedulerClient()
  const rows: SchedulerScheduleRow[] = []
  let nextToken: string | undefined
  do {
    const out = await client.send(
      new ListSchedulesCommand({ NextToken: nextToken }),
    )
    for (const s of out.Schedules ?? []) {
      rows.push(mapSchedule(s))
    }
    nextToken = out.NextToken
  } while (nextToken)
  return rows
}

export async function listScheduleGroups(): Promise<SchedulerScheduleGroupRow[]> {
  const client = schedulerClient()
  const rows: SchedulerScheduleGroupRow[] = []
  let nextToken: string | undefined
  do {
    const out = await client.send(
      new ListScheduleGroupsCommand({ NextToken: nextToken }),
    )
    for (const g of out.ScheduleGroups ?? []) {
      rows.push(mapGroup(g))
    }
    nextToken = out.NextToken
  } while (nextToken)
  return rows
}
