/**
 * Pure unit for bin/architecture-map-topology-mapping-smoke.sh — real
 * topology.ts mapping from raw Describe* shapes (route tables, security
 * groups, LB / TG attributes, NAT gateways, tags) to reach facts and
 * alerts (#921–#924, #930). No LocalEmu.
 */
import {
  CROSS_ZONE_ATTR,
  PRESERVE_CLIENT_IP_ATTR,
  classifyDefaultRoute,
  lbCrossZoneEffective,
  natReach,
  preserveClientIpEffective,
  routeTarget,
  sgAdmits,
  sgIngressRules,
  subnetDefaultRouteTarget,
} from '../src/lib/architectureMapReach'
import { reachabilityAlerts } from '../src/lib/architectureMapTracePath'
import {
  buildEdges,
  buildNodes,
  type AccountTopology,
  type ArchNode,
} from '../src/lib/topology'
import { elbAttributeMisses } from '../src/lib/topology'
import { collectTargetHealth } from '../src/lib/targetHealthCollect'
import type { Route } from '@aws-sdk/client-ec2'
import * as fx from './lib/topologyDescribeFixture'

function fail(msg: string): never {
  console.error(`FAIL: ${msg}`)
  process.exit(1)
}

function ok(msg: string) {
  console.log(`ok  ${msg}`)
}

function eq<T>(label: string, got: T, want: T) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fail(`${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`)
  }
}

// --- Default route resolution (DescribeRouteTables) ---
const rt = fx.routeTables
eq('igw', subnetDefaultRouteTarget('subnet-pub', fx.VPC_ID, rt), 'igw-map')
eq('nat', subnetDefaultRouteTarget('subnet-nat', fx.VPC_ID, rt), 'nat-pub')
eq('tgw', subnetDefaultRouteTarget('subnet-tgw', fx.VPC_ID, rt), 'tgw-1')
eq('blackhole via main RTB → none', subnetDefaultRouteTarget('subnet-hole', fx.VPC_ID, rt), 'none')
eq('unassociated subnet uses main', subnetDefaultRouteTarget('subnet-b', fx.VPC_ID, rt), 'none')
eq('no route table described → unknown (skip, not flag)', subnetDefaultRouteTarget('subnet-x', undefined, rt), 'unknown')
eq('VPC without main RTB → unknown', subnetDefaultRouteTarget('subnet-x', 'vpc-other', rt), 'unknown')
const routeCases: Array<[Route, string | null]> = [
  [{ DestinationCidrBlock: '0.0.0.0/0', NetworkInterfaceId: 'eni-1', State: 'active' }, 'eni-1'],
  [{ DestinationCidrBlock: '0.0.0.0/0', InstanceId: 'i-1', State: 'active' }, 'i-1'],
  [{ DestinationCidrBlock: '0.0.0.0/0', VpcPeeringConnectionId: 'pcx-1', State: 'active' }, 'pcx-1'],
  [{ DestinationCidrBlock: '0.0.0.0/0', EgressOnlyInternetGatewayId: 'eigw-1', State: 'active' }, 'eigw-1'],
  [{ DestinationCidrBlock: '0.0.0.0/0', GatewayId: 'vpce-1', State: 'active' }, 'vpce-1'],
  [{ DestinationCidrBlock: '0.0.0.0/0', GatewayId: 'local', State: 'active' }, null],
  [{ DestinationCidrBlock: '0.0.0.0/0', NatGatewayId: 'nat-1', State: 'blackhole' }, null],
]
for (const [route, want] of routeCases) {
  eq(`routeTarget ${JSON.stringify(route)}`, routeTarget(route), want)
}
eq('classify igw', classifyDefaultRoute('igw-map'), 'igw')
eq('classify tgw is egress, not none', classifyDefaultRoute('tgw-1'), 'other')
eq('classify none', classifyDefaultRoute('none'), 'none')
eq('classify unknown', classifyDefaultRoute('unknown'), 'unknown')
ok('route table → default route target (igw/nat/tgw/eni/instance/pcx/eigw/vpce, blackhole, main RTB)')

// --- Security group ingress (DescribeSecurityGroups) ---
const appRules = sgIngressRules(['sg-app'], fx.securityGroups)
if (!appRules) fail('sg-app rules missing')
eq('SG ref admits LB SG on port', sgAdmits(appRules, { groupIds: ['sg-lb'], cidrs: ['10.0.2.0/24'] }, 'tcp', 8080), 'yes')
eq('SG ref wrong port', sgAdmits(appRules, { groupIds: ['sg-lb'], cidrs: null }, 'tcp', 22), 'no')
eq('SG ref other group', sgAdmits(appRules, { groupIds: ['sg-x'], cidrs: ['10.0.2.0/24'] }, 'tcp', 8080), 'no')
const sshRules = sgIngressRules(['sg-ssh-only'], fx.securityGroups) ?? []
eq('VPC CIDR covers LB subnet on 22', sgAdmits(sshRules, { groupIds: [], cidrs: ['10.0.1.0/24'] }, 'tcp', 22), 'yes')
eq('VPC CIDR vs unknown source → unknown', sgAdmits(sshRules, { groupIds: [], cidrs: null }, 'tcp', 22), 'unknown')
eq('UDP not covered by tcp rule', sgAdmits(sshRules, { groupIds: [], cidrs: ['10.0.1.0/24'] }, 'udp', 22), 'no')
const openRules = sgIngressRules(['sg-open'], fx.securityGroups) ?? []
eq('all-traffic 0.0.0.0/0', sgAdmits(openRules, { groupIds: [], cidrs: null }, 'tcp', 9999), 'yes')
eq('undescribed group → null', sgIngressRules(['sg-missing'], fx.securityGroups), null)
ok('security group ingress mapping + sgAdmits')

// --- Attributes ---
eq('ALB cross-zone always on', lbCrossZoneEffective('application', { [CROSS_ZONE_ATTR]: 'false' }), true)
eq('NLB cross-zone default off', lbCrossZoneEffective('network', {}), false)
eq('NLB cross-zone on', lbCrossZoneEffective('network', { [CROSS_ZONE_ATTR]: 'true' }), true)
eq('NLB attrs unread → unknown', lbCrossZoneEffective('network', undefined), undefined)
eq('instance TG preserves by default', preserveClientIpEffective({ TargetType: 'instance', Protocol: 'TCP' }, {}), true)
eq('ip TG does not by default', preserveClientIpEffective({ TargetType: 'ip', Protocol: 'TCP' }, {}), false)
eq('unread attributes are unknown, not defaulted (instance)', preserveClientIpEffective({ TargetType: 'instance', Protocol: 'TCP' }, undefined), undefined)
eq('unread attributes are unknown, not defaulted (ip)', preserveClientIpEffective({ TargetType: 'ip', Protocol: 'TCP' }, undefined), undefined)
eq('attribute overrides', preserveClientIpEffective({ TargetType: 'instance', Protocol: 'TCP' }, { [PRESERVE_CLIENT_IP_ATTR]: 'false' }), false)
eq('UDP always preserves', preserveClientIpEffective({ TargetType: 'ip', Protocol: 'UDP' }, { [PRESERVE_CLIENT_IP_ATTR]: 'false' }), true)
eq('private NAT', natReach(fx.nats[1] ?? {}), { natConnectivity: 'private', natHasEip: false })
eq('public NAT with EIP', natReach(fx.nats[0] ?? {}), { natConnectivity: 'public', natHasEip: true })
eq('public NAT without EIP', natReach(fx.nats[2] ?? {}), { natConnectivity: 'public', natHasEip: false })
ok('LB / TG attribute defaults + NAT connectivity')

// --- Full mapping: Describe → buildNodes → buildEdges → alerts ---
const topo: Omit<AccountTopology, 'nodes' | 'edges' | 'gaps' | 'fetchedAt' | 'fetchMs'> = {
  vpcs: fx.vpcs,
  subnets: fx.subnets,
  igws: fx.igws,
  nats: fx.nats,
  routeTables: fx.routeTables,
  loadBalancers: fx.loadBalancers,
  targetGroups: fx.targetGroups,
  clusters: [],
  services: [],
  databases: [],
  queues: [],
  buckets: [],
  roles: [],
  iamUsers: [],
  lambdas: [],
  instances: fx.instances,
  hostedZones: [],
  zoneRecords: [],
  autoScalingGroups: [],
  tgTargets: fx.tgTargets,
  tgTargetStates: fx.tgTargetStates,
  securityGroups: fx.securityGroups,
  lbTags: fx.lbTags,
  lbAttributes: fx.lbAttributes,
  tgAttributes: fx.tgAttributes,
}
const nodes = buildNodes(topo)
const { edges } = buildEdges(topo, nodes, [])
const byId = new Map<string, ArchNode>(nodes.map((n) => [n.id, n]))
const meta = (id: string, label: string) =>
  byId.get(id)?.meta.find((m) => m.label === label)?.value

eq('subnet-pub default route meta', meta('subnet:subnet-pub', 'Default route'), 'igw-map')
eq('subnet-hole default route meta', meta('subnet:subnet-hole', 'Default route'), 'none')
eq('subnet-tgw default route meta', meta('subnet:subnet-tgw', 'Default route'), 'tgw-1')
eq('subnet-pub named public', meta('subnet:subnet-pub', 'Named public'), 'yes')
eq('subnet-nat named public', meta('subnet:subnet-nat', 'Named public'), 'no')

const nlbOff = byId.get(`alb:${fx.arns.nlbOff}`)
eq('name "lab" without a Lab tag is not a Lab', nlbOff?.meta.some((m) => m.label === 'Lab'), false)
eq('real Lab tag read from DescribeTags', meta(`alb:${fx.arns.alb}`, 'Lab'), 'map-real-lab')
eq('ALB cross-zone shown on despite attr=false', meta(`alb:${fx.arns.alb}`, 'Cross-zone load balancing'), 'enabled')
eq('NLB cross-zone off', meta(`alb:${fx.arns.nlbOff}`, 'Cross-zone load balancing'), 'disabled')
eq('NLB cross-zone on', meta(`alb:${fx.arns.nlbOn}`, 'Cross-zone load balancing'), 'enabled')
eq('NLB reach zones', byId.get(`alb:${fx.arns.nlbOff}`)?.reach?.lbZones, ['us-east-1a', 'us-east-1b'])
eq('ALB reach SG ingress read', byId.get(`alb:${fx.arns.alb}`)?.reach?.sgIngress?.length, 1)
eq('TG preserve=false attr', byId.get(`tg:${fx.arns.tgNlbOff}`)?.reach?.preserveClientIp, false)
eq('ip TG preserve default', byId.get(`tg:${fx.arns.tgNlbOn}`)?.reach?.preserveClientIp, false)
eq('TG target states mapped', byId.get(`tg:${fx.arns.tgAlbBad}`)?.reach?.targetStates, { 'i-web': 'unhealthy' })
eq('instance reach SG rules', byId.get('ec2:i-app')?.reach?.sgIngress?.length, 1)
eq('NAT private connectivity', byId.get('nat:nat-private')?.reach?.natConnectivity, 'private')
for (const id of nodes.flatMap((n) => n.meta.map((m) => m.label))) {
  if (['awsbox:sg-ingress', 'awsbox:same-host', 'awsbox:eni'].includes(id)) {
    fail(`invented tag meta leaked: ${id}`)
  }
}
if (edges.some((e) => e.kind === 'route' && e.proof.includes('nat-gone'))) {
  fail('blackhole route must not become a route edge')
}
ok(`buildNodes/buildEdges: ${nodes.length} nodes, ${edges.length} edges, reach facts + meta + tags`)

const alerts = reachabilityAlerts(nodes, edges)
const keys = alerts.map((a) => `${a.checkId}@${a.nodeId}`).sort()
const lb = `alb:${fx.arns.alb}`
const nlb = `alb:${fx.arns.nlbOff}`
const expected = [
  `reachability.alb_target_sg_mismatch@${lb}`,
  'reachability.alb_target_sg_mismatch@ec2:i-web',
  `reachability.cross_zone_empty_az@${nlb}`,
  // i-web sits behind the ALB: no public IP is normal, so no fake_public_no_public_ip
  'reachability.nat_no_eip@nat:nat-noeip',
  'reachability.private_egress_nat_blackhole@ec2:i-hole',
  'reachability.private_egress_nat_blackhole@subnet:subnet-hole',
].sort()
eq('alert set from mapped topology', keys, expected)
if (!alerts.every((a) => a.source === 'reachability')) fail('alerts must be stamped reachability')
const ids = new Set(alerts.map((a) => a.id))
if (ids.size !== alerts.length) fail('duplicate alert ids')
ok(`mapped topology alerts (${alerts.length}): healthy ALB/NLB/TGW/private-NAT/open-SG paths raise none`)

// --- severities and NAT state ---
const sev = new Map(alerts.map((a) => [a.checkId, a.severity]))
eq('cross-zone empty AZ is medium', sev.get('reachability.cross_zone_empty_az'), 'medium')
eq('NAT blackhole is medium', sev.get('reachability.private_egress_nat_blackhole'), 'medium')
eq('SG mismatch stays high', sev.get('reachability.alb_target_sg_mismatch'), 'high')
eq('pending NAT yields no connectivity facts', natReach({ NatGatewayId: 'nat-p', State: 'pending', ConnectivityType: 'public', NatGatewayAddresses: [] }), {})
ok('alert severities + pending NAT skipped')

// --- elb attribute / target health collection ---
const nlbMisses = elbAttributeMisses(
  fx.loadBalancers,
  fx.targetGroups,
  {},
  {},
)
if (!fx.loadBalancers.some((lb) => lb.Type === 'network') || nlbMisses.length === 0) {
  fail('unread attributes of network LBs / non-HTTP TGs must be reported')
}
const lbArn = (n: string) => `arn:aws:elasticloadbalancing:us-east-1:0:targetgroup/${n}/1`
async function checkTargetHealth(): Promise<void> {
  const got = await collectTargetHealth(
    [lbArn('ok'), lbArn('slow'), lbArn('boom'), lbArn('empty')],
    async (arn) => {
      if (arn.includes('/ok/')) {
        return [
          { Target: { Id: 'i-1' }, TargetHealth: { State: 'healthy' } },
          { Target: { Id: '10.0.0.5' }, TargetHealth: { State: 'healthy' } },
        ]
      }
      if (arn.includes('/slow/')) return null
      if (arn.includes('/boom/')) throw new Error('boom')
      return []
    },
  )
  eq('targets (instances only)', got.tgTargets, { [lbArn('ok')]: ['i-1'] })
  eq('states', got.tgTargetStates, { [lbArn('ok')]: { 'i-1': 'healthy' } })
  eq('misses (timeout + throw)', [...got.misses].sort(), ['boom', 'slow'])
  ok('collectTargetHealth: ok / timeout / throw / empty')
}

checkTargetHealth()
  .then(() => console.log('OK: architecture-map topology mapping (Describe* → reach → alerts)'))
  .catch((e: unknown) => fail(String(e)))
