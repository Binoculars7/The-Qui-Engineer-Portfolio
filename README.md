# Qui Engineering portfolio

The portfolio is deployed with Vercel and Supabase. Project metadata is stored in Supabase Postgres, while uploaded images are stored in Supabase Storage.

## Supabase setup

1. Create a Supabase project.
2. Open Supabase **SQL Editor** and run [supabase.sql](supabase.sql).
3. In Supabase **Project Settings > API**, copy:
   - Project URL
   - `service_role` key
4. Never expose the `service_role` key in browser code or Git.

The SQL creates the `projects` table and the public `project-images` Storage bucket.

To migrate the two projects already stored locally, set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `SUPABASE_PROJECT_BUCKET` in PowerShell, then run:

```powershell
npm run migrate:supabase
```

The migration reads `data/projects.json` and the matching files from `uploads/`, uploads the images, and inserts or updates each project in Supabase.

## Vercel setup

Import the GitHub repository in Vercel and add these project environment variables:

- `ADMIN_PASSWORD`
- `SESSION_SECRET`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `SUPABASE_PROJECT_BUCKET=project-images`
- `NODE_ENV=production`

Use `npm install` as the install command and `npm start` is not required for Vercel. Deploy. The `/api/*` routes are handled by [api/index.js](api/index.js), and [vercel.json](vercel.json) serves the portfolio pages.

After deployment:

- Portfolio: `https://your-project.vercel.app/`
- Admin: `https://your-project.vercel.app/admin.html`

## Run locally

The existing Node server remains available for local development:

```powershell
npm install
$env:ADMIN_PASSWORD="choose-a-long-password-here"
npm start
```

The local server requires the legacy local `STORAGE_DIR` behavior unless modified for Supabase. For local testing of the Vercel API, set the same Supabase environment variables and run through `vercel dev` after installing the Vercel CLI.

```powershell
npm install -g vercel
vercel dev
```
