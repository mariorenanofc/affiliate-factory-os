"use client";

import React, { useState } from "react";
import dynamic from "next/dynamic";
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { CreativeJob } from "../types/domain";
import { mediaUrl } from "../lib/api";
import { DotMatrixLoader } from "./DotMatrixLoader";
import { ProductFidelityModal } from "./ProductFidelityModal";

const RemotionPreview = dynamic(
  () => import("./RemotionPreview").then((m) => m.RemotionPreview),
  { ssr: false }
);

interface StudioWorkspaceModalProps {
  creative: CreativeJob;
  onClose: () => void;
  creatingVariation: boolean;
  onCreateVariation: (jobId: number) => void;
  onRemoveCreative: (jobId: number) => void;
  queuedFlowClips: File[];
  onEnqueueFlowClips: (files: File[]) => void;
  onMoveFlowClip: (idx: number, delta: -1 | 1) => void;
  onRemoveFlowClip: (idx: number) => void;
  onClearFlowClips: () => void;
  attachingVideo: boolean;
  onAttachBaseVideo: (jobId: number, files: File[]) => void;
  pushingAdb: boolean;
  onPushToPhoneAdb: (jobId: number) => void;
  onSendLocalMp4ToShopee?: (jobId: number, file: File) => void;
  onConfirmPublished: (jobId: number) => void;
  viewsInput: number;
  onViewsInputChange: (v: number) => void;
  salesInput: number;
  onSalesInputChange: (v: number) => void;
  savingMetrics: boolean;
  onSaveMetrics: (jobId: number) => void;
  copiedField: string;
  onCopy: (key: string, text: string) => void;
  formatSeoCaption: (
    hook: string,
    title: string,
    hashtags: string,
    maxLen?: number
  ) => string;
}

export function StudioWorkspaceModal({
  creative,
  onClose,
  creatingVariation,
  onCreateVariation,
  onRemoveCreative,
  queuedFlowClips,
  onEnqueueFlowClips,
  onMoveFlowClip,
  onRemoveFlowClip,
  onClearFlowClips,
  attachingVideo,
  onAttachBaseVideo,
  pushingAdb,
  onPushToPhoneAdb,
  onSendLocalMp4ToShopee,
  onConfirmPublished,
  viewsInput,
  onViewsInputChange,
  salesInput,
  onSalesInputChange,
  savingMetrics,
  onSaveMetrics,
  copiedField,
  onCopy,
  formatSeoCaption,
}: StudioWorkspaceModalProps) {
  const [previewMode, setPreviewMode] = useState<"mp4" | "remotion">("mp4");
  const [showSafeZones, setShowSafeZones] = useState<boolean>(false);
  const [studioSubTab, setStudioSubTab] = useState<"publish" | "flow" | "extras">("publish");
  const [videoLoadError, setVideoLoadError] = useState<boolean>(false);
  const [fidelityModalOpen, setFidelityModalOpen] = useState<boolean>(false);
  const [fidelityState, setFidelityState] = useState<string>(creative.fidelity_state || "ficha_pendente");

  const prodRaw = creative.product_title
    .replace(
      /\b(lilo\s*&?\s*stitch|stitch|disney|pixar|marvel|spider-?man|homem[- ]aranha|batman|barbie|hello\s*kitty|pok[eé]mon|harry\s*potter|frozen|elsa|minnie|mickey|nike|adidas|apple|iphone|samsung|stanley|shopee)\b/gi,
      ""
    )
    .replace(/[-–—|()]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const prodShort = (prodRaw || "the product from the reference image").slice(0, 65);
  const rawScene1 = (creative.visual_prompt || "")
    .replace(
      /\b(lilo\s*&?\s*stitch|stitch|disney|pixar|marvel|spider-?man|homem[- ]aranha|batman|barbie|hello\s*kitty|pok[eé]mon|harry\s*potter|frozen|elsa|minnie|mickey|nike|adidas|apple|iphone|samsung|stanley|shopee)\b/gi,
      ""
    )
    .replace(/\s+/g, " ")
    .trim();
  const scene1Full = rawScene1.startsWith("STRICT REFERENCE FIDELITY")
    ? rawScene1
    : `STRICT REFERENCE FIDELITY: Keep the exact physical product (${prodShort}) from the attached reference photo unchanged (exact shape, colors, proportions, no invented logos). Style: 9:16 vertical UGC commercial, realistic warm lighting, crisp 4K focus, no on-screen text or watermarks. SCENE 1 (0-4s HOOK): ${rawScene1 || `Natural handheld push-in revealing ${prodShort} in a real home setting.`} Spoken hook: "${creative.hook}".`;
  const scene2Full = `CONTINUITY FROM SCENE 1 (exact same ${prodShort}, same lighting & environment). 9:16 vertical UGC, 4s, no text/watermarks. SCENE 2 (4-8s IN USE): Close-up of realistic hands actively operating and testing "${prodShort}" in its real-world use case, showing practical results.`;
  const scene3Full = `CONTINUITY FROM SCENE 1 (exact same ${prodShort}, same lighting & environment). 9:16 vertical UGC, 4s, no text/watermarks. SCENE 3 (8-12s DETAIL & PROOF): Macro orbital close-up highlighting the build quality, display/finish and complete "${prodShort}" ready for use.`;
  const allScenesFull = `GOAL: Create a 3-scene 9:16 vertical affiliate product showcase for "${prodShort}" using the attached reference image.\n\n[SCENE 1 - 0-4s]\n${scene1Full}\n\n[SCENE 2 - 4-8s]\n${scene2Full}\n\n[SCENE 3 - 8-12s]\n${scene3Full}`;

  const shopeeSeoCaption = formatSeoCaption(
    creative.hook,
    creative.product_title,
    creative.hashtags_shopee,
    150
  );
  const spokenScript = (creative.narration_script || "").trim() || creative.hook;
  const musePrompt = `Use o conector do Affiliate Factory para o produto "${creative.product_title}" (creative_id: ${creative.id}, product_id: ${creative.product_id}).\n1. Gere ou busque 3 takes curtos (9:16, 3-5s cada) específicos para "${prodShort}":\n\n[TAKE 1 - Gancho]\n${scene1Full}\n\n[TAKE 2 - Demonstração real de ${prodShort}]\n${scene2Full}\n\n[TAKE 3 - Detalhe e prova de ${prodShort}]\n${scene3Full}\n\n2. Aplique narração em PT-BR específica para "${prodShort}" seguindo este roteiro:\n"${spokenScript}"\n\n3. Agrupe os 3 takes + narração em um único MP4 vertical 9:16 (720x1280) e envie de volta para o criativo #${creative.id} via POST /api/creatives/${creative.id}/attach-video (campo 'file').`;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl w-full max-w-6xl max-h-[92vh] overflow-hidden shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho do Card Flutuante */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="w-4 h-4" />
              Vídeo validado para Shopee Vídeo, ML Clips e Reels
            </span>
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate mt-0.5">
              {creative.product_title}
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={creatingVariation}
              onClick={() => onCreateVariation(creative.id)}
              className="press-feedback inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-slate-900 dark:bg-white text-white dark:text-slate-900 disabled:opacity-50"
              title="Gera uma 2ª versão deste produto com gancho e roteiro inéditos (Teste A/B)"
            >
              {creatingVariation ? (
                <DotMatrixLoader label="Gerando A/B..." compact />
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5 text-commerce-orange" />
                  <span className="hidden sm:inline">Criar Variação A/B</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => onRemoveCreative(creative.id)}
              className="press-feedback text-slate-400 hover:text-red-600 p-2 rounded-xl border border-slate-200 dark:border-slate-700"
              title="Excluir vídeo selecionado"
              aria-label="Excluir vídeo selecionado"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="press-feedback text-slate-500 hover:text-slate-900 dark:hover:text-white p-2 rounded-xl border border-slate-200 dark:border-slate-700"
              aria-label="Fechar estúdio"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Corpo em 2 Colunas */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 lg:p-6 grid md:grid-cols-12 gap-6">
          {/* Coluna Esquerda: Player 9:16 */}
          <div className="md:col-span-5 xl:col-span-4 flex flex-col items-center space-y-3">
            <div className="flex w-full bg-slate-100 dark:bg-slate-900 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setPreviewMode("mp4")}
                className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition ${
                  previewMode === "mp4"
                    ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
                    : "text-slate-500"
                }`}
              >
                Vídeo MP4 Final
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode("remotion")}
                className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition ${
                  previewMode === "remotion"
                    ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
                    : "text-slate-500"
                }`}
              >
                Estúdio Interativo
              </button>
            </div>

            {previewMode === "mp4" && creative.video_url ? (
              videoLoadError ? (
                <div
                  className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 flex flex-col items-center justify-center text-center gap-3"
                  style={{ width: 288, height: 512 }}
                >
                  <p className="text-xs font-bold text-amber-800 dark:text-amber-200">
                    Arquivo MP4 não encontrado no cache do servidor.
                  </p>
                  <p className="text-[11px] text-amber-700 dark:text-amber-300 leading-relaxed">
                    O arquivo MP4 não está disponível no cache local do servidor. Use &ldquo;Escolher MP4 -&gt; Rascunho&rdquo; para subir do PC ou veja a prévia interativa.
                  </p>
                  <button
                    type="button"
                    onClick={() => setPreviewMode("remotion")}
                    className="press-feedback px-3 py-1.5 rounded-xl bg-commerce-orange text-white text-xs font-bold"
                  >
                    Abrir Estúdio Interativo
                  </button>
                </div>
              ) : (
                <video
                  key={creative.video_url}
                  src={mediaUrl(creative.video_url)}
                  controls
                  loop
                  onError={() => setVideoLoadError(true)}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 shadow-lg bg-black"
                  style={{ width: 288, height: 512, objectFit: "cover" }}
                />
              )
            ) : (
              <RemotionPreview
                productTitle={creative.product_title}
                hook={creative.hook}
                cutoutUrl={mediaUrl(creative.cutout_url)}
                sceneUrl={mediaUrl(creative.scene_url)}
                audioUrl={mediaUrl(creative.audio_url)}
                captions={creative.captions_json || []}
                durationSec={creative.duration_sec}
                dmKeyword={creative.dm_keyword}
                showSafeZoneGuides={showSafeZones}
              />
            )}

            {previewMode === "remotion" && (
              <button
                type="button"
                onClick={() => setShowSafeZones(!showSafeZones)}
                className="press-feedback text-xs font-semibold text-slate-600 dark:text-slate-300 hover:underline inline-flex items-center gap-1.5"
              >
                <Eye className="w-3.5 h-3.5" />
                {showSafeZones
                  ? "Ocultar margens dos botões"
                  : "Conferir área livre dos botões (Shopee/ML)"}
              </button>
            )}
          </div>

          {/* Coluna Direita: Sub-abas de Fluxo */}
          <div className="md:col-span-7 xl:col-span-8 space-y-4">
            {creative.render_engine?.startsWith("ffmpeg_3shot_studio") && (
              <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-2xl p-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <span>
                  <strong>Aviso de retenção:</strong> este vídeo usou foto animada (fallback). Para evitar baixa entrega na Shopee Vídeo, prefira gerar via <strong>Remix Viral</strong> ou suba um clipe real de 6–8s na aba <strong>Cenas &amp; Google Flow</strong>.
                </span>
              </div>
            )}

            {/* Sub-abas */}
            <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-2xl p-1.5">
              {(
                [
                  { id: "publish", label: "1. Baixar & Publicar" },
                  {
                    id: "flow",
                    label: `2. Cenas & Google Flow${
                      queuedFlowClips.length > 0 ? ` (${queuedFlowClips.length})` : ""
                    }`,
                  },
                  { id: "extras", label: "3. Direct IG & WhatsApp" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStudioSubTab(tab.id)}
                  className={`press-feedback flex-1 min-w-[140px] px-3 py-2 rounded-xl text-xs font-bold transition text-center ${
                    studioSubTab === tab.id
                      ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {studioSubTab === "flow" && (
              <div className="bg-orange-50/70 dark:bg-orange-950/20 border border-orange-200 dark:border-orange-900/50 rounded-2xl p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-orange-800 dark:text-orange-300">
                      ✨ Cenas Reais em Movimento (Google Flow / YouTube Create / CapCut)
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                      Gere 1 a 3 clipes curtos (3–5s cada) usando a foto do produto no Google Flow ou YouTube Create e suba todos juntos aqui — nós costuramos os cortes e aplicamos voz PT-BR + legendas!
                    </p>
                  </div>
                  {creative.render_engine === "hybrid_flow_ffmpeg" && (
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300">
                      Cenas aplicadas ✓
                    </span>
                  )}
                  {creative.render_engine === "omni_viral_remix" && (
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300">
                      Recriado de Vídeo Viral ✓
                    </span>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-mono bg-white dark:bg-slate-950/70 border border-orange-200/80 dark:border-slate-800 rounded-xl p-2.5 text-slate-700 dark:text-slate-300">
                    <span className="font-bold text-orange-700 dark:text-orange-400">
                      Cena 1 (Pontapé Inicial + Abertura):{" "}
                    </span>
                    {scene1Full}
                  </div>
                  <div className="grid sm:grid-cols-2 gap-1.5">
                    <div className="text-[11px] font-mono bg-white dark:bg-slate-950/70 border border-orange-200/80 dark:border-slate-800 rounded-xl p-2 text-slate-700 dark:text-slate-300 flex items-center justify-between gap-2">
                      <span className="truncate">
                        <strong className="text-orange-700 dark:text-orange-400">
                          Cena 2 (Uso):
                        </strong>{" "}
                        {scene2Full}
                      </span>
                      <button
                        type="button"
                        onClick={() => onCopy("flow_scene_2", scene2Full)}
                        className="shrink-0 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-sans text-[10px] font-bold"
                      >
                        {copiedField === "flow_scene_2" ? "Copiado ✓" : "Copiar"}
                      </button>
                    </div>
                    <div className="text-[11px] font-mono bg-white dark:bg-slate-950/70 border border-orange-200/80 dark:border-slate-800 rounded-xl p-2 text-slate-700 dark:text-slate-300 flex items-center justify-between gap-2">
                      <span className="truncate">
                        <strong className="text-orange-700 dark:text-orange-400">
                          Cena 3 (Detalhe):
                        </strong>{" "}
                        {scene3Full}
                      </span>
                      <button
                        type="button"
                        onClick={() => onCopy("flow_scene_3", scene3Full)}
                        className="shrink-0 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-sans text-[10px] font-bold"
                      >
                        {copiedField === "flow_scene_3" ? "Copiado ✓" : "Copiar"}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onCopy("flow_prompt", scene1Full)}
                    className="press-feedback bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    {copiedField === "flow_prompt" ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        Cena 1 copiada
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copiar Cena 1
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onCopy("flow_all_scenes", allScenesFull)}
                    className="press-feedback bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    {copiedField === "flow_all_scenes" ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        3 cenas copiadas
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copiar Tudo (3 Cenas)
                      </>
                    )}
                  </button>

                  <a
                    href="https://labs.google/fx/tools/flow"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="press-feedback bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    Abrir Google Flow
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>

                  <button
                    type="button"
                    onClick={() => onCopy("muse_3takes", musePrompt)}
                    className="press-feedback bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-300 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                    title="Copia os comandos prontos para o Muse gerar os 3 takes, agrupar e enviar de volta para este vídeo"
                  >
                    {copiedField === "muse_3takes" ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        Comando Muse copiado
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        Copiar Comando p/ Muse (3 Takes)
                      </>
                    )}
                  </button>

                  <label className="press-feedback cursor-pointer bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-3.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5" />
                    {queuedFlowClips.length > 0
                      ? "+ Adicionar clipes (.mp4)"
                      : "Selecionar 1 ou + clipes (.mp4)"}
                    <input
                      type="file"
                      multiple
                      accept="video/mp4,video/quicktime,video/webm"
                      className="sr-only"
                      onChange={(e) => {
                        const picked = e.target.files ? Array.from(e.target.files) : [];
                        onEnqueueFlowClips(picked);
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>

                {queuedFlowClips.length > 0 && (
                  <div className="bg-white dark:bg-slate-950/70 border border-orange-200 dark:border-slate-800 rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-800 dark:text-slate-200">
                        Ordem de montagem ({queuedFlowClips.length}/6 clipes)
                      </span>
                      <button
                        type="button"
                        onClick={onClearFlowClips}
                        className="text-[11px] font-semibold text-slate-500 hover:text-rose-600"
                      >
                        Limpar lista
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {queuedFlowClips.map((clipFile, idx) => (
                        <div
                          key={`${clipFile.name}-${idx}`}
                          className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="shrink-0 w-5 h-5 rounded-md bg-orange-600 text-white text-[11px] font-bold inline-flex items-center justify-center">
                              {idx + 1}
                            </span>
                            <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                              {clipFile.name}
                            </span>
                            <span className="shrink-0 text-[10px] text-slate-500">
                              {(clipFile.size / (1024 * 1024)).toFixed(1)} MB
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => onMoveFlowClip(idx, -1)}
                              title="Mover para cima"
                              className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px] font-bold disabled:opacity-35 hover:bg-white dark:hover:bg-slate-800"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              disabled={idx === queuedFlowClips.length - 1}
                              onClick={() => onMoveFlowClip(idx, 1)}
                              title="Mover para baixo"
                              className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px] font-bold disabled:opacity-35 hover:bg-white dark:hover:bg-slate-800"
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              onClick={() => onRemoveFlowClip(idx)}
                              title="Remover clipe"
                              className="px-2 py-0.5 rounded border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 text-[11px] font-bold hover:bg-rose-50 dark:hover:bg-rose-950/30"
                            >
                              ✕
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="pt-1 flex flex-wrap justify-end gap-2">
                      {onSendLocalMp4ToShopee && queuedFlowClips[0] && (
                        <button
                          type="button"
                          disabled={pushingAdb}
                          onClick={() =>
                            onSendLocalMp4ToShopee(creative.id, queuedFlowClips[0])
                          }
                          className="press-feedback border border-commerce-orange bg-white dark:bg-slate-900 text-commerce-orange px-3.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
                          title="Envia o clipe direto do PC para Rascunho na Shopee Vídeo sem usar o servidor da API"
                        >
                          <Smartphone className="w-3.5 h-3.5" />
                          {pushingAdb
                            ? "Enviando..."
                            : "Enviar 1º clipe direto p/ Rascunho"}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={attachingVideo}
                        onClick={() => onAttachBaseVideo(creative.id, queuedFlowClips)}
                        className="press-feedback bg-orange-600 hover:bg-orange-500 disabled:opacity-60 text-white px-4 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        {attachingVideo
                          ? "Costurando na ordem + aplicando voz..."
                          : `Costurar ${queuedFlowClips.length} ${
                              queuedFlowClips.length === 1 ? "clipe" : "clipes"
                            } na ordem + Aplicar voz e legendas`}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {studioSubTab === "publish" && (
              <>
                {creative.video_url && (
                  <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-slate-500">Passo 1 de 4</div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        Salvar o vídeo sem marca d&apos;água ({creative.duration_sec}s)
                      </div>
                      <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold mt-0.5">
                        ✓ Capa automática já inserida no Frame 0 do MP4
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {creative.scene_url && (
                        <a
                          href={mediaUrl(
                            creative.scene_url
                              .replace("/media/scenes/", "/media/covers/")
                              .replace("_scene.png", "_cover.png")
                          )}
                          download
                          target="_blank"
                          rel="noopener noreferrer"
                          className="press-feedback border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-bold px-3.5 py-2.5 rounded-xl text-xs inline-flex items-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Capa PNG
                        </a>
                      )}
                      <button
                        type="button"
                        disabled={pushingAdb}
                        onClick={() => onPushToPhoneAdb(creative.id)}
                        className="press-feedback border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-bold px-3.5 py-2.5 rounded-xl text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
                        title="Envia MP4 + Capa direto para /sdcard/Movies/AffiliateFactory no celular via USB"
                      >
                        <Smartphone className="w-3.5 h-3.5 text-commerce-orange" />
                        {pushingAdb ? "Enviando..." : "Enviar p/ Celular"}
                      </button>
                      <a
                        href={mediaUrl(creative.video_url)}
                        download
                        target="_blank"
                        rel="noopener noreferrer"
                        className="press-feedback bg-commerce-orange hover:bg-orange-700 text-white font-bold px-4 py-2.5 rounded-xl text-xs inline-flex items-center gap-1.5"
                      >
                        <Download className="w-4 h-4" />
                        Baixar MP4
                      </a>
                    </div>
                  </div>
                )}

                <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs">
                    <span className="font-extrabold">Fidelidade ao Produto:</span>{" "}
                    <span className="font-bold text-commerce-orange">{fidelityState}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFidelityModalOpen(true)}
                    className="px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold cursor-pointer"
                  >
                    Ficha, Prompt &amp; Auditoria
                  </button>
                </div>

                {onSendLocalMp4ToShopee && (
                  <div className="bg-orange-50/70 dark:bg-orange-950/25 border border-commerce-orange/30 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="text-xs">
                      <div className="font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Smartphone className="w-4 h-4 text-commerce-orange" />
                        Enviar MP4 direto do PC para Rascunho Shopee (sem depender do servidor da API)
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                        Selecione um vídeo pronto do seu computador para enviar via AffiliateFactory.exe direto ao celular com a legenda acima.
                      </p>
                    </div>
                    <label className="press-feedback cursor-pointer bg-commerce-orange hover:bg-orange-700 text-white font-bold px-3.5 py-2 rounded-xl text-xs inline-flex items-center gap-1.5 shrink-0">
                      <Smartphone className="w-3.5 h-3.5" />
                      {pushingAdb ? "Enviando..." : "Escolher MP4 -> Rascunho"}
                      <input
                        type="file"
                        accept="video/mp4,video/*"
                        disabled={pushingAdb}
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) onSendLocalMp4ToShopee(creative.id, f);
                          e.currentTarget.value = "";
                        }}
                      />
                    </label>
                  </div>
                )}

                <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-slate-500">
                        Passo 2 de 4 — Shopee Vídeo &amp; ML Clips
                      </div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        Copiar descrição com hashtags específicas (
                        <span className="font-mono text-emerald-700 dark:text-emerald-400">
                          {shopeeSeoCaption.length}/150
                        </span>
                        )
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onCopy("shopee", shopeeSeoCaption)}
                      className="press-feedback bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      {copiedField === "shopee" ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          Copiado
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copiar texto SEO
                        </>
                      )}
                    </button>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-950/60 p-2.5 rounded-xl border border-slate-200/70 dark:border-slate-800">
                    {shopeeSeoCaption}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    💡 <strong>Ao postar na Shopee:</strong> escolha uma música em alta, coloque o{" "}
                    <strong>volume da música em 0%</strong> (para ouvir nossa locução) e{" "}
                    <strong>
                      {creative.product_in_vitrine
                        ? "mantenha 'Adicionar à vitrine' marcado (80% nicho)."
                        : "desmarque 'Adicionar à vitrine' (20% avulso)."}
                    </strong>
                  </p>
                </div>

                <div className="pt-2 space-y-3 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">
                      Passo 4 de 4: registre sua constância e acompanhe views/vendas.
                    </span>
                    <button
                      type="button"
                      disabled={creative.status === "published"}
                      onClick={() => onConfirmPublished(creative.id)}
                      className="press-feedback bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold px-4 py-2 rounded-xl text-xs inline-flex items-center gap-1.5 shrink-0"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {creative.status === "published"
                        ? "Já registrado como publicado"
                        : "Confirmar que publiquei"}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      Views:
                      <input
                        type="number"
                        min="0"
                        value={viewsInput}
                        onChange={(e) => onViewsInputChange(Number(e.target.value))}
                        className="ml-1.5 w-20 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-mono"
                      />
                    </label>
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      Vendas:
                      <input
                        type="number"
                        min="0"
                        value={salesInput}
                        onChange={(e) => onSalesInputChange(Number(e.target.value))}
                        className="ml-1.5 w-16 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-mono"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={savingMetrics}
                      onClick={() => onSaveMetrics(creative.id)}
                      className="press-feedback ml-auto bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold px-3 py-1.5 rounded-lg text-xs"
                    >
                      {savingMetrics ? "Salvando..." : "Salvar métricas"}
                    </button>
                  </div>
                </div>
              </>
            )}

            {studioSubTab === "extras" && (
              <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-slate-500">
                      Passo 3 de 4 — Instagram Dark (Cookie de 7 dias)
                    </div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      Resposta pronta para quem comentar &quot;{creative.dm_keyword}&quot;
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onCopy(
                          "wpp",
                          `*${creative.product_title}*\n\n${creative.hook}\n\nConfira com segurança aqui:\n${creative.product_affiliate_url || "[SEU_LINK_AFILIADO]"}`
                        )
                      }
                      className="press-feedback bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      {copiedField === "wpp" ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          WhatsApp copiado
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copiar p/ WhatsApp
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onCopy("dm", creative.dm_reply_text)}
                      className="press-feedback bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      {copiedField === "dm" ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          Copiado
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copiar resposta
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {creative.dm_reply_text}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Rodapé Fixo de Atalho Rápido */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
            Atalho Rápido:
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {creative.video_url && (
              <a
                href={mediaUrl(creative.video_url)}
                download
                target="_blank"
                rel="noopener noreferrer"
                className="press-feedback bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-900 dark:text-white font-bold px-3 py-1.5 rounded-xl text-xs inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5 text-commerce-orange" />
                Baixar MP4
              </a>
            )}
            <button
              type="button"
              onClick={() => onCopy("shopee", shopeeSeoCaption)}
              className="press-feedback bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-900 dark:text-white font-bold px-3 py-1.5 rounded-xl text-xs inline-flex items-center gap-1.5"
            >
              {copiedField === "shopee" ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  SEO Copiado
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copiar SEO
                </>
              )}
            </button>
            <button
              type="button"
              disabled={creative.status === "published"}
              onClick={() => onConfirmPublished(creative.id)}
              className="press-feedback bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold px-3.5 py-1.5 rounded-xl text-xs inline-flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {creative.status === "published" ? "Publicado ✓" : "Confirmar Publicação"}
            </button>
          </div>
        </div>
      </div>
      {fidelityModalOpen && (
        <ProductFidelityModal
          productId={creative.product_id}
          creativeJobId={creative.id}
          productTitle={creative.product_title}
          productImageUrl={creative.product_image_url}
          initialFidelityState={fidelityState}
          onClose={() => setFidelityModalOpen(false)}
          onStateChanged={(st) => setFidelityState(st)}
        />
      )}
    </div>
  );
}
