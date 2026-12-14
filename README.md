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

Set a unique `ADMIN_PASSWORD` and use HTTPS before exposing this server to the internet. This is a single-server setup; use persistent disk storage when deploying so uploaded data survives restarts or redeployments.
