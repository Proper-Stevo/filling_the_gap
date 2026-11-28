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
export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.');
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'Something went wrong. Please try again.');
  return data as T;
}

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