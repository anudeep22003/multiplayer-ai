# Multiplayer AI backend

Clients send commands over HTTP and receive thread events over a WebSocket. Posting a user message and requesting an AI reply are separate actions. Both reach the same Go API Lambda, and only the AI request queues work for the worker Lambda.

## Resource map

SST declares eight primary backend resources in `us-east-2`. The AWS boundary below groups those resources. SST also wires up API routes, the native `supabaseJwt` JWT authorizer, Lambda permissions and execution roles, log groups, and the SQS event source mapping. The `DatabaseUrl`, `OpenaiApiKey`, `WsTicketSecret`, `SupabaseUrl`, and `SupabaseAnonKey` SST secrets supply credentials, signing keys, and OIDC issuer config. [Infrastructure definition](../sst.config.ts)

```mermaid
flowchart LR
    client["Client"]
    subgraph aws["AWS · us-east-2"]
        http["API Gateway · HttpApi (JWT Authorizer)"]
        socket["API Gateway · WsApi"]
        api["Lambda · ApiHandler"]
        ws["Lambda · WsHandler"]
        jobs["SQS FIFO · AiJobs"]
        worker["Lambda · AI worker"]
        dlq["SQS FIFO · AiJobsDlq"]
        conns[("DynamoDB · wsConnections")]
    end
    subgraph external["External services"]
        supaauth["Supabase Auth (JWKS)"]
        pg[("Supabase Postgres")]
        openai["OpenAI API"]
    end

    client -->|HTTP requests with Bearer JWT| http --> api
    http -.->|Verify JWT signature via JWKS| supaauth
    client <-->|Live connection| socket
    socket -->|Connection lifecycle| ws
    ws -->|Register or remove connection| conns
    ws -->|Check thread membership| pg
    api -->|Read and write chat and profile data| pg
    api -->|Enqueue AI reply| jobs
    jobs -->|One job per invocation| worker
    jobs -.->|Repeated delivery failures| dlq
    worker -->|Generate reply| openai
    worker -->|Read history and save reply| pg
    api -->|Look up recipients| conns
    worker -->|Look up recipients| conns
    api -->|Push thread events| socket
    worker -->|Push streamed reply| socket
```

Postgres holds durable identity and chat state (`users`, `user_identities`, thread membership, message history, and the active AI generation lock for each thread). Deny-all Row Level Security is enabled on all five `public` tables so direct browser PostgREST access via Supabase's anon key is blocked while the Go services connect as the table-owning DB role and enforce authorization in Go. DynamoDB holds temporary connection records; its primary key lets a broadcaster look up recipients by thread, and its secondary index lets the disconnect handler find a record by connection ID. [Database schema](migrations/) · [Auth & RLS migration](migrations/004_auth_identities_and_rls.sql) · [Connection registry](internal/ws/dynamoStore.go)

## Authentication and identity

External auth principals are kept strictly decoupled from internal application data and AWS transport details. `public.users.id` (UUID) remains the sole foreign-key target across threads and messages, while `user_identities(provider, subject, user_id, metadata)` maps any OIDC issuer + subject (`N:1`) onto a canonical user.

### Auth components and route boundaries

```mermaid
flowchart TD
    subgraph edge["Transport entrypoints"]
        apigw["AWS HttpApi JWT Authorizer"] --> cmdapi["cmd/api · apiGatewayIdentityExtractor"]
        localhttp["Local HTTP (Bearer JWT)"] --> cmdsrv["cmd/server · wires JWKSExtractor"]
        cmdsrv --> jwks["internal/auth · JWKSExtractor (OIDC JWKS)"]
    end

    cmdapi -->|"IdentityExtractor"| router["internal/app/router.go · Composition root"]
    jwks -->|"IdentityExtractor"| router

    router -->|"/health, /healthz, /ready, /readyz (public)"| health["handlers/health"]
    router -->|"/me · RequireIdentity"| authmux["handlers/auth (GET /me, PUT /me)"]
    router -->|"/threads/* · RequireIdentity -> ResolveUser"| threadsmux["handlers/threads (keys off users.id)"]

    authmux -->|"ProfileStore"| store["internal/auth · PostgresProfileStore"]
    router -->|"UserResolver"| store
    store -->|"sqlc Queries + pgx.Tx"| db[("Postgres · users + user_identities (RLS)")]
```

- **Zero AWS types in `internal/` and zero Supabase SDK in Go:** `cmd/api` reads tamper-proof `iss` and `sub` from API Gateway v2's `requestContext.authorizer.jwt.claims` and extracts clean nested JSON metadata from the already-verified `Authorization: Bearer` payload (asserting `payload.sub == claims["sub"]`, since API Gateway flattens nested claims). `cmd/server` verifies asymmetric JWTs (`ES256`/`ES384`/`RS256`/`RS384`/`RS512`/`EdDSA`) directly against `<AUTH_ISSUER>/.well-known/jwks.json`.
- **Two-step middleware:** `RequireIdentity` attaches a verified external `auth.Identity` (`401` on failure). `ResolveUser` resolves `(provider, subject)` to canonical `public.users.id` via `WithUserID` (`403` if onboarding has not provisioned a profile yet), leaving `handlers/threads/*`, `internal/threads/*`, `cmd/ws/*`, and `cmd/worker/*` completely untouched. [Identity & metadata](internal/auth/identity.go) · [JWKS verifier](internal/auth/jwks.go) · [Profile store](internal/auth/profile_store.go) · [Auth middleware](internal/handlers/auth_middleware.go) · [Router](internal/app/router.go)

### Request verification and onboarding flow

```mermaid
sequenceDiagram
    actor Client
    participant Edge as API Gateway (HttpApi JWT Authorizer)
    participant API as ApiHandler (RequireIdentity / ResolveUser)
    participant PG as Postgres (users + user_identities)

    alt Missing, expired, or tampered JWT
        Client->>Edge: GET /me or /threads (invalid Bearer JWT)
        Edge-->>Client: 401 Unauthorized (Lambda not invoked)
    else First-time user onboarding
        Client->>Edge: GET /me (valid Bearer JWT)
        Edge->>API: Verified claims (iss, sub) + Bearer header
        API->>PG: GetUserByIdentity(provider, subject)
        PG-->>API: no rows
        API-->>Client: 404 Not Found
        Client->>Edge: PUT /me { username } (valid Bearer JWT)
        Edge->>API: Verified claims (iss, sub) + sanitized metadata JSON
        API->>PG: Tx: CreateUser + CreateUserIdentity (race-safe retry on conflict)
        PG-->>API: Canonical { userId, username }
        API-->>Client: 200 OK { userId, username }
    else Returning user accessing threads
        Client->>Edge: GET /threads (valid Bearer JWT)
        Edge->>API: Verified claims (iss, sub)
        API->>PG: ResolveUser -> GetUserByIdentity(provider, subject)
        PG-->>API: Canonical public.users.id
        API->>PG: Execute thread handler with UserIDFromContext
        PG-->>API: Thread list
        API-->>Client: 200 OK
    else Authenticated caller before /me onboarding
        Client->>Edge: GET /threads (valid Bearer JWT)
        Edge->>API: Verified claims (iss, sub)
        API->>PG: ResolveUser -> GetUserByIdentity(provider, subject)
        PG-->>API: no rows
        API-->>Client: 403 Forbidden (profile setup required)
    end
```

`UpsertProfileForIdentity` runs inside a `pgx.Tx`; if two concurrent first-time requests race on `(provider, subject)`, `ON CONFLICT DO NOTHING` rolls back the uncommitted `users` row so no orphan row is left behind and retries once on the update path. [API Lambda entrypoint](cmd/api/main.go) · [Local server entrypoint](cmd/server/main.go) · [Profile handlers](internal/handlers/auth/handler.go)

## Connecting to a thread

```mermaid
sequenceDiagram
    actor Client
    participant API as HttpApi → ApiHandler
    participant WS as WebSocket API Gateway
    participant Handler as WsHandler
    participant PG as Postgres
    participant Registry as DynamoDB

    Client->>API: POST /threads/{id}/ws-ticket
    API->>PG: Check thread membership
    PG-->>API: User is a participant
    API-->>Client: 200 OK with short-lived HMAC ticket
    Client->>WS: Open WebSocket with threadId and ticket
    WS->>Handler: $connect with threadId, ticket and connectionId
    Handler->>Handler: Verify HMAC signature, expiry, and threadId
    Handler->>PG: Check thread membership
    PG-->>Handler: User is a participant
    Handler->>Registry: Save connection with a two-hour expiry
    Registry-->>Handler: Saved
    Handler-->>WS: 200 OK
    WS-->>Client: 101 Switching Protocols
```

The API mints a stateless, 30-second HMAC-SHA256 ticket bound to the user and thread, keeping `WsHandler` decoupled from HTTP auth. API Gateway holds the socket open after the handler returns. Once the connection is registered, either the API or the worker can push to it. On disconnect, API Gateway invokes the handler again to remove the record. [Ticket service](internal/ws/ticket.go) · [WebSocket routes](cmd/ws/main.go) · [Connection hooks](internal/ws/connection_hooks.go)

## Posting a message or requesting AI

The two branches show the successful REST calls through the HTTP API Gateway and its Lambda. WebSocket events go to every active connection for the thread, including the sender if connected.

```mermaid
sequenceDiagram
    actor Client
    participant API as HttpApi → ApiHandler
    participant PG as Postgres
    participant Registry as DynamoDB
    participant WS as WebSocket API Gateway
    participant Queue as AiJobs FIFO

    alt Post a user message
        Client->>API: POST /threads/{id}/messages
        API->>PG: Check membership, save message, update thread
        API->>Registry: List active connections for thread
        Registry-->>API: Connection IDs
        API->>WS: Post user_message_created to each connection
        WS-->>Client: user_message_created
        API-->>Client: 201 Created with saved user message
    else Request an AI reply
        Client->>API: POST /threads/{id}/ai
        API->>PG: Check membership, acquire AI lock, create assistant message
        PG-->>API: Assistant message with status streaming
        API->>Queue: Enqueue threadId and assistant messageId
        Queue-->>API: Job accepted
        API-->>Client: 202 Accepted with assistant message
    end
```

For a user message, the API attempts the broadcast before returning `201`. For an AI reply, queue acceptance lets the API return `202` while the worker runs independently. The first stream event can reach the client before the HTTP response. [REST routes](internal/handlers/threads/handler.go) · [User messages](internal/threads/messages.go) · [AI requests](internal/threads/ai.go)

## Streaming an AI reply

```mermaid
sequenceDiagram
    participant Queue as AiJobs FIFO
    participant Worker as Worker Lambda
    participant PG as Postgres
    participant AI as OpenAI
    participant WS as WebSocket API Gateway
    actor Clients as Connected clients

    Queue-)Worker: Lambda event source mapping delivers one job
    Worker->>PG: Claim assistant message and load thread history
    Worker->>WS: Broadcast ai_stream_started
    WS-->>Clients: ai_stream_started
    Worker->>AI: Start generation with thread history
    loop While output arrives
        AI-->>Worker: Text deltas
        Worker->>WS: Broadcast ai_stream_chunk with batched text and sequence number
        WS-->>Clients: ai_stream_chunk
    end
    alt Generation succeeds and worker still owns the message
        Worker->>PG: Save full reply, mark complete, release lock
        Worker->>WS: Broadcast ai_stream_completed
        WS-->>Clients: ai_stream_completed with saved message
    else Generation fails and worker still owns the message
        Worker->>PG: Mark message failed and release lock
        Worker->>WS: Broadcast ai_stream_failed
        WS-->>Clients: ai_stream_failed
    end
```

Each broadcast queries DynamoDB for the thread’s active connection IDs, then calls the API Gateway Management API’s `PostToConnection` for each recipient. The worker sends events directly through the gateway that holds the sockets. If the gateway reports a connection is gone, the broadcaster removes its record. [Worker](internal/ai/worker.go) · [Stream events](internal/ai/events.go) · [WebSocket broadcaster](internal/ws/apigw.go)
