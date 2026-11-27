// ─── Team Members ─────────────────────────────────────────────────────────────

export type MemberRole =
  | 'Developer'
  | 'Senior Developer'
  | 'Tech Lead'
  | 'QA Engineer'
  | 'DevOps Engineer'
  | 'Product Owner'
  | 'Scrum Master'
  | 'UX Designer'

export interface TeamMember {
  id: string
  name: string
  email: string
  roles: MemberRole[]
  avatarColor: string
  joinedAt: string
  isActive: boolean
  teamId?: string
}

// ─── Competency Matrix ────────────────────────────────────────────────────────

export type SkillLevel = 0 | 1 | 2 | 3 | 4 | 5

export const SKILL_LEVEL_LABELS: Record<SkillLevel, string> = {
  0: 'Kein Wissen',
  1: 'Einsteiger',
  2: 'Grundkenntnisse',
  3: 'Fortgeschritten',
  4: 'Experte',
  5: 'Meister',
}

export interface SkillAreaCategory {
  id: string
  name: string
  areaId: string
  sortOrder: number
}

export interface SkillArea {
  id: string
  name: string
  sortOrder: number
  categories: SkillAreaCategory[]
}

export interface Skill {
  id: string
  name: string
  categoryId: string | null
  description?: string
}

export interface MemberSkill {
  memberId: string
  skillId: string
  level: SkillLevel
  updatedAt: string
  notes?: string
}

// ─── Sprints ──────────────────────────────────────────────────────────────────

export type SprintStatus = 'Geplant' | 'Aktiv' | 'Abgeschlossen' | 'Abgebrochen'
export type SprintGoalMet = 'Ja' | 'Teilweise' | 'Nein'

export interface CapacityActivity {
  id: string
  name: string
  color: string
  countsToSprint: boolean
  sortOrder: number
}

export interface SprintMemberCapacity {
  memberId: string
  plannedPoints: number
  hoursPerDay: number
  daysOff: number
  activities: Record<string, number>  // capacityActivityId → hours per day
  notes: string
}

export type SprintMemberCapacityUpdate = Partial<Pick<SprintMemberCapacity, 'hoursPerDay' | 'daysOff' | 'notes'>> & {
  activities?: Record<string, number | null>  // merged per key; 0/null removes the entry
}

export interface Sprint {
  id: string
  name: string
  goal: string
  startDate: string
  endDate: string
  status: SprintStatus
  velocity?: number
  plannedPoints: number
  plannedItems?: number
  completedItems?: number
  goalMet?: SprintGoalMet
  teamSatisfaction?: number
  impediments: string
  capacityHours?: number
  remainingHours?: number
  averageBurndown?: number
  teamDaysOff: number
  capacity: SprintMemberCapacity[]
  notes: string
  createdAt: string
}

// ─── Responsibility Rotation ──────────────────────────────────────────────────

export type ResponsibilityType = string

export interface ResponsibilityTypeConfig {
  id: string
  name: string
  color: string
  sortOrder: number
  documentation: string
  excludedMemberIds: string[]  // members that don't take part in this rotation
}

export interface ResponsibilityTypeAttachment {
  id: string
  responsibilityTypeId: string
  filename: string
  originalName: string
  mimeType: string
  size: number
  uploadedAt: string
}

export interface ResponsibilityAssignment {
  id: string
  type: ResponsibilityType
  memberId: string
  sprintId?: string
  startDate: string
  endDate: string
  notes: string
  isAutoSuggested: boolean
  isSynthetic: boolean
  isArchived: boolean
  /** Support duty only: explicit deputy (null/undefined = automatic predecessor rule) */
  deputyMemberId?: string | null
}

// ─── Retrospectives ───────────────────────────────────────────────────────────

export type RetroItemType = 'GutGelaufen' | 'Verbesserung' | 'Aktionspunkt'
export type RetroItemStatus = 'Offen' | 'InBearbeitung' | 'Erledigt' | 'Extern'

export interface RetroItem {
  id: string
  type: RetroItemType
  text: string
  votes: number
  assigneeId?: string
  status: RetroItemStatus
  dueDate?: string
  ticketUrl?: string | null
}

export interface Retrospective {
  id: string
  sprintId?: string
  title: string
  date: string
  facilitatorId?: string
  items: RetroItem[]
  isFinalized: boolean
  createdAt: string
}

// ─── Known Error DB ───────────────────────────────────────────────────────────

export type KnownErrorSeverity = 'low' | 'medium' | 'high' | 'critical'
export type KnownErrorStatus   = 'open' | 'workaround' | 'resolved'

export interface Software {
  id: string
  name: string
  vendor?: string
  version?: string
  description?: string
}

export interface KnownErrorAttachment {
  id: string
  knownErrorId: string
  filename: string
  originalName: string
  mimeType: string
  size: number
  uploadedAt: string
}

export interface KnownError {
  id: string
  title: string
  ticketNumber?: string
  description: string
  solution: string
  workaround?: string
  severity: KnownErrorSeverity
  status: KnownErrorStatus
  softwareIds: string[]
  tags: string[]
  createdAt: string
  updatedAt: string
}

export interface KnownErrorComment {
  id: string
  knownErrorId: string
  content: string
  authorName: string
  createdAt: string
}

// ─── Meetings (Recurring Appointments) ───────────────────────────────────────

export type MeetingRecurrence = 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'custom'
export type MeetingTopicStatus = 'todo' | 'in_progress' | 'deferred' | 'fixed' | 'done'

export interface Meeting {
  id: string
  title: string
  description: string
  recurrence: MeetingRecurrence
  dayOfWeek?: number
  meetingTime?: string
  location?: string
  teamId?: string
  isGlobal: boolean
  createdAt: string
  updatedAt: string
}

export interface MeetingTopic {
  id: string
  meetingId: string
  title: string
  description: string
  status: MeetingTopicStatus
  sortOrder: number
  assigneeIds: string[]
  createdAt: string
  updatedAt: string
  closedAt?: string
  ticketIds: string[]
}

export interface TopicComment {
  id: string
  topicId: string
  content: string
  authorName: string
  createdAt: string
}

export interface TopicAttachment {
  id: string
  topicId: string
  filename: string
  originalName: string
  mimeType: string
  size: number
  uploadedAt: string
}

// ─── Tickets (Global Kanban) ─────────────────────────────────────────────────

export type TicketStatus   = 'todo' | 'in_progress' | 'done'
export type TicketPriority = 'low' | 'medium' | 'high'

export interface TicketCategory {
  id: string
  name: string
  color: string
  sortOrder: number
}

export interface Ticket {
  id: string
  title: string
  description: string
  status: TicketStatus
  priority: TicketPriority
  assigneeIds: string[]
  teamId?: string
  isGlobal: boolean
  categoryId: string | null
  isArchived: boolean
  topicIds: string[]
  createdAt: string
  updatedAt: string
}

// ─── Roadmap ──────────────────────────────────────────────────────────────────

export type RoadmapStatus   = 'idea' | 'planned' | 'in-progress' | 'done' | 'cancelled'
export type RoadmapPriority = 'low' | 'medium' | 'high' | 'critical'
export type RoadmapQuarter  = 1 | 2 | 3 | 4

export interface RoadmapFeature {
  id: string
  title: string
  description: string
  status: RoadmapStatus
  priority: RoadmapPriority
  targetVersion?: string
  targetYear?: number
  targetQuarter?: RoadmapQuarter
  startYear?: number
  startQuarter?: RoadmapQuarter
  category?: string
  tags: string[]
  goals: string
  acceptanceCriteria: string
  uiNotes: string
  backendNotes: string
  technicalNotes: string
  risks: string
  createdAt: string
  updatedAt: string
}

export type RoadmapTicketType = 'epic' | 'user-story' | 'task' | 'bug'
export type RoadmapTicketArea = 'frontend' | 'backend' | 'devops' | 'design' | 'database' | 'other'

export interface RoadmapTicket {
  id: string
  featureId: string
  title: string
  description: string
  acceptanceCriteria: string
  type: RoadmapTicketType
  area: RoadmapTicketArea
  storyPoints?: number
  priority: RoadmapPriority
  assignedTeam?: string
  tags: string[]
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
export type EndpointComplexity = 'xs' | 's' | 'm' | 'l' | 'xl'

export interface RoadmapEndpoint {
  id: string
  featureId: string
  method: HttpMethod
  path: string
  title: string
  description: string
  requestBody: string
  responseBody: string
  authRequired: boolean
  complexity: EndpointComplexity
  notes: string
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface RoadmapScreen {
  id: string
  featureId: string
  title: string
  route: string
  description: string
  components: string[]
  endpointIds: string[]
  wireframeNotes: string
  sortOrder: number
  createdAt: string
  updatedAt: string
}

// ─── Teams ────────────────────────────────────────────────────────────────────

export interface Team {
  id: string
  name: string
  description?: string
  createdAt: string
}

// ─── Dashboard Tiles ──────────────────────────────────────────────────────────

export interface DashboardTile {
  id: string
  title: string
  url: string
  description: string
  color: string
  isGlobal: boolean
  userId: string
  sortOrder: number
  createdAt: string
}

// ─── Auth / Users ─────────────────────────────────────────────────────────────

export type PagePermission = 'none' | 'read' | 'write-own' | 'write'

export interface AppUser {
  id: string
  username: string
  displayName: string
  role: 'admin' | 'user'
  forbiddenPages: string[]
  pagePermissions: Record<string, PagePermission>
  memberId?: string
}

export interface AdminUser extends AppUser {
  isActive: boolean
  createdAt: string
  groupIds: string[]
}

export interface PermissionGroup {
  id: string
  name: string
  description: string
  permissions: Record<string, PagePermission>
  isDefault: boolean
  memberCount: number
  createdAt: string
}

// ─── Pulse Check ─────────────────────────────────────────────────────────────

export interface PulseCheck {
  id: string
  title: string
  questions: string[]
  sprintId?: string
  createdAt: string
  closedAt?: string
  responseCount: number
  averageRatings: number[]
}

// ─── Support cockpit ──────────────────────────────────────────────────────────
export * from './support'
