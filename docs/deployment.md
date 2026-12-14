# Deployment and migration

## Development and production configuration

Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and one of `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY`. The legacy variable `SUPABASE_ANON_KEY` also works as the public API key. Use environment-specific values in Vercel and a separate Supabase project for local or preview testing.

The browser receives only HttpOnly session cookies. Application data is queried with the end user's Supabase access token and RLS. The server key is used for the login limiter and Supabase session revocation.

## Cut over from the shared administrator

1. Confirm the Vercel project/domain match and restrict access to the existing public deployment before restoring a paused production database. Remove the publicly disclosed password from the current deployment and revoke or rotate any privileged keys found to have been exposed. The legacy `anon` key found in Git history is a public client key whose access is controlled by grants and RLS.
2. Back up the database. Review the current `employees` and `sales_history` columns and policies. For a new database, apply `schema.sql`. For an older installation that lacks `owner_id`, first apply `supabase-security-migration.sql` once after reviewing its backfill UUID. Apply the numbered scripts in `supabase/migrations/` in order.
3. Disable public account sign-ups in Supabase Auth. Invite each manager or employee through the Auth dashboard. In the SQL editor, link the verified Auth user UUID to the correct establishment using the examples below. For employees, use the actual `employees.id` inside that establishment.
4. Configure the new environment settings in Vercel and deploy the reviewed commit. Verify one manager, one employee, an unauthenticated request and a denied cross-establishment request in a preview using fictional records. Verify that publication, a personal assignment, session revocation, and token renewal work against Supabase before the production cutover.
5. Remove obsolete legacy administrator variables and restrict or retire old deployments. Replacing only the active production alias leaves earlier deployments addressable through their deployment URLs if deployment protection permits them.
6. After credential rotation is confirmed, publish the reviewed Git history rewrite. Coordinate fresh clones and check GitHub for cached references to the original commits. See [GitHub's sensitive-data removal procedure](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository).

The migration creates establishments for existing owner IDs. Inspect the generated rows and rename them before linking users. To assign a manager:

```sql
INSERT INTO public.establishment_memberships (establishment_id, user_id, role)
VALUES ('<establishment-uuid>', '<manager-auth-uuid>', 'manager');
```

To link a staff account with its employee record:

```sql
INSERT INTO public.establishment_memberships (establishment_id, user_id, role, employee_id)
VALUES ('<establishment-uuid>', '<employee-auth-uuid>', 'employee', '<employee-record-uuid>');
```

Account provisioning and membership changes currently use trusted administration in Supabase. Notifications appear inside the employee area when a new week revision is available. Operational rules are configurable and are checked within the selected week. Validate establishment-specific labor requirements independently before production use.

## Static portfolio demo

Run `node scripts/build-demo.mjs` to export the fictional demo to `public-demo/`. This build copies the browser modules and fictional fixtures. GitHub Pages can publish that folder from a dedicated branch with no API, environment files, deployment tokens, or real employee data.
