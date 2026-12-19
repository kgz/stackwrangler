import {
  ListHostedZonesCommand,
  ListResourceRecordSetsCommand,
  Route53Client,
  type HostedZone,
  type ResourceRecordSet,
} from '@aws-sdk/client-route-53'
import { emuCreds, emuSendOpts } from './emu'

let cached: Route53Client | undefined
function client() {
  if (!cached) cached = new Route53Client(emuCreds())
  return cached
}

export async function listHostedZones(
  signal?: AbortSignal,
): Promise<HostedZone[]> {
  const out = await client().send(
    new ListHostedZonesCommand({}),
    emuSendOpts(signal),
  )
  return out.HostedZones ?? []
}

export async function listResourceRecordSets(
  hostedZoneId: string,
  signal?: AbortSignal,
): Promise<ResourceRecordSet[]> {
  const id = hostedZoneId.replace(/^\/hostedzone\//, '')
  const out = await client().send(
    new ListResourceRecordSetsCommand({ HostedZoneId: id }),
    emuSendOpts(signal),
  )
  return out.ResourceRecordSets ?? []
}

export function zoneIdToken(id: string | undefined): string {
  if (!id) return ''
  const parts = id.split('/')
  return parts[parts.length - 1] || id
}

export function zoneTypeLabel(zone: HostedZone): string {
  return zone.Config?.PrivateZone ? 'Private' : 'Public'
}

export type { HostedZone, ResourceRecordSet }
