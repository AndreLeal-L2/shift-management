# Relleno Shifts

Relleno Shifts is a web application for managing work schedules in a simple, visual, and fast way. The tool helps a store or operations team turn availability, roles, weekly workloads, and operating rules into a weekly schedule ready to use.

Instead of building schedules manually in scattered spreadsheets, Relleno Shifts centralizes the team, calculates shift suggestions, and allows the schedule to be adjusted after it is generated.

## Contents

- [What It Solves](#what-it-solves)
- [Features](#features)
- [How It Works](#how-it-works)
- [Access](#access)
- [Technologies](#technologies)
- [Development](#development)
- [Scripts](#scripts)
- [Deploy](#deploy)
- [Environment Variables](#environment-variables)
- [API](#api)
- [Database](#database)

## What It Solves

- Reduces the time spent building weekly schedules.
- Avoids assigning employees outside their availability.
- Helps balance hours across the team.
- Quickly shows where people are missing by shift.
- Allows the schedule to adapt to the expected sales volume.
- Works well on desktop and mobile.

## Features

- Employee management with name, roles, and weekly target hours.
- Support for more than one role per employee, such as `Kitchen`, `Cashier`, and `Floor`.
- Weekly availability by day and shift.
- Specific availability times, including multiple intervals on the same day.
- Automatic generation of the best possible schedule based on the defined rules.
- Manual editing of times after the schedule is generated.
- Configurable store rules, including opening time, closing time, and required people per shift.
- Sales history and forecast by day.
- Dashboard with coverage, active team, open slots, and hours by role.
- Responsive interface for viewing and adjusting schedules on mobile.

## How It Works

1. Management adds employees and defines roles, weekly target hours, and availability.
2. The store configures operating rules, such as opening time, closing time, and shift requirements.
3. The system combines availability, weekly workloads, and the week's needs.
4. The suggested schedule is generated automatically.
5. Management can edit clock-in and clock-out times directly in the schedule.

## Access

Sign in with the administrator email and password configured on the server.

Employees and sales history are stored in Supabase through the `/api` functions. Any device logged in as the administrator sees the same team, the same history, and the same operational base.

## Technologies

- HTML, CSS, and JavaScript without a frontend framework.
- Vercel for hosting and serverless functions in `/api`.
- Supabase as the remote database for employees and sales history.
- Lucide Icons for interface iconography.

## Development

Requirements:

- Node.js 24.
- npm.

Install dependencies:

```bash
npm ci
```

Validate syntax:

```bash
npm run check
```

Copy `.env.example` to `.env.local` and complete the development settings described in [Environment Variables](#environment-variables). Then start the local server:

```bash
npm run dev:local
```

Open `http://localhost:3000` after startup. The local Vercel server also serves the functions in `/api`.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev:local` | Starts Vercel locally without linking to a deployed project. |
| `npm run check` | Validates the syntax of the main JavaScript files. |
| `npm run audit` | Runs a dependency audit without development dependencies. |

## Deploy

The project is configured for Vercel.

```bash
npx vercel deploy --prod
```

In the Vercel dashboard, use:

- Framework preset: `Other`
- Build command: `echo 'No build needed'`
- Output directory: `./`

## Environment Variables

Use `.env.example` as the list of settings. Set them in `.env.local` for development and in the matching Vercel environment before deploying.

| Variable | Value |
| --- | --- |
| `SUPABASE_URL` | URL of the Supabase project for this environment. |
| `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY` | Server-only Supabase key. Either variable is sufficient. |
| `ADMIN_EMAIL` | Email address used to sign in. |
| `ADMIN_PASSWORD` | Unique password for the administrator. Replace any password previously committed to the repository. |
| `ADMIN_SESSION_SECRET` | Separate random secret used to sign sessions. Generate it with `openssl rand -hex 32`. Changing it signs out existing sessions. |
| `ADMIN_OWNER_ID` | Optional UUID used to look up existing records. Keep the existing value when upgrading. |

Store the Supabase key, password and session secret only in server environment settings or the ignored `.env.local` file.

On the first login after an older version, the app tries to automatically migrate employees and sales history that still exist in the browser's `localStorage` to the remote database.

## API

The serverless functions are in `/api`:

| Endpoint | Use |
| --- | --- |
| `/api/auth` | Administrative login. |
| `/api/employees` | Read and write employees. |
| `/api/sales` | Read and write sales history/forecast. |

The front end does not save employees or sales directly in the browser. `localStorage` is used only to migrate legacy data created before remote persistence.

## Database

For a new Supabase database, apply `schema.sql`.

For an existing database with older policies, apply `supabase-security-migration.sql` in the Supabase SQL Editor.

## Product Note

The goal of Relleno Shifts is to be an operational tool: open, adjust, and decide quickly. The interface prioritizes clear reading, manual control when needed, and a weekly schedule that the team can understand without additional explanation.
