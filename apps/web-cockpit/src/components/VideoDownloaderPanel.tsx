"use client";

import { useCallback, useEffect, useState } from "react";
import { getAdminAuthHeaders } from "../lib/api";

interface VideoAsset {
  id: number;
  source_url: string;
  platform: string;
  title: string;
  duration_sec: number;
  original_size_bytes: number;
  compressed_size_bytes: number;
  storage_provider: string;
  gdrive_file_id: string;
  playback_url: string;
  created_at: string;
}

interface VideoDownloaderPanelProps {
  apiBase: string;
  mediaBase?: string;
  nicheProfileId: number;
  onNotify: (msg: string) => void;
}

function formatMb(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function VideoDownloaderPanel({
  apiBase,
  mediaBase,
  nicheProfileId,
  onNotify,
}: VideoDownloaderPanelProps) {
  const workerBase = mediaBase || apiBase;
  const [url, setUrl] = useState("");
  const [compress916, setCompress916] = useState(true);
  const [remixMirror, setRemixMirror] = useState(false);
  const [remixMuteAudio, setRemixMuteAudio] = useState(false);
  const [loading, setLoading] = useState(false);
  const [gdriveConfigured, setGdriveConfigured] = useState(false);
  const [assets, setAssets] = useState<VideoAsset[]>([]);
  const [previewId, setPreviewId] = useState<number | null>(null);

  const loadAssets = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/api/videos/assets?profile_id=${nicheProfileId}`, {
        headers: getAdminAuthHeaders(),
      });
      if (!res.ok) return;
      const data = await res.json();
      setAssets(Array.isArray(data.items) ? data.items : []);
      setGdriveConfigured(Boolean(data.gdrive_configured));
    } catch {
      // silencioso na carga inicial
    }
  }, [apiBase, nicheProfileId]);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets]);

  async function handleDownload() {
    const clean = url.trim();
    if (!clean) {
      onNotify("Cole o link do vídeo (TikTok, Instagram, YouTube ou Shopee).");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${workerBase}/api/videos/download-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAdminAuthHeaders() },
        body: JSON.stringify({
          profile_id: nicheProfileId,
          url: clean,
          compress_9_16: compress916,
          remix_mirror: remixMirror,
          remix_mute_audio: remixMuteAudio,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotify(data.detail || "Não foi possível baixar o vídeo desse link.");
        return;
      }
      setUrl("");
      if (data.asset) {
        setAssets((prev) => [data.asset, ...prev]);
        setPreviewId(data.asset.id);
      }
      onNotify(
        `Vídeo baixado e comprimido (${formatMb(data.asset?.compressed_size_bytes || 0)})!`
      );
    } catch {
      onNotify("Erro de conexão ao processar vídeo.");
    } finally {
      setLoading(false);
    }
  }

  async function handleDelete(id: number) {
    try {
      const res = await fetch(`${workerBase}/api/videos/assets/${id}`, {
        method: "DELETE",
        headers: getAdminAuthHeaders(),
      });
      if (res.ok) {
        setAssets((prev) => prev.filter((a) => a.id !== id));
        if (previewId === id) setPreviewId(null);
      }
    } catch {
      onNotify("Erro ao remover vídeo.");
    }
  }

  return (
    <div className="mb-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Baixar Vídeo por Link (Sem Marca d&apos;Água + Remix)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            TikTok, Instagram Reels, YouTube Shorts ou Shopee — comprime em 9:16 leve e libera espaço no banco.
          </p>
          <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5">
            Aviso: vídeos de terceiros servem como base de remix/narração — evite repostar idêntico na Shopee Vídeo.
          </p>
        </div>
        <span
          className={`text-[11px] font-semibold px-2.5 py-1 rounded-full ${
            gdriveConfigured
              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
              : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
          }`}
        >
          {gdriveConfigured ? "Google Drive Conectado" : "Armazenamento Local (Configure Drive em Ajustes)"}
        </span>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://www.tiktok.com/... ou Instagram / YouTube Shorts / Shopee"
          className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-white"
        />
        <button
          type="button"
          disabled={loading}
          onClick={() => void handleDownload()}
          className="rounded-xl bg-orange-600 hover:bg-orange-500 disabled:opacity-60 px-4 py-2 text-sm font-bold text-white whitespace-nowrap cursor-pointer"
        >
          {loading ? "Baixando & Comprimindo..." : "Baixar & Comprimir"}
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-600 dark:text-slate-300">
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={compress916}
            onChange={(e) => setCompress916(e.target.checked)}
          />
          <span>Comprimir 9:16 (720x1280)</span>
        </label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={remixMirror}
            onChange={(e) => setRemixMirror(e.target.checked)}
          />
          <span>Espelhar vídeo (anti-duplicidade)</span>
        </label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={remixMuteAudio}
            onChange={(e) => setRemixMuteAudio(e.target.checked)}
          />
          <span>Remover áudio original (para narração IA)</span>
        </label>
      </div>

      {assets.length > 0 && (
        <div className="mt-4 space-y-2 max-h-72 overflow-y-auto pr-1">
          {assets.map((asset) => {
            const fullUrl = asset.playback_url.startsWith("http")
              ? asset.playback_url
              : `${asset.playback_url.startsWith("/api/media/gdrive/") ? workerBase : apiBase}${asset.playback_url}`;
            return (
              <div
                key={asset.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <span className="inline-block uppercase font-bold text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 mr-2">
                      {asset.platform}
                    </span>
                    <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {asset.title || "Vídeo importado"}
                    </span>
                    <span className="ml-2 text-slate-500">
                      {formatMb(asset.original_size_bytes)} →{" "}
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        {formatMb(asset.compressed_size_bytes)}
                      </strong>{" "}
                      ({asset.storage_provider === "gdrive" ? "Google Drive" : "Local"})
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPreviewId(previewId === asset.id ? null : asset.id)}
                      className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 font-semibold hover:bg-slate-300 cursor-pointer"
                    >
                      {previewId === asset.id ? "Fechar" : "Assistir"}
                    </button>
                    <a
                      href={fullUrl}
                      download={`video_${asset.id}.mp4`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 rounded-lg bg-orange-600 text-white font-semibold hover:bg-orange-500"
                    >
                      Baixar MP4
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleDelete(asset.id)}
                      className="px-2 py-1 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      Excluir
                    </button>
                  </div>
                </div>
                {previewId === asset.id && (
                  <video
                    src={fullUrl}
                    controls
                    className="mt-2 w-44 rounded-lg border border-slate-300 dark:border-slate-700 bg-black"
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
