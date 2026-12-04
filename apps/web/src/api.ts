import type {
  ActivityItem,
  ApiToken,
  AuthResponse,
  Comment,
  CreateTicketInput,
  LinkKind,
  ListQuery,
  Notification,
  Paginated,
  Project,
  Status,
  Ticket,
  TicketDetail,
  TicketLink,
  UpdateTicketInput,
  User,
  Webhook,
  WorkloadRow,
} from "@ticketing/shared";

const TOKEN_KEY = "ticketing.token";
export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY)),
};

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn;
}

async function raw(method: string, path: string, body?: unknown): Promise<Response> {
  const token = tokenStore.get();
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    if (res.status === 401 && token) onUnauthorized?.();
    throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`);
  }
  return res;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await raw(method, path, body);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

function qs(params: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export interface BulkResult {
  ok: string[];
  failed: Array<{ key: string; error: string }>;
}
export type BulkAction =
  | { status: Status }
  | { assigneeId: number | null }
  | { priority: Ticket["priority"] }
  | { addLabel: string };

export interface ImportRow {
  title: string;
  description?: string;
  type?: Ticket["type"];
  priority?: Ticket["priority"];
  labels?: string[];
  dueDate?: string | null;
  sprint?: string | null;
}

export const api = {
  login: (email: string, password: string) => request<AuthResponse>("POST", "/auth/login", { email, password }),
  register: (email: string, name: string, password: string) =>
    request<AuthResponse>("POST", "/auth/register", { email, name, password }),
  forgot: (email: string) => request<{ ok: true }>("POST", "/auth/forgot", { email }),
  reset: (token: string, password: string) => request<{ ok: true }>("POST", "/auth/reset", { token, password }),
  me: () => request<User>("GET", "/auth/me"),
  updateProfile: (name: string) => request<User>("PATCH", "/auth/me", { name }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: true }>("POST", "/auth/password", { currentPassword, newPassword }),
  users: () => request<User[]>("GET", "/users"),
  projects: () => request<Project[]>("GET", "/projects"),
  createProject: (key: string, name: string) => request<Project>("POST", "/projects", { key, name }),
  listTickets: (q: Partial<ListQuery>) => request<Paginated<Ticket>>("GET", `/tickets${qs(q)}`),
  getTicket: (key: string) => request<TicketDetail>("GET", `/tickets/${key}`),
  createTicket: (input: Omit<CreateTicketInput, "labels" | "description"> & { labels?: string[]; description?: string }) =>
    request<Ticket>("POST", "/tickets", input),
  updateTicket: (key: string, input: UpdateTicketInput) => request<Ticket>("PATCH", `/tickets/${key}`, input),
  transition: (key: string, status: Status) => request<Ticket>("POST", `/tickets/${key}/transition`, { status }),
  deleteTicket: (key: string) => request<void>("DELETE", `/tickets/${key}`),
  restoreTicket: (key: string) => request<Ticket>("POST", `/tickets/${key}/restore`),
  bulk: (keys: string[], action: BulkAction) => request<BulkResult>("POST", "/tickets/bulk", { keys, action }),
  importTickets: (projectId: number, rows: ImportRow[]) =>
    request<{ created: string[]; failed: Array<{ row: number; error: string }> }>("POST", "/tickets/import", { projectId, rows }),
  exportCsv: async (projectId: number): Promise<Blob> => (await raw("GET", `/projects/${projectId}/export.csv`)).blob(),

  addComment: (key: string, body: string) => request<Comment>("POST", `/tickets/${key}/comments`, { body }),
  editComment: (key: string, id: number, body: string) => request<{ ok: true }>("PATCH", `/tickets/${key}/comments/${id}`, { body }),
  deleteComment: (key: string, id: number) => request<void>("DELETE", `/tickets/${key}/comments/${id}`),

  addLink: (key: string, kind: LinkKind, target: string) => request<TicketLink[]>("POST", `/tickets/${key}/links`, { kind, target }),
  removeLink: (key: string, id: number) => request<TicketLink[]>("DELETE", `/tickets/${key}/links/${id}`),

  notifications: () => request<{ items: Notification[]; unread: number }>("GET", "/notifications"),
  markRead: (id?: number) => request<{ ok: true }>("POST", "/notifications/read", id ? { id } : {}),

  activity: (projectId: number) => request<ActivityItem[]>("GET", `/projects/${projectId}/activity`),
  workload: (projectId: number) => request<WorkloadRow[]>("GET", `/projects/${projectId}/workload`),

  tokens: () => request<ApiToken[]>("GET", "/tokens"),
  createToken: (name: string) => request<{ token: string; id: number }>("POST", "/tokens", { name }),
  revokeToken: (id: number) => request<void>("DELETE", `/tokens/${id}`),
  webhooks: () => request<Webhook[]>("GET", "/webhooks"),
  createWebhook: (url: string, secret: string, projectId: number | null) =>
    request<Webhook>("POST", "/webhooks", { url, secret, projectId }),
  deleteWebhook: (id: number) => request<void>("DELETE", `/webhooks/${id}`),
};
