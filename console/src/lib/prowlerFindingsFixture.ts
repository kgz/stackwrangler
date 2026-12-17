/** Lab fixture — mirrors testdata/architecture-map/prowler-findings.fixture.json */
export type ProwlerFixtureFinding = {
  CheckID: string
  Status: string
  Severity: string
  ResourceName: string
  StatusExtended: string
}

export const PROWLER_FINDINGS_FIXTURE: ProwlerFixtureFinding[] = [
  {
    CheckID: 'elb_internet_facing',
    Status: 'FAIL',
    Severity: 'high',
    ResourceName: 'arch-map-alb',
    StatusExtended:
      'ALB arch-map-alb is internet-facing — confirm WAF / auth at the edge before prod.',
  },
  {
    CheckID: 'ec2_securitygroup_allow_ingress_from_internet_to_tcp_port_80',
    Status: 'FAIL',
    Severity: 'medium',
    ResourceName: 'arch-map-alb',
    StatusExtended:
      'Security group for arch-map ALB allows 0.0.0.0/0 on TCP 80 (lab intentional).',
  },
  {
    CheckID: 'iam_policy_allows_privilege_escalation',
    Status: 'FAIL',
    Severity: 'critical',
    ResourceName: 'arch-map-task-role',
    StatusExtended:
      'Inline policy arch-map-broad includes Action:* Resource:* — workload can escalate beyond intended queue access.',
  },
  {
    CheckID: 'sqs_queues_not_encrypted',
    Status: 'FAIL',
    Severity: 'medium',
    ResourceName: 'arch-map-jobs',
    StatusExtended:
      'Queue arch-map-jobs has no CMK encryption in the lab seed.',
  },
  {
    CheckID: 'rds_instance_backup_enabled',
    Status: 'FAIL',
    Severity: 'low',
    ResourceName: 'arch-map-db',
    StatusExtended:
      'Primary RDS arch-map-db has no backup window asserted in LocalEmu seed.',
  },
  {
    CheckID: 'cloudwatch_log_group_retention_policy_specific_days_enabled',
    Status: 'FAIL',
    Severity: 'low',
    ResourceName: 'arch-map-app',
    StatusExtended:
      'ECS cluster arch-map-app has no retention-locked log groups in the lab seed (logging gap).',
  },
]
