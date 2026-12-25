---
name: readcraft-ui
description: |
  ReadCraft's own conventions for UI and browser-agent (WebMCP) work. Use when adding or changing
  any screen, button, tooltip, dialog, menu or WebMCP tool in this repo (src/app, src/ui, style.css).
  Use together with the vendored modern-web-guidance skill, which holds the platform guidance.
---

# ReadCraft UI and WebMCP conventions

Read the matching guide in `.claude/skills/modern-web-guidance/guides/` first:
`ui-components/tooltip.md`, `ui-components/menu.md`, `ui-components/dialog.md`,
`webmcp/webmcp.md`, `webmcp/agentic-javascript-tools.md`.

## Where things live

- `src/app/` is the React app. `store.js` holds app state (`app`) and transient UI (`ui`: toasts,
  ask dialog, menu). `actions.js` holds all app logic. Components and WebMCP tools both call
  actions, so an agent does exactly what a person can do.
- `src/providers`, `src/storage`, `src/features`, `src/reader`, `src/i18n` are framework-free.
- `src/landing/` is the intro page (`index.html`); the app is `app/index.html`.
- `electron/` is the desktop shell; it implements `window.readcraftHost` (see `docs/desktop.md`).

## Tooltips

- Give the element `data-tip="…"` (and `aria-label`, usually the same text). Use `IconBtn` with
  `tip=` for icon-only buttons. Optional `data-tip-pos="bottom|left|right"`, `data-tip-align="end"`.
- Never add CSS `::after` tooltips or `title` attributes. `src/ui/tooltips.js` renders one
  top-layer popover (`popover="hint"`, `manual` fallback) so overflow, transforms and dialogs can't
  clip it; it flips at viewport edges, is hoverable, closes on Escape, opens on long-press on touch.

## Menus and dialogs

- Menus: `openMenu(anchorEl, items)` from `store.js`. The menu is a `popover="auto"` rendered
  through a React portal into the open modal dialog, if any (never move React nodes by hand:
  React events stop reaching them).
- Dialogs: the `Modal` component (native `<dialog>` + `showModal()`), `ask()` / `confirmAsk()`
  instead of `prompt`/`confirm`.

## WebMCP tools (`src/app/AgentTools.jsx`)

- Register with `useWebMCP` from `use-webmcp-tool`, one call per tool, never inside a condition;
  pass `enabled` for tools that only make sense in some states (book tools while a book is open).
- Names are specific snake_case verbs (`translate_text`, `go_to_page`). Descriptions say what the
  tool does and when to use it; types, enums, defaults and limits go in `inputSchema` only.
- Validate input in `execute` and return `{ error, ...hints }` for recoverable problems.
- `annotations.readOnlyHint: true` for reads; `untrustedContentHint: true` when returning book
  text or user notes. Don't expose destructive tools (delete, clear data) to agents.
- Never return or accept API keys or tokens.

## Effects

- React effect callbacks must not return a value: write `useEffect(() => { el.scrollTo(…); }, …)`.
  In current Chrome, smooth `scrollTo`/`scrollIntoView` return Promises, which React then tries to
  call as a cleanup function.

## Text

- Every visible string goes through `t("key")`, with the key in both `src/i18n/en.js` and `hi.js`.
