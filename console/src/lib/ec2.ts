import {
  DescribeInstancesCommand,
  DescribeInternetGatewaysCommand,
  DescribeNatGatewaysCommand,
  DescribeNetworkAclsCommand,
  DescribeRouteTablesCommand,
  DescribeSecurityGroupsCommand,
  DescribeSubnetsCommand,
  DescribeVpcEndpointsCommand,
  DescribeVpcsCommand,
  EC2Client,
  type Instance,
  type InternetGateway,
  type NatGateway,
  type Reservation,
  type NetworkAcl,
  type RouteTable,
  type SecurityGroup,
  type Subnet,
  type Vpc,
  type VpcEndpoint,
} from '@aws-sdk/client-ec2'
import { emuCreds, emuSendOpts } from './emu'

let cached: EC2Client | undefined
function client() {
  if (!cached) cached = new EC2Client(emuCreds())
  return cached
}

export async function listInstances(signal?: AbortSignal): Promise<Instance[]> {
  const out = await client().send(
    new DescribeInstancesCommand({}),
    emuSendOpts(signal),
  )
  const reservations: Reservation[] = out.Reservations ?? []
  const instances: Instance[] = []
  for (const r of reservations) {
    for (const i of r.Instances ?? []) {
      instances.push(i)
    }
  }
  return instances
}

export async function describeInstance(
  instanceId: string,
): Promise<Instance | null> {
  const out = await client().send(
    new DescribeInstancesCommand({ InstanceIds: [instanceId] }),
  )
  for (const r of out.Reservations ?? []) {
    for (const i of r.Instances ?? []) {
      if (i.InstanceId === instanceId) return i
    }
  }
  return null
}

export function formatLaunchTime(
  value: Date | string | undefined,
): string {
  if (!value) return '—'
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC')
}

export function securityGroupLabel(
  groups: Array<{ GroupId?: string; GroupName?: string }> | undefined,
): string {
  if (!groups || groups.length === 0) return '—'
  return groups
    .map((g) => {
      const name = g.GroupName
      const id = g.GroupId
      if (name && id) return `${name} (${id})`
      return name || id || '—'
    })
    .join(', ')
}

export async function listVpcs(signal?: AbortSignal): Promise<Vpc[]> {
  const out = await client().send(
    new DescribeVpcsCommand({}),
    emuSendOpts(signal),
  )
  return out.Vpcs ?? []
}

export async function describeVpc(vpcId: string): Promise<Vpc | null> {
  const out = await client().send(new DescribeVpcsCommand({ VpcIds: [vpcId] }))
  return out.Vpcs?.[0] ?? null
}

export async function listSubnets(
  vpcId?: string,
  signal?: AbortSignal,
): Promise<Subnet[]> {
  const out = await client().send(
    new DescribeSubnetsCommand(
      vpcId
        ? { Filters: [{ Name: 'vpc-id', Values: [vpcId] }] }
        : {},
    ),
    emuSendOpts(signal),
  )
  return out.Subnets ?? []
}

export async function listInternetGateways(
  vpcId?: string,
  signal?: AbortSignal,
): Promise<InternetGateway[]> {
  const out = await client().send(
    new DescribeInternetGatewaysCommand(
      vpcId
        ? {
            Filters: [{ Name: 'attachment.vpc-id', Values: [vpcId] }],
          }
        : {},
    ),
    emuSendOpts(signal),
  )
  return out.InternetGateways ?? []
}

export async function listNatGateways(
  vpcId?: string,
  signal?: AbortSignal,
): Promise<NatGateway[]> {
  const out = await client().send(
    new DescribeNatGatewaysCommand(
      vpcId
        ? { Filter: [{ Name: 'vpc-id', Values: [vpcId] }] }
        : {},
    ),
    emuSendOpts(signal),
  )
  return (out.NatGateways ?? []).filter(
    (n) => n.State !== 'deleted' && n.State !== 'deleting',
  )
}

export async function listRouteTables(
  vpcId?: string,
  signal?: AbortSignal,
): Promise<RouteTable[]> {
  const out = await client().send(
    new DescribeRouteTablesCommand(
      vpcId
        ? { Filters: [{ Name: 'vpc-id', Values: [vpcId] }] }
        : {},
    ),
    emuSendOpts(signal),
  )
  return out.RouteTables ?? []
}

export async function listSecurityGroups(
  signal?: AbortSignal,
): Promise<SecurityGroup[]> {
  const out = await client().send(
    new DescribeSecurityGroupsCommand({}),
    emuSendOpts(signal),
  )
  return out.SecurityGroups ?? []
}

export async function listNetworkAcls(
  signal?: AbortSignal,
): Promise<NetworkAcl[]> {
  const out = await client().send(
    new DescribeNetworkAclsCommand({}),
    emuSendOpts(signal),
  )
  return out.NetworkAcls ?? []
}

export async function listVpcEndpoints(
  signal?: AbortSignal,
): Promise<VpcEndpoint[]> {
  const out = await client().send(
    new DescribeVpcEndpointsCommand({}),
    emuSendOpts(signal),
  )
  return out.VpcEndpoints ?? []
}

export function nameTag(
  tags: Array<{ Key?: string; Value?: string }> | undefined,
): string {
  return tags?.find((t) => t.Key === 'Name')?.Value ?? '—'
}

export type {
  Instance,
  InternetGateway,
  NatGateway,
  NetworkAcl,
  RouteTable,
  SecurityGroup,
  Subnet,
  Vpc,
  VpcEndpoint,
}
