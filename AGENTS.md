# PINEAPPLE Permanent Development & Documentation Workflow (`Pineapple-web`)

> **MANDATORY FOR ALL AI CODING AGENTS & DEVELOPERS**
> Before planning, auditing, or modifying any code in `D:\AL-Muslim Group EComerce\Client\Pineapple-web`, you MUST follow the permanent documentation workflow defined in `D:\AL-Muslim Group EComerce\PROJECT-DOCUMENTATION\`.

## 1. Mandatory Pre-Task Reading (Before Any Edit)

1. Read `D:\AL-Muslim Group EComerce\PROJECT-DOCUMENTATION\DEVELOPMENT_RULES.md`.
2. Read `D:\AL-Muslim Group EComerce\PROJECT-DOCUMENTATION\README.md`.
3. Read `D:\AL-Muslim Group EComerce\PROJECT-DOCUMENTATION\CURRENT_SYSTEM_STATE.md`.
4. Read the latest entries in `D:\AL-Muslim Group EComerce\PROJECT-DOCUMENTATION\CHANGELOG.md` and `CHANGELOG\2026\`.
5. Read the relevant technical references for the storefront module you are changing:
   - `SYSTEM_ARCHITECTURE.md`, `DATABASE_SCHEMA.md`, `API_DOCUMENTATION.md`, `ROUTES_AND_PAGES.md`, `COMPONENT_REGISTRY.md`, `PERMISSIONS_AND_RBAC.md`, `DEPLOYMENT_GUIDE.md`, `PENDING_TASKS.md`, `KNOWN_ISSUES.md`.
   - Interactive dependency graph: `D:\AL-Muslim Group EComerce\PROJECT-DOCUMENTATION\architecture-map\web-map.html`.
6. Inspect the actual current source code and shared Supabase behavior directly — never assume documentation alone reflects uncommitted or external changes.

## 2. Mandatory Post-Task Documentation Sync (Before Reporting Done)

After EVERY completed implementation task (or cleanly documented partial/blocked task):

1. Run AST architecture map generation:
   `node "D:\AL-Muslim Group EComerce\PROJECT-DOCUMENTATION\architecture-map\generate-maps.mjs"`
2. Run read-only technical documentation sync:
   `node "D:\AL-Muslim Group EComerce\PROJECT-DOCUMENTATION\architecture-map\sync-docs.mjs"`
3. Update `D:\AL-Muslim Group EComerce\PROJECT-DOCUMENTATION\CHANGELOG.md` (append a summary row; **NEVER** overwrite prior entries).
4. Create a **separate dated task record** at `D:\AL-Muslim Group EComerce\PROJECT-DOCUMENTATION\CHANGELOG\YYYY\YYYY-MM-DD-task-NNN.md` following `templates\CHANGE_TEMPLATE.md` (must contain all 11 required sections `## 1.` through `## 11.`).
5. Update `D:\AL-Muslim Group EComerce\PROJECT-DOCUMENTATION\IMPLEMENTATION_HISTORY.md`.
6. Update `D:\AL-Muslim Group EComerce\PROJECT-DOCUMENTATION\CURRENT_SYSTEM_STATE.md` whenever actual system state, counts, integrations, checkout/payment flows, or deployment state change.
7. Update all affected technical documentation (`PROJECT_OVERVIEW.md`, `SYSTEM_ARCHITECTURE.md`, `DEPLOYMENT_GUIDE.md`, `PENDING_TASKS.md`, `KNOWN_ISSUES.md`, etc.).
8. Run documentation consistency verification:
   `node "D:\AL-Muslim Group EComerce\PROJECT-DOCUMENTATION\architecture-map\verify-docs.mjs"`
   Fix all failures until `verify-docs.mjs` exits `0`.

## 3. Non-Negotiable Resilience & Safety Rules

- **Never overwrite historical records**: `CHANGELOG.md`, `CHANGELOG\YYYY\*.md`, and past `IMPLEMENTATION_HISTORY.md` entries are strictly append-only.
- **Incomplete updates are rejected**: `verify-docs.mjs` automatically fails if `admin-graph.json`, `web-graph.json`, markdown registries, live DB tables/roles, `CURRENT_SYSTEM_STATE.md`, or task logs drift out of sync.
- **Never mark failed tasks as completed**: Record honest `Partially Completed`, `Blocked`, or `Failed` status in `CHANGELOG`, `PENDING_TASKS.md`, and `KNOWN_ISSUES.md` when checks fail or remain incomplete.
- **Never run database migrations automatically** during documentation generation (`sync-docs.mjs` and `verify-docs.mjs` execute strictly read-only `BEGIN READ ONLY` `SELECT` introspection queries).
- **Never expose secrets in documentation**: Never write `.env.local` values, `SUPABASE_SERVICE_ROLE_KEY`, database passwords, `BKASH_*_APP_SECRET`, passwords, or tokens into any `.md`, `.html`, or `.json` documentation file.
- **Repository build check**: Verify Customer Website changes with `npm run lint` and `npx next typegen && npm run build` when code changes occur.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
