"use client";

import React, { useMemo, useState } from "react";
import {
  Filter,
  Plus,
  Search,
  Smartphone,
  Sparkles,
  Trash2,
  Video,
  X,
} from "lucide-react";
import type { CreativeJob } from "../types/domain";
import { mediaUrl } from "../lib/api";
import type { AndroidAgentHealth, AndroidDraftResult } from "../lib/androidBridge";
import { formatarNumeroPTBR, sanitizarTextoLivre } from "../lib/sanitization";
import { PaginationBar } from "./ui/UiPrimitives";

interface StudioGalleryProps {
  creatives: CreativeJob[];
  onSelectCreative: (job: CreativeJob) => void;
  onRemoveCreative: (jobId: number) => void;
  onNewProduct: () => void;
  onAskCopilot: (prompt: string) => void;
  onSendToShopeeDraft: (job: CreativeJob) => void;
  pushingJobId?: number | null;
  androidHealth?: AndroidAgentHealth | null;
  onRefreshAndroidHealth?: () => void;
  androidFeedback?: AndroidDraftResult | null;
  onDismissAndroidFeedback?: () => void;
  pendingDraftSuggestionJob?: CreativeJob | null;
  onDismissDraftSuggestion?: () => void;
}

type StatusFilter = "ALL" | "ready" | "published";
type PlatformFilter =
  | "ALL"
  | "shopee"
  | "mercadolivre"
  | "amazon"
  | "aliexpress"
  | "tiktok"
  | "outros";

function formatPlatformLabel(platform?: string): string {
  switch ((platform || "").toLowerCase()) {
    case "shopee":
      return "Shopee";
    case "mercadolivre":
      return "Mercado Livre";
    case "amazon":
      return "Amazon";
    case "aliexpress":
      return "AliExpress";
    case "tiktok":
      return "TikTok Shop";
    default:
      return "Outra Loja";
  }
}

export function StudioGallery({
  creatives,
  onSelectCreative,
  onRemoveCreative,
  onNewProduct,
  onAskCopilot,
  onSendToShopeeDraft,
  pushingJobId = null,
  androidHealth = null,
  onRefreshAndroidHealth,
  androidFeedback = null,
  onDismissAndroidFeedback,
  pendingDraftSuggestionJob = null,
  onDismissDraftSuggestion,
}: StudioGalleryProps) {
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>("ALL");
  const [page, setPage] = useState<number>(1);
  const pageSize = 8;

  const filteredCreatives = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return creatives.filter((job) => {
      if (statusFilter === "published" && job.status !== "published") return false;
      if (statusFilter === "ready" && job.status === "published") return false;
      if (platformFilter !== "ALL" && job.product_platform !== platformFilter) return false;
      if (q && !job.product_title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [creatives, searchQuery, statusFilter, platformFilter]);

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    statusFilter !== "ALL" ||
    platformFilter !== "ALL";

  const clearAllFilters = () => {
    setSearchQuery("");
    setStatusFilter("ALL");
    setPlatformFilter("ALL");
  };

  return (
    <div className="space-y-4 animate-ease-out-enter">
      {/* Barra Superior + Filtros */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              Estúdio &amp; Vídeos ({creatives.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Clique em um card para abrir o player 9:16, prompts de cenas e publicação no card flutuante.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onRefreshAndroidHealth && (
              <button
                type="button"
                onClick={onRefreshAndroidHealth}
                title="Verificar conexão com o Conector Android Local (127.0.0.1:8765)"
                className={`press-feedback inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold ${
                  androidHealth?.device?.ok
                    ? "border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                    : androidHealth?.ok
                      ? "border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300"
                      : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300"
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                {androidHealth?.device?.ok
                  ? `Celular pronto (${androidHealth.device.serial})`
                  : androidHealth?.ok
                    ? "Conector ativo (aguardando USB)"
                    : "Conector Android offline"}
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onAskCopilot(
                  "Analise meus últimos vídeos gerados e sugira melhorias de retenção e gancho"
                )
              }
              className="press-feedback inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-slate-200 hover:border-commerce-orange"
            >
              <Sparkles className="w-3.5 h-3.5 text-commerce-orange" />
              Copiloto
            </button>
            <button
              type="button"
              onClick={onNewProduct}
              className="press-feedback inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-commerce-orange hover:bg-orange-700 text-white text-xs font-bold"
            >
              <Plus className="w-3.5 h-3.5" />
              Gerar novo
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(sanitizarTextoLivre(e.target.value, 100))}
              placeholder="Buscar vídeo ou produto..."
              className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pl-8 pr-3 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-commerce-orange"
            />
          </div>

          <div className="inline-flex bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: "ALL", label: "Todos" },
                { id: "ready", label: "Prontos p/ Postar" },
                { id: "published", label: "Publicados" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                  statusFilter === opt.id
                    ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
                    : "text-slate-500"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <select
            aria-label="Filtrar por plataforma"
            value={platformFilter}
            onChange={(e) => setPlatformFilter(e.target.value as PlatformFilter)}
            className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 outline-none focus:border-commerce-orange"
          >
            <option value="ALL">Todas as plataformas</option>
            <option value="shopee">Shopee</option>
            <option value="mercadolivre">Mercado Livre</option>
            <option value="amazon">Amazon</option>
            <option value="aliexpress">AliExpress</option>
            <option value="tiktok">TikTok Shop</option>
            <option value="outros">Outras Lojas</option>
          </select>
        </div>

        {/* Chips de Filtros Aplicados */}
        {hasActiveFilters && (
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500">
                <Filter className="w-3 h-3" />
                Filtros aplicados:
              </span>
              {searchQuery.trim() && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-orange-50 dark:bg-orange-950/40 text-commerce-orange border border-orange-200 dark:border-orange-900/50 text-[11px] font-bold"
                >
                  Busca: &quot;{searchQuery.trim()}&quot;
                  <X className="w-3 h-3" />
                </button>
              )}
              {statusFilter !== "ALL" && (
                <button
                  type="button"
                  onClick={() => setStatusFilter("ALL")}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-[11px] font-bold"
                >
                  Status: {statusFilter === "published" ? "Publicados" : "Prontos p/ Postar"}
                  <X className="w-3 h-3" />
                </button>
              )}
              {platformFilter !== "ALL" && (
                <button
                  type="button"
                  onClick={() => setPlatformFilter("ALL")}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-[11px] font-bold"
                >
                  Plataforma: {formatPlatformLabel(platformFilter)}
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-3">
              <span className="text-[11px] text-slate-500 font-mono">
                {filteredCreatives.length} de {creatives.length} vídeos
              </span>
              <button
                type="button"
                onClick={clearAllFilters}
                className="text-[11px] font-bold text-commerce-orange hover:underline"
              >
                Limpar filtros
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Fallback automático pós-vídeo pronto -> Enviar para Rascunho Shopee */}
      {pendingDraftSuggestionJob && pendingDraftSuggestionJob.video_url && (
        <div className="bg-orange-50 dark:bg-orange-950/35 border border-commerce-orange/40 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="space-y-1">
            <div className="text-xs font-extrabold text-commerce-orange uppercase tracking-wide flex items-center gap-1.5">
              <Smartphone className="w-4 h-4" />
              Próximo passo inteligente
            </div>
            <p className="text-sm font-bold text-slate-900 dark:text-white">
              Vídeo pronto para &ldquo;{pendingDraftSuggestionJob.product_title}&rdquo;! Deseja enviar para Rascunho na sua Shopee Vídeo automaticamente?
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              O Conector Android abre o scrcpy, sobe o MP4, cola a descrição com hashtags e salva em Rascunhos (sem publicar).
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={pushingJobId === pendingDraftSuggestionJob.id}
              onClick={() => onSendToShopeeDraft(pendingDraftSuggestionJob)}
              className="press-feedback px-3.5 py-2 rounded-xl bg-commerce-orange hover:bg-orange-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Smartphone className="w-3.5 h-3.5" />
              {pushingJobId === pendingDraftSuggestionJob.id
                ? "Enviando p/ Rascunho..."
                : "Sim, enviar para Rascunho"}
            </button>
            {onDismissDraftSuggestion && (
              <button
                type="button"
                onClick={onDismissDraftSuggestion}
                className="press-feedback px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-300"
              >
                Agora não (deixar Pronto)
              </button>
            )}
          </div>
        </div>
      )}

      {/* Retorno inteligente do Conector Android (login, USB, bloqueio, sucesso) */}
      {androidFeedback && (
        <div
          className={`rounded-2xl p-4 border flex items-start justify-between gap-3 ${
            androidFeedback.ok
              ? "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200"
              : "bg-red-50 dark:bg-red-950/30 border-red-300 dark:border-red-800 text-red-900 dark:text-red-200"
          }`}
        >
          <div className="space-y-1 text-xs">
            <div className="font-extrabold text-sm flex items-center gap-1.5">
              <Smartphone className="w-4 h-4" />
              {androidFeedback.ok
                ? "Rascunho enviado para o Shopee Vídeo"
                : `Atenção no celular (${androidFeedback.code})`}
            </div>
            <p className="leading-relaxed">{androidFeedback.message}</p>
          </div>
          {onDismissAndroidFeedback && (
            <button
              type="button"
              onClick={onDismissAndroidFeedback}
              className="p-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/10"
              aria-label="Fechar aviso"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Grade Limpa de Cards */}
      {filteredCreatives.length === 0 ? (
        <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-8 text-center space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {creatives.length === 0
              ? 'Você ainda não gerou vídeos. Escolha um produto na aba Produtos e clique em "Gerar Vídeo".'
              : "Nenhum vídeo encontrado com os filtros atuais."}
          </p>
          {hasActiveFilters ? (
            <button
              type="button"
              onClick={clearAllFilters}
              className="press-feedback bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold px-4 py-2 rounded-xl text-xs"
            >
              Limpar filtros
            </button>
          ) : (
            <button
              type="button"
              onClick={onNewProduct}
              className="press-feedback bg-commerce-orange text-white font-bold px-4 py-2.5 rounded-xl text-sm"
            >
              Escolher produto agora
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filteredCreatives.slice((page - 1) * pageSize, page * pageSize).map((job) => (
            <div
              key={job.id}
              onClick={() => onSelectCreative(job)}
              className="hover-lift group cursor-pointer bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 hover:border-commerce-orange/60 rounded-2xl p-3 flex flex-col justify-between gap-3 shadow-xs transition"
            >
              <div className="space-y-2.5">
                <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-900">
                  {job.product_image_url ? (
                    <img
                      src={mediaUrl(job.product_image_url)}
                      alt={job.product_title}
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-500">
                      <Video className="w-8 h-8" />
                    </div>
                  )}

                  <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/75 text-white text-[10px] font-bold font-mono">
                    {formatPlatformLabel(job.product_platform)} • {job.duration_sec}s
                  </span>

                  <span
                    className={`absolute top-2 right-2 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                      job.status === "published"
                        ? "bg-emerald-600 text-white"
                        : "bg-commerce-orange text-white"
                    }`}
                  >
                    {job.status === "published" ? "Publicado" : "Pronto"}
                  </span>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveCreative(job.id);
                    }}
                    title="Excluir este vídeo"
                    aria-label="Excluir este vídeo"
                    className="absolute bottom-2 right-2 p-1.5 rounded-lg bg-black/65 text-slate-200 hover:text-red-400 transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="space-y-1">
                  <h3 className="text-xs font-extrabold text-slate-900 dark:text-white line-clamp-2 leading-snug">
                    {job.product_title}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                    {formatarNumeroPTBR(job.views_count || 0)} views •{" "}
                    {formatarNumeroPTBR(job.sales_count || 0)} vendas
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectCreative(job);
                  }}
                  className="press-feedback w-full py-2 px-3 rounded-xl bg-commerce-orange hover:bg-orange-700 text-white text-xs font-bold text-center"
                >
                  Abrir Estúdio &amp; Ações
                </button>
                {job.video_url && (
                  <button
                    type="button"
                    disabled={pushingJobId === job.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSendToShopeeDraft(job);
                    }}
                    className="press-feedback w-full py-1.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:border-commerce-orange text-slate-800 dark:text-slate-200 text-[11px] font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                    title="Abre scrcpy, envia MP4, cola descrição com hashtags e salva em Rascunhos na Shopee"
                  >
                    <Smartphone className="w-3.5 h-3.5 text-commerce-orange" />
                    {pushingJobId === job.id
                      ? "Enviando Rascunho..."
                      : "Enviar Rascunho Shopee"}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        <PaginationBar
          page={page}
          pageSize={pageSize}
          totalItems={filteredCreatives.length}
          onPageChange={setPage}
          itemLabel="vídeos"
        />
        </div>
      )}
    </div>
  );
}
