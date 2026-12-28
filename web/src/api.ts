// Talks to the backend. In development, Vite passes /api through to port 4000.

export type DatePrecision = 'day' | 'month' | 'year' | 'decade';

export interface PublicMemorial {
  id: string;
  slug: string;
  shortCode: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  maidenName: string | null;
  nickname: string | null;
  suffix: string | null;
  birthDate: string | null;
  deathDate: string | null;
  birthPlace: string | null;
  deathPlace: string | null;
  epitaph: string | null;
  summary: string | null;
  coverUrl: string | null;
  theme: string;
  cemeteryName: string | null;
  cemeteryAddress: string | null;
  plotLocation: string | null;
  latitude: number | null;
  longitude: number | null;
  allowTributes: boolean;
}

export interface Chapter {
  id: string;
  title: string;
  startYear: number | null;
  endYear: number | null;
  body: string | null;
}

export interface TimelineEvent {
  id: string;
  chapterId: string | null;
  eventDate: string | null;
  datePrecision: DatePrecision;
  title: string;
  description: string | null;
  location: string | null;
}

export interface Fact {
  id: string;
  label: string;
  value: string;
}

export interface Person {
  id: string;
  personName: string;
  relationship: string;
  isLiving: boolean | null;
  relatedSlug: string | null;
}

export interface Media {
  id: string;
  kind: 'photo' | 'video' | 'audio' | 'document';
  url: string;
  thumbnailUrl: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  caption: string | null;
  takenOn: string | null;
  takenPrecision: DatePrecision | null;
}

export interface Tribute {
  id: string;
  authorName: string;
  relationship: string | null;
  message: string;
  createdAt: string;
}

export interface LifeStory {
  memorial: PublicMemorial;
  chapters: Chapter[];
  timeline: TimelineEvent[];
  facts: Fact[];
  relationships: Person[];
  media: Media[];
  tributes: Tribute[];
}

export interface SearchResult {
  slug: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  nickname: string | null;
  birthDate: string | null;
  deathDate: string | null;
  epitaph: string | null;
  cemeteryName: string | null;
}

// An error with the server's own message, ready to show on screen.
// `code` is a short tag from the server some screens react to, like 'code_required'.
export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

// ---------- the family's login ----------
// The login token is kept in the browser so families stay signed in.
const TOKEN_KEY = 'ftd.token';
export const session = {
  get: (): string | null => {
    try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
  },
  set: (token: string | null) => {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch { /* private browsing: stays signed in until the tab closes */ }
  },
};
// Called when the server says the login has expired (set by auth.tsx).
let onSignedOut: () => void = () => { };
export const whenSignedOut = (fn: () => void) => { onSignedOut = fn; };

export async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const token = session.get();
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    return await fetch(`/api${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.');
  }
}

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await send(method, path, body);
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (res.status === 401 && session.get()) {
    session.set(null);
    onSignedOut();
  }
  // An owner who hasn't turned on their sign-in code yet: open the setup screen,
  // then come back here.
  if (res.status === 403 && data?.code === 'code_required' && !window.location.pathname.startsWith('/family/secure')) {
    const here = window.location.pathname + window.location.search;
    window.location.assign(`/family/secure?required=1&next=${encodeURIComponent(here)}`);
  }
  if (!res.ok) {
    const fields: { field: string; message: string }[] = data?.fields ?? [];
    const detail = fields.length ? ` (${fields.map((f) => f.field).join(', ')})` : '';
    throw new ApiError(res.status, (data?.error ?? 'Something went wrong. Please try again.') + detail, data?.code);
  }
  return data as T;
}

// ---------- family side types ----------

export type Role = 'owner' | 'editor';
// siteRole is set only for site support (the admin, later a support team).
export interface User {
  id: string;
  email: string;
  fullName: string;
  siteRole: 'admin' | 'support' | null;
  mfaEnabled?: boolean; // site support: has set up a 6-digit sign-in code
  mfa?: boolean;        // this login was confirmed with that code
  emailConfirmed?: boolean; // clicked the link in the welcome email
}

export interface MyMemorial {
  id: string;
  slug: string;
  firstName: string;
  lastName: string;
  birthDate: string | null;
  deathDate: string | null;
  status: 'draft' | 'published' | 'archived';
  visibility: 'public' | 'unlisted' | 'private';
  role: Role;
}

// Everything on the memorial row, for the editing screens.
export interface MemorialRecord extends PublicMemorial {
  status: 'draft' | 'published' | 'archived';
  visibility: 'public' | 'unlisted' | 'private';
  coverMediaId: string | null;
  tributesOwnersOnly: boolean;
  hiddenAt: string | null;      // set while site support has the page hidden
  hiddenReason: string | null;
}

export interface Member {
  userId: string;
  fullName: string;
  email: string;
  role: Role;
  relationship: string | null;
}

export interface Invitation {
  id: string;
  email: string;
  role: Role;
  relationship: string | null;
  expiresAt: string;
}

export type ApprovalAction = 'delete_memorial' | 'remove_owner' | 'transfer_ownership' | 'change_slug';
export interface Approval {
  id: string;
  action: ApprovalAction;
  payload: Record<string, string>;
  reason: string | null;
  requestedBy: string;
  requestedByName?: string;
  status: string;
  requestedAt: string;
}

export interface PendingTribute extends Tribute {
  authorEmail: string | null;
  status: 'pending' | 'approved' | 'rejected';
}

export interface ManageData extends Omit<LifeStory, 'memorial'> {
  memorial: MemorialRecord;
  myRole: Role;
  members: Member[];
  pendingTributeCount: number;
  pendingApprovals: Approval[];
  pendingJoinRequestCount: number;
  visits: { total: number; fromQr: number; last30Days: number };
  links: { page: string; qr: string };
}

export interface AppNotification {
  id: number;
  kind: string;
  message: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
  memorialName: string | null;
}

// Things that can be removed and restored, and things with earlier versions
export type RemovableKind = 'chapters' | 'timeline' | 'facts' | 'relationships' | 'media';
export type VersionTarget = 'memorial' | RemovableKind;

export interface Version {
  id: number;
  targetType: VersionTarget;
  targetId: string;
  title: string;
  changedFields: string[];
  before: Record<string, unknown>;
  now: Record<string, unknown> | null;
  targetRemoved: boolean;
  changedByName: string | null;
  createdAt: string;
}

export interface RemovedItem {
  kind: RemovableKind;
  id: string;
  title: string;
  detail: string | null;
  thumbnailUrl: string | null;
  deletedAt: string;
  deletedByName: string | null;
  purgeAt: string;
}

export interface JoinRequest {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  relationship: string | null;
  message: string | null;
  createdAt: string;
}

export interface SimilarMemorial {
  id: string;
  firstName: string;
  lastName: string;
  birthDate: string | null;
  deathDate: string | null;
  cemeteryName: string | null;
  alreadyAsked: boolean;
}

// The four kinds of story pieces share the same routes on the server.
export type StoryKind = 'chapters' | 'timeline' | 'facts' | 'relationships';

const enc = encodeURIComponent;

export const family = {
  register: (b: { email: string; password: string; fullName: string }) =>
    request<{ token: string; user: User }>('POST', '/auth/register', b),
  login: (b: { email: string; password: string }) =>
    request<{ token: string; user: User }>('POST', '/auth/login', b),
  me: () => request<{ user: User; memorials: MyMemorial[] }>('GET', '/auth/me'),

  createMemorial: (b: Record<string, unknown>) =>
    request<{ memorial: MemorialRecord }>('POST', '/memorials', b),
  manage: (id: string) => request<ManageData>('GET', `/memorials/${id}`),
  updateMemorial: (id: string, b: Record<string, unknown>) =>
    request<{ memorial: MemorialRecord }>('PATCH', `/memorials/${id}`, b),
  setPublishing: (id: string, b: { status: 'draft' | 'published'; visibility: 'public' | 'unlisted' | 'private' }) =>
    request<{ memorial: MemorialRecord }>('PUT', `/memorials/${id}/publishing`, b),

  // QR code image (needs the login, so it's fetched rather than linked)
  qrImage: async (id: string, format: 'png' | 'svg', size = 1024): Promise<Blob> => {
    const res = await send('GET', `/memorials/${id}/qr.${format}?size=${size}`);
    if (!res.ok) throw new ApiError(res.status, 'Could not load the QR code');
    return res.blob();
  },

  // Story pieces
  addItem: (id: string, kind: StoryKind, b: Record<string, unknown>) =>
    request<{ item: any }>('POST', `/memorials/${id}/${kind}`, b),
  updateItem: (id: string, kind: StoryKind, itemId: string, b: Record<string, unknown>) =>
    request<{ item: any }>('PATCH', `/memorials/${id}/${kind}/${itemId}`, b),
  deleteItem: (id: string, kind: StoryKind, itemId: string) =>
    request<null>('DELETE', `/memorials/${id}/${kind}/${itemId}`),
  reorder: (id: string, kind: StoryKind | 'media', ids: string[]) =>
    request<null>('PUT', `/memorials/${id}/${kind}/order`, { ids }),

  // Photos and videos
  uploadUrl: (id: string, b: { kind: Media['kind']; mimeType: string; sizeBytes: number; caption?: string }) =>
    request<{ media: Media; upload: { url: string; method: string; headers: Record<string, string> } }>(
      'POST', `/memorials/${id}/media/upload-url`, b),
  finishUpload: (id: string, mediaId: string, b: { width?: number; height?: number }) =>
    request<{ media: Media }>('POST', `/memorials/${id}/media/${mediaId}/complete`, b),
  updateMedia: (id: string, mediaId: string, b: Record<string, unknown>) =>
    request<{ media: Media }>('PATCH', `/memorials/${id}/media/${mediaId}`, b),
  deleteMedia: (id: string, mediaId: string) => request<null>('DELETE', `/memorials/${id}/media/${mediaId}`),

  // Guestbook
  tributes: (id: string, status: 'pending' | 'approved' | 'rejected') =>
    request<{ tributes: PendingTribute[] }>('GET', `/memorials/${id}/tributes?status=${status}`),
  decideTribute: (id: string, tributeId: string, decision: 'approve' | 'reject') =>
    request<{ tribute: PendingTribute }>('POST', `/memorials/${id}/tributes/${tributeId}/${decision}`),
  deleteTribute: (id: string, tributeId: string) => request<null>('DELETE', `/memorials/${id}/tributes/${tributeId}`),

  // Family members and invitations
  invite: (id: string, b: { email: string; role: Role; relationship?: string }) =>
    request<{ invitation: Invitation; inviteLink: string }>('POST', `/memorials/${id}/invitations`, b),
  invitations: (id: string) => request<{ invitations: Invitation[] }>('GET', `/memorials/${id}/invitations`),
  cancelInvite: (id: string, inviteId: string) => request<null>('DELETE', `/memorials/${id}/invitations/${inviteId}`),
  updateMember: (id: string, userId: string, b: { role?: Role; relationship?: string | null }) =>
    request<unknown>('PATCH', `/memorials/${id}/members/${userId}`, b),
  removeMember: (id: string, userId: string) => request<null>('DELETE', `/memorials/${id}/members/${userId}`),
  invitePreview: (token: string) =>
    request<{ invitation: { email: string; role: Role; invitedByName: string; memorial: { firstName: string; lastName: string; birthDate: string | null; deathDate: string | null } } }>(
      'GET', `/invitations/${enc(token)}`),
  acceptInvite: (token: string) => request<{ memorialId: string; role: Role }>('POST', `/invitations/${enc(token)}/accept`),

  // Requests that need both owners
  approvals: (id: string) => request<{ approvals: Approval[] }>('GET', `/memorials/${id}/approvals`),
  requestApproval: (id: string, b: { action: ApprovalAction; payload?: Record<string, string>; reason?: string }) =>
    request<{ approval: Approval; message: string }>('POST', `/memorials/${id}/approvals`, b),
  decideApproval: (id: string, approvalId: string, decision: 'approve' | 'reject' | 'cancel') =>
    request<{ approval: Approval }>('POST', `/memorials/${id}/approvals/${approvalId}/${decision}`),

  // The bell
  notifications: () => request<{ notifications: AppNotification[]; unread: number }>('GET', '/notifications'),
  markRead: (ids?: number[]) => request<null>('POST', '/notifications/read', { ids }),

  // History: earlier versions and recently removed
  history: (id: string) =>
    request<{ versions: Version[]; removed: RemovedItem[]; keepDays: number }>('GET', `/memorials/${id}/history`),
  restoreVersion: (id: string, versionId: number) =>
    request<{ ok: true }>('POST', `/memorials/${id}/history/versions/${versionId}/restore`),
  restoreRemoved: (id: string, kind: RemovableKind, itemId: string) =>
    request<{ ok: true }>('POST', `/memorials/${id}/history/removed/${kind}/${itemId}/restore`),

  // Joining a memorial that already exists
  similar: (q: { firstName: string; lastName: string; birthDate?: string; deathDate?: string }) =>
    request<{ matches: SimilarMemorial[] }>('GET', `/memorials/similar?${new URLSearchParams({
      firstName: q.firstName, lastName: q.lastName, birthDate: q.birthDate ?? '', deathDate: q.deathDate ?? '',
    })}`),
  askToJoin: (id: string, b: { relationship?: string; message?: string }) =>
    request<{ message: string }>('POST', `/memorials/${id}/join-requests`, b),
  joinRequests: (id: string) => request<{ requests: JoinRequest[] }>('GET', `/memorials/${id}/join-requests`),
  decideJoin: (id: string, reqId: string, decision: 'approve' | 'decline') =>
    request<{ ok: true }>('POST', `/memorials/${id}/join-requests/${reqId}/${decision}`),
};

export const api = {
  lifeStory: (slug: string, viaQr: boolean) =>
    request<LifeStory>('GET', `/public/memorials/${encodeURIComponent(slug)}${viaQr ? '?via=qr' : ''}`),

  resolveQr: (code: string) =>
    request<{ slug: string }>('GET', `/public/qr/${encodeURIComponent(code)}`),

  search: (q: string) =>
    request<{ results: SearchResult[] }>('GET', `/public/search?q=${encodeURIComponent(q)}`),

  leaveMemory: (
    slug: string,
    memory: { authorName: string; relationship?: string; authorEmail?: string; message: string; website?: string },
  ) => request<{ message: string }>('POST', `/public/memorials/${encodeURIComponent(slug)}/tributes`, memory),
};