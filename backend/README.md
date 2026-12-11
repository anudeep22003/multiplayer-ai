# Multiplayer AI backend

Clients send commands over HTTP and receive thread events over a WebSocket. Posting a user message and requesting an AI reply are separate actions. Both reach the same Go API Lambda, and only the AI request queues work for the worker Lambda.

## Resource map

SST declares eight primary backend resources in `us-east-2`. The AWS boundary below groups those resources. SST also wires up API routes and integrations, Lambda permissions and execution roles, log groups, and the SQS event source mapping. The `DatabaseUrl`, `OpenaiApiKey`, and `WsTicketSecret` SST secrets supply credentials and signing keys. [Infrastructure definition](../sst.config.ts)

```mermaid
flowchart LR
    client["Client"]
    subgraph aws["AWS · us-east-2"]
        http["API Gateway · HttpApi"]
        socket["API Gateway · WsApi"]
        api["Lambda · ApiHandler"]
        ws["Lambda · WsHandler"]
        jobs["SQS FIFO · AiJobs"]
        worker["Lambda · AI worker"]
        dlq["SQS FIFO · AiJobsDlq"]
        conns[("DynamoDB · wsConnections")]
    end
    subgraph external["External services"]
        pg[("Supabase Postgres")]
        openai["OpenAI API"]
    end

    client -->|HTTP requests| http --> api
    client <-->|Live connection| socket
    socket -->|Connection lifecycle| ws
    ws -->|Register or remove connection| conns
    ws -->|Check thread membership| pg
    api -->|Read and write chat data| pg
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

Postgres holds durable chat state, including thread membership, message history, and the active AI generation for each thread. DynamoDB holds temporary connection records. Its primary key lets a broadcaster look up recipients by thread, and its secondary index lets the disconnect handler find a record by connection ID. [Database schema](migrations/) · [Connection registry](internal/ws/dynamoStore.go)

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
