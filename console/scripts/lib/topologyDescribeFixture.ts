/**
 * Raw Describe* shapes (typed against the SDK, so no casts) for the topology
 * mapping check. One VPC that exercises every reachability rule end to end.
 */
import type {
  Instance,
  InternetGateway,
  NatGateway,
  RouteTable,
  SecurityGroup,
  Subnet,
  Vpc,
} from '@aws-sdk/client-ec2'
import type {
  LoadBalancer,
  TargetGroup,
} from '@aws-sdk/client-elastic-load-balancing-v2'

export const VPC_ID = 'vpc-map'

export const vpcs: Vpc[] = [{ VpcId: VPC_ID, CidrBlock: '10.0.0.0/16', State: 'available' }]

function subnet(
  id: string,
  cidr: string,
  az: string,
  extra: Partial<Subnet> = {},
): Subnet {
  return {
    SubnetId: id,
    VpcId: VPC_ID,
    CidrBlock: cidr,
    AvailabilityZone: az,
    State: 'available',
    ...extra,
  }
}

export const subnets: Subnet[] = [
  subnet('subnet-pub', '10.0.1.0/24', 'us-east-1a', {
    MapPublicIpOnLaunch: true,
    Tags: [{ Key: 'Name', Value: 'map-public-a' }],
  }),
  subnet('subnet-nat', '10.0.2.0/24', 'us-east-1a', {
    Tags: [{ Key: 'Name', Value: 'map-app-a' }],
  }),
  subnet('subnet-tgw', '10.0.3.0/24', 'us-east-1a', {
    Tags: [{ Key: 'Name', Value: 'map-tgw-a' }],
  }),
  subnet('subnet-hole', '10.0.4.0/24', 'us-east-1a', {
    Tags: [{ Key: 'Name', Value: 'map-hole-a' }],
  }),
  subnet('subnet-b', '10.0.5.0/24', 'us-east-1b', {
    Tags: [{ Key: 'Name', Value: 'map-app-b' }],
  }),
]

export const routeTables: RouteTable[] = [
  {
    RouteTableId: 'rtb-pub',
    VpcId: VPC_ID,
    Associations: [{ SubnetId: 'subnet-pub', Main: false }],
    Routes: [
      { DestinationCidrBlock: '10.0.0.0/16', GatewayId: 'local', State: 'active' },
      { DestinationCidrBlock: '0.0.0.0/0', GatewayId: 'igw-map', State: 'active' },
    ],
  },
  {
    RouteTableId: 'rtb-nat',
    VpcId: VPC_ID,
    Associations: [{ SubnetId: 'subnet-nat', Main: false }],
    Routes: [
      { DestinationCidrBlock: '0.0.0.0/0', NatGatewayId: 'nat-pub', State: 'active' },
    ],
  },
  {
    RouteTableId: 'rtb-tgw',
    VpcId: VPC_ID,
    Associations: [{ SubnetId: 'subnet-tgw', Main: false }],
    Routes: [
      { DestinationCidrBlock: '0.0.0.0/0', TransitGatewayId: 'tgw-1', State: 'active' },
    ],
  },
  {
    RouteTableId: 'rtb-main',
    VpcId: VPC_ID,
    Associations: [{ Main: true }],
    Routes: [
      { DestinationCidrBlock: '0.0.0.0/0', NatGatewayId: 'nat-gone', State: 'blackhole' },
    ],
  },
]

export const igws: InternetGateway[] = [
  {
    InternetGatewayId: 'igw-map',
    Attachments: [{ VpcId: VPC_ID, State: 'attached' }],
  },
]

export const nats: NatGateway[] = [
  {
    NatGatewayId: 'nat-pub',
    VpcId: VPC_ID,
    SubnetId: 'subnet-pub',
    State: 'available',
    ConnectivityType: 'public',
    NatGatewayAddresses: [{ AllocationId: 'eipalloc-1', PublicIp: '203.0.113.10' }],
  },
  {
    NatGatewayId: 'nat-private',
    VpcId: VPC_ID,
    SubnetId: 'subnet-nat',
    State: 'available',
    ConnectivityType: 'private',
    NatGatewayAddresses: [{ PrivateIp: '10.0.2.50' }],
  },
  {
    NatGatewayId: 'nat-noeip',
    VpcId: VPC_ID,
    SubnetId: 'subnet-pub',
    State: 'available',
    ConnectivityType: 'public',
    NatGatewayAddresses: [{ PrivateIp: '10.0.1.60' }],
  },
]

export const securityGroups: SecurityGroup[] = [
  {
    GroupId: 'sg-lb',
    VpcId: VPC_ID,
    IpPermissions: [
      { IpProtocol: 'tcp', FromPort: 80, ToPort: 80, IpRanges: [{ CidrIp: '0.0.0.0/0' }] },
    ],
  },
  {
    GroupId: 'sg-app',
    VpcId: VPC_ID,
    IpPermissions: [
      {
        IpProtocol: 'tcp',
        FromPort: 8080,
        ToPort: 8080,
        UserIdGroupPairs: [{ GroupId: 'sg-lb' }],
      },
    ],
  },
  {
    GroupId: 'sg-ssh-only',
    VpcId: VPC_ID,
    IpPermissions: [
      { IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp: '10.0.0.0/16' }] },
    ],
  },
  {
    GroupId: 'sg-open',
    VpcId: VPC_ID,
    IpPermissions: [{ IpProtocol: '-1', IpRanges: [{ CidrIp: '0.0.0.0/0' }] }],
  },
]

function instance(
  id: string,
  subnetId: string,
  az: string,
  sg: string,
  ip: string,
  publicIp?: string,
): Instance {
  return {
    InstanceId: id,
    VpcId: VPC_ID,
    SubnetId: subnetId,
    InstanceType: 't3.micro',
    State: { Name: 'running' },
    Placement: { AvailabilityZone: az },
    PrivateIpAddress: ip,
    ...(publicIp ? { PublicIpAddress: publicIp } : {}),
    SecurityGroups: [{ GroupId: sg }],
  }
}

export const instances: Instance[] = [
  instance('i-app', 'subnet-nat', 'us-east-1a', 'sg-app', '10.0.2.10'),
  instance('i-web', 'subnet-pub', 'us-east-1a', 'sg-ssh-only', '10.0.1.10'),
  instance('i-web-ok', 'subnet-pub', 'us-east-1a', 'sg-open', '10.0.1.11', '198.51.100.7'),
  instance('i-tgw', 'subnet-tgw', 'us-east-1a', 'sg-open', '10.0.3.10'),
  instance('i-hole', 'subnet-hole', 'us-east-1a', 'sg-open', '10.0.4.10'),
]

const LB_ARN = (name: string) => `arn:aws:elasticloadbalancing:us-east-1:000000000000:loadbalancer/app/${name}/1`
const NLB_ARN = (name: string) => `arn:aws:elasticloadbalancing:us-east-1:000000000000:loadbalancer/net/${name}/1`
const TG_ARN = (name: string) => `arn:aws:elasticloadbalancing:us-east-1:000000000000:targetgroup/${name}/1`

export const arns = {
  alb: LB_ARN('map-alb'),
  nlbOff: NLB_ARN('sw-lab-nlb-off'),
  nlbOn: NLB_ARN('map-nlb-on'),
  tgAlbOk: TG_ARN('tg-alb-ok'),
  tgAlbBad: TG_ARN('tg-alb-bad'),
  tgNlbOff: TG_ARN('tg-nlb-off'),
  tgNlbOn: TG_ARN('tg-nlb-on'),
}

const zones = (ids: Array<[string, string]>) =>
  ids.map(([ZoneName, SubnetId]) => ({ ZoneName, SubnetId }))

export const loadBalancers: LoadBalancer[] = [
  {
    LoadBalancerArn: arns.alb,
    LoadBalancerName: 'map-alb',
    Type: 'application',
    Scheme: 'internet-facing',
    VpcId: VPC_ID,
    SecurityGroups: ['sg-lb'],
    AvailabilityZones: zones([['us-east-1a', 'subnet-pub']]),
    State: { Code: 'active' },
  },
  {
    // The name says "lab" on purpose: only the real tag may mark a Lab.
    LoadBalancerArn: arns.nlbOff,
    LoadBalancerName: 'sw-lab-nlb-off',
    Type: 'network',
    Scheme: 'internal',
    VpcId: VPC_ID,
    AvailabilityZones: zones([
      ['us-east-1a', 'subnet-nat'],
      ['us-east-1b', 'subnet-b'],
    ]),
    State: { Code: 'active' },
  },
  {
    LoadBalancerArn: arns.nlbOn,
    LoadBalancerName: 'map-nlb-on',
    Type: 'network',
    Scheme: 'internal',
    VpcId: VPC_ID,
    AvailabilityZones: zones([
      ['us-east-1a', 'subnet-nat'],
      ['us-east-1b', 'subnet-b'],
    ]),
    State: { Code: 'active' },
  },
]

export const targetGroups: TargetGroup[] = [
  {
    TargetGroupArn: arns.tgAlbOk,
    TargetGroupName: 'tg-alb-ok',
    Protocol: 'HTTP',
    Port: 8080,
    HealthCheckPort: 'traffic-port',
    TargetType: 'instance',
    VpcId: VPC_ID,
    LoadBalancerArns: [arns.alb],
  },
  {
    TargetGroupArn: arns.tgAlbBad,
    TargetGroupName: 'tg-alb-bad',
    Protocol: 'HTTP',
    Port: 8080,
    HealthCheckPort: 'traffic-port',
    TargetType: 'instance',
    VpcId: VPC_ID,
    LoadBalancerArns: [arns.alb],
  },
  {
    TargetGroupArn: arns.tgNlbOff,
    TargetGroupName: 'tg-nlb-off',
    Protocol: 'TCP',
    Port: 8080,
    HealthCheckPort: 'traffic-port',
    TargetType: 'instance',
    VpcId: VPC_ID,
    LoadBalancerArns: [arns.nlbOff],
  },
  {
    TargetGroupArn: arns.tgNlbOn,
    TargetGroupName: 'tg-nlb-on',
    Protocol: 'TCP',
    Port: 8080,
    HealthCheckPort: 'traffic-port',
    TargetType: 'ip',
    VpcId: VPC_ID,
    LoadBalancerArns: [arns.nlbOn],
  },
]

export const tgTargets: Record<string, string[]> = {
  [arns.tgAlbOk]: ['i-app'],
  [arns.tgAlbBad]: ['i-web'],
  [arns.tgNlbOff]: ['i-app'],
  [arns.tgNlbOn]: ['i-app'],
}

export const tgTargetStates: Record<string, Record<string, string>> = {
  [arns.tgAlbOk]: { 'i-app': 'healthy' },
  [arns.tgAlbBad]: { 'i-web': 'unhealthy' },
  [arns.tgNlbOff]: { 'i-app': 'healthy' },
  [arns.tgNlbOn]: { 'i-app': 'healthy' },
}

export const lbTags: Record<string, Array<{ Key?: string; Value?: string }>> = {
  [arns.alb]: [{ Key: 'Lab', Value: 'map-real-lab' }],
  [arns.nlbOff]: [],
  [arns.nlbOn]: [],
}

export const lbAttributes: Record<string, Record<string, string>> = {
  [arns.alb]: { 'load_balancing.cross_zone.enabled': 'false' },
  [arns.nlbOff]: { 'load_balancing.cross_zone.enabled': 'false' },
  [arns.nlbOn]: { 'load_balancing.cross_zone.enabled': 'true' },
}

export const tgAttributes: Record<string, Record<string, string>> = {
  [arns.tgAlbOk]: {},
  [arns.tgAlbBad]: {},
  [arns.tgNlbOff]: { 'preserve_client_ip.enabled': 'false' },
  [arns.tgNlbOn]: {},
}
