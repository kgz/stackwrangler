import {
  ApiGatewayV2Client,
  CreateApiCommand,
  CreateIntegrationCommand,
  CreateRouteCommand,
  CreateStageCommand,
  DeleteApiCommand,
  GetApiCommand,
  GetApisCommand,
  GetIntegrationsCommand,
  GetRoutesCommand,
  GetStagesCommand,
  type Api,
  type Integration,
  type Route,
  type Stage,
} from '@aws-sdk/client-apigatewayv2'
import {
  AddPermissionCommand,
  GetFunctionCommand,
  LambdaClient,
} from '@aws-sdk/client-lambda'
import { config } from './config'
import { emuCreds } from './emu'

function apigwClient(): ApiGatewayV2Client {
  return new ApiGatewayV2Client(emuCreds())
}

function lambdaClient(): LambdaClient {
  return new LambdaClient(emuCreds())
}

export async function listHttpApis(): Promise<Api[]> {
  const out = await apigwClient().send(new GetApisCommand({}))
  return out.Items ?? []
}

export type WiredApi = {
  apiId: string
  name: string
  invokeUrl: string
}

/** Create HTTP API → Lambda proxy on GET / and ANY /{proxy+} */
export async function createHttpApiForLambda(
  apiName: string,
  functionName: string,
): Promise<WiredApi> {
  const lambda = lambdaClient()
  const fn = await lambda.send(
    new GetFunctionCommand({ FunctionName: functionName }),
  )
  const fnArn = fn.Configuration?.FunctionArn
  if (!fnArn) {
    throw new Error(`Function ${functionName} has no ARN`)
  }

  const gw = apigwClient()
  const api = await gw.send(
    new CreateApiCommand({
      Name: apiName,
      ProtocolType: 'HTTP',
      CorsConfiguration: {
        AllowOrigins: ['*'],
        AllowMethods: ['*'],
        AllowHeaders: ['*'],
      },
    }),
  )
  const apiId = api.ApiId
  if (!apiId) {
    throw new Error('CreateApi returned no ApiId')
  }

  const integration = await gw.send(
    new CreateIntegrationCommand({
      ApiId: apiId,
      IntegrationType: 'AWS_PROXY',
      IntegrationUri: fnArn,
      PayloadFormatVersion: '2.0',
      IntegrationMethod: 'POST',
    }),
  )
  const integrationId = integration.IntegrationId
  if (!integrationId) {
    throw new Error('CreateIntegration returned no IntegrationId')
  }

  await gw.send(
    new CreateRouteCommand({
      ApiId: apiId,
      RouteKey: 'GET /',
      Target: `integrations/${integrationId}`,
    }),
  )
  await gw.send(
    new CreateRouteCommand({
      ApiId: apiId,
      RouteKey: 'ANY /{proxy+}',
      Target: `integrations/${integrationId}`,
    }),
  )
  await gw.send(
    new CreateStageCommand({
      ApiId: apiId,
      StageName: '$default',
      AutoDeploy: true,
    }),
  )

  try {
    await lambda.send(
      new AddPermissionCommand({
        FunctionName: functionName,
        StatementId: `apigw-${apiId}`,
        Action: 'lambda:InvokeFunction',
        Principal: 'apigateway.amazonaws.com',
        SourceArn: `arn:aws:execute-api:${config.region}:${config.accountId}:${apiId}/*/*`,
      }),
    )
  } catch {
    /* already permitted */
  }

  const invokeUrl = localInvokeUrl(apiId)
  return { apiId, name: apiName, invokeUrl }
}

/** LocalEmu HTTP API invoke path (see CreateApi log: execute-api-v2) */
export function localInvokeUrl(apiId: string): string {
  const base = config.iamEndpoint.replace(/\/$/, '')
  return `${base}/_aws/execute-api-v2/${apiId}/$default/`
}

export function browserInvokeUrl(apiId: string, stageName = '$default'): string {
  const stage = stageName || '$default'
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/aws-iam/_aws/execute-api-v2/${apiId}/${stage}/`
  }
  const base = config.iamEndpoint.replace(/\/$/, '')
  return `${base}/_aws/execute-api-v2/${apiId}/${stage}/`
}

export type HttpApiSummary = {
  Name?: string
  Description?: string
  ApiId?: string
  ProtocolType?: string
  ApiEndpoint?: string
  CreatedDate?: Date
}

export type HttpApiDetail = {
  api: HttpApiSummary
  routes: Route[]
  integrations: Integration[]
  stages: Stage[]
}

export async function getHttpApiDetail(apiId: string): Promise<HttpApiDetail> {
  const gw = apigwClient()
  const [apiOut, routesOut, integrationsOut, stagesOut] = await Promise.all([
    gw.send(new GetApiCommand({ ApiId: apiId })),
    gw.send(new GetRoutesCommand({ ApiId: apiId })),
    gw.send(new GetIntegrationsCommand({ ApiId: apiId })),
    gw.send(new GetStagesCommand({ ApiId: apiId })),
  ])
  return {
    api: {
      Name: apiOut.Name,
      Description: apiOut.Description,
      ApiId: apiOut.ApiId ?? apiId,
      ProtocolType: apiOut.ProtocolType,
      ApiEndpoint: apiOut.ApiEndpoint,
      CreatedDate: apiOut.CreatedDate,
    },
    routes: routesOut.Items ?? [],
    integrations: integrationsOut.Items ?? [],
    stages: stagesOut.Items ?? [],
  }
}

export async function deleteHttpApi(apiId: string): Promise<void> {
  await apigwClient().send(new DeleteApiCommand({ ApiId: apiId }))
}

export async function createHttpRoute(input: {
  apiId: string
  routeKey: string
  integrationId: string
}): Promise<void> {
  const target = input.integrationId.startsWith('integrations/')
    ? input.integrationId
    : `integrations/${input.integrationId}`
  await apigwClient().send(
    new CreateRouteCommand({
      ApiId: input.apiId,
      RouteKey: input.routeKey,
      Target: target,
    }),
  )
}

