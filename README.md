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
| **Support Cockpit** | Workspace for the rotating support duty: tickets from ServiceDesk Plus behind an exchangeable adapter (fictional demo data included), lanes "where is the ball?", checklists per case type, replies by e-mail, Azure DevOps bugs (read-only), meeting preparation and handover. Built in phases – currently available: setup assistant, settings, encrypted credentials, demo mode with simulated events, automatic sync, overview ("what do I have to do now?"), board and list with filters, case detail with checklist, live conversations, team notes and Azure DevOps detection, deputy for the duty, sidebar badge and dashboard card |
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
