import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { Link } from 'react-router-dom'
import {
  TransformComponent,
  TransformWrapper,
  type ReactZoomPanPinchContentRef,
} from 'react-zoom-pan-pinch'
import { Notices, Mono, StatusBadge } from '../components/ServiceUi'
import { RefreshButton } from '../components/S3Ui'
import {
  listTenantsFromNodes,
  type ArchEdge,
  type ArchLayer,
  type ArchNode,
  type ArchNodeAlert,
} from '../lib/topology'
import { countAlerts, worstSeverity } from '../lib/nodeAlerts'
import { useAccountTopology } from '../lib/useAccountTopology'
import { TopologyUnreachableError } from '../lib/topologyDeadline'
import {
  EMPTY_LAYOUT,
  edgesForMindMap,
  layoutArchitectureMap,
  type MapLayout,
} from '../lib/architectureMapLayout'
import {
  filterEdgesForAllowDisplay,
  isAllowEdge,
} from '../lib/architectureMapAllowEdges'
import {
  collapseSiblingStacks,
  collapseStack,
  expandStack,
  expandedStackKeyForNode,
  stackClickAction,
  stackSizeForNode,
  withStackCards,
} from '../lib/architectureMapCollapse'
import { filterMapEdges, filterMapNodes } from '../lib/architectureMapFilter'
import { detectLambdaVpcRisks } from '../lib/architectureMapLambdaVpc'
import { idInVisibleNodes } from '../lib/architectureMapNodeTree'
import {
  detectHairpinRisks,
  detectLbPathRisks,
  detectNaclPathRisks,
  detectSubnetEgressRisks,
  detectVpceRisksOnMap,
  detectVpcDnsRisksOnMap,
  pickHairpinRisk,
  summarizeRisks,
  traceArchitecturePath,
  type TraceHop,
  type TraceProtocol,
} from '../lib/architectureMapTracePath'
import {
  ArchitectureMapConnectors,
  estimateArchNodeHeight,
} from './ArchitectureMapConnectors'
import { ArchitectureMapNodeTree } from './ArchitectureMapNodeTree'
import './ArchitectureMapPage.css'

const LAYERS: Array<{ id: ArchLayer; label: string }> = [
  { id: 'edge', label: 'Edge' },
  { id: 'networking', label: 'Networking' },
  { id: 'compute', label: 'Compute' },
  { id: 'data', label: 'Data' },
  { id: 'messaging', label: 'Messaging' },
  { id: 'identity', label: 'Identity' },
]

function kindCaption(kind: ArchNode['kind']): string {
  switch (kind) {
    case 'users':
      return 'Internet'
    case 's3':
      return 'S3'
    case 'vpc':
      return 'VPC'
    case 'igw':
      return 'IGW'
    case 'nat':
      return 'NAT'
    case 'alb':
      return 'ALB'
    case 'ec2':
      return 'EC2'
    case 'ecs-cluster':
      return 'ECS'
    case 'ecs-service':
      return 'ECS svc'
    case 'target-group':
      return 'TG'
    case 'subnet':
      return 'Subnet'
    case 'rds':
      return 'RDS'
    case 'sqs':
      return 'SQS'
    case 'iam-role':
      return 'IAM role'
    case 'iam-user':
      return 'IAM user'
    case 'lambda':
      return 'Lambda'
    case 'route53':
      return 'Route 53'
    case 'asg':
      return 'ASG'
    case 'iam-allows':
      return 'Allows'
    default:
      return kind
  }
}

function NodeIcon({ kind }: { kind: ArchNode['kind'] }) {
  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.6,
    'aria-hidden': true as const,
  }
  switch (kind) {
    case 'users':
      return (
        <svg {...common}>
          <circle cx="9" cy="8" r="2.5" />
          <circle cx="15" cy="8" r="2.5" />
          <path d="M4.5 18c.5-2.5 2.4-4 4.5-4s4 1.5 4.5 4" />
          <path d="M10.5 18c.5-2.5 2.4-4 4.5-4s4 1.5 4.5 4" />
        </svg>
      )
    case 's3':
      return (
        <svg {...common}>
          <path d="M4 8l8-3 8 3v8l-8 3-8-3V8z" />
          <path d="M4 8l8 3 8-3M12 11v9" />
        </svg>
      )
    case 'igw':
      return (
        <svg {...common}>
          <path d="M4 14c2-4 5-6 8-6s6 2 8 6" />
          <path d="M12 8V4M9 5l3-2 3 2" />
          <circle cx="12" cy="16" r="2" />
        </svg>
      )
    case 'nat':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" />
          <path d="M12 8v8M9 11l3-3 3 3M9 14l3 3 3-3" />
        </svg>
      )
    case 'alb':
      return (
        <svg {...common}>
          <path d="M12 4v4M12 16v4" />
          <circle cx="12" cy="12" r="3" />
          <path d="M5 8l7 4 7-4M5 16l7-4 7 4" />
        </svg>
      )
    case 'ec2':
      return (
        <svg {...common}>
          <rect x="5" y="4" width="14" height="16" rx="1.5" />
          <path d="M8 8h8M8 12h8M8 16h5" />
        </svg>
      )
    case 'ecs-cluster':
      return (
        <svg {...common}>
          <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" />
          <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
        </svg>
      )
    case 'ecs-service':
      return (
        <svg {...common}>
          <rect x="4" y="6" width="16" height="12" rx="2" />
          <path d="M8 10h8M8 14h5" />
        </svg>
      )
    case 'target-group':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3" />
          <path d="M12 5v2M12 17v2M5 12h2M17 12h2" />
          <path d="M7.5 7.5l1.5 1.5M15 15l1.5 1.5M7.5 16.5L9 15M15 9l1.5-1.5" />
        </svg>
      )
    case 'subnet':
      return (
        <svg {...common}>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M3 10h18M9 10v9M15 10v9" />
        </svg>
      )
    case 'rds':
      return (
        <svg {...common}>
          <ellipse cx="12" cy="7" rx="7" ry="3" />
          <path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7" />
          <path d="M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5" />
        </svg>
      )
    case 'sqs':
      return (
        <svg {...common}>
          <rect x="3" y="6" width="18" height="12" rx="2" />
          <path d="M7 10h10M7 14h6" />
        </svg>
      )
    case 'iam-role':
      return (
        <svg {...common}>
          <circle cx="12" cy="10" r="3.5" />
          <path d="M12 13.5V20M12 20l-2.5 2M12 20l2.5 2M12 17h2.5" />
          <circle cx="12" cy="10" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'iam-user':
      return (
        <svg {...common}>
          <circle cx="12" cy="8" r="3" />
          <path d="M6 19c1.5-3 3.5-4.5 6-4.5S16.5 16 18 19" />
        </svg>
      )
    case 'lambda':
      return (
        <svg {...common}>
          <path d="M8 4h5l5 16h-5L8 4z" />
          <path d="M7 12h6" />
        </svg>
      )
    case 'route53':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" />
          <path d="M12 4v16M4 12h16" />
          <path d="M6 8c2 1 4 1.5 6 1.5S16 9 18 8M6 16c2-1 4-1.5 6-1.5S16 15 18 16" />
        </svg>
      )
    case 'asg':
      return (
        <svg {...common}>
          <rect x="2" y="5" width="7" height="10" rx="1" />
          <rect x="9.5" y="3" width="5" height="14" rx="1" />
          <rect x="15" y="5" width="7" height="10" rx="1" />
        </svg>
      )
    case 'iam-allows':
      return (
        <svg {...common}>
          <rect x="4" y="5" width="16" height="14" rx="2" />
          <path d="M8 10h8M8 14h5" />
          <circle cx="17" cy="7" r="2.5" />
        </svg>
      )
    default:
      return (
        <svg {...common}>
          <rect x="5" y="5" width="14" height="14" rx="2" />
        </svg>
      )
  }
}

function alertTone(severity: ReturnType<typeof worstSeverity>): string {
  if (!severity) return ''
  return ` severity-${severity}`
}

function ArchNodeButton({
  node,
  selected,
  related,
  onSelect,
  onHover,
  allowCount,
  stackSize,
  style,
  traceRole,
  traceHopIndex,
  traceBlocked,
  traceDim,
  tracePathMode,
}: {
  node: ArchNode
  selected: boolean
  related: boolean
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
  allowCount?: number
  stackSize?: number
  style?: CSSProperties
  traceRole?: 'source' | 'dest' | 'path' | null
  traceHopIndex?: number
  traceBlocked?: boolean
  traceDim?: boolean
  tracePathMode?: boolean
}) {
  const iamMid = node.kind === 'iam-role'
  const alerts = node.alerts ?? []
  const worst = worstSeverity(alerts)
  const stacked = stackSize !== undefined && stackSize > 1
  const traceClass = [
    traceRole === 'source' ? ' is-trace-source' : '',
    traceRole === 'dest' ? ' is-trace-dest' : '',
    traceRole === 'path' || traceRole === 'source' || traceRole === 'dest'
      ? ' is-trace-path'
      : '',
    traceBlocked ? ' is-trace-blocked' : '',
    traceDim ? ' is-trace-dim' : '',
  ].join('')
  return (
    <button
      type="button"
      className={`arch-node${selected ? ' is-selected' : ''}${related && !selected ? ' is-related' : ''}${iamMid ? ' is-iam-mid' : ''}${stacked ? ' is-stack' : ''}${worst ? ' has-alert' : ''}${alertTone(worst)}${traceClass}`}
      data-node={node.id}
      data-kind={node.kind}
      data-layer={node.layer}
      data-alert-count={alerts.length || undefined}
      data-stack-size={stacked ? stackSize : undefined}
      data-trace-role={traceRole ?? undefined}
      style={style}
      onClick={() => onSelect(node.id)}
      onMouseEnter={() => onHover(node.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(node.id)}
      onBlur={() => onHover(null)}
      title={
        traceBlocked
          ? 'BLOCKED hop'
          : alerts[0]
            ? `${alerts[0].title}${alerts.length > 1 ? ` (+${alerts.length - 1})` : ''}`
            : stacked
              ? tracePathMode
                ? `×${stackSize} siblings — click to pick as a trace endpoint`
                : `×${stackSize} siblings — click to expand`
              : undefined
      }
    >
      {traceRole === 'source' || traceRole === 'dest' ? (
        <span className="arch-trace-ab" aria-hidden="true">
          {traceRole === 'source' ? 'A' : 'B'}
        </span>
      ) : null}
      {traceBlocked ? (
        <span className="arch-trace-badge is-blocked" aria-label="Blocked hop">
          !
        </span>
      ) : traceHopIndex !== undefined ? (
        <span className="arch-trace-badge" aria-hidden="true">
          {traceHopIndex}
        </span>
      ) : null}
      <span className="arch-node-icon" aria-hidden="true">
        <NodeIcon kind={node.kind} />
        {allowCount !== undefined && allowCount > 0 ? (
          <span className="arch-allow-badge" title={`${allowCount} identity Allows`}>
            {allowCount}
          </span>
        ) : null}
        {alerts.length > 0 ? (
          <span
            className={`arch-alert-badge${alertTone(worst)}`}
            title={`${alerts.length} finding${alerts.length === 1 ? '' : 's'}`}
          >
            {alerts.length}
          </span>
        ) : null}
      </span>
      <span className="arch-node-kind">{kindCaption(node.kind)}</span>
      <span className="arch-node-label">{node.label}</span>
      {stacked ? (
        <span className="arch-stack-pill" aria-label={`${stackSize} identical siblings`}>
          ×{stackSize}
        </span>
      ) : null}
      {node.status ? (
        <span className="arch-node-status">
          <StatusBadge status={node.status} />
        </span>
      ) : null}
    </button>
  )
}

function FindingsList({ alerts }: { alerts: ArchNodeAlert[] }) {
  if (alerts.length === 0) return null
  return (
    <div className="arch-findings">
      <h3>Findings ({alerts.length})</h3>
      <ul>
        {alerts.map((a) => (
          <li key={a.id} data-severity={a.severity} data-source={a.source}>
            <div className="arch-finding-head">
              <span className={`arch-finding-sev severity-${a.severity}`}>
                {a.severity}
              </span>
              <span className="arch-finding-src">{a.source}</span>
            </div>
            {a.checkId ? (
              <code className="aws-mono arch-finding-check">{a.checkId}</code>
            ) : null}
            <strong>{a.title}</strong>
            <p>{a.detail}</p>
            {a.remediation ? (
              <p className="arch-finding-fix" data-testid="arch-finding-fix">
                <span className="arch-finding-fix-label">Fix:</span> {a.remediation}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

function TraceHopsList({ hops }: { hops: TraceHop[] }) {
  if (hops.length === 0) return null
  return (
    <div className="arch-hops" data-testid="arch-trace-hops">
      <h3>Hops ({hops.length})</h3>
      <ul>
        {hops.map((h) => (
          <li key={`${h.index}:${h.nodeId}`} data-status={h.status}>
            <div className="arch-hop-head">
              <span className="arch-hop-idx">#{h.index}</span>
              <span
                className={`arch-hop-status${h.status === 'blocked' ? ' is-blocked' : ''}`}
              >
                {h.status}
              </span>
              <span>{h.kind}</span>
              {h.status === 'blocked' ? (
                <span
                  className={`arch-hop-cause is-${h.blockedBy ?? 'network'}`}
                  data-testid="arch-hop-cause"
                >
                  {h.blockedBy === 'policy' ? 'policy-blocked' : 'network-blocked'}
                </span>
              ) : null}
            </div>
            <strong>{h.label}</strong>
            <p>{h.reason}</p>
          </li>
        ))}
      </ul>
    </div>
  )
}

function edgesForNode(edges: ArchEdge[], id: string): ArchEdge[] {
  return edges.filter((e) => e.from === id || e.to === id)
}

export function ArchitectureMapPage() {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [showLinks, setShowLinks] = useState(true)
  const [showStaff, setShowStaff] = useState(false)
  const [findingsOnly, setFindingsOnly] = useState(false)
  /** Local reachability mode on this canvas (#921) — not a separate app. */
  const [tracePathMode, setTracePathMode] = useState(false)
  const [traceSourceId, setTraceSourceId] = useState<string | null>(null)
  const [traceDestId, setTraceDestId] = useState<string | null>(null)
  const [traceProtocol, setTraceProtocol] = useState<TraceProtocol>('TCP')
  const [tracePort, setTracePort] = useState<string>('443')
  /** Off by default — mega-org Allow fan-out is ~80% of visual noise (#916). */
  const [showAllAllowEdges, setShowAllAllowEdges] = useState(false)
  /** Expanded sibling stacks (×N cards) — #917. */
  const [expandedStackKeys, setExpandedStackKeys] = useState<Set<string>>(
    () => new Set(),
  )
  /** Optional StackMap detail layers — off by default (#914). */
  const [showEcsServices, setShowEcsServices] = useState(false)
  const [showTargetGroups, setShowTargetGroups] = useState(false)
  const [showSubnets, setShowSubnets] = useState(false)
  const [tenantFilter, setTenantFilter] = useState<string>('all')
  const [layers, setLayers] = useState<Record<ArchLayer, boolean>>({
    edge: true,
    networking: true,
    compute: true,
    data: true,
    messaging: true,
    identity: true,
  })
  const [live, setLive] = useState(true)

  const topologyQuery = useAccountTopology({ live })
  const topo = topologyQuery.data ?? null
  const loading = topologyQuery.isPending && !topo
  const error =
    topologyQuery.error instanceof Error
      ? topologyQuery.error.message
      : topologyQuery.error
        ? String(topologyQuery.error)
        : null

  const nodes = topo?.nodes ?? []
  const edges = topo?.edges ?? []
  const gaps = useMemo(() => {
    const all = topo?.gaps ?? []
    if (tenantFilter === 'all') return all
    const needle = tenantFilter.replace(/^t/, '')
    return all.filter((g) => {
      if (g.id.includes('gap-sg') || g.id.includes('gap-resource')) return true
      return (
        g.id.includes(tenantFilter) ||
        g.label.includes(tenantFilter) ||
        g.detail.includes(tenantFilter) ||
        g.id.includes(`tenant-${needle}`) ||
        g.label.includes(`tenant-${needle}`)
      )
    })
  }, [topo?.gaps, tenantFilter])

  const tenants = useMemo(() => listTenantsFromNodes(nodes), [nodes])

  const alertTotal = useMemo(() => countAlerts(nodes), [nodes])

  const filteredNodes = useMemo(
    () =>
      filterMapNodes(nodes, {
        layers,
        tenantFilter,
        showStaff,
        findingsOnly,
        showEcsServices,
        showTargetGroups,
        showSubnets,
      }),
    [
      nodes,
      layers,
      tenantFilter,
      showStaff,
      findingsOnly,
      showEcsServices,
      showTargetGroups,
      showSubnets,
    ],
  )

  const mindEdges = useMemo(
    () => edgesForMindMap(edges, nodes),
    [edges, nodes],
  )

  const filteredEdges = useMemo(
    () => filterMapEdges(mindEdges, filteredNodes),
    [mindEdges, filteredNodes],
  )

  const collapsed = useMemo(
    () => collapseSiblingStacks(filteredNodes, filteredEdges, expandedStackKeys),
    [filteredNodes, filteredEdges, expandedStackKeys],
  )

  const visible = collapsed.nodes
  const cardHeightById = useMemo(() => {
    const m = new Map<string, number>()
    for (const n of visible) {
      m.set(n.id, estimateArchNodeHeight(n))
    }
    return m
  }, [visible])
  const layoutEdges = collapsed.edges

  // Layer / findings / staff / tenant filters can hide the current node —
  // clear so highlight + Allow focus links do not stick to a ghost selection.
  useEffect(() => {
    if (!idInVisibleNodes(selectedId, visible)) {
      setSelectedId(null)
    }
    if (!idInVisibleNodes(hoverId, visible)) {
      setHoverId(null)
    }
    if (!idInVisibleNodes(traceSourceId, visible)) {
      setTraceSourceId(null)
    }
    if (!idInVisibleNodes(traceDestId, visible)) {
      setTraceDestId(null)
    }
  }, [visible, selectedId, hoverId, traceSourceId, traceDestId])

  const selected =
    visible.find((n) => n.id === selectedId) ??
    nodes.find((n) => n.id === selectedId) ??
    null

  const selectedStackKey = selectedId
    ? expandedStackKeyForNode(
        selectedId,
        collapsed.memberStackKey,
        expandedStackKeys,
      )
    : null
  const selectedStackSize = selectedStackKey
    ? [...collapsed.memberStackKey.values()].filter(
        (k) => k === selectedStackKey,
      ).length
    : 0

  const allowFocusIds = useMemo(() => {
    const s = new Set<string>()
    if (selectedId) s.add(selectedId)
    if (hoverId) s.add(hoverId)
    return s
  }, [selectedId, hoverId])

  const visibleEdges = useMemo(() => {
    if (!showLinks) return []
    return filterEdgesForAllowDisplay(layoutEdges, {
      showAllAllowEdges,
      focusIds: allowFocusIds,
    })
  }, [layoutEdges, showLinks, showAllAllowEdges, allowFocusIds])

  /** Incident edges + everything reachable following from→to from the selection. */
  const flowEdgeIds = useMemo(() => {
    const s = new Set<string>()
    if (!selectedId) return s
    // Walk the full layout graph (incl. hidden Allows) so selection flow
    // still knows role→resource hops when those lines are later revealed.
    for (const e of layoutEdges) {
      if (e.from === selectedId || e.to === selectedId) s.add(e.id)
    }
    const outbound = new Map<string, ArchEdge[]>()
    for (const e of layoutEdges) {
      const list = outbound.get(e.from) ?? []
      list.push(e)
      outbound.set(e.from, list)
    }
    const queue = [selectedId]
    const seen = new Set<string>([selectedId])
    while (queue.length > 0) {
      const cur = queue.shift()
      if (!cur) break
      for (const e of outbound.get(cur) ?? []) {
        s.add(e.id)
        if (!seen.has(e.to)) {
          seen.add(e.to)
          queue.push(e.to)
        }
      }
    }
    return s
  }, [layoutEdges, selectedId])

  const selectedEdges = selectedId
    ? edgesForNode(visibleEdges, selectedId)
    : []

  const allowByRole = useMemo(() => {
    const m = new Map<string, ArchNode>()
    for (const n of nodes) {
      if (n.kind === 'iam-allows' && n.roleId) m.set(n.roleId, n)
    }
    return m
  }, [nodes])

  const relatedIds = useMemo(() => {
    const s = new Set<string>()
    if (selectedId) {
      for (const e of layoutEdges) {
        if (!flowEdgeIds.has(e.id)) continue
        s.add(e.from)
        s.add(e.to)
      }
      s.delete(selectedId)
      const hub = allowByRole.get(selectedId)
      if (hub?.allowBreakdown) {
        for (const b of hub.allowBreakdown) s.add(b.targetId)
      }
    }
    // Hover/select focus: mark the other end of revealed Allow joins.
    for (const e of layoutEdges) {
      if (!isAllowEdge(e)) continue
      if (allowFocusIds.has(e.from)) s.add(e.to)
      if (allowFocusIds.has(e.to)) s.add(e.from)
    }
    for (const id of allowFocusIds) s.delete(id)
    return s
  }, [layoutEdges, selectedId, flowEdgeIds, allowByRole, allowFocusIds])

  const layoutVpc =
    nodes.find(
      (n) =>
        n.kind === 'vpc' &&
        (n.label.toLowerCase().includes('arch-map') ||
          n.meta.some((m) => m.label === 'Default' && m.value === 'no')),
    ) ?? nodes.find((n) => n.kind === 'vpc')

  const vpcLabel = layoutVpc?.label ?? 'VPC'

  const [mapLayout, setMapLayout] = useState<MapLayout>(EMPTY_LAYOUT)
  const layoutFpRef = useRef('')

  const layoutFingerprint = useMemo(() => {
    const nodePart = visible
      .map((n) => n.id)
      .sort()
      .join(',')
    const edgePart = layoutEdges
      .map((e) => e.id)
      .sort()
      .join(',')
    return `${vpcLabel}|${nodePart}|${edgePart}`
  }, [visible, layoutEdges, vpcLabel])

  useEffect(() => {
    if (layoutFingerprint === layoutFpRef.current) return
    let cancelled = false
    void layoutArchitectureMap(visible, layoutEdges, vpcLabel).then(
      (next) => {
        if (cancelled) return
        layoutFpRef.current = layoutFingerprint
        setMapLayout(next)
      },
    )
    return () => {
      cancelled = true
    }
  }, [visible, layoutEdges, vpcLabel, layoutFingerprint])

  function toggleLayer(id: ArchLayer) {
    setLayers((cur) => ({ ...cur, [id]: !cur[id] }))
  }

  const hairpinRisks = useMemo(
    () => detectHairpinRisks(nodes, edges),
    [nodes, edges],
  )

  const lbPathRisks = useMemo(
    () => detectLbPathRisks(nodes, edges),
    [nodes, edges],
  )

  const egressRisks = useMemo(
    () => detectSubnetEgressRisks(nodes, edges),
    [nodes, edges],
  )

  const naclRisks = useMemo(
    () => detectNaclPathRisks(nodes, edges),
    [nodes, edges],
  )

  const vpceRisks = useMemo(
    () => detectVpceRisksOnMap(nodes, edges),
    [nodes, edges],
  )

  const lambdaVpcRisks = useMemo(
    () => detectLambdaVpcRisks(nodes, edges),
    [nodes, edges],
  )

  const dnsRisks = useMemo(
    () => detectVpcDnsRisksOnMap(nodes, edges),
    [nodes, edges],
  )

  const riskRows = useMemo(
    () =>
      summarizeRisks({
        hairpin: hairpinRisks,
        lbPath: lbPathRisks,
        egress: egressRisks,
        nacl: naclRisks,
        vpce: vpceRisks,
        lambdaVpc: lambdaVpcRisks,
        dns: dnsRisks,
      }),
    [
      hairpinRisks,
      lbPathRisks,
      egressRisks,
      naclRisks,
      vpceRisks,
      lambdaVpcRisks,
      dnsRisks,
    ],
  )
  const riskTotal = riskRows.reduce((n, r) => n + r.count, 0)

  const hairpinHook = useMemo(
    () => pickHairpinRisk(hairpinRisks, traceSourceId, traceDestId),
    [hairpinRisks, traceSourceId, traceDestId],
  )

  const tracePortNum = useMemo(() => {
    const n = Number.parseInt(tracePort, 10)
    if (!Number.isFinite(n) || n < 1 || n > 65535) return null
    return n
  }, [tracePort])

  const traceNodes = useMemo(
    () => withStackCards(nodes, collapsed.stacksByCardId),
    [nodes, collapsed.stacksByCardId],
  )

  const traceResult = useMemo(() => {
    if (!tracePathMode || !traceSourceId || !traceDestId) return null
    return traceArchitecturePath(traceNodes, layoutEdges, {
      sourceId: traceSourceId,
      destId: traceDestId,
      protocol: traceProtocol,
      port: tracePortNum,
      hairpin: hairpinHook,
      lbPathRisks,
      subnetEgressRisks: egressRisks,
    })
  }, [
    tracePathMode,
    traceSourceId,
    traceDestId,
    traceProtocol,
    tracePortNum,
    traceNodes,
    layoutEdges,
    hairpinHook,
    lbPathRisks,
    egressRisks,
  ])

  const traceEdgeStatus = useMemo(() => {
    const m = new Map<string, 'ok' | 'blocked'>()
    if (!traceResult) return m
    for (const h of traceResult.hops) {
      if (!h.edgeId) continue
      m.set(h.edgeId, h.status === 'blocked' ? 'blocked' : 'ok')
    }
    return m
  }, [traceResult])

  const traceHopByNode = useMemo(() => {
    const m = new Map<string, TraceHop>()
    if (!traceResult) return m
    for (const h of traceResult.hops) {
      // Prefer blocked hop annotation when node appears twice (hairpin A=B)
      const prev = m.get(h.nodeId)
      if (!prev || h.status === 'blocked') m.set(h.nodeId, h)
    }
    return m
  }, [traceResult])

  const transformRef = useRef<ReactZoomPanPinchContentRef | null>(null)
  /** Sidebar picks — center after select / sheet layout settles. */
  const pendingCenterId = useRef<string | null>(null)

  function centerCanvasOnNode(id: string) {
    const root = transformRef.current
    const el = document.querySelector(
      `.arch-canvas [data-node="${CSS.escape(id)}"]`,
    )
    const wrap = document.querySelector('.arch-pan-wrapper')
    if (!root) return
    if (!(el instanceof HTMLElement) || !(wrap instanceof HTMLElement)) return
    const node = el.getBoundingClientRect()
    const view = wrap.getBoundingClientRect()
    const dx = view.left + view.width / 2 - (node.left + node.width / 2)
    const dy = view.top + view.height / 2 - (node.top + node.height / 2)
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return
    const { scale, positionX, positionY } = root.state
    void root.setTransform(
      positionX + dx,
      positionY + dy,
      scale,
      280,
      'easeOut',
    )
  }

  function clearTraceEnds() {
    setTraceSourceId(null)
    setTraceDestId(null)
  }

  function stopTracePath() {
    setTracePathMode(false)
    clearTraceEnds()
    setSelectedId(null)
  }

  function onSelect(id: string, opts?: { center?: boolean }) {
    const action = stackClickAction(id, collapsed.stacksByCardId, tracePathMode)
    if (action.type === 'expand') {
      setExpandedStackKeys((cur) => expandStack(cur, action.key))
      setSelectedId(null)
      return
    }
    // Trace Path: canvas/tree clicks only set A→B — never open the inspect sheet.
    if (tracePathMode) {
      if (!traceSourceId || (traceSourceId && traceDestId)) {
        setTraceSourceId(id)
        setTraceDestId(null)
      } else {
        setTraceDestId(id)
      }
      setSelectedId(null)
      if (opts?.center) pendingCenterId.current = id
      return
    }
    if (opts?.center) {
      // Sidebar: always select + center (no toggle-off).
      setSelectedId(id)
      pendingCenterId.current = id
      return
    }
    setSelectedId((cur) => (cur === id ? null : id))
  }

  // Inspect sheet (resource detail) vs Trace Path hop sheet — mutually gated.
  const sheetOpen =
    (!tracePathMode && Boolean(selected)) ||
    Boolean(tracePathMode && traceResult)

  useEffect(() => {
    const id = pendingCenterId.current
    if (!id) return
    const t = window.setTimeout(() => {
      if (pendingCenterId.current !== id) return
      pendingCenterId.current = null
      centerCanvasOnNode(id)
    }, 50)
    return () => window.clearTimeout(t)
  }, [selectedId, traceSourceId, traceDestId, sheetOpen])

  function nodeLabel(id: string): string {
    return traceNodes.find((n) => n.id === id)?.label ?? id
  }

  return (
    <div className="arch-page" data-testid="architecture-map">
      <h1 className="aws-h1">Architecture map</h1>
      <p className="aws-desc">
        Live topology of this local account: attachments, routes, targets, task
        roles and IAM <code>Allow</code>s, with finding badges for reachability,
        IAM and gaps. Lab seed: <code>./bin/architecture-map-seed.sh</code>.
      </p>

      <Notices error={error} />

      <div className="arch-toolbar-row">
        <button
          type="button"
          className="arch-live"
          data-state={live ? 'live' : 'paused'}
          onClick={() => setLive((v) => !v)}
          title={
            live
              ? 'Polling every 8s — click to pause'
              : 'Paused — click to resume'
          }
        >
          <span className="arch-live-dot" aria-hidden="true" />
          <span>{live ? 'Live' : 'Paused'}</span>
        </button>

        <fieldset className="arch-toggles">
          <legend>Layers</legend>
          {LAYERS.map((layer) => (
            <label
              key={layer.id}
              className="arch-toggle"
            >
              <input
                type="checkbox"
                checked={layers[layer.id]}
                onChange={() => toggleLayer(layer.id)}
              />
              {layer.label}
            </label>
          ))}
          <label className="arch-toggle">
            <input
              type="checkbox"
              checked={showLinks}
              onChange={() => setShowLinks((v) => !v)}
            />
            Links
          </label>
          <label
            className="arch-toggle"
            data-testid="arch-show-ecs-services"
            title="Draw ECS services as nodes (ALB→TG→service→cluster)"
          >
            <input
              type="checkbox"
              checked={showEcsServices}
              onChange={() => setShowEcsServices((v) => !v)}
            />
            ECS services
          </label>
          <label
            className="arch-toggle"
            data-testid="arch-show-target-groups"
            title="Draw target groups between load balancers and targets"
          >
            <input
              type="checkbox"
              checked={showTargetGroups}
              onChange={() => setShowTargetGroups((v) => !v)}
            />
            Target groups
          </label>
          <label
            className="arch-toggle"
            data-testid="arch-show-subnets"
            title="Draw subnets inside the VPC hull"
          >
            <input
              type="checkbox"
              checked={showSubnets}
              onChange={() => setShowSubnets((v) => !v)}
            />
            Subnets
          </label>
          <label className="arch-toggle">
            <input
              type="checkbox"
              checked={showStaff}
              onChange={() => setShowStaff((v) => !v)}
            />
            Staff users
          </label>
          <label className="arch-toggle">
            <input
              type="checkbox"
              checked={findingsOnly}
              onChange={() => setFindingsOnly((v) => !v)}
            />
            Findings only{alertTotal > 0 ? ` (${alertTotal})` : ''}
          </label>
          <label
            className="arch-toggle"
            title="Draw every IAM Allow at full opacity. Off = yellow guides stay at 80% until you hover/click a role or target."
            data-testid="arch-show-all-allows"
          >
            <input
              type="checkbox"
              checked={showAllAllowEdges}
              onChange={() => setShowAllAllowEdges((v) => !v)}
            />
            Full IAM edges
          </label>
        </fieldset>

        <label className="arch-tenant-filter">
          <span>Tenant</span>
          <select
            value={tenantFilter}
            onChange={(e) => {
              setTenantFilter(e.target.value)
              setSelectedId(null)
            }}
            aria-label="Filter by tenant"
          >
            <option value="all">All ({tenants.length || 0})</option>
            {tenants.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>

        <div className="spacer" style={{ flex: 1 }} />

        <span className="arch-meta">
          {loading && !topo
            ? 'Loading…'
            : topo
              ? `Updated ${new Date(topo.fetchedAt).toLocaleTimeString()} · ${topo.fetchMs}ms`
              : topologyQuery.error instanceof TopologyUnreachableError
                ? 'LocalEmu unreachable'
                : null}
        </span>
        <button
          type="button"
          className="arch-toggle arch-trace-tool"
          aria-pressed={tracePathMode}
          title="Pick Source then Destination to evaluate local reachability on this map"
          data-testid="arch-trace-path"
          onClick={() => {
            if (tracePathMode) {
              stopTracePath()
              return
            }
            setSelectedId(null)
            setTracePathMode(true)
          }}
        >
          {tracePathMode
            ? 'Disable Trace Path tool'
            : 'Enable Trace Path tool'}
        </button>
        <button
          type="button"
          className="arch-toggle arch-trace-tool"
          data-testid="arch-collapse-stacks"
          disabled={expandedStackKeys.size === 0}
          title="Re-collapse expanded ×N sibling stacks"
          onClick={() => setExpandedStackKeys(new Set())}
        >
          Collapse stacks
        </button>
        <RefreshButton
          onClick={() => {
            void topologyQuery.refetch()
          }}
        />
      </div>

      {riskRows.length > 0 ? (
        <div
          className="arch-hairpin-banner"
          data-testid="arch-risk-banner"
          role="status"
        >
          <strong>Reachability risk ×{riskTotal}</strong>
          <span>
            {riskRows.map((r) => `${r.label} ×${r.count}`).join(' · ')} — badges
            on the nodes; turn on Trace Path and pick A→B to see{' '}
            {[...new Set(riskRows.map((r) => r.blockReason))].join(' / ')}.
          </span>
          {!tracePathMode ? (
            <button
              type="button"
              className="arch-hairpin-banner-link"
              onClick={() => setTracePathMode(true)}
            >
              Enable Trace Path tool
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="arch-legend" aria-label="Link legend">
        <span>
          <i /> attach / traffic
        </span>
        <span>
          <i className="lg-route" /> route
        </span>
        <span>
          <i className="lg-identity" /> identity (compute → IAM)
        </span>
        <span>
          <i className="lg-allow" /> IAM Allow — dimmed; hover or click a node to
          highlight (or turn on Full IAM edges)
        </span>
      </div>

      {tracePathMode ? (
        <div
          className="arch-trace-strip"
          data-testid="arch-trace-strip"
          aria-label="Trace Path picker"
        >
          <span
            className={`arch-trace-slot${traceSourceId ? ' is-set' : ''}`}
          >
            <span className="arch-trace-ab">A</span>
            {traceSourceId
              ? nodeLabel(traceSourceId)
              : 'Click source'}
          </span>
          <span aria-hidden="true">→</span>
          <span className={`arch-trace-slot${traceDestId ? ' is-set' : ''}`}>
            <span className="arch-trace-ab">B</span>
            {traceDestId
              ? nodeLabel(traceDestId)
              : traceSourceId
                ? 'Click destination'
                : 'Destination'}
          </span>
          <label>
            Protocol
            <select
              aria-label="Trace protocol"
              value={traceProtocol}
              onChange={(e) =>
                setTraceProtocol(e.target.value === 'UDP' ? 'UDP' : 'TCP')
              }
            >
              <option value="TCP">TCP</option>
              <option value="UDP">UDP</option>
            </select>
          </label>
          <label>
            Port
            <input
              type="number"
              min={1}
              max={65535}
              aria-label="Trace port"
              value={tracePort}
              onChange={(e) => setTracePort(e.target.value)}
            />
          </label>
          <span className="arch-meta">
            {traceResult
              ? traceResult.reachable
                ? `Reachable · ${traceResult.hops.length} hops`
                : `${traceResult.blockedHop?.blockedBy === 'policy' ? 'Policy-blocked' : 'Network-blocked'} · ${traceResult.blockedHop?.reason ?? 'path failed'}`
              : riskTotal > 0
                ? `Reachability risk ×${riskTotal} — pick A then B`
                : 'Pick A then B on the map · sheet opens for hops only'}
          </span>
          <button
            type="button"
            className="arch-trace-strip-btn"
            data-testid="arch-trace-clear"
            disabled={!traceSourceId && !traceDestId}
            onClick={() => clearTraceEnds()}
            title="Clear A and B; stay in Trace Path"
          >
            Clear
          </button>
          <button
            type="button"
            className="arch-trace-strip-btn"
            data-testid="arch-trace-stop"
            onClick={() => stopTracePath()}
            title="Exit Trace Path and return to inspect clicks"
          >
            Stop
          </button>
        </div>
      ) : null}

      {gaps.length > 0 ? (
        <details className="arch-gaps">
          <summary>
            Honesty gaps ({gaps.length}) — paths we will not invent
          </summary>
          <ul>
            {gaps.map((g) => (
              <li key={g.id}>
                <strong>{g.label}</strong>
                <div className="gap-detail">{g.detail}</div>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className={`arch-stage${sheetOpen ? ' is-open' : ''}`}>
        <ArchitectureMapNodeTree
          visible={visible}
          topo={topo}
          selectedId={selectedId}
          onSelect={(id) => onSelect(id, { center: true })}
        />
        <div className="arch-canvas-wrap">
          <TransformWrapper
            ref={transformRef}
            key={tenantFilter}
            minScale={0.2}
            maxScale={2.5}
            initialScale={1}
            centerOnInit
            limitToBounds={false}
            // smooth=true multiplies step × |deltaY| (trackpads send huge deltas)
            smooth={false}
            wheel={{ step: 0.035 }}
            pinch={{ step: 2 }}
            doubleClick={{ mode: 'zoomIn', step: 0.05 }}
            panning={{
              excluded: ['arch-node', 'arch-zoom-controls'],
            }}
            keyboard={{ disabled: false, panStep: 48, zoomStep: 0.01 }}
          >
            {(controls) => {
              transformRef.current = controls
              return (
              <>
                <div className="arch-zoom-controls" role="toolbar" aria-label="Map zoom">
                  <button
                    type="button"
                    className="arch-zoom-btn"
                    title="Zoom in"
                    onClick={() => void controls.zoomIn(0.08)}
                  >
                    +
                  </button>
                  <button
                    type="button"
                    className="arch-zoom-btn"
                    title="Zoom out"
                    onClick={() => void controls.zoomOut(0.08)}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="arch-zoom-btn"
                    title="Reset view"
                    onClick={() => void controls.resetTransform()}
                  >
                    ⟲
                  </button>
                  <button
                    type="button"
                    className="arch-zoom-btn"
                    title="Fit to view"
                    onClick={() => void controls.fitToView()}
                  >
                    fit
                  </button>
                  <span className="arch-zoom-hint">
                    drag to pan · scroll to zoom · arrows to nudge
                  </span>
                </div>
                <TransformComponent
                  wrapperClass="arch-pan-wrapper"
                  contentClass="arch-pan-content"
                >
                  <div
                    className="arch-canvas"
                    style={{
                      width: mapLayout.width,
                      height: mapLayout.height,
                    }}
                  >
                    {mapLayout.hull ? (
                      <>
                        <div
                          className="arch-vpc-hull"
                          style={{
                            /* outset so the stroke sits outside opaque icons */
                            left: mapLayout.hull.x - 6,
                            top: mapLayout.hull.y - 6,
                            width: mapLayout.hull.w + 12,
                            height: mapLayout.hull.h + 12,
                          }}
                        />
                        <span
                          className="arch-vpc-hull-label"
                          style={{
                            left: mapLayout.hull.x + 2,
                            top: mapLayout.hull.y - 4,
                          }}
                        >
                          {mapLayout.hull.label}
                        </span>
                      </>
                    ) : null}
                    {showLinks ? (
                      <ArchitectureMapConnectors
                        width={mapLayout.width}
                        height={mapLayout.height}
                        edges={visibleEdges}
                        positions={mapLayout.positions}
                        cardHeightById={cardHeightById}
                        selectedId={
                          tracePathMode && traceResult
                            ? null
                            : selectedId
                        }
                        activeEdgeIds={
                          tracePathMode && traceResult
                            ? traceResult.pathEdgeIds
                            : flowEdgeIds
                        }
                        allowFocusIds={allowFocusIds}
                        showAllAllowEdges={showAllAllowEdges}
                        traceEdgeStatus={
                          tracePathMode && traceResult
                            ? traceEdgeStatus
                            : undefined
                        }
                      />
                    ) : null}
                    {visible.map((n) => {
                      const pos = mapLayout.positions.get(n.id)
                      if (!pos) return null
                      const hub = allowByRole.get(n.id)
                      const stackSize = stackSizeForNode(
                        n.id,
                        collapsed.stacksByCardId,
                      )
                      const hop = traceHopByNode.get(n.id)
                      const tracing = Boolean(tracePathMode && traceResult)
                      let traceRole: 'source' | 'dest' | 'path' | null = null
                      if (tracePathMode && n.id === traceSourceId) {
                        traceRole = 'source'
                      } else if (tracePathMode && n.id === traceDestId) {
                        traceRole = 'dest'
                      } else if (tracing && hop) {
                        traceRole = 'path'
                      }
                      return (
                        <ArchNodeButton
                          key={n.id}
                          node={n}
                          selected={selectedId === n.id}
                          related={relatedIds.has(n.id)}
                          onSelect={onSelect}
                          onHover={setHoverId}
                          allowCount={hub?.allowBreakdown?.length}
                          stackSize={stackSize}
                          traceRole={traceRole}
                          tracePathMode={tracePathMode}
                          traceHopIndex={
                            hop && hop.status !== 'blocked'
                              ? hop.index
                              : undefined
                          }
                          traceBlocked={hop?.status === 'blocked'}
                          traceDim={
                            tracing &&
                            !traceResult?.pathNodeIds.has(n.id) &&
                            n.id !== traceSourceId &&
                            n.id !== traceDestId
                          }
                          style={{
                            position: 'absolute',
                            left: pos.x,
                            top: pos.y,
                          }}
                        />
                      )
                    })}
                  </div>
                </TransformComponent>
                <p className="arch-caption">
                  {topo
                    ? `${visible.length} on map · ${visibleEdges.length} links · ${gaps.length} gaps · ${topo.vpcs.length} VPC · ${topo.clusters.length} ECS · ${topo.databases.length} RDS · ${topo.queues.length} SQS`
                    : 'Waiting for topology…'}
                </p>
              </>
              )
            }}
          </TransformWrapper>
        </div>

        <aside className="arch-sheet" aria-label="Resource detail">
          <div className="arch-sheet-head">
            <div>
              <h2>
                {tracePathMode && traceResult
                  ? 'Trace Path'
                  : (selected?.label ?? 'Select a resource')}
              </h2>
              <p className="arch-sheet-type">
                {tracePathMode && traceResult
                  ? `${traceResult.protocol}${traceResult.port ? `/${traceResult.port}` : ''} · ${traceResult.reachable ? 'reachable' : traceResult.blockedHop?.blockedBy === 'policy' ? 'policy-blocked (network path open)' : 'network-blocked'}`
                  : selected
                    ? (selected.meta.find((m) => m.label === 'Type')?.value ??
                      selected.kind)
                    : tracePathMode
                      ? 'Click A (source) then B (destination)'
                      : 'Click a node — linked edges highlight'}
              </p>
            </div>
            <button
              type="button"
              className="btn-icon"
              aria-label="Close"
              onClick={() => {
                setSelectedId(null)
                if (tracePathMode) clearTraceEnds()
              }}
            >
              ×
            </button>
          </div>
          <div className="arch-sheet-body">
            {tracePathMode && traceResult ? (
              <>
                <TraceHopsList hops={traceResult.hops} />
                <div className="arch-sheet-actions">
                  <button
                    type="button"
                    className="btn btn-normal"
                    onClick={() => clearTraceEnds()}
                  >
                    Clear path
                  </button>
                  <button
                    type="button"
                    className="btn btn-normal"
                    onClick={() => stopTracePath()}
                  >
                    Stop Trace Path
                  </button>
                </div>
              </>
            ) : null}
            {selected && !(tracePathMode && traceResult) ? (
              <>
                <FindingsList alerts={selected.alerts ?? []} />
                {selectedStackKey ? (
                  <div className="arch-sheet-actions">
                    <button
                      type="button"
                      className="btn btn-normal"
                      data-testid="arch-collapse-stack"
                      onClick={() => {
                        setExpandedStackKeys((cur) =>
                          collapseStack(cur, selectedStackKey),
                        )
                        setSelectedId(null)
                      }}
                    >
                      Collapse ×{selectedStackSize} stack
                    </button>
                  </div>
                ) : null}
                <div className="aws-kv">
                  {selected.meta.map((row) => (
                    <div key={row.label}>
                      <dt>{row.label}</dt>
                      <dd>
                        {row.label === 'ARN' ||
                        row.label === 'URL' ||
                        row.label === 'VPC ID' ||
                        row.label === 'ID' ||
                        row.label === 'VPC' ? (
                          <Mono>{row.value}</Mono>
                        ) : (
                          row.value
                        )}
                      </dd>
                    </div>
                  ))}
                </div>

                {selected.kind === 'iam-role' &&
                allowByRole.get(selected.id)?.allowBreakdown ? (
                  <div>
                    <h3
                      className="aws-h3"
                      style={{ fontSize: 13, margin: '0 0 8px' }}
                    >
                      Allow breakdown (
                      {allowByRole.get(selected.id)?.allowBreakdown?.length})
                    </h3>
                    <p className="arch-placeholder" style={{ marginBottom: 8 }}>
                      Nearby Allows draw as gold joins; far ones (e.g. across
                      the VPC) stay in this list + the badge only for now.
                    </p>
                    <div className="arch-edge-list">
                      {allowByRole
                        .get(selected.id)
                        ?.allowBreakdown?.map((b) => (
                          <button
                            key={`${b.targetId}:${b.service}`}
                            type="button"
                            className="edge-row edge-row-btn"
                            onClick={() => setSelectedId(b.targetId)}
                          >
                            <div className="edge-kind">{b.service}</div>
                            <div>{b.targetLabel}</div>
                            <div className="gap-detail">{b.proof}</div>
                          </button>
                        ))}
                    </div>
                  </div>
                ) : (
                  <div>
                    <h3
                      className="aws-h3"
                      style={{ fontSize: 13, margin: '0 0 8px' }}
                    >
                      Proven links ({selectedEdges.length})
                    </h3>
                    {selectedEdges.length === 0 ? (
                      <p className="arch-placeholder">
                        No proven edges for this node yet.
                      </p>
                    ) : (
                      <div className="arch-edge-list">
                        {selectedEdges.map((e) => {
                          const other =
                            e.from === selected.id ? e.to : e.from
                          const dir = e.from === selected.id ? '→' : '←'
                          return (
                            <div key={e.id} className="edge-row">
                              <div className="edge-kind">{e.kind}</div>
                              <div>
                                {dir} {nodeLabel(other)}
                              </div>
                              <div className="gap-detail">{e.proof}</div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}

                <div className="arch-sheet-actions">
                  {selected.href ? (
                    <Link className="btn btn-primary" to={selected.href}>
                      Open in console
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled
                      aria-disabled="true"
                      title="To implement"
                    >
                      Open in console
                    </button>
                  )}
                </div>
              </>
            ) : !traceResult ? (
              <p className="arch-placeholder">
                {tracePathMode
                  ? 'Click a node for Source (A), then Destination (B).'
                  : 'No resource selected.'}
              </p>
            ) : null}
          </div>
        </aside>
      </div>
    </div>
  )
}
