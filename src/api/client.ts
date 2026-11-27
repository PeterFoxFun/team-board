import type {
  TeamMember, MemberRole,
  Skill, MemberSkill, SkillLevel, SkillArea, SkillAreaCategory,
  Sprint, SprintStatus, SprintGoalMet, SprintMemberCapacityUpdate, CapacityActivity,
  ResponsibilityAssignment, ResponsibilityTypeConfig, ResponsibilityTypeAttachment,
  Retrospective, RetroItemType, RetroItem,
  PulseCheck,
  AppUser, AdminUser, PermissionGroup, PagePermission,
  Software, KnownError, KnownErrorSeverity, KnownErrorStatus, KnownErrorAttachment, KnownErrorComment,
  Team,
  Meeting, MeetingRecurrence, MeetingTopic, MeetingTopicStatus, TopicComment, TopicAttachment,
  Ticket, TicketStatus, TicketPriority, TicketCategory,
  DashboardTile,
  RoadmapFeature, RoadmapTicket, RoadmapStatus, RoadmapPriority, RoadmapTicketType, RoadmapTicketArea,
  RoadmapEndpoint, RoadmapScreen, HttpMethod, EndpointComplexity,
  SupportSettingsResponse, SupportTeamSettings, SupportSecretKind, SupportConnectionTestResult, DeepPartial,
  SupportSummaryResponse, SupportOverview, SupportCaseListItem, SupportCaseDetail, SupportCasePatch, SupportEvent,
  SupportConversation, SupportNote, SupportCaseLink, SupportLookupResult, SupportCaseType, SupportSyncResult,
  SupportMailOptions, SupportMailRequest, SupportMeetingStatus, SupportHandover, SupportMailPreview, SupportMailSendResult, SupportCommandAvailability, SupportCommandId,
  SupportCommandMode, SupportCommandOverrides, SupportCommandPreview, SupportCommandResult, SupportFindSupportResponse, SupportTemplatesResponse,
  SupportDiagnosis,
} from '@/types'
import { getStoredToken, getStoredTeamId } from '@/store/auth'

export type { Team }

// VITE_API_URL: explicit backend URL, e.g. for GitHub Pages where the frontend
// is static but the backend runs elsewhere (https://my-server.com).
// If not set, the API is assumed to be served by the same host under /api
// (IIS via iisnode, or local Vite proxy → localhost:3001).
const BASE = import.meta.env.VITE_API_URL
  ? import.meta.env.VITE_API_URL.replace(/\/$/, '') + '/api'
  : import.meta.env.BASE_URL.replace(/\/$/, '') + '/api'

/**
 * Error thrown for non-2xx responses. Still an `Error` with the server's message (existing callers
 * are unaffected), plus status and body for callers that need them (e.g. 409 / 422 handling).
 */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly data: unknown) {
    super(message)
    this.name = 'ApiError'
  }
  /** Stable error code sent by newer endpoints ({ error, code }) */
  get code(): string | undefined {
    const c = (this.data as { code?: unknown } | null)?.code
    return typeof c === 'string' ? c : undefined
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token  = getStoredToken()
  const teamId = getStoredTeamId()
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token)  headers['Authorization'] = `Bearer ${token}`
  if (teamId) headers['X-Team-ID']     = teamId

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (res.status === 204) return undefined as T
  const data = await res.json()
  if (!res.ok) throw new ApiError(data?.error ?? `HTTP ${res.status}`, res.status, data)
  return data as T
}

const get    = <T>(path: string) => request<T>('GET', path)
const post   = <T>(path: string, body: unknown) => request<T>('POST', path, body)
const patch  = <T>(path: string, body: unknown) => request<T>('PATCH', path, body)
const put    = <T>(path: string, body: unknown) => request<T>('PUT', path, body)
const del    = (path: string) => request<void>('DELETE', path)

// ─── Teams ────────────────────────────────────────────────────────────────────
export const teamsApi = {
  list:   () => get<Team[]>('/teams'),
  create: (data: { name: string; description?: string }) => post<Team>('/teams', data),
  update: (id: string, data: { name?: string; description?: string }) => patch<Team>(`/teams/${id}`, data),
  delete: (id: string) => del(`/teams/${id}`),
}

// ─── Public Dashboard (no auth required) ──────────────────────────────────────
export interface PublicDashboardResponsibility {
  typeId:   string
  typeName: string
  color:    string
  current:  { memberName: string; avatarColor: string; endDate: string } | null
  /** Support duty only: name of the deputy (no case data on the public dashboard) */
  deputy?:  { memberName: string }
}
export interface PublicDashboardTeam {
  teamId:           string
  teamName:         string
  responsibilities: PublicDashboardResponsibility[]
}
export const publicApi = {
  dashboard: () => get<PublicDashboardTeam[]>('/public/dashboard'),
}

// ─── Members ──────────────────────────────────────────────────────────────────
export const membersApi = {
  list:    () => get<TeamMember[]>('/members'),
  listAll: () => get<TeamMember[]>('/members/all'),
  create: (data: { name: string; email: string; roles: MemberRole[]; isActive?: boolean }) =>
    post<TeamMember>('/members', data),
  update: (id: string, data: Partial<TeamMember>) =>
    patch<TeamMember>(`/members/${id}`, data),
  delete: (id: string) => del(`/members/${id}`),
}

// ─── Skills ───────────────────────────────────────────────────────────────────
export const skillsApi = {
  list:     () => get<{ skills: Skill[]; memberSkills: MemberSkill[] }>('/skills'),
  create:   (data: Omit<Skill, 'id'>) => post<Skill>('/skills', data),
  update:   (id: string, data: Partial<Skill>) => patch<Skill>(`/skills/${id}`, data),
  delete:   (id: string) => del(`/skills/${id}`),
  setLevel: (memberId: string, skillId: string, level: SkillLevel, notes?: string) =>
    put<MemberSkill>('/skills/member-skill', { memberId, skillId, level, notes }),
}

// ─── Skill Areas ──────────────────────────────────────────────────────────────
export const skillAreasApi = {
  list:           () => get<SkillArea[]>('/skill-areas'),
  create:         (name: string) => post<SkillArea>('/skill-areas', { name }),
  update:         (id: string, name: string) => patch<SkillArea>(`/skill-areas/${id}`, { name }),
  delete:         (id: string) => del(`/skill-areas/${id}`),
  addCategory:    (areaId: string, name: string) => post<SkillAreaCategory>(`/skill-areas/${areaId}/categories`, { name }),
  updateCategory: (areaId: string, catId: string, name: string) => patch<SkillAreaCategory>(`/skill-areas/${areaId}/categories/${catId}`, { name }),
  deleteCategory: (areaId: string, catId: string) => del(`/skill-areas/${areaId}/categories/${catId}`),
}

// ─── Sprints ──────────────────────────────────────────────────────────────────
type SprintCreateData = { name: string; goal: string; startDate: string; endDate: string; notes?: string }
type SprintUpdateData = {
  name?: string
  goal?: string
  startDate?: string
  endDate?: string
  status?: SprintStatus
  velocity?: number | null
  plannedPoints?: number
  plannedItems?: number | null
  completedItems?: number | null
  goalMet?: SprintGoalMet | null
  teamSatisfaction?: number | null
  impediments?: string
  capacityHours?: number | null
  remainingHours?: number | null
  averageBurndown?: number | null
  teamDaysOff?: number
  notes?: string
}

export const sprintsApi = {
  list:           () => get<Sprint[]>('/sprints'),
  get:            (id: string) => get<Sprint>(`/sprints/${id}`),
  create:         (data: SprintCreateData) => post<Sprint>('/sprints', data),
  update:         (id: string, data: SprintUpdateData) => patch<Sprint>(`/sprints/${id}`, data),
  delete:         (id: string) => del(`/sprints/${id}`),
  setStatus:      (id: string, status: SprintStatus) => patch<Sprint>(`/sprints/${id}`, { status }),
  addCapacityMembers: (sprintId: string, memberIds: string[]) =>
    post<Sprint>(`/sprints/${sprintId}/capacity`, { memberIds }),
  copyCapacity:   (sprintId: string, sourceSprintId: string) =>
    post<Sprint>(`/sprints/${sprintId}/capacity/copy`, { sourceSprintId }),
  setCapacity:    (sprintId: string, memberId: string, data: SprintMemberCapacityUpdate) =>
    put<Sprint>(`/sprints/${sprintId}/capacity/${memberId}`, data),
  removeCapacity: (sprintId: string, memberId: string) =>
    request<Sprint>('DELETE', `/sprints/${sprintId}/capacity/${memberId}`),
}

// ─── Capacity Activities ──────────────────────────────────────────────────────
type CapacityActivityData = Pick<CapacityActivity, 'name' | 'color' | 'countsToSprint'>
export const capacityActivitiesApi = {
  list:   () => get<CapacityActivity[]>('/capacity-activities'),
  create: (data: CapacityActivityData) => post<CapacityActivity>('/capacity-activities', data),
  update: (id: string, data: Partial<CapacityActivityData & Pick<CapacityActivity, 'sortOrder'>>) =>
    patch<CapacityActivity>(`/capacity-activities/${id}`, data),
  delete: (id: string) => del(`/capacity-activities/${id}`),
}

// ─── Assignments ──────────────────────────────────────────────────────────────
export const assignmentsApi = {
  list:           () => get<ResponsibilityAssignment[]>('/assignments'),
  archivePreview: (before?: string) =>
    get<{ count: number; items: ResponsibilityAssignment[] }>(
      `/assignments/archive-preview${before ? `?before=${before}` : ''}`,
    ),
  archiveOld:     (before?: string) =>
    post<{ archived: number }>('/assignments/archive-old', { before }),
  create:         (data: Omit<ResponsibilityAssignment, 'id'>) =>
    post<ResponsibilityAssignment>('/assignments', data),
  update:         (id: string, data: Partial<ResponsibilityAssignment>) =>
    patch<ResponsibilityAssignment>(`/assignments/${id}`, data),
  delete:         (id: string) => del(`/assignments/${id}`),
}

// ─── Responsibility Types ─────────────────────────────────────────────────────
export const responsibilityTypesApi = {
  list:   () => get<ResponsibilityTypeConfig[]>('/responsibility-types'),
  create: (data: { name: string; color: string }) => post<ResponsibilityTypeConfig>('/responsibility-types', data),
  update: (id: string, data: Partial<Pick<ResponsibilityTypeConfig, 'name' | 'color' | 'sortOrder' | 'documentation' | 'excludedMemberIds'>>) =>
    patch<ResponsibilityTypeConfig>(`/responsibility-types/${id}`, data),
  delete: (id: string) => del(`/responsibility-types/${id}`),
}

// ─── Responsibility Type Attachments ──────────────────────────────────────────
async function uploadResponsibilityTypeFile(typeId: string, file: File): Promise<ResponsibilityTypeAttachment> {
  const token  = getStoredToken()
  const teamId = getStoredTeamId()
  const headers: Record<string, string> = {}
  if (token)  headers['Authorization'] = `Bearer ${token}`
  if (teamId) headers['X-Team-ID']     = teamId
  const formData = new FormData()
  formData.append('file', file)
  const res = await fetch(`${BASE}/uploads/responsibility-types/${typeId}/attachments`, {
    method: 'POST', headers, body: formData,
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`)
  return data as ResponsibilityTypeAttachment
}

export const responsibilityTypeAttachmentsApi = {
  list:    (typeId: string) => get<ResponsibilityTypeAttachment[]>(`/uploads/responsibility-types/${typeId}/attachments`),
  upload:  uploadResponsibilityTypeFile,
  delete:  (typeId: string, attachId: string) => del(`/uploads/responsibility-types/${typeId}/attachments/${attachId}`),
  fileUrl: (filename: string) => `${BASE}/uploads/${filename}`,
}

// ─── Retrospectives ───────────────────────────────────────────────────────────
type RetroUpdateData = Partial<Pick<Retrospective, 'title' | 'date' | 'sprintId' | 'facilitatorId' | 'isFinalized'>>

export const retrosApi = {
  list:       () => get<Retrospective[]>('/retrospectives'),
  get:        (id: string) => get<Retrospective>(`/retrospectives/${id}`),
  create:     (data: Omit<Retrospective, 'id' | 'createdAt' | 'items'>) =>
    post<Retrospective>('/retrospectives', data),
  update:     (id: string, data: RetroUpdateData) =>
    patch<Retrospective>(`/retrospectives/${id}`, data),
  delete:     (id: string) => del(`/retrospectives/${id}`),
  addItem:    (retroId: string, type: RetroItemType, text: string) =>
    post<RetroItem>(`/retrospectives/${retroId}/items`, { type, text }),
  updateItem: (retroId: string, itemId: string, data: Partial<RetroItem>) =>
    patch<RetroItem>(`/retrospectives/${retroId}/items/${itemId}`, data),
  deleteItem: (retroId: string, itemId: string) =>
    del(`/retrospectives/${retroId}/items/${itemId}`),
  vote:       (retroId: string, itemId: string, delta: 1 | -1) =>
    post<RetroItem>(`/retrospectives/${retroId}/items/${itemId}/vote`, { delta }),
}

// ─── Auth ─────────────────────────────────────────────────────────────────────
export const authApi = {
  login:          (username: string, password: string) =>
    request<{ token: string; user: AppUser }>('POST', '/auth/login', { username, password }),
  me:             () => request<{ token: string; user: AppUser }>('GET', '/auth/me'),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: boolean }>('POST', '/auth/change-password', { currentPassword, newPassword }),
}

// ─── Admin – User Management ──────────────────────────────────────────────────
export const adminApi = {
  listUsers:  () => request<AdminUser[]>('GET', '/admin/users'),
  createUser: (data: { username: string; password: string; displayName: string; role: 'admin' | 'user'; groupIds?: string[]; memberId?: string | null }) =>
    request<AdminUser>('POST', '/admin/users', data),
  updateUser: (id: string, data: { displayName?: string; role?: 'admin' | 'user'; groupIds?: string[]; isActive?: boolean; password?: string; memberId?: string | null }) =>
    request<AdminUser>('PATCH', `/admin/users/${id}`, data),
  deleteUser: (id: string) => request<void>('DELETE', `/admin/users/${id}`),
}

// ─── Admin – Permission Groups ────────────────────────────────────────────────
export const groupsApi = {
  list:   () => request<PermissionGroup[]>('GET', '/admin/groups'),
  create: (data: { name: string; description?: string; permissions: Record<string, PagePermission>; isDefault?: boolean }) =>
    request<PermissionGroup>('POST', '/admin/groups', data),
  update: (id: string, data: { name?: string; description?: string; permissions?: Record<string, PagePermission>; isDefault?: boolean }) =>
    request<PermissionGroup>('PATCH', `/admin/groups/${id}`, data),
  delete: (id: string) => request<void>('DELETE', `/admin/groups/${id}`),
}

// ─── Software ─────────────────────────────────────────────────────────────────
export const softwareApi = {
  list:   () => get<Software[]>('/software'),
  create: (data: Omit<Software, 'id'>) => post<Software>('/software', data),
  update: (id: string, data: Partial<Omit<Software, 'id'>>) => patch<Software>(`/software/${id}`, data),
  delete: (id: string) => del(`/software/${id}`),
}

// ─── Known Errors ─────────────────────────────────────────────────────────────
type KnownErrorCreateData = {
  title: string
  ticketNumber?: string
  description: string
  solution: string
  workaround?: string
  severity: KnownErrorSeverity
  status: KnownErrorStatus
  softwareIds: string[]
  tags: string[]
}
type KnownErrorUpdateData = Partial<KnownErrorCreateData>

export const knownErrorsApi = {
  list:   () => get<KnownError[]>('/known-errors'),
  get:    (id: string) => get<KnownError>(`/known-errors/${id}`),
  create: (data: KnownErrorCreateData) => post<KnownError>('/known-errors', data),
  update: (id: string, data: KnownErrorUpdateData) => patch<KnownError>(`/known-errors/${id}`, data),
  delete: (id: string) => del(`/known-errors/${id}`),
}

export const knownErrorCommentsApi = {
  list:   (knownErrorId: string) =>
    get<KnownErrorComment[]>(`/known-errors/${knownErrorId}/comments`),
  create: (knownErrorId: string, content: string, authorName?: string) =>
    post<KnownErrorComment>(`/known-errors/${knownErrorId}/comments`, { content, authorName }),
  delete: (knownErrorId: string, commentId: string) =>
    del(`/known-errors/${knownErrorId}/comments/${commentId}`),
}

// ─── Uploads / Attachments ────────────────────────────────────────────────────
async function uploadFile(knownErrorId: string, file: File): Promise<KnownErrorAttachment> {
  const token  = getStoredToken()
  const teamId = getStoredTeamId()
  const headers: Record<string, string> = {}
  if (token)  headers['Authorization'] = `Bearer ${token}`
  if (teamId) headers['X-Team-ID']     = teamId

  const formData = new FormData()
  formData.append('file', file)

  const res = await fetch(`${BASE}/uploads/known-errors/${knownErrorId}/attachments`, {
    method: 'POST',
    headers,
    body: formData,
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`)
  return data as KnownErrorAttachment
}

export const attachmentsApi = {
  list:   (knownErrorId: string) =>
    get<KnownErrorAttachment[]>(`/uploads/known-errors/${knownErrorId}/attachments`),
  upload: uploadFile,
  delete: (knownErrorId: string, attachId: string) =>
    del(`/uploads/known-errors/${knownErrorId}/attachments/${attachId}`),
  /** Returns the public URL for a stored file (used as <img src> and download link) */
  fileUrl: (filename: string) =>
    `${BASE}/uploads/${filename}`,
}

// ─── Meetings ─────────────────────────────────────────────────────────────────
type MeetingCreateData = {
  title: string
  description?: string
  recurrence: MeetingRecurrence
  dayOfWeek?: number
  meetingTime?: string
  location?: string
  isGlobal?: boolean
}
type MeetingUpdateData = Partial<MeetingCreateData>

type TopicCreateData = { title: string; description?: string; assigneeIds?: string[] }
type TopicUpdateData = Partial<TopicCreateData> & { status?: MeetingTopicStatus; sortOrder?: number }

export const meetingsApi = {
  list:   () => get<Meeting[]>('/meetings'),
  get:    (id: string) => get<Meeting>(`/meetings/${id}`),
  create: (data: MeetingCreateData) => post<Meeting>('/meetings', data),
  update: (id: string, data: MeetingUpdateData) => patch<Meeting>(`/meetings/${id}`, data),
  delete: (id: string) => del(`/meetings/${id}`),

  listTopics:   (meetingId: string, archived?: boolean) =>
    get<MeetingTopic[]>(`/meetings/${meetingId}/topics${archived ? '?archived=true' : ''}`),
  getTopic:     (meetingId: string, topicId: string) =>
    get<MeetingTopic>(`/meetings/${meetingId}/topics/${topicId}`),
  createTopic:  (meetingId: string, data: TopicCreateData) =>
    post<MeetingTopic>(`/meetings/${meetingId}/topics`, data),
  updateTopic:  (meetingId: string, topicId: string, data: TopicUpdateData) =>
    patch<MeetingTopic>(`/meetings/${meetingId}/topics/${topicId}`, data),
  deleteTopic:  (meetingId: string, topicId: string) =>
    del(`/meetings/${meetingId}/topics/${topicId}`),
  /** Saves the agenda order (open topics in display order); returns all topics of the meeting. */
  reorderTopics: (meetingId: string, ids: string[]) =>
    put<MeetingTopic[]>(`/meetings/${meetingId}/topics/order`, { ids }),

  getTopicById:  (topicId: string) =>
    get<MeetingTopic>(`/meetings/topic-lookup/${topicId}`),

  listComments:  (meetingId: string, topicId: string) =>
    get<TopicComment[]>(`/meetings/${meetingId}/topics/${topicId}/comments`),
  createComment: (meetingId: string, topicId: string, content: string, authorName?: string) =>
    post<TopicComment>(`/meetings/${meetingId}/topics/${topicId}/comments`, { content, authorName }),
  deleteComment: (meetingId: string, topicId: string, commentId: string) =>
    del(`/meetings/${meetingId}/topics/${topicId}/comments/${commentId}`),
}

// ─── Tickets ──────────────────────────────────────────────────────────────────
type TicketCreateData = {
  title: string
  description?: string
  status?: TicketStatus
  priority?: TicketPriority
  assigneeIds?: string[]
  isGlobal?: boolean
  categoryId?: string | null
  topicId?: string
}
type TicketUpdateData = Partial<Omit<TicketCreateData, 'topicId'> & { isArchived: boolean }>

export const ticketsApi = {
  list:       (archived = false) => get<Ticket[]>(archived ? '/tickets?archived=1' : '/tickets'),
  get:        (id: string) => get<Ticket>(`/tickets/${id}`),
  create:     (data: TicketCreateData) => post<Ticket>('/tickets', data),
  update:     (id: string, data: TicketUpdateData) => patch<Ticket>(`/tickets/${id}`, data),
  delete:     (id: string) => del(`/tickets/${id}`),
  byTopic:    (topicId: string) => get<Ticket[]>(`/tickets/by-topic/${topicId}`),
  link:       (ticketId: string, topicId: string) => post<Ticket>(`/tickets/${ticketId}/link/${topicId}`, {}),
  unlink:     (ticketId: string, topicId: string) => del(`/tickets/${ticketId}/link/${topicId}`),
}

// ─── Ticket Categories ────────────────────────────────────────────────────────
export const ticketCategoriesApi = {
  list:   () => get<TicketCategory[]>('/ticket-categories'),
  create: (data: { name: string; color: string }) => post<TicketCategory>('/ticket-categories', data),
  update: (id: string, data: Partial<{ name: string; color: string; sortOrder: number }>) =>
    patch<TicketCategory>(`/ticket-categories/${id}`, data),
  delete: (id: string) => del(`/ticket-categories/${id}`),
}

// ─── Topic Attachments ────────────────────────────────────────────────────────
async function uploadTopicFile(topicId: string, file: File): Promise<TopicAttachment> {
  const token  = getStoredToken()
  const teamId = getStoredTeamId()
  const headers: Record<string, string> = {}
  if (token)  headers['Authorization'] = `Bearer ${token}`
  if (teamId) headers['X-Team-ID']     = teamId
  const formData = new FormData()
  formData.append('file', file)
  const res = await fetch(`${BASE}/uploads/topics/${topicId}/attachments`, {
    method: 'POST', headers, body: formData,
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`)
  return data as TopicAttachment
}

export const topicAttachmentsApi = {
  list:    (topicId: string) => get<TopicAttachment[]>(`/uploads/topics/${topicId}/attachments`),
  upload:  uploadTopicFile,
  delete:  (topicId: string, attachId: string) => del(`/uploads/topics/${topicId}/attachments/${attachId}`),
  fileUrl: (filename: string) => `${BASE}/uploads/${filename}`,
}

// ─── Roadmap ──────────────────────────────────────────────────────────────────
type RoadmapFeatureCreateData = {
  title: string
  description?: string
  status?: RoadmapStatus
  priority?: RoadmapPriority
  targetVersion?: string
  targetYear?: number
  targetQuarter?: number
  category?: string
  tags?: string[]
  goals?: string
  acceptanceCriteria?: string
  uiNotes?: string
  backendNotes?: string
  technicalNotes?: string
  risks?: string
}
type RoadmapFeatureUpdateData = Partial<RoadmapFeatureCreateData>

type RoadmapTicketCreateData = {
  title: string
  description?: string
  acceptanceCriteria?: string
  type?: RoadmapTicketType
  area?: RoadmapTicketArea
  storyPoints?: number
  priority?: RoadmapPriority
  assignedTeam?: string
  tags?: string[]
  sortOrder?: number
}
type RoadmapTicketUpdateData = Partial<RoadmapTicketCreateData>

type RoadmapEndpointCreateData = {
  method?: HttpMethod
  path?: string
  title?: string
  description?: string
  requestBody?: string
  responseBody?: string
  authRequired?: boolean
  complexity?: EndpointComplexity
  notes?: string
  sortOrder?: number
}
type RoadmapEndpointUpdateData = Partial<RoadmapEndpointCreateData>

type RoadmapScreenCreateData = {
  title?: string
  route?: string
  description?: string
  components?: string[]
  endpointIds?: string[]
  wireframeNotes?: string
  sortOrder?: number
}
type RoadmapScreenUpdateData = Partial<RoadmapScreenCreateData>

export const roadmapApi = {
  listAllTickets: () => get<RoadmapTicket[]>('/roadmap/tickets'),
  listFeatures:   () => get<RoadmapFeature[]>('/roadmap/features'),
  getFeature:     (id: string) => get<RoadmapFeature>(`/roadmap/features/${id}`),
  createFeature:  (data: RoadmapFeatureCreateData) => post<RoadmapFeature>('/roadmap/features', data),
  updateFeature:  (id: string, data: RoadmapFeatureUpdateData) => patch<RoadmapFeature>(`/roadmap/features/${id}`, data),
  deleteFeature:  (id: string) => del(`/roadmap/features/${id}`),

  listTickets:   (featureId: string) => get<RoadmapTicket[]>(`/roadmap/features/${featureId}/tickets`),
  createTicket:  (featureId: string, data: RoadmapTicketCreateData) =>
    post<RoadmapTicket>(`/roadmap/features/${featureId}/tickets`, data),
  updateTicket:  (featureId: string, ticketId: string, data: RoadmapTicketUpdateData) =>
    patch<RoadmapTicket>(`/roadmap/features/${featureId}/tickets/${ticketId}`, data),
  deleteTicket:  (featureId: string, ticketId: string) =>
    del(`/roadmap/features/${featureId}/tickets/${ticketId}`),

  listEndpoints:   (featureId: string) => get<RoadmapEndpoint[]>(`/roadmap/features/${featureId}/endpoints`),
  createEndpoint:  (featureId: string, data: RoadmapEndpointCreateData) =>
    post<RoadmapEndpoint>(`/roadmap/features/${featureId}/endpoints`, data),
  updateEndpoint:  (featureId: string, endpointId: string, data: RoadmapEndpointUpdateData) =>
    patch<RoadmapEndpoint>(`/roadmap/features/${featureId}/endpoints/${endpointId}`, data),
  deleteEndpoint:  (featureId: string, endpointId: string) =>
    del(`/roadmap/features/${featureId}/endpoints/${endpointId}`),

  listScreens:   (featureId: string) => get<RoadmapScreen[]>(`/roadmap/features/${featureId}/screens`),
  createScreen:  (featureId: string, data: RoadmapScreenCreateData) =>
    post<RoadmapScreen>(`/roadmap/features/${featureId}/screens`, data),
  updateScreen:  (featureId: string, screenId: string, data: RoadmapScreenUpdateData) =>
    patch<RoadmapScreen>(`/roadmap/features/${featureId}/screens/${screenId}`, data),
  deleteScreen:  (featureId: string, screenId: string) =>
    del(`/roadmap/features/${featureId}/screens/${screenId}`),
}

// ─── Search ───────────────────────────────────────────────────────────────────
export interface SearchHit {
  type: string
  id: string
  title: string
  subtitle?: string
  url: string
  score: number
  isArchived?: boolean
}

export const searchApi = {
  search: (q: string) => get<SearchHit[]>(`/search?q=${encodeURIComponent(q)}`),
}

// ─── Pulse ────────────────────────────────────────────────────────────────────
export const pulseApi = {
  list:    () => get<PulseCheck[]>('/pulse'),
  get:     (id: string) => get<PulseCheck>(`/pulse/${id}`),
  create:  (data: { title: string; questions: string[]; sprintId?: string }) =>
    post<PulseCheck>('/pulse', data),
  respond: (id: string, ratings: number[]) =>
    post<{ ok: boolean }>(`/pulse/${id}/respond`, { ratings }),
  close:   (id: string) =>
    patch<PulseCheck>(`/pulse/${id}`, { closedAt: new Date().toISOString() }),
  delete:  (id: string) => del(`/pulse/${id}`),
}

// ─── Dashboard Tiles ──────────────────────────────────────────────────────────
export const dashboardTilesApi = {
  list:   () => get<DashboardTile[]>('/dashboard/tiles'),
  create: (data: { title: string; url: string; description?: string; color?: string; isGlobal?: boolean }) =>
    post<DashboardTile>('/dashboard/tiles', data),
  update: (id: string, data: { title?: string; url?: string; description?: string; color?: string; isGlobal?: boolean }) =>
    patch<DashboardTile>(`/dashboard/tiles/${id}`, data),
  delete: (id: string) => del(`/dashboard/tiles/${id}`),
}

// ─── Support cockpit ──────────────────────────────────────────────────────────
export const supportApi = {
  getSettings:   () => get<SupportSettingsResponse>('/support/settings'),
  saveSettings:  (config: DeepPartial<SupportTeamSettings>) => put<SupportSettingsResponse>('/support/settings', { config }),
  applyDemo:     () => post<SupportSettingsResponse>('/support/settings/apply-demo', {}),
  setSecret:     (kind: SupportSecretKind, value: string) => put<void>('/support/settings/secret', { kind, value }),
  /** Tests the stored settings, or an unsaved draft (admins only for connection changes) */
  testConnection: (config?: DeepPartial<SupportTeamSettings>) =>
    post<SupportConnectionTestResult>('/support/settings/test', config ? { config } : {}),

  // Cockpit
  summary:       () => get<SupportSummaryResponse>('/support/summary'),
  overview:      () => get<SupportOverview>('/support/overview'),
  /** Runs a sync and waits for it (throttled to 30 s on the server) */
  sync:          () => post<SupportSyncResult>('/support/sync', {}),
  setDeputyActive: (active: boolean) => post<{ deputyActive: boolean; until: string | null }>('/support/duty/deputy-active', { active }),
  ackHandover:   () => post<{ ackAt: string }>('/support/handover/ack', {}),
  meetingStatus: () => get<SupportMeetingStatus>('/support/meeting/status'),
  handover:      () => get<SupportHandover>('/support/handover'),
  /** Info mail "duty change" (template duty_change, internal channel only) */
  handoverMailOptions: () => get<SupportMailOptions>('/support/handover/mail/options'),
  handoverMailPreview: (req: SupportMailRequest) => post<SupportMailPreview>('/support/handover/mail/preview', req),
  handoverMailSend:    (req: SupportMailRequest) => post<Omit<SupportMailSendResult, 'case'>>('/support/handover/mail/send', req),

  // Cases
  cases:         (doneDays: number | 'all' = 14) => get<SupportCaseListItem[]>(`/support/cases?doneDays=${doneDays}`),
  lookupCase:    (input: string) => post<SupportLookupResult>('/support/cases/lookup', { input }),
  createCase:    (input: string, type?: SupportCaseType) => post<{ case: SupportCaseListItem }>('/support/cases', { input, type }),
  caseDetail:    (id: string) => get<SupportCaseDetail>(`/support/cases/${id}`),
  patchCase:     (id: string, data: SupportCasePatch) => patch<SupportCaseListItem>(`/support/cases/${id}`, data),
  markRead:      (id: string) => post<void>(`/support/cases/${id}/read`, {}),
  markAllRead:   () => post<void>('/support/cases/read-all', {}),
  caseEvents:    (id: string) => get<SupportEvent[]>(`/support/cases/${id}/events`),
  conversations: (id: string, fresh = false) => get<SupportConversation[]>(`/support/cases/${id}/conversations${fresh ? '?fresh=1' : ''}`),
  refreshCase:   (id: string) => post<SupportCaseListItem>(`/support/cases/${id}/refresh`, {}),
  addNote:       (id: string, content: string) => post<SupportNote>(`/support/cases/${id}/notes`, { content }),
  updateNote:    (id: string, noteId: string, content: string) => patch<SupportNote>(`/support/cases/${id}/notes/${noteId}`, { content }),
  deleteNote:    (id: string, noteId: string) => del(`/support/cases/${id}/notes/${noteId}`),
  linkWorkItem:  (id: string, ref: string) => post<{ links: SupportCaseLink[] }>(`/support/cases/${id}/links`, { kind: 'azure_workitem', ref }),
  linkKnownError: (id: string, knownErrorId: string) => post<{ links: SupportCaseLink[] }>(`/support/cases/${id}/links`, { kind: 'known_error', ref: knownErrorId }),
  unlink:        (id: string, linkId: string) => del(`/support/cases/${id}/links/${linkId}`),
  detectAzure:   (id: string) => post<{ linked: number; links: SupportCaseLink[] }>(`/support/cases/${id}/azure/detect`, {}),
  prefillUrl:    (id: string) => get<{ url: string; warnings: string[] }>(`/support/cases/${id}/azure/prefill-url`),
  hotfixReady:   (id: string) => post<SupportCaseListItem>(`/support/cases/${id}/hotfix-ready`, {}),

  // Mails (reply dialog); send answers 422 with { code, preview } while a confirmation is missing
  mailOptions:   (id: string, templateKey?: string) =>
    get<SupportMailOptions>(`/support/cases/${id}/mail/options${templateKey ? `?templateKey=${encodeURIComponent(templateKey)}` : ''}`),
  mailPreview:   (id: string, req: SupportMailRequest) => post<SupportMailPreview>(`/support/cases/${id}/mail/preview`, req),
  mailSend:      (id: string, req: SupportMailRequest) => post<SupportMailSendResult>(`/support/cases/${id}/mail/send`, req),

  // Commands (guided, or automatic via the team account when writing is enabled)
  commands:      (id: string) => get<SupportCommandAvailability[]>(`/support/cases/${id}/commands`),
  commandPreview: (id: string, commandId: SupportCommandId, overrides: SupportCommandOverrides = {}, mode?: SupportCommandMode) =>
    post<SupportCommandPreview>(`/support/cases/${id}/commands/${commandId}/preview`, { overrides, ...(mode ? { mode } : {}) }),
  commandExecute: (id: string, commandId: SupportCommandId, data: {
    mode: SupportCommandMode; expectedExternalUpdatedAt: string | null; confirmedSteps: string[]; overrides: SupportCommandOverrides; confirmPlaceholders?: boolean
  }) =>
    post<SupportCommandResult>(`/support/cases/${id}/commands/${commandId}/execute`, data),
  findSupport:   (id: string, skillIds: string[]) =>
    get<SupportFindSupportResponse>(`/support/cases/${id}/find-support?skillIds=${skillIds.map(encodeURIComponent).join(',')}`),

  // Settings: templates, diagnosis, test mail
  templates:     () => get<SupportTemplatesResponse>('/support/templates'),
  saveTemplate:  (key: string, body: string, subject?: string) => put<SupportTemplatesResponse>(`/support/templates/${key}`, { body, subject }),
  resetTemplate: (key: string) => request<SupportTemplatesResponse>('DELETE', `/support/templates/${key}`),
  diagnose:      (displayId: string) => post<SupportDiagnosis>('/support/settings/diagnose', { displayId }),
  testMail:      () => post<{ ok: boolean; status: 'sent' | 'logged' | 'skipped'; to: string }>('/support/settings/test-mail', {}),

  // Demo only (mock adapter, never in production)
  simulate:      (scenario: string) => post<{ message: string }>('/support/dev/simulate', { scenario }),
  resetDemo:     () => post<unknown>('/support/dev/reset-demo', {}),
}
