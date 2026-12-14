/// <reference path="./.sst/platform/config.d.ts" />

export default $config({
  app(input) {
    return {
      name: "multiplayer-ai",
      home: "aws",
      providers: {
        aws: {
          region: "us-east-2",
          profile: process.env.CI ? undefined : "sst-dev",
        }
      },
      removal: input?.stage === "prod" ? "retain" : "remove",
    };
  },
  async run() {

    const databaseUrl = new sst.Secret("DatabaseUrl");
    const openaiApiKey = new sst.Secret("OpenaiApiKey");
    const wsTicketSecret = new sst.Secret("WsTicketSecret");
    const supabaseUrl = new sst.Secret("SupabaseUrl");
    const supabaseAnonKey = new sst.Secret("SupabaseAnonKey");
    const aiModel = "gpt-6-luna";
    // Retain CloudWatch logs for 30 days ("1 month" in SST) and parse Go JSON slog natively.
    const lambdaLogging = {
      retention: "1 month",
      format: "json",
    } as const;

    // Ephemeral Websocker Connection Registry
    const connectionsTable = new sst.aws.Dynamo("wsConnections", {
      fields: {
        threadId: "string",
        connectionId: "string"
      },
      primaryIndex: {
        hashKey: "threadId", rangeKey: "connectionId"
      },
      globalIndexes: {
        ConnectionIdIndex: { hashKey: "connectionId" }
      },
      ttl: "expireAt",
    })

    // Websocket API + Single Go Handler
    const wsApi = new sst.aws.ApiGatewayWebSocket("WsApi")
    const wsManageConnectionsArn = $interpolate`${wsApi.nodes.api.executionArn}/*/*/@connections/*`

    const wsHandler = new sst.aws.Function("WsHandler", {
      runtime: "go",
      architecture: "arm64",
      handler: "./backend/cmd/ws/main.go",
      timeout: "29 seconds",
      logging: lambdaLogging,
      environment: {
        DATABASE_URL: databaseUrl.value,
        CONNECTIONS_TABLE: connectionsTable.name,
        WS_TICKET_SECRET: wsTicketSecret.value,
        WS_TICKET_TTL: "30s",
        DB_MIN_CONNS: "0",
        DB_MAX_CONNS: "4",
      },
      permissions: [
        {
          actions: ["dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:Query"],
          resources: [
            connectionsTable.arn,
            // in AWS IAM, permissions granted on a table's ARN apply only to the base table, not its secondary indexes.
            // Because a Global Secondary Index (GSI) is backed by its own separate physical storage structure under the hood, AWS treats every index as a distinct sub-resource with its own ARN (.../table/connections/index/ConnectionIdIndex).
            $interpolate`${connectionsTable.arn}/index/ConnectionIdIndex`
          ]
        },
      ]
    })

    wsApi.route("$connect", wsHandler.arn)
    wsApi.route("$disconnect", wsHandler.arn)
    wsApi.route("$default", wsHandler.arn)

    const aiJobsDlq = new sst.aws.Queue("AiJobsDlq", {
      fifo: true,
    });

    const aiJobsQueue = new sst.aws.Queue("AiJobs", {
      fifo: true,
      visibilityTimeout: "3 minutes",
      dlq: {
        queue: aiJobsDlq.arn,
        retry: 2,
      },
    });

    aiJobsQueue.subscribe(
      {
        runtime: "go",
        architecture: "arm64",
        handler: "./backend/cmd/worker/main.go",
        timeout: "2 minutes",
        logging: lambdaLogging,
        environment: {
          DATABASE_URL: databaseUrl.value,
          CONNECTIONS_TABLE: connectionsTable.name,
          WS_MANAGEMENT_ENDPOINT: wsApi.managementEndpoint,
          AI_PROVIDER: "openai",
          AI_MODEL: aiModel,
          OPENAI_API_KEY: openaiApiKey.value,
          AI_MAX_OUTPUT_TOKENS: "2048",
          AI_STREAM_TIMEOUT: "90s",
          DB_MIN_CONNS: "0",
          DB_MAX_CONNS: "4",
        },
        permissions: [
          {
            actions: ["execute-api:ManageConnections"],
            resources: [wsManageConnectionsArn],
          },
          {
            actions: ["dynamodb:Query", "dynamodb:DeleteItem"],
            resources: [connectionsTable.arn],
          },
        ],
      },
      {
        batch: { size: 1 },
      },
    );

    const apiHandler = new sst.aws.Function("ApiHandler", {
      runtime: "go",
      architecture: "arm64",
      handler: "./backend/cmd/api/main.go",
      timeout: "29 seconds",
      logging: lambdaLogging,
      environment: {
        DATABASE_URL: databaseUrl.value,
        CONNECTIONS_TABLE: connectionsTable.name,
        WS_MANAGEMENT_ENDPOINT: wsApi.managementEndpoint,
        WS_TICKET_SECRET: wsTicketSecret.value,
        WS_TICKET_TTL: "30s",
        AI_QUEUE_URL: aiJobsQueue.url,
        AI_MODEL: aiModel,
        DB_MIN_CONNS: "0",
        DB_MAX_CONNS: "4",
      },
      permissions: [
        {
          actions: ["execute-api:ManageConnections"],
          resources: [wsManageConnectionsArn],
        },
        {
          actions: ["dynamodb:Query", "dynamodb:DeleteItem"],
          resources: [connectionsTable.arn],
        },
        {
          actions: ["sqs:SendMessage"],
          resources: [aiJobsQueue.arn],
        },
      ],
    });

    const httpApi = new sst.aws.ApiGatewayV2("HttpApi", {
      cors:
        $app.stage === "prod"
          ? false
          : {
            allowOrigins: ["*"],
            allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
            allowHeaders: ["Content-Type", "Authorization"],
          },
    });

    const supabaseIssuer = supabaseUrl.value.apply(
      (url) => `${url.replace(/\/+$/, "")}/auth/v1`,
    );

    const jwtAuthorizer = httpApi.addAuthorizer({
      name: "supabaseJwt",
      jwt: {
        issuer: supabaseIssuer,
        audiences: ["authenticated"],
      },
    });

    const jwtAuth = { auth: { jwt: { authorizer: jwtAuthorizer.id } } };

    // Public health and readiness probes (no JWT required).
    for (const path of ["/health", "/healthz", "/ready", "/readyz"]) {
      httpApi.route(`GET ${path}`, apiHandler.arn);
    }

    // Authenticated profile and thread routes (explicit methods keep CORS OPTIONS preflight at the edge).
    httpApi.route("GET /me", apiHandler.arn, jwtAuth);
    httpApi.route("PUT /me", apiHandler.arn, jwtAuth);
    httpApi.route("GET /threads", apiHandler.arn, jwtAuth);
    httpApi.route("POST /threads", apiHandler.arn, jwtAuth);
    for (const method of ["GET", "POST", "PUT", "DELETE"]) {
      httpApi.route(`${method} /threads/{proxy+}`, apiHandler.arn, jwtAuth);
    }

    const staticSite = new sst.aws.StaticSite("Web", {
      path: "frontend",
      build: {
        command: "bun run build",
        output: "dist"
      },
      environment: {
        VITE_API_URL: httpApi.url,
        VITE_WS_URL: wsApi.url,
        VITE_SUPABASE_URL: supabaseUrl.value,
        VITE_SUPABASE_ANON_KEY: supabaseAnonKey.value,
      },
    })

    return {
      apiUrl: httpApi.url,
      siteUrl: staticSite.url,
      wsUrl: wsApi.url,
      aiQueueUrl: aiJobsQueue.url,
    };
  },
});

