// Support cockpit tables (idempotent; called on every server start, after db.ts has been loaded).
// Style as in db.ts: TEXT ids (crypto.randomUUID()), ISO timestamps, booleans as INTEGER 0/1, JSON in TEXT.
// Every table carries teamId (or hangs off a case that does) – same tenant separation as the rest of the app.
import db from '../db'

export function ensureSupportSchema(): void {
  db.exec(`
  CREATE TABLE IF NOT EXISTS support_settings (
    teamId      TEXT PRIMARY KEY,
    config      TEXT NOT NULL DEFAULT '{}',
    secretsEnc  TEXT NOT NULL DEFAULT '{}',
    updatedAt   TEXT NOT NULL,
    updatedBy   TEXT
  );

  CREATE TABLE IF NOT EXISTS support_cases (
    id                    TEXT PRIMARY KEY,
    teamId                TEXT NOT NULL,
    system                TEXT NOT NULL,
    externalId            TEXT NOT NULL,
    displayId             TEXT NOT NULL,
    subject               TEXT NOT NULL DEFAULT '',
    requesterName         TEXT,
    accountName           TEXT,
    technicianName        TEXT,
    technicianEmail       TEXT,
    groupName             TEXT,
    externalStatus        TEXT,
    priority              TEXT,
    externalCreatedAt     TEXT,
    externalUpdatedAt     TEXT,
    firstTechnicianName   TEXT,
    firstTechnicianEmail  TEXT,
    softwareVersion       TEXT,
    fixedInVersion        TEXT,
    hasAttachments        INTEGER NOT NULL DEFAULT 0,
    conversationCount     INTEGER NOT NULL DEFAULT 0,
    lastConversationAt    TEXT,
    lastInboundAt         TEXT,
    lastInboundFrom       TEXT,
    type                  TEXT NOT NULL DEFAULT 'bug',
    lane                  TEXT NOT NULL DEFAULT 'new',
    laneChangedAt         TEXT NOT NULL,
    isAcute               INTEGER NOT NULL DEFAULT 0,
    isPrivateHotfix       INTEGER NOT NULL DEFAULT 0,
    privateHotfixReadyAt  TEXT,
    isViewerTopic         INTEGER NOT NULL DEFAULT 0,
    needsCustomerDocument INTEGER NOT NULL DEFAULT 0,
    nextStep              TEXT NOT NULL DEFAULT '',
    supportMemberIds      TEXT NOT NULL DEFAULT '[]',
    skillIds              TEXT NOT NULL DEFAULT '[]',
    commitmentVersion     TEXT,
    commitmentReleaseId   TEXT,
    commitmentDate        TEXT,
    commitmentCommunicatedAt TEXT,
    commitmentCommunicatedBy TEXT,
    commitmentDateMoved   INTEGER NOT NULL DEFAULT 0,
    returnTarget          TEXT NOT NULL DEFAULT 'first_level',
    checklist             TEXT NOT NULL DEFAULT '{}',
    source                TEXT NOT NULL,
    inTeamQueue           INTEGER NOT NULL DEFAULT 1,
    returnedByBoardAt     TEXT,
    effortHours           REAL,
    closedAt              TEXT,
    createdAt             TEXT NOT NULL,
    updatedAt             TEXT NOT NULL,
    UNIQUE (teamId, system, externalId)
  );
  CREATE INDEX IF NOT EXISTS idx_support_cases_team_lane ON support_cases (teamId, lane);
  CREATE INDEX IF NOT EXISTS idx_support_cases_team_display ON support_cases (teamId, displayId);

  CREATE TABLE IF NOT EXISTS support_case_events (
    id         TEXT PRIMARY KEY,
    teamId     TEXT NOT NULL,
    caseId     TEXT,
    kind       TEXT NOT NULL,
    actorType  TEXT NOT NULL,
    actorName  TEXT,
    userId     TEXT,
    data       TEXT NOT NULL DEFAULT '{}',
    createdAt  TEXT NOT NULL,
    FOREIGN KEY (caseId) REFERENCES support_cases(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_support_events_case ON support_case_events (caseId, createdAt);
  CREATE INDEX IF NOT EXISTS idx_support_events_team ON support_case_events (teamId, createdAt);

  CREATE TABLE IF NOT EXISTS support_case_reads (
    userId     TEXT NOT NULL,
    caseId     TEXT NOT NULL,
    lastReadAt TEXT NOT NULL,
    PRIMARY KEY (userId, caseId),
    FOREIGN KEY (caseId) REFERENCES support_cases(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS support_case_notes (
    id         TEXT PRIMARY KEY,
    teamId     TEXT NOT NULL,
    caseId     TEXT NOT NULL,
    content    TEXT NOT NULL,
    authorName TEXT NOT NULL DEFAULT '',
    userId     TEXT,
    createdAt  TEXT NOT NULL,
    updatedAt  TEXT NOT NULL,
    FOREIGN KEY (caseId) REFERENCES support_cases(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS support_case_links (
    id            TEXT PRIMARY KEY,
    caseId        TEXT NOT NULL,
    kind          TEXT NOT NULL,
    ref           TEXT NOT NULL,
    title         TEXT,
    state         TEXT,
    workItemType  TEXT,
    assignedTo    TEXT,
    iterationPath TEXT,
    url           TEXT,
    autoDetected  INTEGER NOT NULL DEFAULT 0,
    lastCheckedAt TEXT,
    createdAt     TEXT NOT NULL,
    UNIQUE (caseId, kind, ref),
    FOREIGN KEY (caseId) REFERENCES support_cases(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS support_outbox (
    id          TEXT PRIMARY KEY,
    teamId      TEXT NOT NULL,
    caseId      TEXT,
    kind        TEXT NOT NULL,
    status      TEXT NOT NULL,
    commandId   TEXT,
    stepKey     TEXT,
    payload     TEXT NOT NULL DEFAULT '{}',
    result      TEXT,
    error       TEXT,
    userId      TEXT,
    userName    TEXT,
    createdAt   TEXT NOT NULL,
    executedAt  TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_support_outbox_case ON support_outbox (caseId, createdAt);

  CREATE TABLE IF NOT EXISTS support_releases (
    id          TEXT PRIMARY KEY,
    teamId      TEXT NOT NULL,
    version     TEXT NOT NULL,
    kind        TEXT NOT NULL DEFAULT 'regular',
    plannedDate TEXT,
    status      TEXT NOT NULL DEFAULT 'planned',
    releasedAt  TEXT,
    notes       TEXT NOT NULL DEFAULT '',
    createdAt   TEXT NOT NULL,
    updatedAt   TEXT NOT NULL,
    UNIQUE (teamId, version)
  );

  CREATE TABLE IF NOT EXISTS support_meetings (
    id           TEXT PRIMARY KEY,
    teamId       TEXT NOT NULL,
    heldAt       TEXT NOT NULL,
    windowStart  TEXT NOT NULL,
    windowEnd    TEXT NOT NULL,
    notes        TEXT NOT NULL DEFAULT '',
    attendeeIds  TEXT NOT NULL DEFAULT '[]',
    closedBy     TEXT,
    createdAt    TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS support_meeting_items (
    id          TEXT PRIMARY KEY,
    teamId      TEXT NOT NULL,
    meetingId   TEXT,
    caseId      TEXT,
    externalId  TEXT,
    discussed   INTEGER NOT NULL DEFAULT 0,
    note        TEXT NOT NULL DEFAULT '',
    updatedAt   TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS support_duty_state (
    teamId               TEXT PRIMARY KEY,
    deputyActive         INTEGER NOT NULL DEFAULT 0,
    deputyActiveUntil    TEXT,
    handoverAckAt        TEXT,
    handoverAckBy        TEXT,
    handoverAssignmentId TEXT
  );

  CREATE TABLE IF NOT EXISTS support_sync_state (
    teamId         TEXT NOT NULL,
    source         TEXT NOT NULL,
    lastRunAt      TEXT,
    lastSuccessAt  TEXT,
    cursor         TEXT,
    runCount       INTEGER NOT NULL DEFAULT 0,
    error          TEXT,
    errorSince     TEXT,
    leaseUntil     TEXT,
    leaseOwner     TEXT,
    PRIMARY KEY (teamId, source)
  );

  CREATE TABLE IF NOT EXISTS support_signals (
    teamId     TEXT NOT NULL,
    source     TEXT NOT NULL,
    signalKey  TEXT NOT NULL,
    caseId     TEXT,
    createdAt  TEXT NOT NULL,
    PRIMARY KEY (teamId, source, signalKey)
  );

  CREATE TABLE IF NOT EXISTS support_notifications (
    id             TEXT PRIMARY KEY,
    teamId         TEXT NOT NULL,
    recipientEmail TEXT NOT NULL,
    recipientName  TEXT,
    priority       TEXT NOT NULL DEFAULT 'normal',
    eventIds       TEXT NOT NULL DEFAULT '[]',
    status         TEXT NOT NULL DEFAULT 'queued',
    dueAt          TEXT NOT NULL,
    sentAt         TEXT,
    error          TEXT,
    createdAt      TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_support_notif_due ON support_notifications (status, dueAt);
  `)

  // ─── Migration of an existing table: deputy per duty assignment (NULL = predecessor rule) ───
  const cols = db.prepare('PRAGMA table_info(assignments)').all([]) as Array<{ name: string }>
  if (!cols.some((c) => c.name === 'deputyMemberId')) db.exec('ALTER TABLE assignments ADD COLUMN deputyMemberId TEXT')
}
