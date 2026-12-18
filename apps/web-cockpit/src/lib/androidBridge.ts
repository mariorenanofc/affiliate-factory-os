import { mediaUrl } from "./api";
import { formatSeoCaption } from "./sanitization";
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

export function buildShopeeDraftCaption(job: CreativeJob): string {
  return formatSeoCaption(
    job.hook,
    job.product_title,
    job.hashtags_shopee,
    150
  );
}

export async function sendCreativeToShopeeDraft(
  job: CreativeJob,
  saveDraft = true
): Promise<AndroidDraftResult> {
  if (!job.video_url) {
    return {
      ok: false,
      code: "missing_video",
      message: "Este criativo ainda não possui vídeo MP4 pronto.",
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
        "Conector Android offline neste computador. Execute 'Iniciar_Conector_Android.bat' na pasta do projeto com o celular conectado via USB.",
    };
  }
}
