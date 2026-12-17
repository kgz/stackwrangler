import type { AccountTopology, TopologySource } from './topology.ts'

function isTopologySource(v: unknown): v is TopologySource {
  return v === 'server-snapshot' || v === 'client-fanout'
}

/** Narrow JSON from GET /_awsl/topology — no casts. */
export function isAccountTopology(v: unknown): v is AccountTopology {
  if (!v || typeof v !== 'object') return false
  if (!('nodes' in v) || !Array.isArray(v.nodes)) return false
  if (!('edges' in v) || !Array.isArray(v.edges)) return false
  if (!('gaps' in v) || !Array.isArray(v.gaps)) return false
  if (!('fetchedAt' in v) || typeof v.fetchedAt !== 'string') return false
  if (!('fetchMs' in v) || typeof v.fetchMs !== 'number') return false
  for (const key of ['tgTargets', 'tgTargetStates', 'lbTags', 'lbAttributes', 'tgAttributes']) {
    if (!(key in v)) continue
    const fact: unknown = Reflect.get(v, key)
    if (fact === null || typeof fact !== 'object' || Array.isArray(fact)) {
      return false
    }
  }
  if ('networkAcls' in v && !Array.isArray(v.networkAcls)) return false
  if ('vpcEndpoints' in v && !Array.isArray(v.vpcEndpoints)) return false
  if ('securityGroups' in v && !Array.isArray(v.securityGroups)) return false
  if ('source' in v && v.source !== undefined && !isTopologySource(v.source)) {
    return false
  }
  return true
}
