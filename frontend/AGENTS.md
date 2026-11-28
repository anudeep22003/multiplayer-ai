# Frontend Guidelines

Treat complex frontends as reactive state projections over time (`UI = f(State)`), not static request-response pages. Keep state transitions, stream handling, and API/session boundaries decoupled from rendering so logic is testable without a browser and easy to build in isolated slices.

## 1. Architectural Layers & State Ownership

Dependencies point inward from UI toward pure domain/state logic and outward from orchestration to infrastructure gateways.

- **Presentation Layer (Dumb Components):** Render UI from props and emit semantic `on*` callbacks (`onSend`, `onSelect`). Never put business logic, data fetching, DTO mapping, or multi-flag state derivation inside JSX.
- **View-Model / Orchestration Layer (Custom Hooks & Controllers):** Join cached server data, domain/session state, and URL state into a flat view shape and capability flags (e.g., `canSend`, `canAbort`), and coordinate async workflows/streams.
- **Define selectors for derived view state:** Compute derived values, joined/filtered collections, and capability flags via selectors or controller hooks rather than duplicating derived state into stores or computing it inside JSX.
- **Domain / State Engine (Pure Logic):** Keep complex state machines, reducers, and transition rules free of React/DOM imports so they can be unit-tested directly.
- **Infrastructure & Session Layer (`api/`, `services/`, `auth/`):** Own HTTP/SSE/WebSocket clients, query caching/invalidation, auth/session state, and DTO-to-domain mapping at the boundary.
- **Partition State by Ownership:**
  - **URL / Router State:** Shareable or reload-persistent view state (active IDs, tabs, filters, pagination).
  - **Server Cache State:** Persisted backend resources managed via a query/cache layer—do not copy raw server collections into a separate global store.
  - **Domain / Client State:** Client-owned workflows, high-frequency or in-flight stream buffers, and active selections.
  - **Local Component State:** Ephemeral UI state (open/closed popovers, hover, input drafts before submit).

## 2. Component Architecture

- **Prefer composition over prop drilling.** Pass children or slots rather than threading props through 3+ layers of components.
- **Keep components small and focused.** Split components that grow past ~150 lines or handle multiple distinct visual sections into smaller sub-components.
- **Handle all UI states explicitly.** Handle loading, error, and empty states cleanly—prefer early returns over deeply nested ternaries.

## 3. State Management, Effects & Auth Boundaries

- **Keep state as local as possible.** Trap ephemeral UI state in the component that owns it; lift or extract shared/domain state when siblings, routes, or async workflows coordinate.
- **Model state changes and side-effect triggers as explicit events/actions:** Express user intents and external stream/auth signals as typed events or action methods (e.g., `sendMessage`, `abortStream`, `selectModel`) handled by reducers, controllers, or gateways—never let components mutate shared state or fire raw network requests directly.
- **Derive state; don't sync it.** Never use `useEffect` to mirror props into state or compute values derivable during render.
- **Minimize `useEffect` and `useContext`.** Use `useEffect` only to synchronize with external systems (subscriptions, DOM APIs, sockets, timers, app bootstrap)—never as a state machine. Use `useContext` as dependency injection (wiring controllers/services at the shell), not as a catch-all state bus.
- **Model async lifecycles and auth as explicit state machines.** Represent multi-step flows, streaming turns, and session lifecycles (`bootstrapping`, `unauthenticated`, `authenticated`, `refreshing`) as discriminated unions rather than colliding booleans. Pass session/token providers into gateways rather than coupling leaf components to auth mechanics.
- **Colocation rule for hooks:**
  - Used by **one** component/feature → colocate next to that component (e.g., `ChatInput.tsx` + `useChatInput.ts`).
  - Used by **two or more** features → move to a shared `hooks/` directory.

## 4. Data Layer & API Boundaries

- **No raw `fetch` in components.** Keep HTTP, SSE, and WebSocket calls inside dedicated `api/` or `services/` modules behind clear gateway interfaces.
- **Validate and type at the boundary.** Type request/response payloads explicitly and transform backend DTOs into clean domain/UI shapes in the data or orchestration layer—never inside TSX.
- **Keep server state separate from client state.** Use a query/cache layer for server state rather than manually duplicating `isLoading`/`error`/`data` in global stores.

## 5. File Structure & Incremental Build Workflow

- **Organize by feature, not by file type.** Group related components, hooks, types, and helpers inside a feature folder. Promote to shared `components/`, `hooks/`, or `lib/` only when genuinely reused.
- **Build in vertical slices with narrow contracts.** Start with one user capability and define minimal TypeScript contracts (view shape + action/gateway methods) before implementing. Add actions, state transitions, and edge-case handling (cancellation, retries, streaming) incrementally as requirements demand—do not over-design the whole app upfront.
- **Rule of Three.** Do not abstract a component or utility on first use; wait until the pattern repeats 2–3 times.
- **Avoid barrel files (`index.ts` re-exports)** inside feature folders unless exposing a strict public API.

## 6. TypeScript & Code Hygiene

- **Separate logical blocks with a blank line.** Group statements performing one step together; add a blank line when the purpose changes (e.g., validation, request, state update, render).
- **No `any`.** Use `unknown` and narrow it, or define explicit types.
- **Type props cleanly.** Prefer `type` or `interface` directly above the component; avoid `React.FC` and type props directly on the function signature.
- **Use discriminated unions for state machines.** Prefer union types with explicit `status` (or `type`) fields over multiple booleans.
- **Keep event handlers readable.** Prefix internal handlers with `handle*` (`handleSubmit`) and callback props with `on*` (`onSubmit`).

## 7. Styling & Accessibility

- **Use semantic HTML first.** Use `<button>` for actions, `<a>` for navigation, and `<form>` for submissions; never attach `onClick` to a `<div>` when a button fits.
- **Treat `index.css` as the single source of truth for theming.** Use semantic tokens (`bg-background`, `text-foreground`, `bg-muted`, `border-border`, `text-destructive`) instead of hardcoded colors or raw hex/OKLCH values.
- **Do not scatter custom CSS.** Add reusable tokens in `index.css` only when needed instead of extra `.css` files or repeated arbitrary values, and do not alter existing theme variables unless requested.
- **Keep interactive elements accessible.** Provide `aria-label` on icon-only buttons and associate labels with inputs.

## 8. shadcn/ui Conventions

- **Keep `components/ui/` pure.** Treat `components/ui/` as dumb primitives with no business logic, API calls, or app-specific state.
- **Check primitives before building custom UI.** Reuse or install `components/ui/` primitives before hand-rolling modals, dropdowns, popovers, or form controls.
- **Merge classes with `cn()`.** Use `cn()` for conditional or overridable `className` props, and use `cva` for reusable variants instead of inline overrides or `!important`.
- **Use `asChild` for polymorphic elements.** Render triggers as links or router elements via `asChild` rather than nesting interactive elements.
- **Preserve Radix accessibility.** Keep required sub-components (such as `DialogTitle` and `DialogDescription`, using `sr-only` when visually hidden) intact.
