# Relleno Shifts

[![CI](https://github.com/AndreLeal-L2/shift-management/actions/workflows/ci.yml/badge.svg)](https://github.com/AndreLeal-L2/shift-management/actions/workflows/ci.yml)
![Node.js 24](https://img.shields.io/badge/Node.js-24-215732)
![JavaScript](https://img.shields.io/badge/JavaScript-native_modules-222222)
![Supabase](https://img.shields.io/badge/Supabase-Auth%20%2B%20Postgres-13734a)
![Vitest and Playwright](https://img.shields.io/badge/Tests-Vitest%20%2B%20Playwright-28445f)

Relleno Shifts helps restaurant teams plan weekly shifts around employee availability, store demand, holidays, absences and working-hour limits. Managers can edit, export and publish a schedule. Employees can see their own published shifts and mark new publications as read.

[Open the public demo](https://andreleal-l2.github.io/shift-management/) to try the app with fictional employee and sales records.

![Weekly schedule with fictional demo data](docs/screenshots/demo-planning.png)

[Mobile day view](docs/screenshots/demo-mobile.png) · [Fictional team](docs/screenshots/demo-team.png)

## Try it locally

Use Node.js 24 and run `npm ci`. To try the app without an account or database, run `npm run demo:local` and open [the fictional demo](http://localhost:4173/?demo=1). Demo data lives in the current tab.

For an authenticated environment:

1. Set up a Supabase project and follow the [database and account setup](docs/deployment.md).
2. Copy `.env.example` to `.env.local` and provide the project's URL, publishable key, and a server-only key. Keep the key and any credentials outside Git.
3. Run `npm run dev:local` and open [localhost:3000](http://localhost:3000). Sign in with a Supabase Auth account assigned to an establishment.

## Architecture

```mermaid
flowchart LR
  Manager["Manager"] --> Browser["Browser · HTML, CSS, JS modules"]
  Employee["Employee"] --> Browser
  Browser --> Engine["Shared scheduling and conflict checks"]
  Browser <-->|"Same-origin API and HttpOnly cookies"| API["Vercel Functions"]
  API <-->|"Password authentication and sessions"| Auth["Supabase Auth"]
  API <-->|"User JWT and RLS"| DB["PostgreSQL · establishment data"]
  API -->|"Server-only RPC"| Limits["Persistent login limits"]
  Demo["Public demo · fictional data only"] --> Engine
```

The scheduler is a pure JavaScript module shared by the browser and the API. The browser proposes the plan and the API rechecks availability, rest and hours before writing a publication. Access to employee work data is enforced by PostgreSQL RLS.

The code uses native JavaScript modules with runtime validation because the existing frontend has no bundler. TypeScript remains an option for shared domain types and API clients once the interfaces settle. The [OpenAPI document](docs/openapi.yaml) defines the HTTP contract.

## Data model

```mermaid
erDiagram
  AUTH_USERS ||--o{ ESTABLISHMENT_MEMBERSHIPS : joins
  ESTABLISHMENTS ||--o{ ESTABLISHMENT_MEMBERSHIPS : grants
  ESTABLISHMENTS ||--o{ EMPLOYEES : employs
  EMPLOYEES o|--o| ESTABLISHMENT_MEMBERSHIPS : links
  ESTABLISHMENTS ||--o{ SALES_HISTORY : records
  ESTABLISHMENTS ||--o{ CALENDAR_EXCEPTIONS : schedules
  EMPLOYEES o|--o{ CALENDAR_EXCEPTIONS : applies_to
  ESTABLISHMENTS ||--o{ SCHEDULE_PUBLICATIONS : publishes
  SCHEDULE_PUBLICATIONS ||--o{ PUBLISHED_SHIFTS : contains
  EMPLOYEES o|--o{ PUBLISHED_SHIFTS : works
  SCHEDULE_PUBLICATIONS ||--o{ SCHEDULE_RECEIPTS : acknowledged
  AUTH_USERS ||--o{ SCHEDULE_RECEIPTS : reads
```

The legacy `owner_id` columns retain their stored values and now reference establishment IDs. Schedule versions preserve the assigned employee name at publication time.

## Quality checks

| Command | Purpose |
| --- | --- |
| `npm run check` | Run ESLint and check formatting on modules, tests and tooling |
| `npm test` | Run scheduling and HTTP integration tests with Vitest |
| `npm run test:e2e` | Test the fictional demo in Chromium with Playwright |
| `npm run audit` | Audit production dependencies |
| `node scripts/benchmark.mjs` | Measure schedule-generation latency for synthetic teams |

Install Chromium with `npx playwright install chromium` before running the browser tests. GitHub Actions also applies the migrations to PostgreSQL 17 and checks establishment permissions and login limits.

## Deployment and changes

See the [deployment and migration guide](docs/deployment.md), [changelog](CHANGELOG.md) and [MIT license](LICENSE). Third-party branding and assets retain their respective rights.
