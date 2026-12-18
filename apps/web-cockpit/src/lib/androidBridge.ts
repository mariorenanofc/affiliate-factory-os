import { mediaUrl } from "./api";
import type { CreativeJob } from "../types/domain";

export const LOCAL_ANDROID_AGENT_URL = "http://127.0.0.1:8765";

export interface AndroidAgentHealth {
  ok: boolean;
  adb_found: boolean;
  scrcpy_found: boolean;
  scrcpy_running: boolean;
  screen_locked?: boolean;
  shopee_installed?: boolean;
  device: {
    ok: boolean;
    code: string;
    serial: string;
    message: string;
  };
}

export interface AndroidDraftResult {
  ok: boolean;
  code: string;
  step?: string;
  message: string;
  scrcpy_started?: boolean;
  remote_path?: string;
}

export async function checkLocalAndroidAgent(): Promise<AndroidAgentHealth | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1800);
  try {
    const res = await fetch(`${LOCAL_ANDROID_AGENT_URL}/health`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as AndroidAgentHealth;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function buildShopeeDraftCaption(job: CreativeJob, maxLen = 150): string {
  const tags = (job.hashtags_shopee || "")
    .trim()
    .split(/\s+/)
    .filter((t) => t.startsWith("#"))
    .slice(0, 3)
    .join(" ");
  const cleanHook = (job.hook || "").trim().replace(/\s+/g, " ");
  const shortProd = (job.product_title || "").trim().split(/\s+/).slice(0, 4).join(" ");

  const fullCandidate = `${cleanHook} — ${shortProd} ${tags}`.replace(/\s+/g, " ").trim();
  if (fullCandidate.length <= maxLen) return fullCandidate;

  const hookPlusTags = `${cleanHook} ${tags}`.replace(/\s+/g, " ").trim();
  if (hookPlusTags.length <= maxLen) return hookPlusTags;

  const reserveForTags = tags ? tags.length + 1 : 0;
  const maxHookLen = Math.max(20, maxLen - reserveForTags - 1);
  const trimmedHook =
    cleanHook.length > maxHookLen
      ? `${cleanHook.slice(0, maxHookLen).trimEnd()}…`
      : cleanHook;
  return `${trimmedHook} ${tags}`.trim().slice(0, maxLen);
}

export async function sendCreativeToShopeeDraft(
  job: CreativeJob,
  saveDraft = true
): Promise<AndroidDraftResult> {
  if (!job.video_url) {
    return {
      ok: false,
      code: "missing_video",
      message:
        "Este criativo ainda não possui vídeo MP4 pronto. Use 'Enviar MP4 do PC -> Rascunho Shopee' ou gere o vídeo primeiro.",
    };
  }

  try {
    const res = await fetch(`${LOCAL_ANDROID_AGENT_URL}/draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        creative_id: job.id,
        product_title: job.product_title,
        video_url: mediaUrl(job.video_url),
        caption: buildShopeeDraftCaption(job),
        save_draft: saveDraft,
      }),
    });
    const data = (await res.json()) as AndroidDraftResult;
    return data;
  } catch {
    return {
      ok: false,
      code: "agent_offline",
      step: "agent_check",
      message:
        "Conector Android offline neste computador. Abra o AffiliateFactory.exe na Área de Trabalho com o celular conectado via USB.",
    };
  }
}

export async function sendLocalFileToShopeeDraft(
  job: CreativeJob,
  file: File,
  saveDraft = true
): Promise<AndroidDraftResult> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Falha ao ler arquivo MP4."));
    reader.readAsDataURL(file);
  });

  try {
    const res = await fetch(`${LOCAL_ANDROID_AGENT_URL}/draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        creative_id: job.id,
        product_title: job.product_title,
        video_base64: dataUrl,
        caption: buildShopeeDraftCaption(job),
        save_draft: saveDraft,
      }),
    });
    return (await res.json()) as AndroidDraftResult;
  } catch {
    return {
      ok: false,
      code: "agent_offline",
      step: "agent_check",
      message:
        "Conector Android offline neste computador. Abra o AffiliateFactory.exe na Área de Trabalho com o celular conectado via USB.",
    };
  }
}
