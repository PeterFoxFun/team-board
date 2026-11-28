# Support Cockpit – Feature Overview & Handover

![Support cockpit – overview tab with demo data: duty and deputy, lane strip, key figures, action needed, support meeting and commitments](docs/images/support-cockpit-overview.png)

*Overview tab in demo mode (fictional tickets and people).*

> **Status (27.11.2026):** phases 0–4 implemented on branch `feature/support-cockpit`, phase 5 is optional. Writing to ServiceDesk Plus is implemented but **switched off by default**.
> This section is the entry point for whoever continues the feature. Operating details are in [OPERATIONS.md](OPERATIONS.md) → *Support cockpit*. The detailed specification (`docs/support-cockpit/`, documents 01–08 plus an HTML mockup) contains internal process details and is deliberately **not** part of the repository – ask the feature owner for a copy before larger changes.

**What it is:** a workspace for the team's rotating support duty. It brings the team's tickets from ServiceDesk Plus (SDP, behind an exchangeable adapter), the related bugs from Azure DevOps (read-only) and the mail communication with support into one place. Goal: the person on duty does the whole job in Team Board and only gets one kind of mail – "look into Team Board".

| Phase | Content | State |
| --- | --- | --- |
| 0 – Foundation | DB schema, types, permissions `support` / `support-sdp-write`, encrypted credentials, settings, adapter interface, mock adapter, setup assistant | done |
| 1 – Read & overview | sync (scheduler, lease, external tick), rules, overview tab, board/list, case detail with checklist and live conversations, Azure DevOps detection, duty & deputy, "Add case", sidebar badge, dashboard card, global search, demo seed | done |
| 2 – Communication | mail templates, mail channels, reply dialog, guided commands, commitments, notifications, inquiry detection, "Find support", acute escalation | done |
| 3 – Meeting status & handover | "Copy status for the meeting", handover tab with "Take over duty", duty-change mail, known error from a case, "meeting today" hints | done |
| 4 – Writing to SDP | commands run automatically via the team account behind a switch, test mode, conflict check (409), post-check, audit, rate limit | done, default **off** |
| 5 – Optional | mailbox source, statistics, drag & drop, playbook editor, keyboard shortcuts | open (nice to have) |

Decision of 27.11.2026: **no meeting tab and no releases tab.** The team only reports the status of its tickets in the support meeting; release dates do not matter for the duty. A commitment is a free-text version plus a date on the case.

## Contents

- [Try it in two minutes (demo mode)](#try-it-in-two-minutes-demo-mode)
- [Concepts](#concepts)
- [Writing to ServiceDesk Plus (phase 4)](#writing-to-servicedesk-plus-phase-4)
- [Architecture](#architecture)
- [Setting up real operation](#setting-up-real-operation)
- [Security guard rails](#security-guard-rails)
- [Development and tests](#development-and-tests)
- [Open points](#open-points)
- [Phase 5 (optional)](#phase-5-optional)

## Try it in two minutes (demo mode)

1. Start backend and frontend as described in [Local Development](#3-local-development).
2. Sign in as admin (or give your permission group `support: write`).
3. Sidebar → **Support duty** → setup assistant → **View demo**. Fictional tickets in SDP form are used; no external system is contacted and no real mail is sent (without `SMTP_HOST`, mails only go to the console).
4. In the demo banner, **Demo event** simulates what SDP would do (new request, reply from support, status change, …). The case detail, the overview and the badges react like they would in real operation.
5. Optional, for phase 4: Settings → Connection → *Write actions active* → run a command such as "Return to first level" in a case.

Demo data sets (*Settings → Connection*): **Extended** (default, full board) or **Specification** (only the acceptance cases). The duty is taken from the Rotation page (responsibility type "Support-Dienst").

## Concepts

**Lanes – "where is the ball?"** New · With us · Waiting for support/customer · In development · Waiting for release · Ready to return · Done. Colours and labels come from one place: `src/components/support/supportMeta.ts`.

**Case types and ownership.** Types: inquiry, bug, feature, other. A case is *ours* (ticket in the team group or with the team account) or *the supporter's* (a first-level technician owns the ticket and we only help) – this decides the mail channel and the recipients.

**Where cases come from.** The team queue in SDP (configured groups and the team account), inquiry detection (conversation scan for mails to the development address, or a marker field in SDP) and "Add case" (ticket number or pasted mail text).

**Rules** (`server/src/support/rules.ts`, pure functions, fully tested). Rules only change the board, never SDP:

| Rule | Trigger | Effect |
| --- | --- | --- |
| R1 | new request in the team queue | case in *New* |
| R2 | inquiry signal (scan or marker) | inquiry case |
| R3 | new inbound mail | marked as new; from *Waiting* or *Done* back to *With us* |
| R4 | mail sent through the board | lane chosen in the dialog ("afterwards the ball is with …") |
| R5 | Azure DevOps work item linked or state changed | *In development* / *Waiting for release* (configurable state mapping) |
| R8 | ticket left the team in SDP | hint "no longer with us" (+ *Done* if the board returned it) |
| R9 | ticket closed/resolved in SDP | *Done* |
| R10 | private hotfix reported as ready | *Ready to return* |

R6/R7 (release calendar) were dropped with the decision above.

**Checklists** (`playbooks.ts`) per case type; several steps tick themselves (e.g. "Azure bug created" when a bug with the support number is found).

**Mail channels.** *Like from Outlook* (SMTP to the SDP mailbox with the ticket number in the subject, so SDP threads it), *From the support system* (guided: copy the text, send it in SDP, confirm), *Internal* (team, SM/PO). Every address outside the configured internal domains needs an explicit confirmation, the requester is never preselected, every mail is stored in `support_outbox`.

**Commands** (`commands.ts`): fixed sequences such as *Bug registered*, *Take over case*, *Return to first level*, *To release notes team*, *Report hotfix available*, *Escalate as acute*. The dialog shows every step as before → after. Steps run **guided** (deep link + copy value + tick) or, since phase 4, **automatically**.

**Commitments:** version (free text) + date per case, "communicated" flag; changing a communicated date marks it as moved and suggests the template *Date change*.

**Notifications** (`notifications.ts`): bundled "look into Team Board" mails (default 15 min), acute cases at once, quiet hours and working days, morning summary, deputy and fallback addresses; own actions never notify.

**Duty and deputy** (`duty.ts`): taken from the Rotation. The deputy is the previous holder automatically or can be set in the assignment dialog; "deputy active" forwards notifications. The public dashboard shows only the names.

**Meeting status and handover** (`report.ts`): computed live from the cases on the board (sections, "new/changed since the last meeting"); nothing is stored except "Take over duty".

## Writing to ServiceDesk Plus (phase 4)

- **Switches** (*Settings → Connection → Write actions*, admin only): *Write actions active* (default off) and *Test mode – log only* (default on).
- **Mode per command:** automatic only when the switch is on **and** the user is admin or has `support-sdp-write` **and** the adapter can do the step. Otherwise the dialog runs guided and says why (switched off / no permission / not supported). The user can always pick *Guided*. Steps the adapter cannot do, or whose target is not configured, stay guided inside an automatic command.
- **Flow:** the preview loads the ticket fresh ("ticket unchanged since 10:12"). On execution the ticket is loaded again – if it changed in the meantime the server answers **409** and the dialog shows a red hint with *Reload*; nothing is written. Then the steps run one after another and stop at the first error. Before any mail goes out or the lane changes, the board loads the ticket once more and compares target and actual state (**post-check**); a mismatch stops the command as "unclear".
- **SDP calls:** `PUT /requests/{id}` (status, "fixed in version" field) and `PUT /requests/{id}/assign` (group + technician). Replies via SDP and notes are **never** written through the API.
- **Test mode:** every SDP step is only logged (`support_outbox` status `dry_run`), the ticket stays unchanged; board mails and lanes work as usual. The case history shows the badge *Test mode*.
- **Audit and limits:** every step in `support_outbox` (payload without secrets), event `command_executed {mode, ok, dryRun}`; at most 30 automatic commands per user and 10 minutes.
- **Recommended rollout:** 1–2 sprints read only → one week test mode (check the outbox and the badges) → enable writing.

## Architecture

```
SDP (REST v3) ──┐                      ┌── Azure DevOps (read-only, WIQL)
                ▼                      ▼
     adapters/ (sdp | mock)      azure/azureSupport.ts
                │                      │
                └──── sync.ts ─────────┘   60-s scheduler, lease per team, external tick
                        │
                 rules.ts (pure) ──► support_* tables ◄── routes (cases, cockpit, settings)
                                          │
                     commands / mail / notifications / report  ──►  React UI (/support)
```

**Backend** (`server/src/support/`) – pure modules are tested without DB or network:

| File(s) | Role |
| --- | --- |
| `adapters/adapter.ts`, `registry.ts` | system-neutral interface (DTOs, capabilities); nothing outside `adapters/` knows SDP field names. A successor system needs a new adapter + a new `connection.kind` |
| `adapters/sdp/*` | SDP client (throttle, timeout, retry, safe errors), normalisation, diagnosis, writes |
| `adapters/mock/*` | demo/test adapter on fictional fixtures in raw SDP form (same normalisation), simulation scenarios, in-memory writes |
| `sync.ts` | queue, conversations, inquiry sources, Azure detection, `refreshCase` |
| `rules.ts`, `playbooks.ts`, `templates.ts`, `meeting.ts`, `duty.ts`, `ids.ts`, `html.ts`, `report.ts`, `commands.ts` | pure logic |
| `mail.ts` + `mailService.ts`, `commandService.ts`, `notifications.ts`, `reportService.ts`, `dutyService.ts` | DB/side-effect parts of the above |
| `routes.ts`, `caseRoutes.ts`, `cockpitRoutes.ts`, `readStateRoutes.ts`, `publicRoutes.ts` | Express routers under `/api/support` (team guard + `requirePageAccess`) and `/api/public/support/tick` |
| `schema.ts`, `repo.ts`, `settings.ts`, `crypto.ts` | tables (idempotent), DB access, defaults + deep merge + sanitising, AES-256-GCM for secrets |

**Tables:** `support_settings`, `support_cases`, `support_case_events`, `support_case_reads`, `support_case_notes`, `support_case_links`, `support_outbox`, `support_duty_state`, `support_sync_state`, `support_signals`, `support_notifications`; migration `assignments.deputyMemberId`.

**Frontend:** routes `/support` (tabs *Overview · Cases · Handover*), `/support/cases/:caseId`, `/support/settings`; components in `src/components/support/` (dialogs `ReplyDialog`, `CommandDialog`, `AddCaseDialog`, `FindSupportDialog`; settings sections in `settings/`), store `src/store/support.ts`, types `src/types/support.ts`, API client `supportApi` in `src/api/client.ts`, texts under `support.*` in `de.json` / `en.json`. Integration points in existing pages: sidebar badge, dashboard card, global search, Rotation (deputy), public dashboard (deputy name), known errors ("from case").

**API (summary):** `GET /summary`, `GET /overview`, `GET/POST /cases`, `GET/PATCH /cases/:id`, read state, events, notes, links, live conversations, `POST /cases/:id/mail/preview|send`, `POST /cases/:id/commands/:commandId/preview|execute`, `POST /sync`, `GET /meeting/status`, `GET /handover`, `POST /handover/ack`, `GET/PUT /settings`, `PUT /settings/secret`, `POST /settings/test|diagnose|test-mail`, templates, `POST /dev/simulate` (mock only, not in production).

## Setting up real operation

1. **Environment** (details and IIS notes in [OPERATIONS.md](OPERATIONS.md)): `SUPPORT_SECRET_KEY` (32 bytes base64), `APP_PUBLIC_URL`, `SMTP_*`, optionally `SUPPORT_TICK_SECRET`. **Never put these secrets into the `web.config` of the repository** (tracked, public) – on IIS set them as application pool environment variables ([OPERATIONS.md → Secrets on IIS](OPERATIONS.md#secrets-on-iis)). For an internal CA `NODE_EXTRA_CA_CERTS` (TLS checks are never switched off). The Node process must keep running (IIS *AlwaysRunning* or the external tick), otherwise there is no sync and no notification.
2. **Permissions:** in the permission groups grant `support` (read/write) and, for automatic commands, `support-sdp-write`. Both are `none` by default.
3. **Settings** (*Support duty → Settings*): Connection (base URL, team account token, *Test connection*), Team mapping (groups, team account, status names, field keys, acute priorities, release-notes target, first-level group, duty type), Inquiries (scan or marker; *Check ticket* shows which fields SDP delivers), Mail (sender, SDP mailbox, internal domains, signature), Meeting, Notifications (test mail), Templates.
4. **Rotation:** plan the responsibility type "Support-Dienst"; link user accounts to team members (needed for notifications and "Take over duty").
5. **Writing:** follow the rollout above.

## Security guard rails

- The SDP token never reaches the browser, API responses (only "set" + last four characters) or logs; it is stored encrypted. Changing the connection is admin-only, because the base URL decides where the token is sent.
- Writes to SDP only through the fixed commands – no generic proxy route, no notes, no attachments, rules never write.
- No mail to external addresses without explicit confirmation in the request; the requester is never preselected.
- Data minimisation: no conversation contents and no requester e-mail addresses are stored (live only); attachments are never loaded. The public dashboard shows names only.
- Azure DevOps stays read-only; bugs are created through a prefilled link.

## Development and tests

- `cd server && npm test` – 218 tests (pure logic, integration with a temporary DB and the mock adapter, SDP adapter against recorded example responses). No network, no real mails.
- Conventions: UI only from `src/components/ui/*`, light and dark mode, every text in `de.json` **and** `en.json` (same keys), no new npm packages without agreement, pure logic + tests first, then routes, then UI. Unsure details of external systems are configurable and marked with `// TODO(verify): …`. Tests never call a real SDP.
- Some files use CRLF line endings (e.g. the locale files) – keep them when editing; write JSON with a script, not with `sed -i`.
- Manual testing only with a throw-away database: `DB_PATH=<tmp>/x.db PORT=3099 JWT_SECRET=x SUPPORT_SECRET_KEY=<base64> npx tsx src/index.ts` (from `server/`).
- **Simulation scenarios** (demo banner → *Demo event*, or `POST /api/support/dev/simulate { scenario }`): `new_queue_request`, `inbound_reply:<id>`, `inquiry_mail:<id>`, `status_change:<id>:<status>`, `reassign_away:<id>`, `marker_set:<id>:<field>=<value>`, `azure_create:<id>`, `azure_resolved:<workItemId>`, `sync_error_on` / `sync_error_off`, `write_fault:<setStatus|assign|setField>:<fail|ignore|off>`.

## Open points

**Before production (recommended):**

1. **First technician with real SDP.** The SDP adapter cannot determine who took the ticket in first (`capabilities.firstTechnician = false`). For imported cases "Return to first level" is therefore blocked and mails to the supporter of team cases have no recipient. The demo does not show this. Fix: make "First level" editable in the case detail, and optionally take `created_by` once it is verified that tickets are created by support (not via the portal).
2. **Settings sections still missing in the UI:** *Azure DevOps* (the defaults and the Azure Ranking connection are used; changes only via `PUT /api/support/settings`), *Checklists* (read-only view of the playbooks) and *Retention*. The retention setting exists (`retention.doneCaseDays`, default 365), but the **daily deletion of old done cases is not implemented yet** – required by the data-minimisation rules.
3. **Verify SDP details on site** (all marked `TODO(verify)` in the code): `search_criteria` syntax and `total_count`; technician filter by `email_id` or name; `display_id` vs. `id`; conversation fields and types; customer organisation field; status by name or id; UDF keys and pick-list format; technician by `email_id`/name/id and whether a technician outside the group is accepted; whether `PUT /requests/{id}/assign` exists; HTTP 200 with an error status; request URL pattern of newer SDP UIs; subject token for threading; Azure field reference names and the on-prem Azure base URL. Replace `server/src/support/tests/fixtures/sdp-write-responses.json` with real recordings.
4. **Visual check in the browser** (light/dark, 1280 and 1920 px) for the phase 3 and 4 views – the implementer could only check statically.

**Known limitations by design:** replies "from the support system" stay guided until the SDP reply endpoint is verified; the inquiry scan stays off until the diagnosis shows that conversations carry recipients; the command rate limit is kept per server process.

## Phase 5 (optional)

| # | Topic | Prerequisite / starting point |
| --- | --- | --- |
| 5.1 | Mailbox source (Microsoft Graph or EWS/IMAP) for inquiries and replies | IT clearance; needs a new dependency (agree first); setting `inquiryDetection.mailbox` already exists |
| 5.2 | Statistics (cases/effort per sprint, time to first answer, time to return) + hint in the sprint capacity planning | events in `support_case_events` are the data source |
| 5.3 | Drag & drop between board columns | `@dnd-kit` is installed; `PATCH /cases/:id { lane }` exists |
| 5.4 | Playbook editor (rename, enable, add steps) | `playbooks.ts`; today the defaults are fixed |
| 5.5 | Keyboard shortcuts (`/` search, `r` reply, `j/k` next/previous case) | `SupportPage`, `SupportCasePage` |

---

# Team Board

A Scrum team dashboard for team leads – manage members, competencies, sprints, rotations, retrospectives, pulse checks, meetings, tickets, roadmap, known errors, stakeholder communication, and Azure DevOps rankings in a single web application.

---

## Table of Contents

1. [Features](#1-features)
2. [Technology Stack](#2-technology-stack)
3. [Local Development](#3-local-development)
4. [Production Build & IIS Deployment](#4-production-build--iis-deployment)
5. [User Login & Roles](#5-user-login--roles)
6. [Environment Variables](#6-environment-variables)
7. [Project Structure](#7-project-structure)

---

## 1. Features

| Area | What it offers |
| --- | --- |
| **Dashboard** | Customizable overview tiles – active sprint, open action items, team metrics, custom URLs |
| **Support Cockpit** | Workspace for the rotating support duty: tickets from ServiceDesk Plus behind an exchangeable adapter (fictional demo data included), lanes "where is the ball?", checklists, replies by e-mail, guided or automatic commands, Azure DevOps bugs (read-only), commitments, notifications, meeting status and handover – see [Support Cockpit – Feature Overview & Handover](#support-cockpit--feature-overview--handover) at the top |
| **Team** | Member management with roles, avatar upload, and active/inactive status |
| **Competencies** | Competency matrix and hierarchical skill catalogue (areas → categories → skills) with rating levels 0–5; separate read / write-own / write permissions for the matrix |
| **Sprints** | Sprint planning with the next sprint prefilled from the previous one (name, period, capacity), one-click start/complete (incl. completing the still active sprint), progress and phase-aware detail view, velocity tracking; Azure DevOps-style capacity planning per member (working hours per day split into configurable activities such as development, reviews, team lead, PO or SM – only activities flagged as sprint capacity count as plannable hours; personal days off and team days off; copy from a previous sprint) plus a cross-sprint capacity overview |
| **Rotation** | Assignment and rotation of configurable team responsibilities (e.g. on-call, Scrum Master) with color coding; plan all responsibilities for a sprint at once with fair suggestions (fewest turns, absences from the capacity planning, no parallel duties, configurable participants per responsibility); current and next holder per responsibility; list, grouped, and timeline views; automatic archiving of past assignments |
| **Retrospectives** | Structured retro boards with voting, status tracking, and action item assignment |
| **Team Health** | Bus factor analysis, workload distribution, and absence simulation |
| **Pulse Check** | Anonymous satisfaction surveys within the team (session-based duplicate prevention) |
| **Meetings** | Recurring meeting management with topics (incl. `Fixed` status), comments, file attachments, and ticket links |
| **Tickets** | Lightweight ticket tracking with status, priority, categories, multiple assignees, team transfer, archiving, and global/team scoping |
| **Roadmap** | Feature planning with sub-tickets, API endpoint definitions, UI screens, per-feature detail views, and interactive Gantt chart |
| **Known Errors** | Error database with severity, solutions, workarounds, comments, and file attachments |
| **Software** | Registry for tracking vendor software versions used by the team |
| **Stakeholder** | Sprint progress and goal achievement overview for external communication |
| **Azure Rankings** | Gamified developer ranking based on Azure DevOps activity (PRs, reviews, completed work items, tickets, discussions) – fair, transparent scoring with caps, incremental loading and retroactively recomputed history (see below) |
| **Global Search** | Cross-module search across members, skills, tickets, topics, errors, and roadmap features |
| **Multi-Team** | Full tenant isolation – each team has its own members, sprints, assignments, and settings |
| **Permission Groups** | Role-based access control with named groups; per-page permissions (`none` / `read` / `write-own` / `write`); union model – users may belong to multiple groups |
| **Dark / Light Mode** | Toggleable via the user menu, follows the OS preference on first visit, persisted across sessions |

### Azure Rankings – how scores are calculated

All data is read from Azure DevOps with **GET requests only** (nothing is ever written to Azure DevOps). Code: `server/src/azureRanking/`.

- **Sources:** the work item *reporting revision stream* (creations, real state changes, discussion comments) plus pull requests and their threads (votes with timestamps, review comments).
- **Event store:** everything is normalised into events in `server/data/azure-ranking.events.json`, covering about two years (the 365-day period before the oldest history point). The first load builds the store (~2½ min); later refreshes are **incremental** (continuation token + only new/changed PRs) and take a few seconds. *Settings → "Daten vollständig neu aufbauen"* rebuilds it from scratch.
- **History:** one point per **month end** (Europe/Berlin) for the last 12 months, each computed from the events for all periods (7/30/90/365 days). `azure-ranking.history.json` is an export of these values; a change of the scoring model recomputes the whole history automatically (`SCORING_VERSION` in `scoring.ts`). All files are written atomically.

| Activity | Points | Rule |
| --- | --- | --- |
| PR created / merged | 5 / 20 | credited to the author |
| Backport merged | 5 | instead of 5 + 20: same author, repository and title as an earlier PR, other target branch, within 60 days |
| PR reviewed | 6 | per PR of someone else you voted on or commented on |
| Approval | 2 | "Approved" or "Approved with suggestions" |
| Review finding | 3 | a new comment thread on someone else's PR; max. 25 per PR |
| Review reply | 1 | a reply in a review discussion; max. 10 per PR |
| PBI / Bug completed | 15 | counted once, when the state really changes to *Done/Closed*, for the assignee at that moment |
| Task completed | 5 | same rule; Features, Epics and test artefacts don't count |
| Ticket created / Task or Test Case created | 5 / 1 | max. 10 per person and day each |
| Ticket discussion | 3 | once per ticket and day |

Review comments only count with at least 10 characters of own text; pure acknowledgements ("ok", "done", "LGTM", "Danke") never count. Bots, service accounts and team groups are ignored; accounts with identical display names are merged. Besides total points the UI offers **points per active week** to compensate for vacation, part-time work and later joiners (a period is split into round(days / 7) weeks, e.g. 4 weeks for 30 days).

#### Annual report (PDF)

In the developer detail view of the Azure Rankings, **"Jahresbericht"** creates a neutral PDF report for one person – for the last 12 complete months or a calendar year. It contains key figures with rank, distribution by area, monthly activity compared with the comparison group's median, all counts with placement (quarters/median), way of working (PR cycle time, review response time, review depth), review partners, rule-based strengths and recommendations (each can be deselected before export), the competencies from the competency matrix of the current team (matched by e-mail or name) and optional notes.

- Data: `GET /api/azure-ranking/report/periods` and `GET /api/azure-ranking/report?devId=…&period=…` (`server/src/azureRanking/report.ts`); the PDF is rendered in the browser with `@react-pdf/renderer` (loaded on demand, `src/components/azure/report/`).
- Comparison group: everyone with PR or review activity who was active in at least a quarter of the weeks; comparisons use values per active week.
- Permission: sub-permission **"Jahresberichte erstellen"** (`azure-ranking-report`) – opt-in per permission group, admins always.

---

## 2. Technology Stack

### Frontend

- React 18 + TypeScript
- Vite 5 (build tool)
- Tailwind CSS 3 (dark mode via `class` strategy; design tokens in `tailwind.config.cjs`, global component classes such as `.form-input`, `.form-select`, `.surface` in `src/index.css`)
- Inter Variable font (bundled via `@fontsource-variable/inter`, no external font requests)
- Zustand (state management)
- React Router v6
- Lucide React (icons)
- React Markdown + remark-gfm (rich text rendering)
- date-fns (date utilities)
- i18next + react-i18next (English / German, auto-detection)

### Backend (`server/`)

- Node.js + Express 4
- SQLite via `node-sqlite3-wasm` (no native compilation required)
- JWT authentication (jsonwebtoken)
- bcryptjs (password hashing)
- Multer (file upload handling)
- Nodemailer (email notifications)
- TypeScript

---

## 3. Local Development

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
All `/api` requests are proxied by Vite to `localhost:3001`.

**Default login:** `admin` / `admin` (change after first login)

---

## 4. Production Build & IIS Deployment

### Build

One command builds the frontend, compiles the server, and assembles a self-contained artifact:

```bash
npm run build:deploy
```

This creates a `release/` folder (first deployment) and an `update/` folder (subsequent updates) that can be copied directly to the IIS deployment directory:

```powershell
xcopy /E /Y /I release\* C:\inetpub\wwwroot\board\
```

### IIS Setup (summary)

| Step | What to do |
| --- | --- |
| Prerequisites | Install [iisnode](https://github.com/Azure/iisnode/releases) and [URL Rewrite Module](https://www.iis.net/downloads/microsoft/url-rewrite) |
| IIS Application | Configure the target folder as an **IIS Application** (not just a virtual directory) |
| Permissions | Grant write access on `server\data\` to the IIS app pool user |
| `web.config` | Set `DB_PATH` to the absolute path of the database file |

The `web.config` is included in the `release/` output and pre-configured for iisnode. Only `DB_PATH` needs to be set to the actual absolute path on the target server.

For the complete step-by-step guide including redeployment, PM2 alternative, and troubleshooting, see [OPERATIONS.md](OPERATIONS.md).

### Docker Deployment

For Docker-based deployments (nginx + HTTPS), see [DOCKER.md](DOCKER.md).

### Custom IIS alias

The default URL alias is `/board`. To deploy under a different path:

```bash
npm run build:deploy -- --base /myapp
```

Also update `APP_BASE_PATH` in `web.config` to match.

---

## 5. User Login & Roles

The application uses JWT-based authentication. Every user session is valid for 8 hours; re-login is required afterwards.

| Role | Permissions |
| --- | --- |
| `admin` | Full access to all areas including user management; bypasses all page-level permission checks |
| `user` | Access controlled via **Permission Groups** (see below) |

### Permission Groups

Users are assigned to one or more named **Permission Groups**. Each group stores a permission level per page:

| Level | Meaning |
| --- | --- |
| `write` | Full read and write access |
| `write-own` | Write access limited to the user's own data (currently: Competency Matrix → own skill levels only) |
| `read` | Read-only; all write operations (POST/PUT/PATCH/DELETE) are blocked with HTTP 403 |
| `none` | Page is hidden from the sidebar and all API calls return HTTP 403 |

Permissions are resolved by the **union model**: if a user belongs to multiple groups, the highest permission level per page wins. For users without any group assignment, the legacy `forbidden_pages` list is used as a fallback (forbidden = `none`, everything else = `write`).

The support cockpit is **opt-in** because it shows customer data: `support` (page) and `support-sdp-write` (sub-permission: run commands automatically in ServiceDesk Plus) are `none` for existing and new groups until an admin grants them. Users without groups get `write` on `support`, but never `support-sdp-write`.

Groups are managed under **Administration → Permission Groups**. The `isDefault` flag marks groups that are pre-selected when creating new users.

### User–Member Association

Each user account can be linked to a **Team Member** record (`member_id`). This association is required for the `write-own` permission level on the Competency Matrix (the user may only update their own skill ratings).

### Password Management

Every user can change their own password via the **sidebar → user menu → Change Password** dialog. Admins can reset passwords through User Management.

**Default admin after first start:**

```txt
Username: admin
Password: admin
```

Change the password immediately after the first login.

Additional users can be created at `/admin` and configured with permission groups and optional member association.

---

## 6. Environment Variables

**Frontend** (set at build time via `.env.local` or CI variables):

| Variable | Description |
| --- | --- |
| `VITE_BASE_PATH` | Base path of the app (e.g. `/board/`). Set automatically by `build:deploy`. |

**Backend** (`server/.env`, not committed):

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3001` | TCP port (not used under iisnode) |
| `DB_PATH` | `server/data/teamlead.db` | Path to the SQLite database file |
| `JWT_SECRET` | random on start | **Must be set explicitly in production** |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed frontend origin |
| `APP_BASE_PATH` | (empty) | IIS sub-path prefix, e.g. `/board` |
| `SUPPORT_SECRET_KEY` | (empty) | Support cockpit: 32-byte key (base64) for encrypting the ServiceDesk Plus token and other credentials. Without it, credentials cannot be stored (demo mode still works). Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `SUPPORT_TICK_SECRET` | (empty) | Support cockpit: secret for the external clock `POST /api/public/support/tick` (IIS, see OPERATIONS.md) |
| `SUPPORT_SYNC_ENABLED` | `true` | Support cockpit: `false` turns the built-in sync scheduler off |

Copy `.env.example` to `server/.env` as a starting point.

---

## 7. Project Structure

```txt
team-board/
├── src/                          # React frontend (TypeScript)
│   ├── api/                      # API client (fetch wrapper)
│   ├── components/
│   │   ├── layout/               # Layout, collapsible Sidebar (team switcher, user menu),
│   │   │                         #   navItems.ts (navigation + permissions, shared with Ctrl+K palette)
│   │   ├── GlobalSearch.tsx      # Command palette (Ctrl/⌘+K): jump to pages + full-text search
│   │   ├── <area>/               # Page-specific building blocks (sprints, rotation, roadmap, …)
│   │   └── ui/                   # Shared design-system components: Page, PageHeader, Tabs,
│   │                             #   Button, IconButton, Card, StatCard, Modal, ConfirmDialog,
│   │                             #   DropdownMenu, Select, SearchInput, Chip, Badge, Field,
│   │                             #   EmptyState, Skeleton, Toaster, ReadOnlyBanner, …
│   ├── hooks/
│   │   ├── usePagePermission.ts  # Resolves effective permission for the current page
│   │   ├── useUnsavedChanges.ts  # Navigation guard for forms with unsaved changes
│   │   ├── useClickOutside.ts    # Close popovers on outside click / Escape
│   │   └── useDocumentTitle.ts   # Browser tab title per page (used by PageHeader)
│   ├── i18n/                     # i18next setup + locale files (en/de)
│   ├── pages/                    # Page components (one per module)
│   ├── store/                    # Zustand stores (app, auth, theme, toast)
│   ├── types/                    # Shared TypeScript interfaces
│   └── utils/                    # Date and avatar helpers
├── server/                       # Express backend (TypeScript)
│   ├── src/
│   │   ├── index.ts              # Entry point, middleware, route registration
│   │   ├── db.ts                 # SQLite initialisation (33 tables) + migrations
│   │   ├── support/              # Support cockpit module (14 support_* tables, adapters, rules, tests)
│   │   ├── seed.ts               # Demo data seeding
│   │   ├── email.ts              # Email notification helpers
│   │   ├── middleware/
│   │   │   └── auth.ts           # JWT validation, page access control,
│   │   │                         #   permission group resolution
│   │   └── routes/               # REST API endpoints (one file per module)
│   │       └── ticketCategories.ts  # /api/ticket-categories
│   └── data/
│       └── teamlead.db           # SQLite database (created automatically)
├── docker/                       # Docker deployment
│   ├── Dockerfile                # Multi-stage build (frontend + backend)
│   ├── docker-compose.yml        # Service orchestration (app + nginx)
│   ├── .env.docker.example       # Docker environment template
│   ├── scripts/
│   │   └── generate-ssl.sh       # Self-signed certificate generator
│   └── nginx/
│       ├── nginx.conf            # HTTPS termination + HTTP redirect
│       └── ssl/                  # cert.pem / key.pem (not in Git)
├── scripts/
│   └── build-deploy.mjs          # Production build + assembly script
├── public/                       # Static public assets
├── .env.example                  # Template for environment variables
├── web.config                    # IIS configuration (iisnode + URL Rewrite)
├── OPERATIONS.md                 # Full operations guide (build, deploy, DB, troubleshooting)
├── DOCKER.md                     # Docker setup guide
├── vite.config.ts
└── package.json
```
