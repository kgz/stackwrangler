import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Shell } from './components/Shell'
import { BucketObjectsPage } from './pages/BucketObjectsPage'
import { BucketsPage } from './pages/BucketsPage'
import { ApiGatewayPage } from './pages/ApiGatewayPage'
import { ApiGatewayRestApiCreatePage } from './pages/ApiGatewayRestApiCreatePage'
import { ApiGatewayRestApiDetailPage } from './pages/ApiGatewayRestApiDetailPage'
import { ApiGatewayRestApisPage } from './pages/ApiGatewayRestApisPage'
import { IamUsersPage } from './pages/IamUsersPage'
import { LambdaCreateFunctionPage } from './pages/LambdaCreateFunctionPage'
import { LambdaFunctionDetailPage } from './pages/LambdaFunctionDetailPage'
import { LambdaFunctionsPage } from './pages/LambdaFunctionsPage'
import { LogsPage } from './pages/LogsPage'
import { StepFunctionsCreatePage } from './pages/StepFunctionsCreatePage'
import { StepFunctionsDetailPage } from './pages/StepFunctionsDetailPage'
import { StepFunctionsPage } from './pages/StepFunctionsPage'
import { SecretsPage } from './pages/SecretsPage'
import { KinesisCreatePage } from './pages/KinesisCreatePage'
import { KinesisStreamDetailPage } from './pages/KinesisStreamDetailPage'
import { KinesisStreamsPage } from './pages/KinesisStreamsPage'
import { SqsCreateQueuePage } from './pages/SqsCreateQueuePage'
import { SqsQueueDetailPage } from './pages/SqsQueueDetailPage'
import { SqsSendReceivePage } from './pages/SqsSendReceivePage'
import { SqsQueuesPage } from './pages/SqsQueuesPage'
import { EventBridgeRulesPage } from './pages/EventBridgeRulesPage'
import { EventBridgeBusesPage } from './pages/EventBridgeBusesPage'
import { EventBridgeCreateRulePage } from './pages/EventBridgeCreateRulePage'
import { EventBridgeCreateBusPage } from './pages/EventBridgeCreateBusPage'
import { EventBridgeRuleDetailPage } from './pages/EventBridgeRuleDetailPage'
import { EventBridgeEditRulePage } from './pages/EventBridgeEditRulePage'
import { KmsKeysPage } from './pages/KmsKeysPage'
import { SnsCreateTopicPage } from './pages/SnsCreateTopicPage'
import { SnsTopicDetailPage } from './pages/SnsTopicDetailPage'
import { SnsTopicsPage } from './pages/SnsTopicsPage'
import { DynamoDBTablesPage } from './pages/DynamoDBTablesPage'
import { EcrRepositoriesPage } from './pages/EcrRepositoriesPage'
import { EcrRepositoryDetailPage } from './pages/EcrRepositoryDetailPage'
import { Wafv2WebAclDetailPage } from './pages/Wafv2WebAclDetailPage'
import { Wafv2WebAclsPage } from './pages/Wafv2WebAclsPage'

import { FmsPoliciesPage } from './pages/FmsPoliciesPage'
import { FmsPolicyDetailPage } from './pages/FmsPolicyDetailPage'
import { AccessAnalyzerPage } from './pages/AccessAnalyzerPage'
import { AccountSettingsPage } from './pages/AccountSettingsPage'
import { FileSystemsPage } from './pages/FileSystemsPage'
import { MarketplacePage } from './pages/MarketplacePage'
import { AccessManagementPage } from './pages/AccessManagementPage'
import { SpecialtyBucketsPage } from './pages/SpecialtyBucketsPage'
import { StorageInsightsPage } from './pages/StorageInsightsPage'
import { CloudFormationCreateStackPage } from './pages/CloudFormationCreateStackPage'
import { CloudFormationStacksPage } from './pages/CloudFormationStacksPage'
import { CloudFormationUpdateStackPage } from './pages/CloudFormationUpdateStackPage'
import { CloudFormationCreateChangeSetPage } from './pages/CloudFormationCreateChangeSetPage'
import { CloudFormationChangeSetDetailPage } from './pages/CloudFormationChangeSetDetailPage'
import { CloudFormationStackSetsPage } from './pages/CloudFormationStackSetsPage'
import { TransferCreateUserPage } from './pages/TransferCreateUserPage'
import { TransferImportSshKeyPage } from './pages/TransferImportSshKeyPage'
import { TransferServersPage } from './pages/TransferServersPage'
import { TransferUserDetailPage } from './pages/TransferUserDetailPage'
import { RdsCreateDatabasePage } from './pages/RdsCreateDatabasePage'
import { RdsInstancesPage } from './pages/RdsInstancesPage'
import {
  EcsClustersPage,
  EcsCreateClusterPage,
  EcsCreateServicePage,
  EcsRunTaskPage,
} from './pages/EcsClustersPage'
import { Ec2InstancesPage } from './pages/Ec2InstancesPage'
import { LoadBalancersPage } from './pages/LoadBalancersPage'
import { VpcsPage } from './pages/VpcsPage'
import { ArchitectureMapPage } from './pages/ArchitectureMapPage'
import { ApiCallLogPage } from './pages/ApiCallLogPage'
import { NetworkFirewallFirewallsPage } from './pages/NetworkFirewallFirewallsPage'
import { NetworkFirewallPoliciesPage } from './pages/NetworkFirewallPoliciesPage'
import { NetworkFirewallRuleGroupsPage } from './pages/NetworkFirewallRuleGroupsPage'
import { ApiGatewayHttpApiDetailPage } from './pages/ApiGatewayHttpApiDetailPage'
import { LogsCreateLogGroupPage } from './pages/LogsCreateLogGroupPage'
import { LogsLogGroupDetailPage } from './pages/LogsLogGroupDetailPage'
import { LogsLogStreamEventsPage } from './pages/LogsLogStreamEventsPage'
import { StepFunctionsExecutionDetailPage } from './pages/StepFunctionsExecutionDetailPage'
import { SecretsDetailPage } from './pages/SecretsDetailPage'
import { SecretsStorePage } from './pages/SecretsStorePage'
import { EventBridgeBusDetailPage } from './pages/EventBridgeBusDetailPage'
import { KmsCreateKeyPage } from './pages/KmsCreateKeyPage'
import { KmsKeyDetailPage } from './pages/KmsKeyDetailPage'
import { EventBridgeSchedulerSchedulesPage } from './pages/EventBridgeSchedulerSchedulesPage'
import { EventBridgeSchedulerScheduleGroupsPage } from './pages/EventBridgeSchedulerScheduleGroupsPage'
import { DynamoDBCreateTablePage } from './pages/DynamoDBCreateTablePage'
import { DynamoDBTableDetailPage } from './pages/DynamoDBTableDetailPage'
import { EcrCreateRepositoryPage } from './pages/EcrCreateRepositoryPage'
import { TransferConnectorCreatePage } from './pages/TransferConnectorCreatePage'
import { TransferConnectorDetailPage } from './pages/TransferConnectorDetailPage'
import { TransferConnectorsPage } from './pages/TransferConnectorsPage'
import { RdsParameterGroupCreatePage } from './pages/RdsParameterGroupCreatePage'
import { RdsParameterGroupDetailPage } from './pages/RdsParameterGroupDetailPage'
import { RdsParameterGroupEditPage } from './pages/RdsParameterGroupEditPage'
import { RdsParameterGroupsPage } from './pages/RdsParameterGroupsPage'
import { AcmCertificateDetailPage } from './pages/AcmCertificateDetailPage'
import { AcmCertificatesPage } from './pages/AcmCertificatesPage'
import { Route53HostedZonesPage } from './pages/Route53HostedZonesPage'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<BucketsPage />} />
          <Route path="buckets/:name" element={<BucketObjectsPage />} />
          <Route path="iam" element={<IamUsersPage />} />
          <Route path="lambda" element={<LambdaFunctionsPage />} />
          <Route path="lambda/create" element={<LambdaCreateFunctionPage />} />
          <Route
            path="lambda/functions/:name"
            element={<LambdaFunctionDetailPage />}
          />
          <Route path="logs" element={<LogsPage />} />
          <Route path="stepfunctions" element={<StepFunctionsPage />} />
          <Route
            path="stepfunctions/create"
            element={<StepFunctionsCreatePage />}
          />
          <Route
            path="stepfunctions/state-machines/:name"
            element={<StepFunctionsDetailPage />}
          />
          <Route path="secretsmanager" element={<SecretsPage />} />
          <Route path="kinesis" element={<KinesisStreamsPage />} />
          <Route path="kinesis/create" element={<KinesisCreatePage />} />
          <Route
            path="kinesis/streams/:name"
            element={<KinesisStreamDetailPage />}
          />
          <Route path="sqs" element={<SqsQueuesPage />} />
          <Route path="sqs/create" element={<SqsCreateQueuePage />} />
          <Route
            path="sqs/queues/:name/send-receive"
            element={<SqsSendReceivePage />}
          />
          <Route
            path="sqs/queues/:name"
            element={<SqsQueueDetailPage />}
          />
          <Route path="events" element={<EventBridgeRulesPage />} />
          <Route path="events/create" element={<EventBridgeCreateRulePage />} />
          <Route
            path="events/rules/:name/edit"
            element={<EventBridgeEditRulePage />}
          />
          <Route
            path="events/rules/:name"
            element={<EventBridgeRuleDetailPage />}
          />
          <Route path="events/buses" element={<EventBridgeBusesPage />} />
          <Route
            path="events/buses/create"
            element={<EventBridgeCreateBusPage />}
          />
          <Route path="kms" element={<KmsKeysPage />} />

<Route path="acm" element={<AcmCertificatesPage />} />
<Route
            path="acm/certificates/:certificateId"
            element={<AcmCertificateDetailPage />}
          />
<Route
            path="apigateway/apis/:apiId"
            element={<ApiGatewayHttpApiDetailPage />}
          />
<Route path="dynamodb/create" element={<DynamoDBCreateTablePage />} />
<Route
            path="dynamodb/tables/:name"
            element={<DynamoDBTableDetailPage />}
          />
<Route path="ecr/create" element={<EcrCreateRepositoryPage />} />
<Route
            path="events/buses/:name"
            element={<EventBridgeBusDetailPage />}
          />
<Route
            path="events/schedule-groups"
            element={<EventBridgeSchedulerScheduleGroupsPage />}
          />
<Route
            path="events/schedules"
            element={<EventBridgeSchedulerSchedulesPage />}
          />
<Route path="kms/create" element={<KmsCreateKeyPage />} />
<Route path="kms/keys/:keyId" element={<KmsKeyDetailPage />} />
<Route path="logs/create" element={<LogsCreateLogGroupPage />} />
<Route
            path="logs/log-groups/:name"
            element={<LogsLogGroupDetailPage />}
          />
<Route
            path="logs/log-groups/:name/log-streams/:stream"
            element={<LogsLogStreamEventsPage />}
          />
<Route
            path="rds/parameter-groups"
            element={<RdsParameterGroupsPage />}
          />
<Route
            path="rds/parameter-groups/:kind/:name"
            element={<RdsParameterGroupDetailPage />}
          />
<Route
            path="rds/parameter-groups/:kind/:name/edit"
            element={<RdsParameterGroupEditPage />}
          />
<Route
            path="rds/parameter-groups/create"
            element={<RdsParameterGroupCreatePage />}
          />
<Route path="route53/hosted-zones" element={<Route53HostedZonesPage />} />
<Route
            path="secretsmanager/secrets/*"
            element={<SecretsDetailPage />}
          />
<Route
            path="secretsmanager/store"
            element={<SecretsStorePage />}
          />
<Route
            path="stepfunctions/state-machines/:name/executions/:executionName"
            element={<StepFunctionsExecutionDetailPage />}
          />
<Route
            path="transfer/connectors"
            element={<TransferConnectorsPage />}
          />
<Route
            path="transfer/connectors/:connectorId"
            element={<TransferConnectorDetailPage />}
          />
<Route
            path="transfer/connectors/create"
            element={<TransferConnectorCreatePage />}
          />
          <Route path="sns" element={<SnsTopicsPage />} />
          <Route path="sns/create" element={<SnsCreateTopicPage />} />
          <Route
            path="sns/topics/:name"
            element={<SnsTopicDetailPage />}
          />
          <Route path="dynamodb" element={<DynamoDBTablesPage />} />
          <Route path="ecr" element={<EcrRepositoriesPage />} />
          <Route
            path="ecr/repositories/:name"
            element={<EcrRepositoryDetailPage />}
          />
          <Route path="wafv2" element={<Wafv2WebAclsPage />} />
          <Route
            path="wafv2/web-acls/:name/:id"
            element={<Wafv2WebAclDetailPage />}
          />
          <Route path="fms" element={<FmsPoliciesPage />} />
          <Route
            path="fms/policies/:policyId"
            element={<FmsPolicyDetailPage />}
          />
          <Route path="apigateway" element={<ApiGatewayPage />} />
          <Route
            path="apigateway/rest-apis"
            element={<ApiGatewayRestApisPage />}
          />
          <Route
            path="apigateway/rest-apis/create"
            element={<ApiGatewayRestApiCreatePage />}
          />
          <Route
            path="apigateway/rest-apis/:apiId"
            element={<ApiGatewayRestApiDetailPage />}
          />
          <Route path="cloudformation" element={<CloudFormationStacksPage />} />
          <Route
            path="cloudformation/create"
            element={<CloudFormationCreateStackPage />}
          />
          <Route
            path="cloudformation/stacks/:name/update"
            element={<CloudFormationUpdateStackPage />}
          />
          <Route
            path="cloudformation/stacks/:name/change-sets/create"
            element={<CloudFormationCreateChangeSetPage />}
          />
          <Route
            path="cloudformation/stacks/:name/change-sets/:changeSetName"
            element={<CloudFormationChangeSetDetailPage />}
          />
          <Route
            path="cloudformation/stacks/:name"
            element={<CloudFormationStacksPage />}
          />
          <Route
            path="cloudformation/stacksets"
            element={<CloudFormationStackSetsPage />}
          />
          <Route path="transfer" element={<TransferServersPage />} />
          <Route
            path="transfer/servers/:serverId/users/create"
            element={<TransferCreateUserPage />}
          />
          <Route
            path="transfer/servers/:serverId/users/import-ssh-key"
            element={<TransferImportSshKeyPage />}
          />
          <Route
            path="transfer/servers/:serverId/users/:userName"
            element={<TransferUserDetailPage />}
          />
          <Route
            path="transfer/servers/:serverId"
            element={<TransferServersPage />}
          />
          <Route path="rds" element={<RdsInstancesPage />} />
          <Route path="rds/create" element={<RdsCreateDatabasePage />} />
          <Route path="rds/databases/:id" element={<RdsInstancesPage />} />
          <Route path="ecs" element={<EcsClustersPage />} />
          <Route path="ecs/create" element={<EcsCreateClusterPage />} />
          <Route
            path="ecs/clusters/:name/run-task"
            element={<EcsRunTaskPage />}
          />
          <Route
            path="ecs/clusters/:name/create-service"
            element={<EcsCreateServicePage />}
          />
          <Route
            path="ecs/clusters/:name/tasks/:taskId"
            element={<EcsClustersPage />}
          />
          <Route path="ecs/clusters/:name" element={<EcsClustersPage />} />
          <Route path="ec2" element={<Ec2InstancesPage />} />
          <Route
            path="ec2/instances/:instanceId"
            element={<Ec2InstancesPage />}
          />
          <Route path="ec2/vpcs" element={<VpcsPage />} />
          <Route path="ec2/vpcs/:vpcId" element={<VpcsPage />} />
          <Route path="architecture" element={<ArchitectureMapPage />} />
          <Route path="ec2/load-balancers" element={<LoadBalancersPage />} />
          <Route path="directory-buckets" element={<SpecialtyBucketsPage />} />
          <Route path="table-buckets" element={<SpecialtyBucketsPage />} />
          <Route path="vector-buckets" element={<SpecialtyBucketsPage />} />
          <Route path="file-systems" element={<FileSystemsPage />} />
          <Route path="access-points" element={<AccessManagementPage />} />
          <Route path="access-points-fsx" element={<AccessManagementPage />} />
          <Route path="access-grants" element={<AccessManagementPage />} />
          <Route path="access-analyzer" element={<AccessAnalyzerPage />} />
          <Route path="storage-lens" element={<StorageInsightsPage />} />
          <Route path="batch-operations" element={<StorageInsightsPage />} />
          <Route path="account-settings" element={<AccountSettingsPage />} />
          <Route path="marketplace" element={<MarketplacePage />} />
          <Route path="cloudtrail" element={<ApiCallLogPage />} />
          <Route
            path="network-firewall/firewalls"
            element={<NetworkFirewallFirewallsPage />}
          />
          <Route
            path="network-firewall/firewalls/:firewallName"
            element={<NetworkFirewallFirewallsPage />}
          />
          <Route
            path="network-firewall/policies"
            element={<NetworkFirewallPoliciesPage />}
          />
          <Route
            path="network-firewall/policies/:policyArn"
            element={<NetworkFirewallPoliciesPage />}
          />
          <Route
            path="network-firewall/rule-groups"
            element={<NetworkFirewallRuleGroupsPage />}
          />
          <Route
            path="network-firewall/rule-groups/:ruleGroupArn"
            element={<NetworkFirewallRuleGroupsPage />}
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
