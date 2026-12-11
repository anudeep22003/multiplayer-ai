# Multiplayer AI Frontend

React + TypeScript + Vite frontend using Tailwind CSS v4, shadcn/ui, and Biome.

## Architecture

The frontend uses **event-driven state updates and feature view models**. In MVC terms, React components are the view, controller commands handle user intent, and domain types and update rules form the model. The controller hook also does the work of an MVVM view model. It gives components display-ready values such as `senderLabel` and capabilities such as `canTriggerAI`.

Each feature defines its own controller contract. For Room, `contracts.ts` describes the UI’s reads and commands, the gateways, the selectors, and the event types. The hook implements the contract. The app composes the events shared across features into one `AppEvent` union and wires subscribers once at startup. [Frontend principles](AGENTS.md) · [Room contract](src/features/room/contracts.ts) · [App events](src/app/events.ts) · [Runtime wiring](src/app/runtime.ts)

### How a live room updates

Follow **Ask AI** from the view to the REST gateway. The REST response and WebSocket frames both feed the same domain event vocabulary. Follow a chunk from the socket through the cache and back to the view to see how text appears while the answer is still being generated.

```mermaid
flowchart TD
    view["React view · AskAIBar and MessageList"]
    command["Room controller command"]
    rest["REST gateway"]
    socket["WebSocket gateway · request WS ticket and validate frames"]
    translate["useThreadSocket · translate ServerThreadEvent"]
    bus["Domain events · EventBus of AppEvent"]
    reduce["Room and Lobby subscribers · apply update rules"]
    cache[("TanStack Query cache · messages and threads")]
    inputs["Route, session, request and socket status"]
    project["Selectors and controller · derive view state"]

    view -->|onTriggerAI| command
    command -->|triggerAI| rest
    rest -->|202 in mutation callback emits ai.stream.started| bus
    rest -->|GET snapshot reconciled on load or refetch| cache
    socket -->|ai_stream_chunk| translate
    translate -->|ai.stream.chunk| bus
    bus -->|dispatch to matching subscribers| reduce
    reduce -->|update cached records or invalidate query| cache
    cache --> project
    inputs --> project
    project -->|messages, isAIGenerating, canTriggerAI| view
```

**Events change state. Selectors read state.** An `ai_stream_chunk` frame describes something that happened. Its domain equivalent, `ai.stream.chunk`, tells Room how to update the cached assistant message. For an existing streaming message, the update appends the delta only when its sequence is next. The selector then derives a `MessageViewModel` from the updated message and current user. The cache itself holds the in-flight text, so there is one message list to render. [Socket translation](src/features/room/useThreadSocket.ts) · [Room subscribers](src/features/room/events.ts) · [Message update rules](src/features/room/api.ts) · [Selectors](src/features/room/model.ts)

### One event can update more than one feature

| Incoming signal                                    | Domain event         | What subscribers do                                                                                              |
| -------------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| REST message created or WS `user_message_created`  | `message.confirmed`  | Room merges by message ID. Lobby bumps the thread’s activity.                                                    |
| REST AI request accepted or WS `ai_stream_started` | `ai.stream.started`  | Room inserts or merges the assistant placeholder. A late start preserves text already received for that message. |
| WS `ai_stream_chunk`                               | `ai.stream.chunk`    | Room advances the streaming message. Lobby leaves its thread list alone.                                         |
| WS `ai_stream_completed`                           | `message.confirmed`  | Room merges the full reply. Lobby updates activity just as it does for a user message.                           |
| WS `ai_stream_failed`                              | `ai.stream.failed`   | Room marks the active streaming message as failed.                                                               |
| Socket reconnects                                  | `socket.reconnected` | Room invalidates the message query so an active room refetches history.                                          |

If a second participant triggers AI, the first participant receives only the socket side of that interaction. Both rooms can render the same reply because their subscribers understand the same events. The initiating client also receives the REST acknowledgement. Both start signals refer to the same assistant message ID. [Room controller](src/features/room/useRoomController.ts) · [Lobby subscribers](src/features/lobby/events.ts)

### Who owns each piece of state?

| State                         | Owner                                                 | Example                                                                                                |
| ----------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Server-backed records         | TanStack Query                                        | Thread lists and per-thread messages, including streamed updates between fetches                       |
| Client workflow and session   | Query/mutation hooks, socket hook, login session      | Whether sending is pending, the socket is reconnecting, or a user is signed in                         |
| Navigation                    | React Router                                          | Active thread in `/t/:threadId`, invite token in `?jt=`                                                |
| Derived domain and view state | Pure selectors and controller hooks, computed on read | Whether the thread has an unanswered user message, whether Ask AI is enabled, how to label each sender |
| Ephemeral interaction state   | Owning component                                      | Unsubmitted composer text or an open mobile drawer                                                     |

The event bus carries facts that subscribers act on. Other changes have a single owner and take a shorter path. For example, creating a thread updates the lobby cache directly and navigates to its URL. Typing in the composer updates a local draft. Ephemeral 30-second WebSocket connect tickets are requested directly inside the socket gateway on each connect and reconnect rather than cached in TanStack Query. [Lobby controller](src/features/lobby/useLobbyController.ts) · [Message composer](src/features/room/MessageComposer.tsx) · [WebSocket gateway](src/features/room/socket.ts)

## Development

```sh
cp .env.example .env.local
bun install
bun run dev
```

## Verification

```sh
bun run format
bun run lint
bunx tsc --noEmit
bun run build
```
