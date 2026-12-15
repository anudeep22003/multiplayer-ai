# Multiplayer AI

Collaborative AI chat rooms built for real-time conversations with friends and teammates.

When you are on a call discussing an idea, debugging a problem, or planning something together, you shouldn't have to copy-paste AI responses back and forth. Inspired by [Excalidraw](https://excalidraw.com/)'s low-friction room model, **Multiplayer AI** makes it effortless to spin up a shared thread, drop an invite link into chat, exchange messages together, and trigger a shared AI assistant whose replies stream live to everyone in the room.

## How it works

1. **Sign in with Google** via Supabase OAuth (PKCE) and pick a handle on first login.
2. **Create a thread and share an invite link** — anyone with the link joins the same room instantly.
3. **Chat in real time** — human messages and thread renames broadcast to every connected participant over WebSockets.
4. **Ask AI on demand** — triggering an AI reply is explicit and separate from sending a message; responses stream token-by-token to all participants simultaneously.

## Design principles

- **Serverless-first & scale-to-zero** — incur zero idle compute cost when nobody is chatting.
- **Easy to self-host** — the entire stack (static frontend, HTTP & WebSocket APIs, async AI worker, and error alerts) is declared as code in a single [SST](sst.config.ts) config.
- **Multiplayer-first UX** — real-time WebSocket push, optimistic-free idempotent event syncing, and seamless reconnect resync rather than polling.
- **Simple, modular boundaries** — boring, standard-library-first Go on the backend and event-driven feature view models on the frontend.

## Unified AWS architecture

The entire application deploys to AWS (`us-east-2`) using [SST v3](sst.config.ts), paired with Supabase (Auth + Postgres) and OpenAI:

```mermaid
flowchart LR
    user["Browser (Desktop & Mobile)"]

    subgraph aws["AWS · us-east-2 (SST)"]
        web["StaticSite · Web (S3 + CloudFront)"]
        http["API Gateway · HttpApi (Supabase JWT Authorizer)"]
        wsapi["API Gateway · WsApi (WebSockets)"]
        api["Lambda · ApiHandler (Go)"]
        wshandler["Lambda · WsHandler (Go)"]
        conns[("DynamoDB · wsConnections")]
        queue["SQS FIFO · AiJobs"]
        dlq["SQS FIFO · AiJobsDlq"]
        worker["Lambda · AI Worker (Go)"]
        cw["CloudWatch Logs & Alarms"]
        sns["SNS · Email Alerts"]
    end

    subgraph external["External Services"]
        supaauth["Supabase Auth (Google OAuth + JWKS)"]
        pg[("Supabase Postgres (RLS)")]
        openai["OpenAI API"]
    end

    user -->|"Load SPA"| web
    user <-->|"Sign in (OAuth PKCE)"| supaauth
    user -->|"REST + Bearer JWT"| http --> api
    http -.->|"Verify JWT via JWKS"| supaauth
    user <-->|"Live events (HMAC ticket)"| wsapi

    wsapi -->|"$connect / $disconnect"| wshandler
    wshandler -->|"Register / remove connection"| conns
    wshandler -->|"Verify membership"| pg

    api -->|"Users, threads, messages & AI lock"| pg
    api -->|"Look up active connections"| conns
    api -->|"Push message & rename events"| wsapi
    api -->|"Enqueue AI turn"| queue

    queue -->|"1 job / invocation"| worker
    queue -.->|"After retries"| dlq
    worker -->|"Load history & save reply"| pg
    worker -->|"Stream completion"| openai
    worker -->|"Look up active connections"| conns
    worker -->|"Push streamed chunks"| wsapi

    http -.->|"5xx alarm"| cw
    wshandler -.->|"Lambda errors & ERROR logs"| cw
    worker -.->|"JSON ERROR logs"| cw
    dlq -.->|"Dead-lettered jobs"| cw
    cw -->|"Alarm notifications"| sns
```

### How the pieces fit together

- **Edge & Frontend Delivery**: The React + Vite SPA is hosted as an SST `StaticSite` behind CloudFront. Users authenticate directly with Supabase Auth (Google OAuth PKCE) and attach their Bearer JWT to API calls.
- **Stateless HTTP API**: API Gateway `HttpApi` verifies JWT signatures at the edge against Supabase JWKS before invoking the Go `ApiHandler` Lambda. `ApiHandler` persists profiles, threads, and messages in Postgres (with deny-all RLS blocking direct PostgREST access) and broadcasts thread updates to active WebSocket connections.
- **Real-Time WebSocket Push**: Clients exchange their authenticated session for a short-lived, 30-second HMAC-SHA256 connect ticket (`POST /threads/{id}/ws-ticket`) and connect to `WsApi`. `WsHandler` tracks live connections in DynamoDB (`wsConnections` with TTL) so both `ApiHandler` and the `AI Worker` can fan out events directly via API Gateway Management API.
- **Async AI Streaming**: Requesting an AI reply acquires a per-thread lock in Postgres, inserts a pending assistant message, enqueues a FIFO job in SQS (`AiJobs`), and immediately returns `202 Accepted`. The Go `AI Worker` Lambda streams tokens from OpenAI, broadcasts batched chunks over WebSockets, persists the completed message, and routes unrecoverable failures to `AiJobsDlq`.
- **Observability**: All Go Lambdas emit structured JSON logs with 30-day CloudWatch retention, backed by CloudWatch metric alarms for HTTP `5xx` responses, DLQ depth, Lambda errors, and `ERROR`-level worker/WebSocket logs routed to SNS email alerts.

## Dive deeper

| Area | What you'll find | Link |
| --- | --- | --- |
| **Frontend** | Event-driven room updates, feature view models, TanStack Query cache ownership, Google Sign-In state machine, and `401` token refresh flow | [frontend/README.md](frontend/README.md) |
| **Backend** | Detailed AWS resource map, OIDC/JWKS identity decoupling, WebSocket ticket handshake, message posting, and AI streaming sequence diagrams | [backend/README.md](backend/README.md) |
| **Infrastructure** | SST v3 stack declaring S3/CloudFront, HTTP & WebSocket API Gateways, Go Lambdas, DynamoDB, SQS FIFO + DLQ, and CloudWatch/SNS alarms | [sst.config.ts](sst.config.ts) |

## Tech stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4, shadcn/ui (Radix), TanStack Query, React Router, Zod, Vitest + Playwright |
| **Backend** | Go (`net/http`, `log/slog`), `pgx`, `sqlc`, `goose` migrations, AWS SDK v2 |
| **Data & Auth** | Supabase Postgres (with RLS), Supabase Auth (Google OAuth + JWKS), DynamoDB (ephemeral WS registry) |
| **Infra & Async** | SST v3, AWS Lambda (ARM64), API Gateway (HTTP v2 + WebSocket), SQS FIFO + DLQ, CloudWatch Alarms + SNS |
