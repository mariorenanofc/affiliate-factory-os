import { urlSegura } from "./sanitization";

const swrMemoryCache = new Map<string, unknown>();

export function getSwrCache<T>(key: string): T | undefined {
  return swrMemoryCache.get(key) as T | undefined;
}

export function setSwrCache<T>(key: string, data: T): void {
  swrMemoryCache.set(key, data);
}

export const API_BASE = (
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.NEXT_PUBLIC_API_BASE ||
  "http://localhost:8000"
).replace(/\/+$/, "");

// Chamadas autenticadas de mídia passam pelo proxy da API VM (_forward_heavy_media_to_worker),
// que valida o X-MCP-Token do usuário e injeta o X-Worker-Token (MEDIA_WORKER_SECRET) para o Cloud Run.
export const MEDIA_WORKER_BASE = API_BASE;

export function mediaUrl(path?: string): string {
  if (!path) return "";
  if (path.startsWith("http://") || path.startsWith("https://")) {
    return urlSegura(path);
  }
  const cleanRel = path.startsWith("/") ? path : `/${path}`;
  const isWorkerMedia =
    cleanRel.startsWith("/api/media/gdrive/") ||
    cleanRel.startsWith("/media/renders/") ||
    cleanRel.toLowerCase().endsWith(".mp4");
  const base = isWorkerMedia ? MEDIA_WORKER_BASE : API_BASE;
  return `${base}${cleanRel}`;
}

interface ErrorPayload {
  detail?: string;
}

export function getAdminAuthHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const token = window.localStorage.getItem("af_admin_unlocked_token") || "";
    return token ? { "X-MCP-Token": token } : {};
  } catch {
    return {};
  }
}

export async function apiFetch<T>(
  endpoint: string,
  options?: RequestInit,
  timeoutMs = 25000,
  baseUrl = API_BASE
): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(`${baseUrl}${endpoint}`, {
      ...options,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...getAdminAuthHeaders(),
        ...(options?.headers || {}),
      },
      cache: "no-store",
    });
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error(
        "A operação demorou mais do que o esperado e foi cancelada com segurança. Tente novamente."
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }

  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined") {
      try {
        window.localStorage.removeItem("af_admin_unlocked_token");
        window.dispatchEvent(new CustomEvent("af-admin-auth-required"));
      } catch {
        // ignore
      }
    }
    let detail = `Não foi possível concluir a operação (código ${res.status}).`;
    try {
      const errJson = (await res.json()) as ErrorPayload;
      if (typeof errJson.detail === "string" && errJson.detail.trim()) {
        detail = errJson.detail;
      }
    } catch {
      // mantém mensagem humanizada padrão
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export function mediaWorkerFetch<T>(
  endpoint: string,
  options?: RequestInit,
  timeoutMs = 120000
): Promise<T> {
  return apiFetch<T>(endpoint, options, timeoutMs, MEDIA_WORKER_BASE);
}
