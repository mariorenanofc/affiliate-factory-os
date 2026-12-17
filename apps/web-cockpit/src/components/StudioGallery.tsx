"use client";

import React, { useMemo, useState } from "react";
import {
  Filter,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Video,
  X,
} from "lucide-react";
import type { CreativeJob } from "../types/domain";
import { mediaUrl } from "../lib/api";
import { formatarNumeroPTBR, sanitizarTextoLivre } from "../lib/sanitization";
import { PaginationBar } from "./ui/UiPrimitives";

interface StudioGalleryProps {
  creatives: CreativeJob[];
  onSelectCreative: (job: CreativeJob) => void;
  onRemoveCreative: (jobId: number) => void;
  onNewProduct: () => void;
  onAskCopilot: (prompt: string) => void;
}

type StatusFilter = "ALL" | "ready" | "published";
type PlatformFilter = "ALL" | "shopee" | "mercadolivre";

export function StudioGallery({
  creatives,
  onSelectCreative,
  onRemoveCreative,
  onNewProduct,
  onAskCopilot,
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
          <div className="flex items-center gap-2 shrink-0">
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
                  Plataforma: {platformFilter === "shopee" ? "Shopee" : "Mercado Livre"}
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
                    {job.product_platform === "shopee" ? "Shopee" : "ML"} • {job.duration_sec}s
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
