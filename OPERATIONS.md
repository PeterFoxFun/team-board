# Team Board – Operations Guide

## Quick Reference

| Task | Command |
| --- | --- |
| Install dependencies | `npm install && cd server && npm install && cd ..` |
| Local development | see [Section 2](#2-local-development) |
| **Production build** | **`npm run build:deploy`** |
| Custom IIS alias | `npm run build:deploy -- --base myapp` |

---

## 1. Project Structure

```txt
team-board/
├── src/                      Frontend (React + TypeScript + Vite)
│   ├── api/                  API client (fetch wrapper)
│   ├── components/
│   │   ├── layout/           Sidebar (incl. Change Password), Layout wrapper
│   │   ├── tickets/          TicketDetailModal
│   │   └── ui/               Reusable UI components (incl. ReadOnlyBanner,
│   │                         ChangePasswordDialog)
│   ├── hooks/
│   │   ├── usePagePermission.ts   Resolves effective page permission
│   │   └── useUnsavedChanges.ts   Navigation guard for unsaved forms
│   ├── i18n/                 i18next setup + locale files (en/de)
│   ├── pages/                Page components (one per module)
│   ├── store/                Zustand stores (app, auth, theme)
│   ├── types/                Shared TypeScript interfaces
│   └── utils/                Date and avatar helpers
├── server/
│   ├── src/
│   │   ├── index.ts          Server entry point, middleware, route registration
│   │   ├── db.ts             Database initialisation (33 tables) + migrations
│   │   ├── support/          Support cockpit (14 support_* tables, adapters, tests)
│   │   ├── seed.ts           Demo data seeding
│   │   ├── email.ts          Email notification helpers
│   │   ├── middleware/
│   │   │   └── auth.ts       JWT validation, page access control,
│   │   │                     permission group resolution
│   │   └── routes/           REST API endpoints (one file per module)
│   │       └── ticketCategories.ts  /api/ticket-categories
│   └── data/                 SQLite database file (created automatically on first run)
├── docker/                   Docker deployment files
├── scripts/
│   └── build-deploy.mjs      Production build + assembly script
├── vite.config.ts
├── web.config                IIS configuration (ready to use)
└── package.json
```

**API base URL:** `/api`  
**Database:** Single file `server/data/teamlead.db` (SQLite)

---

## 2. Local Development

### Prerequisites

- Node.js ≥ 18 (tested with v20 LTS and v24)
- npm ≥ 9

### Installation

```bash
npm install
cd server && npm install && cd ..
```

### Starting

```bash
# Terminal 1 – Backend (http://localhost:3001)
cd server && npm run dev

# Terminal 2 – Frontend (http://localhost:5173)
npm run dev
```

On the first backend start, sample data is seeded automatically.  
Default login: `admin` / `admin`

---

## 3. Production Build

A single command builds the frontend, compiles the server, and assembles a
complete, self-contained deployment artifact:

```bash
npm run build:deploy
```

The script runs three steps automatically:

1. **Frontend** – TypeScript check + Vite build (output: `dist/`)
2. **Server** – TypeScript compilation (output: `server/dist/`)
3. **Assembly** – everything is collected into `release/` and `update/`

### Output

The command always produces **two artifacts** in parallel:

```txt
release/                 ← complete artifact (first deployment / fresh install)
├── dist/                ← compiled frontend (HTML, JS, CSS, assets)
├── server/
│   ├── dist/            ← compiled server (Node.js)
│   ├── node_modules/    ← server runtime dependencies
│   └── data/            ← database directory (empty, auto-populated on first run)
└── web.config           ← IIS configuration (only DB_PATH needs adjustment)

update/                  ← compiled outputs only (updating an existing IIS install)
├── dist/                ← compiled frontend
├── server/
│   └── dist/            ← compiled server (no node_modules, no data!)
└── web.config
```

Use `release/` for the **first deployment**. Use `update/` for all subsequent updates
— it is much smaller because it excludes `server/node_modules/` and the database.

### Custom IIS alias

The default base path is `/board`. To deploy under a different URL alias:

```bash
# Works in every shell (Git Bash, PowerShell, cmd)
npm run build:deploy -- --base myapp
```

> **Git Bash note:** Do not use a leading `/` (e.g. `/myapp`) in Git Bash – MSYS converts
> it to `C:/Program Files/Git/myapp` before Node.js receives it. The script adds the `/`
> automatically, so just pass the name without the slash.

Also update `APP_BASE_PATH` in `web.config` to match.

---

## 4. IIS Deployment

### IIS Prerequisites

- Windows Server with IIS installed
- [iisnode](https://github.com/Azure/iisnode/releases) installed
- [URL Rewrite Module](https://www.iis.net/downloads/microsoft/url-rewrite) installed
- Node.js installed on the server and available in PATH for the IIS app pool user

### Architecture

```txt
Browser → IIS → URL Rewrite
                  ├── /assets/*  → dist/assets/*  (static, served directly by IIS)
                  ├── /api/*     → iisnode → Node.js / Express
                  └── /*         → iisnode → Node.js → index.html (SPA fallback)
```

---

### Step 1 – Build

```bash
npm run build:deploy
```

### Step 2 – Copy to the server

```powershell
xcopy /E /Y /I release\* C:\inetpub\wwwroot\board\
```

### Step 3 – Configure as IIS Application (mandatory)

> iisnode only works inside an IIS **Application**. A plain virtual directory is not sufficient.

1. Open **IIS Manager** (`inetmgr`)
2. Expand **Sites → Default Web Site**
3. If the `board` folder exists as a virtual directory: right-click → **Convert to Application**  
   If it does not exist: right-click **Default Web Site** → **Add Application...**
   - Alias: `board`
   - Physical path: `C:\inetpub\wwwroot\board`
4. Application Pool settings:
   - `.NET CLR Version:` **No Managed Code**
   - Pipeline mode: **Integrated**

### Step 4 – Grant write access

The IIS app pool user needs write access on `server\data\` (database) and `server\uploads\` (file attachments):

```powershell
# Adjust user name as needed (e.g. "IIS AppPool\board" or "DefaultAppPool")
icacls "C:\inetpub\wwwroot\board\server\data" /grant "IIS AppPool\board:(OI)(CI)M"
icacls "C:\inetpub\wwwroot\board\server\uploads" /grant "IIS AppPool\board:(OI)(CI)M"
```

### Step 5 – Adjust `web.config`

Set the absolute path to the SQLite database file:

```xml
<appSettings>
  <add key="DB_PATH" value="C:\inetpub\wwwroot\board\server\data\teamlead.db" />
  <add key="APP_BASE_PATH" value="/board" />
</appSettings>
```

> Do **not** set `PORT` – iisnode communicates via named pipe, not TCP.

### Step 6 – Verify

Restart the IIS site. The app is available at:

```txt
http://<servername>/board/
```

After the first request an `iisnode-logs/` directory appears in the deployment folder.
If it does not appear, the folder is not configured as an IIS Application (see Step 3).

---

## 5. Redeployment

```bash
# Rebuild (creates both release/ and update/ in one step)
npm run build:deploy
```

```powershell
# Copy update/ to the server (no node_modules, no database)
xcopy /E /Y update\dist\        C:\inetpub\wwwroot\board\dist\
xcopy /E /Y update\server\dist\ C:\inetpub\wwwroot\board\server\dist\

# Recycle the app pool (triggers a Node.js process restart)
iisreset /noforce
```

> `server\node_modules\` only needs to be re-copied when server dependencies change.
> In that case copy from `release\server\node_modules\` instead.

---

## 6. Configuration

### Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3001` | TCP port of the Express server (not used under iisnode) |
| `DB_PATH` | `server/data/teamlead.db` | Absolute or relative path to the SQLite file |
| `JWT_SECRET` | random on start | Secret for JWT signing – **must be set explicitly in production** |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed frontend origin |
| `APP_BASE_PATH` | (empty) | IIS sub-path prefix, e.g. `/board` |
| `SUPPORT_SECRET_KEY` | (empty) | Support cockpit: 32-byte key (base64) for the AES-256-GCM encryption of integration credentials (ServiceDesk Plus token, Azure PAT). Required for a real connection, not for demo mode |
| `SUPPORT_TICK_SECRET` | (empty) | Support cockpit: shared secret for `POST /api/public/support/tick` (external clock, see below). Without it the route answers 404 |
| `SUPPORT_SYNC_ENABLED` | `true` | Support cockpit: `false` switches the built-in 60-s sync scheduler off (e.g. on a second instance) |
| `TZ` | system | Time zone of the server process, e.g. `Europe/Zurich`. The support cockpit uses server-local time for "today", the duty period and the meeting time |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | (empty) | Mail server (mentions, support cockpit replies and notifications). Without `SMTP_HOST` and outside production, mails go to a development transport that only logs the number of recipients in the console – no addresses, no subject (outbox status `logged`); in production without `SMTP_HOST` no mails are sent |
| `APP_PUBLIC_URL` | `http://localhost:5173` | Absolute URL of the board, used for links in support cockpit mails, e.g. `https://intranet-server/board` (without `/#` – links are built as `<url>/#/support/...` because the app uses hash routing) |
| `SUPPORT_MAIL_LOG` | `true` | `false` silences the console line of the development mail transport |
| `SUPPORT_DEV_ENDPOINTS` | (empty) | Support cockpit, development only: `true` enables the demo endpoints `POST /api/support/dev/simulate` (users with `support` write) and `/dev/reset-demo` (admins) plus the "Custom event" menu in the demo banner. Only with demo data and only when `NODE_ENV` is not `production`; otherwise they answer 404. Never set it on a production server |

Set via `web.config` `<appSettings>` (IIS) or a `server/.env` file (PM2 / standalone).

> ⚠️ **Never commit secrets.** The `web.config` in the repository root is tracked by git (the repository is public) and is copied into `release/` and `update/` by `npm run build:deploy`. Do **not** put `SUPPORT_SECRET_KEY`, `SUPPORT_TICK_SECRET`, `JWT_SECRET`, `SMTP_PASS` or any other secret into it. On IIS set them on the server only – see [Secrets on IIS](#secrets-on-iis) below.

#### Secrets on IIS

Recommended: **environment variables of the application pool** (IIS 10 or newer). They are stored in the server's `applicationHost.config`, outside the deployment folder and outside the repository, and iisnode passes them to the Node process.

- **IIS Manager:** select the server node → *Configuration Editor* → section `system.applicationHost/applicationPools` → open the collection, select the pool (e.g. `board`) → `environmentVariables` → *Add* `name` / `value`. Click *Apply*.
- **Command line** (elevated PowerShell, one call per variable; replace the value placeholder locally, do not save the command in a script that is checked in):

  ```powershell
  & "$env:windir\system32\inetsrv\appcmd.exe" set config -section:system.applicationHost/applicationPools `
    /+"[name='board'].environmentVariables.[name='SUPPORT_SECRET_KEY',value='<base64 key>']" /commit:apphost
  ```

- Recycle the application pool afterwards (`iisreset /noforce`).

Alternative: add the `<add key="…" value="…" />` lines only to the **copied** `web.config` in the target folder on the server (e.g. `C:\inetpub\wwwroot\board\web.config`), never to the one in the repository. Restrict read access to that file to administrators and the app pool identity, and do not overwrite it with `release\web.config` / `update\web.config` on a redeployment (the `xcopy` commands in section 5 leave it alone).

---

### Support cockpit

- **Secret key:** generate once and set as `SUPPORT_SECRET_KEY` – on IIS as an application pool environment variable (see [Secrets on IIS](#secrets-on-iis)), **never in the `web.config` of the repository** (it is tracked; whoever has the key can decrypt every stored credential, also in database backups):

  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  ```

  Stored credentials have the format `v2:<iv>:<authTag>:<ciphertext>` (AES-256-GCM, 12-byte IV, 16-byte tag; team and credential type are authenticated, so a value copied to another team does not decrypt). Values from older versions (`v1:…`) stay readable and are written as `v2` the next time they are replaced. When the key changes, enter the credentials again in the settings (no automatic re-encryption). The API only ever returns "set" and the last four characters.
- **Permissions:** grant `support` (read/write) and, for automatic commands, `support-sdp-write` in the permission groups – both are `none` by default.
- **Demo mode:** an admin can choose "Demo data" in the setup assistant or under Support duty → Settings. It uses fictional tickets bundled with the server and never contacts ServiceDesk Plus. It also never sends mail: replies, the duty change mail, notifications, the test mail and @mentions in case notes are only logged (status `logged`), even if `SMTP_HOST` is set. Its addresses use the reserved `.example` domains. Simulated events and the demo reset need `SUPPORT_DEV_ENDPOINTS=true` (development only, see the table above).
- **Personal data in logs:** support cockpit log lines contain only team IDs, counts and error codes – no mail addresses, subjects or texts from ServiceDesk Plus. A reply without display name is stored with a masked sender (`p…@customer.example`).
- **Connection settings** (system, base URL, token, write switches) can only be changed by admins, because the base URL decides where the token is sent.
- **Base URL and token binding:** only `https://` base URLs are accepted (ServiceDesk Plus and Azure DevOps); `http://` only for `localhost`/`127.0.0.1`/`[::1]` and only when `NODE_ENV` is not `production` (tests, local fake server). HTTP redirects are never followed – a 3xx answer is reported as an error. Changing the base URL (or the system) removes the stored token; enter it again afterwards. The same applies to the team's own Azure DevOps PAT when `azure.baseUrl` changes.
- **Tests:** `cd server && npm test` runs the support cockpit tests (no database, no network).
- **Synchronisation:** the server syncs every configured team in a 60-second cycle (lease per team, so two processes never sync the same team at once). "Refresh" in the cockpit runs a sync at once (throttled to 30 s). Errors show a banner with the time of the first failure; the last state stays visible.
- **Read state** (`POST /api/support/cases/:id/read`, `/read-all`) only needs read access – it is personal and changes nothing for others.
- **Mails from the cockpit:** "Like from Outlook" sends via SMTP to the SDP mailbox (setting *Mail → SDP mailbox*) with the ticket number in the subject; "From the support system" is guided until write access to SDP exists (copy text, send in SDP, mark as sent). Every address outside *Mail → internal domains* (team members excepted) needs an explicit confirmation; the requester is never preselected. Every mail is stored in `support_outbox` (our own text only).
- **Notifications:** the duty gets bundled "look into Team Board" mails (default 15 minutes), acute cases immediately, nothing during quiet hours (default 19:00–07:00, weekends) – those wait until the next working day. Without duty: deputy, otherwise the fallback addresses. Settings → Notifications has a test mail; the user's account must be linked to a team member with an e-mail address. Notifications need a running process (see below).
- **Support meeting and handover:** "Copy status for the meeting" (overview) and the handover tab are computed from the cases in the board – nothing is stored except "take over duty". "New/changed since the last meeting" uses the meeting days and time from *Settings → Meeting* (server-local time, see `TZ`). "Inform support" in the handover tab sends the template *Duty change* as an internal mail; it is stored in `support_outbox` without a case.
- **Writing to ServiceDesk Plus** (*Settings → Connection → Write actions*, admin only, default **off**): with "Write actions active" commands set status, assignment and "fixed in version" via the team account (`PUT /requests/{id}`, `PUT /requests/{id}/assign`) – only for admins and users with `support-sdp-write`; everybody else keeps the guided mode. "Test mode" (default on) logs every step as `dry_run` in `support_outbox` and calls nothing. Guard rails: fresh fetch before writing (ticket changed since the preview → HTTP 409, nothing written), steps one after another with stop at the first error, a second fetch afterwards compares target and actual state before mails go out, at most 30 automatic commands per user and 10 minutes (stored in SQLite, so the limit holds across restarts and multiple iisnode processes). Replies "from the support system" and notes are never written via API. For "Return to first level" set *Team mapping → First-level group*. Recommended rollout: 1–2 sprints read only → one week test mode (check the outbox / the "Test mode" badges in the case history) → enable writing.
- **Retention of done cases** (*Settings → Retention*, admin only, default 365 days, allowed 30–3650): once a day (server-local date) the server deletes done cases whose end (closed, otherwise the last column change) is older than the period – with their history, notes, links, read marks, own mails in `support_outbox`, signals and their entries in notification bundles. The tickets in ServiceDesk Plus are not touched. The run uses the sync lease (never in parallel to a sync of the same team) and needs a running process like the sync (see below). The server log only shows the number of cases; the result (time, number deleted) is shown in *Settings → Retention* and in `GET /api/support/sync/status` (source `retention`). **The database backups (`teamlead.db.backup-<timestamp>` next to the database, created at every server start, kept 30 days) still contain deleted cases for up to 30 more days.**

#### Keep the server running (IIS)

Under iisnode the Node process only starts with the first request and may be stopped when idle – then there is no sync and no notification. Set up **one** of these (B also works in addition to A):

**A – IIS always running**

1. Install the Windows feature "Application Initialization".
2. Application pool → Advanced settings: *Start mode* = `AlwaysRunning`, *Idle time-out (minutes)* = `0`.
3. Application `board` → Advanced settings: *Preload enabled* = `True`.

**B – External clock via Windows Task Scheduler**

Set `SUPPORT_TICK_SECRET` as an application pool environment variable (see [Secrets on IIS](#secrets-on-iis) – not in the `web.config` of the repository) and create a task that runs every 5 minutes (e.g. Mon–Fri 06:30–19:30):

```powershell
$h = @{ 'X-Support-Tick' = $env:SUPPORT_TICK_SECRET }
Invoke-RestMethod -Method Post -Uri 'https://intranet-server/board/api/public/support/tick' -Headers $h -UseBasicParsing
```

The call wakes the process and runs the syncs that are due (and the daily retention run). Answer `{ "teams": n }` = number of teams synchronised.

---

## 7. Database

The SQLite database is a single file at `server/data/teamlead.db`.

### Backup

```powershell
copy server\data\teamlead.db server\data\teamlead_backup_%date%.db
```

### Reset (delete all data)

Stop the server, delete `server\data\teamlead.db`, restart – seed data is inserted automatically.

### Inspect the schema

```bash
sqlite3 server/data/teamlead.db .schema
```

### Tables

| Table | Description |
| --- | --- |
| `teams` | Teams (multi-tenant support) |
| `users` | Login users with hashed passwords, roles, group assignments, and optional member link |
| `members` | Team members with roles, avatar, and active/inactive status |
| `skills` | Skill catalogue (global per team) |
| `skill_areas` | Hierarchical skill area groupings |
| `skill_area_categories` | Sub-categories within skill areas |
| `member_skills` | Competency matrix (member × skill, level 0–5) |
| `sprints` | Sprints with goal, dates, status, velocity, and capacity metrics |
| `sprint_capacity` | Per-member capacity per sprint |
| `assignments` | Rotation assignments with start/end dates and archive flag |
| `responsibility_types` | Configurable rotation types with color coding |
| `retrospectives` | Retrospective metadata |
| `retro_items` | Retrospective items (what went well/wrong/improve) with votes, status, assignee |
| `pulse_checks` | Pulse check survey metadata |
| `pulse_responses` | Anonymous pulse check ratings |
| `meetings` | Meeting definitions with recurrence settings |
| `meeting_topics` | Meeting agenda topics with assignees and status (`todo` / `in_progress` / `deferred` / `fixed` / `done`) |
| `topic_comments` | Comments on meeting topics |
| `topic_attachments` | File attachments on meeting topics |
| `ticket_categories` | Named categories for tickets with color coding |
| `tickets` | Tickets with status, priority, category, assignees, team transfer, archive flag, and global/team scope |
| `topic_ticket_links` | Links between meeting topics and tickets |
| `known_errors` | Error database with severity, solution, and workaround |
| `known_error_attachments` | File attachments on known errors |
| `known_error_comments` | Comments on known errors |
| `roadmap_features` | Roadmap features with status, priority, target version/quarter, and Gantt start period |
| `roadmap_tickets` | Sub-tickets within roadmap features |
| `roadmap_endpoints` | API endpoint definitions per roadmap feature |
| `roadmap_screens` | UI screen definitions per roadmap feature |
| `software` | Vendor software versions registry |
| `permission_groups` | Named permission groups with per-page access levels (`none` / `read` / `write-own` / `write`) |
| `user_groups` | Many-to-many mapping of users to permission groups |
| `dashboard_tiles` | Per-user customizable dashboard tiles |
| `support_settings` | Support cockpit: configuration per team (JSON) and AES-256-GCM-encrypted credentials |
| `support_cases` | Support cockpit: one case per external ticket – lane ("where is the ball?"), type, flags, next step, commitment, checklist |
| `support_case_events` | Support cockpit: activity log, feed and basis for "new for you" (no mail contents) |
| `support_case_reads` | Support cockpit: read state per user and case |
| `support_case_notes` | Support cockpit: team-internal notes on a case |
| `support_case_links` | Support cockpit: links to Azure DevOps work items, known errors, URLs |
| `support_outbox` | Support cockpit: audit of sent mails and executed commands |
| `support_duty_state` | Support cockpit: "deputy active" switch and handover acknowledgement per team |
| `support_sync_state` | Support cockpit: synchronisation state, cursor, errors and lease per team and source |
| `support_signals` | Support cockpit: de-duplication of incoming signals (e.g. conversation IDs) |
| `support_notifications` | Support cockpit: notification queue (bundling, acute, quiet hours) |

The support tables are created by `server/src/support/schema.ts` on every start (idempotent). It also adds the column `assignments.deputyMemberId` (deputy of a support duty assignment; empty = predecessor rule).

---

## 8. Troubleshooting

### Server not reachable

```bash
curl http://localhost:3001/api/health
```

If that fails: server not running, port conflict, or firewall blocking the port.

### iisnode errors (HTTP 500)

- Check `iisnode-logs/` in the deployment directory
- Is Node.js available in PATH for the app pool user?
- Does `server\data\` have write permissions?
- Does `server\uploads\` exist and have write permissions?

### Database locked

```powershell
taskkill /F /IM node.exe
rmdir /S /Q server\data\teamlead.db.lock
```

### TypeScript errors

```bash
npx tsc --noEmit            # frontend
cd server && npx tsc --noEmit   # server
```

### File uploads not working

The `server/uploads/` directory must exist and be writable by the server process.
On IIS, grant write access as shown in [Step 4](#step-4--grant-write-access).

---

## 9. Alternative: PM2 without iisnode

If iisnode is not available, use PM2 to manage the Node.js process and configure IIS as a reverse proxy (requires the ARR module).

```bash
npm install -g pm2 pm2-windows-startup
pm2 start release\server\dist\index.js --name "team-board"
pm2 save
pm2-startup install
```

`web.config` for the reverse proxy:

```xml
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <system.webServer>
    <rewrite>
      <rules>
        <rule name="ReverseProxy" stopProcessing="true">
          <match url="(.*)" />
          <action type="Rewrite" url="http://localhost:3001/{R:1}" />
        </rule>
      </rules>
    </rewrite>
  </system.webServer>
</configuration>
```
