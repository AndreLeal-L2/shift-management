# Relleno Shifts

Relleno Shifts helps restaurant teams plan weekly shifts around employee availability, store demand, absences and working-hour limits.

**[Try the public demo](https://andreleal-l2.github.io/shift-management/)** with fictional employee and sales records. The demo requires no account.

![Weekly schedule showing employee names and shift times](https://github.com/AndreLeal-L2/shift-management/blob/codex/manutencao-sanitizada/docs/screenshots/demo-planning.png?raw=1)

[Mobile day view](https://github.com/AndreLeal-L2/shift-management/blob/codex/manutencao-sanitizada/docs/screenshots/demo-mobile.png) · [Example team](https://github.com/AndreLeal-L2/shift-management/blob/codex/manutencao-sanitizada/docs/screenshots/demo-team.png)

## Explore the demo

- On a computer, the weekly table shows who is working each day and when.
- On a phone, the schedule opens on one day. Use the date buttons to move through the week.
- Choose **Editar turnos** to change assignments. Coverage details, exports and publication history are available when you need them.

## Run the maintained version locally

Use Node.js 24 and clone the [maintenance branch](https://github.com/AndreLeal-L2/shift-management/tree/codex/manutencao-sanitizada).

```sh
git clone --single-branch --branch codex/manutencao-sanitizada https://github.com/AndreLeal-L2/shift-management.git
cd shift-management
npm ci
npm run demo:local
```

Open [the local demo](http://localhost:4173/?demo=1). Demo changes are stored only in the current tab.

## Project documentation

The maintenance version adds Supabase Auth, establishment-scoped permissions, an employee schedule view and publication history. Its rollout to production is pending.

- [Architecture and data model](https://github.com/AndreLeal-L2/shift-management/blob/codex/manutencao-sanitizada/README.md#architecture)
- [API reference (OpenAPI)](https://github.com/AndreLeal-L2/shift-management/blob/codex/manutencao-sanitizada/docs/openapi.yaml)
- [Deployment and migration guide](https://github.com/AndreLeal-L2/shift-management/blob/codex/manutencao-sanitizada/docs/deployment.md)
- [Changelog](https://github.com/AndreLeal-L2/shift-management/blob/codex/manutencao-sanitizada/CHANGELOG.md) · [MIT license](https://github.com/AndreLeal-L2/shift-management/blob/codex/manutencao-sanitizada/LICENSE) · [Verified CI run](https://github.com/AndreLeal-L2/shift-management/actions/runs/49414699726)
