import {
  ListHostedZonesCommand,
  Route53Client,
  type HostedZone,
} from '@aws-sdk/client-route-53'
import { emuCreds } from './emu'

function client() {
  return new Route53Client(emuCreds())
}

export async function listHostedZones(): Promise<HostedZone[]> {
  const out = await client().send(new ListHostedZonesCommand({}))
  return out.HostedZones ?? []
}

export function zoneIdToken(id: string | undefined): string {
  if (!id) return ''
  const parts = id.split('/')
  return parts[parts.length - 1] || id
}

export function zoneTypeLabel(zone: HostedZone): string {
  return zone.Config?.PrivateZone ? 'Private' : 'Public'
}

export type { HostedZone }
