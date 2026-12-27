import type { ErrorEnvelope, PageMeta, Paginated, SuccessEnvelope } from "@/types/api";
import { useAuthStore } from "@/store/auth-store";

export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "/api/v1").replace(/\/$/, "");

export class ApiError extends Error {
  status: number;
  errors?: unknown;
  constructor(message: string, status: number, errors?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.errors = errors;
  }
}

type Query = Record<string, string | number | boolean | undefined | null | string[]>;

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  query?: Query;
  body?: unknown;
  /** Skip the automatic refresh-and-retry on 401 (used by auth endpoints). */
  noRefresh?: boolean;
  signal?: AbortSignal;
}

function buildUrl(path: string, query?: Query) {
  const url = `${API_BASE}${path.startsWith("/") ? path : `/${path}`}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) value.forEach((v) => params.append(key, v));
    else params.append(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

function messageFrom(body: Partial<ErrorEnvelope> | null, fallback: string) {
  if (!body) return fallback;
  const m = body.message;
  if (Array.isArray(m)) return m.join(", ");
  return m || fallback;
}

// ---------- Refresh (single flight) ----------
let refreshPromise: Promise<boolean> | null = null;

export function refreshSession(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await fetch(buildUrl("/admin/auth/refresh"), {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: "{}",
        });
        if (!res.ok) {
          useAuthStore.getState().clear();
          return false;
        }
        const json = (await res.json()) as SuccessEnvelope<{ accessToken: string; user: import("@/types/models").AdminUser }>;
        useAuthStore.getState().setSession(json.data.accessToken, json.data.user);
        return true;
      } catch {
        useAuthStore.getState().clear();
        return false;
      } finally {
        // allow a new refresh attempt on the next 401
        setTimeout(() => {
          refreshPromise = null;
        }, 0);
      }
    })();
  }
  return refreshPromise;
}

async function rawFetch(path: string, opts: RequestOptions, isRetry = false): Promise<Response> {
  const token = useAuthStore.getState().accessToken;
  const headers: Record<string, string> = { Accept: "application/json" };
  const isForm = typeof FormData !== "undefined" && opts.body instanceof FormData;
  if (opts.body !== undefined && !isForm) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const locale = typeof document !== "undefined" ? document.documentElement.lang : "en";
  headers["Accept-Language"] = locale || "en";

  const res = await fetch(buildUrl(path, opts.query), {
    method: opts.method ?? "GET",
    headers,
    credentials: "include",
    signal: opts.signal,
    body: opts.body === undefined ? undefined : isForm ? (opts.body as FormData) : JSON.stringify(opts.body),
  });

  if (res.status === 401 && !opts.noRefresh && !isRetry) {
    const ok = await refreshSession();
    if (ok) return rawFetch(path, opts, true);
    if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.href = `/login?next=${next}`;
    }
  }
  return res;
}

async function parse<T>(res: Response): Promise<SuccessEnvelope<T>> {
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const err = body as Partial<ErrorEnvelope> | null;
    throw new ApiError(messageFrom(err, res.statusText || "Request failed"), res.status, err?.errors);
  }
  return body as SuccessEnvelope<T>;
}

export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await rawFetch(path, opts);
  const env = await parse<T>(res);
  return env?.data as T;
}

export async function requestPage<T>(path: string, query?: Query): Promise<Paginated<T>> {
  const res = await rawFetch(path, { query });
  const env = await parse<T[]>(res);
  const meta = (env.meta as PageMeta | undefined) ?? {
    page: 1,
    limit: env.data?.length ?? 0,
    total: env.data?.length ?? 0,
    totalPages: 1,
  };
  return { data: env.data ?? [], meta };
}

export const api = {
  get: <T>(path: string, query?: Query, signal?: AbortSignal) => request<T>(path, { query, signal }),
  page: <T>(path: string, query?: Query) => requestPage<T>(path, query),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: "POST", body: body ?? {} }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: "PUT", body: body ?? {} }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: "PATCH", body: body ?? {} }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
  upload: <T>(path: string, form: FormData, query?: Query) => request<T>(path, { method: "POST", body: form, query }),

  /** Download a file (CSV/XLSX/…) from an authenticated endpoint. */
  async download(path: string, query?: Query, fallbackName = "export") {
    const res = await rawFetch(path, { query });
    if (!res.ok) {
      await parse(res);
      return;
    }
    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") || "";
    const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
    const name = match ? decodeURIComponent(match[1]) : fallbackName;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};

export function errorMessage(err: unknown, fallback = "Something went wrong"): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return fallback;
}
