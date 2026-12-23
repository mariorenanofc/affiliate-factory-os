"use client";

import React, { useMemo, useState } from "react";
import {
  Brain,
  Check,
  Film,
  Pencil,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import type { ProductItem } from "../types/domain";

interface ScriptPreviewModalProps {
  product: ProductItem;
  hook: string;
  narrationScript: string;
  angle: "pain_solution" | "curiosity" | "direct_review";
  voiceRate: "+0%" | "+6%" | "+10%";
  lessonsCount: number;
  loadingPreview: boolean;
  generatingVideo: boolean;
  onHookChange: (value: string) => void;
  onNarrationChange: (value: string) => void;
  onAngleChange: (angle: "pain_solution" | "curiosity" | "direct_review") => void;
  onVoiceRateChange: (rate: "+0%" | "+6%" | "+10%") => void;
  onRegenerateWithFeedback: (feedbackReason: string) => void;
  onApproveGenerate: (renderVideo: boolean) => void;
  onClose: () => void;
}

export function ScriptPreviewModal({
  product,
  hook,
  narrationScript,
  angle,
  voiceRate,
  lessonsCount,
  loadingPreview,
  generatingVideo,
  onHookChange,
  onNarrationChange,
  onAngleChange,
  onVoiceRateChange,
  onRegenerateWithFeedback,
  onApproveGenerate,
  onClose,
}: ScriptPreviewModalProps) {
  const [editingManually, setEditingManually] = useState<boolean>(false);
  const [showFeedbackBox, setShowFeedbackBox] = useState<boolean>(false);
  const [feedbackText, setFeedbackText] = useState<string>("");

  const speechStats = useMemo(() => {
    const words = narrationScript
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
    const estSeconds = Math.max(1, Math.round(words / 2.7));
    return { words, estSeconds };
  }, [narrationScript]);

  const handleSubmitFeedback = () => {
    onRegenerateWithFeedback(feedbackText.trim());
    setFeedbackText("");
    setShowFeedbackBox(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-commerce-orange uppercase tracking-wide">
              <Sparkles className="w-3.5 h-3.5" />
              Prévia da Narração &amp; Pré-definições
            </div>
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white truncate mt-0.5">
              {product.title}
            </h3>
            {lessonsCount > 0 && (
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 mt-1 font-semibold">
                <Brain className="w-3.5 h-3.5" />
                {lessonsCount} {lessonsCount === 1 ? "lição aprendida" : "lições aprendidas"} com seu feedback aplicadas
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
            aria-label="Fechar prévia"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Pré-definições */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                Ângulo do Roteiro
              </label>
              <select
                value={angle}
                onChange={(e) =>
                  onAngleChange(
                    e.target.value as "pain_solution" | "curiosity" | "direct_review"
                  )
                }
                disabled={loadingPreview || generatingVideo}
                className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white outline-none focus:border-commerce-orange"
              >
                <option value="pain_solution">Dor &amp; Solução</option>
                <option value="curiosity">Achadinho Curioso</option>
                <option value="direct_review">Review Sincero</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                Ritmo da Locução
              </label>
              <select
                value={voiceRate}
                onChange={(e) =>
                  onVoiceRateChange(e.target.value as "+0%" | "+6%" | "+10%")
                }
                disabled={loadingPreview || generatingVideo}
                className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white outline-none focus:border-commerce-orange"
              >
                <option value="+0%">Normal (0%)</option>
                <option value="+6%">Dinâmico (+6%)</option>
                <option value="+10%">Rápido Reels/Shopee (+10%)</option>
              </select>
            </div>
          </div>

          {/* Gancho + Narração */}
          <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-extrabold text-slate-800 dark:text-slate-200">
                Roteiro sugerido pela IA
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`text-[11px] font-mono px-2 py-0.5 rounded-md ${
                    speechStats.estSeconds >= 8 && speechStats.estSeconds <= 15
                      ? "bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300"
                      : "bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300"
                  }`}
                >
                  ~{speechStats.estSeconds}s de fala ({speechStats.words} palavras)
                </span>
                <button
                  type="button"
                  onClick={() => setEditingManually((v) => !v)}
                  className={`press-feedback inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border ${
                    editingManually
                      ? "border-commerce-orange bg-orange-50 dark:bg-orange-950/40 text-commerce-orange"
                      : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                  }`}
                  title="Editar texto manualmente"
                >
                  {editingManually ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Concluir edição
                    </>
                  ) : (
                    <>
                      <Pencil className="w-3.5 h-3.5" />
                      Editar (lápis)
                    </>
                  )}
                </button>
              </div>
            </div>

            {loadingPreview ? (
              <div className="py-6 text-center text-xs text-slate-500">
                Gerando prévia inteligente da narração...
              </div>
            ) : (
              <>
                <div className="space-y-1">
                  <div className="text-[11px] font-bold text-slate-500">
                    Gancho inicial (3s)
                  </div>
                  {editingManually ? (
                    <input
                      type="text"
                      value={hook}
                      onChange={(e) => onHookChange(e.target.value)}
                      className="w-full bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-commerce-orange"
                    />
                  ) : (
                    <p className="text-xs font-bold text-slate-900 dark:text-white bg-white dark:bg-slate-950/60 p-2.5 rounded-xl border border-slate-200/70 dark:border-slate-800">
                      {hook}
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] font-bold text-slate-500">
                    Texto da Narração (voz PT-BR)
                  </div>
                  {editingManually ? (
                    <textarea
                      rows={4}
                      value={narrationScript}
                      onChange={(e) => onNarrationChange(e.target.value)}
                      className="w-full bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-commerce-orange"
                    />
                  ) : (
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed bg-white dark:bg-slate-950/60 p-3 rounded-xl border border-slate-200/70 dark:border-slate-800">
                      {narrationScript}
                    </p>
                  )}
                </div>
              </>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={loadingPreview || generatingVideo}
                onClick={() => setShowFeedbackBox((v) => !v)}
                className="press-feedback inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-xs font-bold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Não ficou bom — regerar com feedback
              </button>
              <button
                type="button"
                disabled={loadingPreview || generatingVideo}
                onClick={() => onRegenerateWithFeedback("")}
                className="press-feedback inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Gerar outra variação
              </button>
            </div>

            {showFeedbackBox && (
              <div className="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 rounded-xl p-3 space-y-2">
                <label className="block text-[11px] font-bold text-amber-900 dark:text-amber-200">
                  O que a IA errou neste texto? (Ela vai memorizar para não repetir)
                </label>
                <textarea
                  rows={2}
                  value={feedbackText}
                  onChange={(e) => setFeedbackText(e.target.value)}
                  placeholder="Ex.: Não falou da função Tara e precisão de 1g; usou texto de utensílio comum."
                  className="w-full bg-white dark:bg-slate-950 border border-amber-300 dark:border-amber-800 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-commerce-orange"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowFeedbackBox(false)}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={!feedbackText.trim() || loadingPreview}
                    onClick={handleSubmitFeedback}
                    className="press-feedback px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold disabled:opacity-50"
                  >
                    Aprender e Regerar Texto
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Ações finais */}
          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              disabled={loadingPreview || generatingVideo || !narrationScript.trim()}
              onClick={() => onApproveGenerate(false)}
              className="press-feedback px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              title="Salva o roteiro aprovado no Estúdio sem renderizar no servidor (ideal para usar com Muse, Google Flow ou MP4 do PC)"
            >
              <Sparkles className="w-3.5 h-3.5 text-commerce-orange" />
              Salvar Roteiro e Abrir Estúdio (Muse / PC)
            </button>
            <button
              type="button"
              disabled={loadingPreview || generatingVideo || !narrationScript.trim()}
              onClick={() => onApproveGenerate(true)}
              className="press-feedback px-4 py-2.5 rounded-xl bg-commerce-orange hover:bg-orange-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Film className="w-4 h-4" />
              {generatingVideo ? "Gerando Vídeo..." : "Aprovar e Gerar Vídeo"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
