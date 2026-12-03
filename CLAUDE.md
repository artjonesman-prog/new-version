# The Warroom (Cloudflare project: life-crm)

A private, single-user personal CRM ("Warroom"-style) for tracking everything in life — job
applications, ventures, life events — as items moving through stages.

## Hosting / stack
- **Cloudflare Pages**: static frontend in `/public` — vanilla HTML/CSS/JS, **no build step, no framework**.
- **Pages Functions**: the whole JSON API lives in `/functions/api/[[route]].js` (catch-all under `/api/*`).
- **Cloudflare D1**: SQLite database named `lifecrm`, bound as `DB` in `wrangler.toml`.
- Tooling: `npx wrangler` for everything (local dev, D1, deploy).
- Environment: native Windows + PowerShell, no Git. Use PowerShell syntax in commands.
- **Auth is NOT handled in the app.** The owner protects the site with Cloudflare Access. Do not add auth code.

## Data model
```
departments(id, name, icon, stages JSON array, sort)
items(id, department_id, title, stage, priority, due_date, fields JSON,
      archived, created_at, updated_at)
activity(id, item_id, type, body, created_at)
```
- `departments.stages` is a JSON array of stage names, in display order.
- `items.stage` must be one of its department's stages.
- `items.fields` is a free-form JSON object for per-department extras (company, URL, salary, ...).
- `activity` is **append-only**: rows are inserted, never updated or deleted.
  Every item creation and every stage change writes an activity row.

Seed departments:
- Applications: Wishlist, Applied, Screening, Interview, Offer, Closed
- Ventures: Idea, Scoping, Building, Live, Paused, Done
- Life Events: Planned, Upcoming, Done

## Core rule: departments are config, not code
Departments and their stages are **data** in the `departments` table. Never create
per-department tables, routes, components, or `if (department === 'Applications')` branches.
Adding a new department must require only an INSERT — zero code changes. The UI and API
must render/validate everything generically from the department row.

## Files
- `schema.sql` — tables + seed data
- `wrangler.toml` — Pages config + D1 binding
- `functions/api/[[route]].js` — REST API (validates all input)
- `public/` — frontend

## Commands
```powershell
npx wrangler d1 execute lifecrm --local  --file=schema.sql
npx wrangler d1 execute lifecrm --remote --file=schema.sql
npx wrangler pages dev public
npx wrangler pages deploy public --project-name life-crm
```

## Scope
v1 only: sidebar of departments, items grouped by stage, add item, change stage via
dropdown (logs activity), item detail with activity log. Don't add features beyond that
unless asked.
