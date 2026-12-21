"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, ShieldCheck, Sparkles, XCircle } from "lucide-react";
import { apiFetch } from "../lib/api";
import { extrairMensagemErro } from "../lib/sanitization";

interface DraftChecklist {
  passed?: boolean;
  checks?: Record<string, boolean>;
  reasons?: string[];
  draft_only?: boolean;
}

interface DraftJobItem {
  id: number;
  product_id: number | null;
  product_title?: string;
  hook: string;
  narration_script: string;
  hashtags_shopee: string;
  draft_checklist_json?: DraftChecklist | string;
}

interface VideoDraftQueueCardProps {
  onNotify: (msg: string) => void;
  onDraftApproved: () => void;
}

const CHECK_LABELS: Record<string, string> = {
  product_linked: "Produto vinculado ao link oficial",
  no_third_party_repost: "Sem repostagem sem transformação",
  caption_within_150_chars: "Legenda SEO ≤ 150 caracteres",
  no_price_or_shipping_in_video: "Sem preço/frete no vídeo",
  original_script: "Roteiro/gancho inédito",
};

export function VideoDraftQueueCard({ onNotify, onDraftApproved }: VideoDraftQueueCardProps) {
  const [items, setItems] = useState<DraftJobItem[]>([]);
  const [busy, setBusy] = useState<boolean>(false);

  const loadQueue = useCallback(async () => {
    try {
      const res = await apiFetch<{ items: DraftJobItem[] }>("/api/videos/draft-queue");
      setItems(Array.isArray(res.items) ? res.items : []);
    } catch {
      // silencioso na carga inicial
    }
  }, []);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const handleGenerateTrendDraft = async () => {
    setBusy(true);
    try {
      await apiFetch("/api/videos/trend-draft", {
        method: "POST",
        body: JSON.stringify({}),
      });
      onNotify("Rascunho de tendência gerado e validado pelo checklist! Revise antes de aprovar.");
      await loadQueue();
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReview = async (jobId: number, action: "approve" | "reject") => {
    setBusy(true);
    try {
      const res = await apiFetch<{ message: string }>(`/api/videos/draft-queue/${jobId}/review`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      onNotify(res.message);
      await loadQueue();
      if (action === "approve") onDraftApproved();
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Fila de Rascunhos Shopee (Somente Rascunho — Revisão Humana)
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Meta segura: 1 rascunho/dia a partir de tendências com checklist anti-impropriedade. Nunca publica automaticamente.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleGenerateTrendDraft()}
          className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-orange-500" />
          Gerar Rascunho de Tendência (1/dia)
        </button>
      </div>

      {items.length === 0 ? (
        <div className="text-xs text-slate-500">
          Nenhum rascunho aguardando revisão no momento.
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((job) => {
            const checklist: DraftChecklist =
              typeof job.draft_checklist_json === "string"
                ? (JSON.parse(job.draft_checklist_json || "{}") as DraftChecklist)
                : job.draft_checklist_json || {};
            const checks = checklist.checks || {};
            return (
              <div
                key={job.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      #{job.id} • {job.product_title || `Produto #${job.product_id}`}
                    </div>
                    <div className="text-slate-600 dark:text-slate-300 mt-0.5">
                      <strong>Roteiro:</strong> {job.narration_script}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      <strong>Legenda ({(job.hashtags_shopee || "").length}/150):</strong>{" "}
                      {job.hashtags_shopee}
                    </div>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleReview(job.id, "approve")}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Aprovar para Rascunho
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleReview(job.id, "reject")}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Rejeitar
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  {Object.entries(CHECK_LABELS).map(([key, label]) => {
                    const ok = checks[key] !== false;
                    return (
                      <span
                        key={key}
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                          ok
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                        }`}
                      >
                        {ok ? "✓" : "✗"} {label}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
