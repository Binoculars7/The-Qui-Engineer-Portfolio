# Qui Engineering project uploads

The portfolio remains at `/`. Uploaded projects are stored by the local Node backend and shown under Product & Mechanical Design or CFD & Structural Simulation. The admin screen at `/admin.html` supports uploading, hiding, publishing, and deleting projects.

## Run locally

Requires Node.js 18 or newer.

```powershell
npm install
$env:ADMIN_PASSWORD = "choose-a-long-password-here"
npm start
```

Open `http://localhost:3000/admin.html` to manage projects and `http://localhost:3000` to view the portfolio. Project metadata is saved in `data/projects.json`; uploaded images are saved in `uploads/`. Both folders are created automatically and excluded from Git.

Set a unique `ADMIN_PASSWORD` and use HTTPS before exposing this server to the internet.

## Deploy to Render

1. Push this repository to GitHub.
2. In Render, create a **Web Service** from the repository.
3. Use `npm install` as the build command and `npm start` as the start command.
4. Set these environment variables:
   - `NODE_ENV=production`
   - `ADMIN_PASSWORD=<a password of at least 12 characters>`
   - `STORAGE_DIR=/var/data`
5. Attach a paid persistent disk in the Render service settings:
   - Mount path: `/var/data`
   - Initial size: `1 GB` or larger
6. Set the service health-check path to `/api/health`.

The `/api/health` endpoint confirms that the service is running. Data and project images are stored below `STORAGE_DIR/data` and `STORAGE_DIR/uploads`, so they survive redeploys when the persistent disk is mounted at `/var/data`.

Because this server stores admin sessions in memory, it also handles only one active Render instance correctly. Do not scale it to multiple instances with the current session implementation.
