// Talks to the site-support parts of the backend: reports, cases, backups,
// and the admin's queue.
import { ApiError, request, type Role } from './api';

export type CaseKind = 'co_owner' | 'next_of_kin' | 'successor' | 'report';
export type CaseStatus = 'open' | 'resolved' | 'dismissed';

export const CASE_KIND_LABELS: Record<CaseKind, string> = {
  co_owner: 'Co-owner not responding or blocking',
  next_of_kin: 'Next of kin asking to manage',
  successor: 'Backup asking to take over',
  report: 'Report from a visitor',
};

export const REPORT_REASONS = {
  false: 'Something on it is not true',
  hurtful: 'It is hurtful or disrespectful',
  privacy: 'It shares private information',
  spam: 'It is spam or not a real memorial',
  other: 'Something else',
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;

export interface Succession {
  mySuccessor: { userId: string; fullName: string } | null;
  namedMe: { ownerId: string; ownerName: string; lastLoginAt: string | null; caseOpen: boolean }[];
}

export interface CaseSummary {
  id: string;
  kind: CaseKind;
  status: CaseStatus;
  reason: ReportReason | null;
  createdAt: string;
  closedAt: string | null;
  memorialId: string;
  firstName: string;
  lastName: string;
  slug: string;
  openedByName: string;
  fileCount: number;
}

export interface CaseDetail {
  case: {
    id: string;
    kind: CaseKind;
    status: CaseStatus;
    memorialId: string;
    openedBy: string | null;
    openedByName: string | null;
    openedByEmail: string | null;
    contactName: string | null;
    contactEmail: string | null;
    aboutUserId: string | null;
    aboutUserName: string | null;
    approvalId: string | null;
    reason: ReportReason | null;
    relationship: string | null;
    message: string;
    outcome: string | null;
    closedByName: string | null;
    closedAt: string | null;
    createdAt: string;
  };
  memorial: {
    id: string;
    slug: string;
    firstName: string;
    lastName: string;
    birthDate: string | null;
    deathDate: string | null;
    status: string;
    visibility: string;
    hiddenAt: string | null;
    hiddenReason: string | null;
    deletedAt: string | null;
  };
  members: { userId: string; fullName: string; email: string; lastLoginAt: string | null; role: Role; relationship: string | null; joinedAt: string }[];
  successors: { ownerId: string; successorId: string }[];
  pendingApprovals: { id: string; action: string; description: string; reason: string | null; requestedAt: string; requestedByName: string }[];
  files: { id: string; fileName: string; mimeType: string; sizeBytes: number; createdAt: string; url: string | null }[];
  events: { id: number; kind: string; body: string; createdAt: string; userName: string | null }[];
  otherCases: { id: string; kind: CaseKind; status: CaseStatus; createdAt: string }[];
  activity: { action: string; createdAt: string; userName: string | null }[];
}

export type AdminAction =
  | { action: 'make_owner'; userId: string; replaceUserId?: string; keepReplacedAsEditor?: boolean }
  | { action: 'remove_owner'; userId: string; keepAsEditor?: boolean }
  | { action: 'approve_request'; approvalId: string }
  | { action: 'hide'; reason: string }
  | { action: 'unhide' };

type NewCase =
  | { kind: 'co_owner'; aboutUserId: string; approvalId?: string; message: string }
  | { kind: 'successor'; aboutUserId: string; message: string }
  | { kind: 'next_of_kin'; relationship: string; message: string };

export const support = {
  // Visitors
  report: (slug: string, b: { reason: ReportReason; message: string; name?: string; email?: string; website?: string }) =>
    request<{ message: string }>('POST', `/public/memorials/${encodeURIComponent(slug)}/report`, b),

  // Family
  openCase: (memorialId: string, b: NewCase) =>
    request<{ case: { id: string }; uploadsEnabled: boolean; message: string }>('POST', `/memorials/${memorialId}/cases`, b),
  myCases: () => request<{ cases: { id: string; kind: CaseKind; status: CaseStatus; outcome: string | null; createdAt: string; memorialId: string; firstName: string; lastName: string }[] }>('GET', '/cases/mine'),
  succession: (memorialId: string) => request<Succession>('GET', `/memorials/${memorialId}/succession`),
  setSuccessor: (memorialId: string, successorId: string) => request<{ ok: true }>('PUT', `/memorials/${memorialId}/succession`, { successorId }),
  clearSuccessor: (memorialId: string) => request<null>('DELETE', `/memorials/${memorialId}/succession`),

  // Site support
  cases: (status: 'open' | 'closed') => request<{ cases: CaseSummary[] }>('GET', `/admin/cases?status=${status}`),
  caseDetail: (caseId: string) => request<CaseDetail>('GET', `/admin/cases/${caseId}`),
  addNote: (caseId: string, body: string) => request<{ ok: true }>('POST', `/admin/cases/${caseId}/notes`, { body }),
  act: (caseId: string, a: AdminAction) => request<{ ok: true; done: string }>('POST', `/admin/cases/${caseId}/actions`, a),
  close: (caseId: string, b: { status: 'resolved' | 'dismissed'; outcome?: string }) =>
    request<{ ok: true }>('POST', `/admin/cases/${caseId}/close`, b),
  reopen: (caseId: string) => request<{ ok: true }>('POST', `/admin/cases/${caseId}/reopen`),
};

// Attach proof files to a case. Returns the names of any that failed.
export async function uploadProof(caseId: string, files: File[]): Promise<string[]> {
  const failed: string[] = [];
  for (const file of files) {
    try {
      const { fileId, upload } = await request<{ fileId: string; upload: { url: string; headers: Record<string, string> } }>(
        'POST', `/cases/${caseId}/files/upload-url`, { fileName: file.name, mimeType: file.type, sizeBytes: file.size });
      const put = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: file });
      if (!put.ok) throw new ApiError(put.status, 'Upload failed');
      await request('POST', `/cases/${caseId}/files/${fileId}/complete`);
    } catch {
      failed.push(file.name);
    }
  }
  return failed;
}