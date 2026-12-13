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
| User signs out or cross-tab sign-out               | `session.signed_out` | App runtime clears the TanStack Query cache and returns to `/`.                                                  |
| Unrecoverable `401` after token refresh fails      | `session.expired`    | `App` triggers `handleSessionExpired()`, signs out, clears caches, and shows a session-expired alert.            |

If a second participant triggers AI, the first participant receives only the socket side of that interaction. Both rooms can render the same reply because their subscribers understand the same events. The initiating client also receives the REST acknowledgement. Both start signals refer to the same assistant message ID. [Room controller](src/features/room/useRoomController.ts) · [Lobby subscribers](src/features/lobby/events.ts)

### Who owns each piece of state?

| State                         | Owner                                                 | Example                                                                                                |
| ----------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Server-backed records         | TanStack Query                                        | Thread lists and per-thread messages, including streamed updates between fetches                       |
| Client workflow and session   | Query/mutation hooks, socket hook, `useAuthSession`   | Auth lifecycle state machine, in-memory `Session`, pending sends, or socket reconnect status           |
| Navigation & OAuth return     | React Router & `returnTo` (`sessionStorage`)          | Active thread in `/t/:threadId`, invite token in `?jt=`, deep link stashed across Google OAuth         |
| Derived domain and view state | Pure selectors and controller hooks, computed on read | Whether the thread has an unanswered user message, whether Ask AI is enabled, how to label each sender |
| Ephemeral interaction state   | Owning component                                      | Unsubmitted composer text or an open mobile drawer                                                     |

The event bus carries facts that subscribers act on. Other changes have a single owner and take a shorter path. For example, creating a thread updates the lobby cache directly and navigates to its URL. Typing in the composer updates a local draft. Ephemeral 30-second WebSocket connect tickets are requested directly inside the socket gateway on each connect and reconnect rather than cached in TanStack Query. [Lobby controller](src/features/lobby/useLobbyController.ts) · [Message composer](src/features/room/MessageComposer.tsx) · [WebSocket gateway](src/features/room/socket.ts)

### Authentication

Authentication is modeled as an explicit discriminated-union state machine behind a provider-swappable `AuthProvider` interface. Only `supabaseAuth.ts` imports `@supabase/supabase-js`; hooks, UI components, and the HTTP client stay completely decoupled from the auth SDK.

#### Auth state machine

```mermaid
stateDiagram-v2
    [*] --> bootstrapping
    bootstrapping --> unauthenticated: No provider session or GET /me error
    bootstrapping --> needsProfile: Valid JWT and GET /me returns 404
    bootstrapping --> authenticated: Valid JWT and GET /me returns 200

    unauthenticated --> signingIn: signInWithGoogle()
    signingIn --> unauthenticated: OAuth start failed

    needsProfile --> needsProfile: Validation or PUT /me error
    needsProfile --> authenticated: PUT /me succeeds
    needsProfile --> unauthenticated: signOut()

    authenticated --> unauthenticated: signOut(), cross-tab signed_out, or session.expired
```

`authSessionReducer` owns every transition deterministically, and `useAuthSession` guards async bootstrap/profile lookups with a monotonic generation counter so stale responses from a prior sign-in or sign-out never overwrite newer state. [Auth session controller](src/features/login/useAuthSession.ts)

#### Auth components and dependency boundaries

```mermaid
flowchart TD
    main["main.tsx · Composition root"] -->|"creates"| supa["auth/supabaseAuth.ts · implements AuthProvider"]
    main -->|"configureApiAuth(getToken, refresh, onUnauthorized)"| client["api/client.ts · Axios Bearer + 401 retry"]
    main -->|"injects AuthProvider + onSessionChange"| app["App.tsx"]
    main -->|"creates EventBus + QueryClient"| runtime["app/runtime.ts"]
    client -.->|"onUnauthorized emits session.expired"| runtime

    app -->|"calls"| hook["features/login/useAuthSession.ts"]
    app -->|"renders dumb UI"| gcard["GoogleSignInCard.tsx"]
    app -->|"renders dumb UI"| pform["CompleteProfileForm.tsx"]
    app -->|"renders workspace"| shell["app/AppShell.tsx"]

    hook -->|"depends on interface"| contracts["auth/contracts.ts · AuthProvider, Session"]
    hook -->|"GET /me, PUT /me"| profile["api/profile.ts · ProfileGateway (Zod)"]
    hook -->|"validates single-word handle"| username["auth/username.ts"]
    app -->|"stashes & restores deep link"| returnto["auth/returnTo.ts (sessionStorage)"]
    profile -->|"uses"| client
    supa -.->|"sole SDK import"| sdk["@supabase/supabase-js"]
```

Wiring `configureApiAuth(...)` at `main.tsx` keeps `api/client.ts` free of auth SDK imports, prevents circular imports with `App` / `runtime`, and lets unit and Playwright browser tests inject fake `AuthProvider` and `ProfileGateway` implementations without real Supabase environment variables (via lazy `getSupabaseEnv()`). [Auth contracts](src/auth/contracts.ts) · [Supabase adapter](src/auth/supabaseAuth.ts) · [Username helpers](src/auth/username.ts) · [Deep-link storage](src/auth/returnTo.ts) · [HTTP client](src/api/client.ts) · [Profile gateway](src/api/profile.ts)

#### Sign-in, onboarding, and `401` token refresh sequence

```mermaid
sequenceDiagram
    actor User
    participant App as App + useAuthSession
    participant Supa as AuthProvider (Supabase PKCE)
    participant API as Axios api/client + Backend /me & /threads

    User->>App: Click "Continue with Google" (e.g. on /?jt=tok-123)
    App->>App: saveReturnTo("/?jt=tok-123") in sessionStorage
    App->>Supa: signInWithGoogle(window.location.origin)
    Supa-->>App: Redirect back with PKCE ?code= -> JWT + refresh token

    App->>API: GET /me (Authorization: Bearer JWT)
    alt First-time user (404)
        API-->>App: 404 Not Found
        App-->>User: Render CompleteProfileForm (prefilled from Google metadata)
        User->>App: Confirm or edit username -> Continue
        App->>API: PUT /me { username } (Authorization: Bearer JWT)
        API-->>App: 200 OK { userId, username }
    else Returning user (200)
        API-->>App: 200 OK { userId, username }
    end
    App->>App: consumeReturnTo() -> restore /?jt=tok-123 & strip ?code=
    App-->>User: Render AppShell workspace

    Note over App,API: Later API call rejected by AWS API Gateway with 401
    App->>API: Request with stale Bearer JWT
    API-->>App: 401 Unauthorized
    API->>Supa: Single-flight coalesced refreshAccessToken()
    alt Refresh succeeds
        Supa-->>API: Fresh JWT access_token
        API->>API: Replay original request once (_authRetried = true)
        API-->>App: 200 / 201 OK
    else Refresh returns null or retry still 401
        API->>App: onUnauthorized -> emit session.expired
        App->>Supa: signOut()
        App->>App: Emit session.signed_out (clear QueryClient) -> navigate("/")
        App-->>User: GoogleSignInCard with "Your session expired. Please sign in again."
    end
```

Concurrent `401` responses coalesce onto one in-flight `refreshAccessToken()` promise so parallel requests never trigger a refresh-token race, and `_authRetried` bounds recovery strictly to one retry. [App entry](src/App.tsx) · [Composition root](src/main.tsx) · [Sign-in card](src/features/login/GoogleSignInCard.tsx) · [Onboarding form](src/features/login/CompleteProfileForm.tsx)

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
