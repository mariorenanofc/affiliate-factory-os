"use client";

import React, { useState } from "react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Layers,
  Package,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Video,
  X,
} from "lucide-react";
import { mediaUrl } from "../lib/api";
import { formatarMoedaBRL } from "../lib/sanitization";
import type { CreativeJob, ProductItem } from "../types/domain";

interface ProductWorkspaceModalProps {
  product: ProductItem;
  creatives: CreativeJob[];
  generating: boolean;
  pushingAdb: boolean;
  onClose: () => void;
  onGenerateSafeVideo: (productId: number) => void;
  onPushAdb: (creativeId: number) => void;
  onOpenStudio: (creative: CreativeJob) => void;
  onAskCopilot: (prompt: string) => void;
  onRegisterExternal?: (
    productId: number,
    views: number,
    sales: number
  ) => Promise<void>;
  formatSeoCaption: (
    hook: string,
    title: string,
    hashtags: string,
    maxLen?: number
  ) => string;
}

type WorkspaceTab = "ficha" | "roteiro" | "video" | "publicar";

export function ProductWorkspaceModal({
  product,
  creatives,
  generating,
  pushingAdb,
  onClose,
  onGenerateSafeVideo,
  onPushAdb,
  onOpenStudio,
  onAskCopilot,
  onRegisterExternal,
  formatSeoCaption,
}: ProductWorkspaceModalProps) {
  const [tab, setTab] = useState<WorkspaceTab>("ficha");
  const [copiedKey, setCopiedKey] = useState("");
  const [showExtForm, setShowExtForm] = useState(false);
  const [extViews, setExtViews] = useState(0);
  const [extSales, setExtSales] = useState(0);
  const [savingExt, setSavingExt] = useState(false);

  const productCreatives = creatives.filter((c) => c.product_id === product.id);
  const latestCreative = productCreatives[0] || null;
  const netValue =
    product.net_commission ??
    product.price * (product.commission_rate / 100) * 0.89;

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(""), 1800);
    } catch {
      // ignore
    }
  };

  const seoCaption = latestCreative
    ? formatSeoCaption(
        latestCreative.hook,
        latestCreative.product_title,
        latestCreative.hashtags_shopee,
        150
      )
    : "";

  const shopeeSearchUrl = `https://shopee.com.br/search?keyword=${encodeURIComponent(
    product.title.split(/\s+/).slice(0, 5).join(" ")
  )}`;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[90vh] bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Cabeçalho encapsulado */}
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {product.image_url ? (
              <img
                src={product.image_url}
                alt={product.title}
                className="w-12 h-12 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                <Package className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300">
                  Pacote do Produto #{product.id}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                  {product.in_vitrine ? "Vitrine (80%)" : "Feed (20%)"}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                  {product.commission_rate}% (+{formatarMoedaBRL(netValue)} líq.)
                </span>
              </div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white truncate mt-1">
                {product.title}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Abas do Pacote */}
        <div className="px-5 pt-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-1.5">
          {[
            { id: "ficha" as const, label: "1. Ficha & Foto", icon: Package },
            { id: "roteiro" as const, label: "2. Roteiro & Voz", icon: FileText },
            { id: "video" as const, label: "3. Vídeo 9:16", icon: Video },
            { id: "publicar" as const, label: "4. Publicar (150c)", icon: Layers },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-t-xl border-b-2 transition ${
                  active
                    ? "border-commerce-orange text-commerce-orange bg-orange-50/50 dark:bg-orange-950/20"
                    : "border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Conteúdo da Aba */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {tab === "ficha" && (
            <div className="space-y-4">
              {!product.image_url ? (
                <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/20 p-4 flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="text-xs text-amber-900 dark:text-amber-200 space-y-1">
                    <p className="font-bold">
                      Atenção anti-Produto Irrelevante: foto oficial ainda não vinculada!
                    </p>
                    <p>
                      Edite o produto para colar a URL da foto real do anúncio antes de postar na Shopee Vídeo.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 flex items-center gap-3">
                  <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                  <p className="text-xs text-emerald-900 dark:text-emerald-200 font-semibold">
                    Foto oficial vinculada — o sistema mantém o produto visível no vídeo para evitar penalidade.
                  </p>
                </div>
              )}

              <div className="grid sm:grid-cols-3 gap-3">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5">
                  <div className="text-[11px] text-slate-500">Preço</div>
                  <div className="text-base font-extrabold font-mono text-slate-900 dark:text-white mt-0.5">
                    {formatarMoedaBRL(product.price)}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5">
                  <div className="text-[11px] text-slate-500">Score Oceano Azul</div>
                  <div className="text-base font-extrabold font-mono text-commerce-orange mt-0.5">
                    {product.blue_ocean_score}/99
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5">
                  <div className="text-[11px] text-slate-500">Vídeos Gerados</div>
                  <div className="text-base font-extrabold font-mono text-slate-900 dark:text-white mt-0.5">
                    {productCreatives.length}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <a
                  href={product.affiliate_url || shopeeSearchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-commerce-orange" />
                  {product.affiliate_url ? "Abrir Link de Afiliado" : "Buscar na Shopee"}
                </a>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onAskCopilot(
                      `Analise e sugira o melhor gancho 35-55+ para: ${product.title}`
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold"
                >
                  <Sparkles className="w-3.5 h-3.5 text-commerce-orange" />
                  Consultar Copiloto
                </button>
                {onRegisterExternal && (
                  <button
                    type="button"
                    onClick={() => setShowExtForm((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Já Publiquei Externamente
                  </button>
                )}
              </div>

              {showExtForm && onRegisterExternal && (
                <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 p-3.5 flex flex-wrap items-end gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-400">
                      Views atuais
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={extViews}
                      onChange={(e) => setExtViews(Number(e.target.value) || 0)}
                      className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-400">
                      Vendas
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={extSales}
                      onChange={(e) => setExtSales(Number(e.target.value) || 0)}
                      className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={savingExt}
                    onClick={async () => {
                      setSavingExt(true);
                      try {
                        await onRegisterExternal(product.id, extViews, extSales);
                        setShowExtForm(false);
                      } finally {
                        setSavingExt(false);
                      }
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold disabled:opacity-50"
                  >
                    {savingExt ? "Salvando..." : "Salvar Publicado"}
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === "roteiro" && (
            <div className="space-y-4">
              {!latestCreative ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-6 text-center space-y-3">
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Nenhum vídeo/roteiro gerado para este produto ainda.
                  </p>
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => onGenerateSafeVideo(product.id)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-commerce-orange text-white text-xs font-bold disabled:opacity-50"
                  >
                    <Video className="w-4 h-4" />
                    {generating ? "Gerando pacote..." : "Gerar Roteiro + Vídeo Seguro (3-Shots)"}
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
                    <div className="text-[11px] font-bold text-commerce-orange">
                      Gancho dos 3 primeiros segundos
                    </div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      {latestCreative.hook}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
                    <div className="text-[11px] font-bold text-slate-500">
                      Roteiro da Locução PT-BR
                    </div>
                    <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                      {latestCreative.narration_script}
                    </p>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={generating}
                      onClick={() => onGenerateSafeVideo(product.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-commerce-orange text-white text-xs font-bold disabled:opacity-50"
                    >
                      <Video className="w-3.5 h-3.5" />
                      {generating ? "Gerando..." : "Gerar Nova Versão Segura"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "video" && (
            <div className="space-y-4">
              {!latestCreative?.video_url ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-6 text-center space-y-3">
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Gere o MP4 vertical 9:16 seguro (com a foto oficial do produto) para visualizar aqui.
                  </p>
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => onGenerateSafeVideo(product.id)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-commerce-orange text-white text-xs font-bold disabled:opacity-50"
                  >
                    <Video className="w-4 h-4" />
                    {generating ? "Renderizando..." : "Gerar Vídeo 9:16 Agora"}
                  </button>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row gap-4 items-center">
                  <video
                    src={mediaUrl(latestCreative.video_url)}
                    controls
                    className="w-48 aspect-9/16 rounded-2xl border border-slate-200 dark:border-slate-700 bg-black"
                  />
                  <div className="flex-1 space-y-2.5 w-full">
                    <a
                      href={mediaUrl(latestCreative.video_url)}
                      download
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-commerce-orange text-white text-xs font-bold"
                    >
                      <Download className="w-4 h-4" />
                      Baixar MP4 ({latestCreative.duration_sec.toFixed(1)}s)
                    </a>
                    <button
                      type="button"
                      disabled={pushingAdb}
                      onClick={() => onPushAdb(latestCreative.id)}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200 disabled:opacity-50"
                    >
                      <Smartphone className="w-4 h-4 text-commerce-orange" />
                      {pushingAdb ? "Enviando..." : "Enviar p/ Celular (ADB)"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenStudio(latestCreative);
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200"
                    >
                      Abrir no Estúdio Completo
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "publicar" && (
            <div className="space-y-4">
              {!latestCreative ? (
                <p className="text-xs text-slate-500">
                  Gere o vídeo/roteiro na aba anterior para liberar o texto SEO travado em 150 caracteres.
                </p>
              ) : (
                <>
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        Descrição Shopee Vídeo ({seoCaption.length}/150)
                      </span>
                      <button
                        type="button"
                        onClick={() => void copyText("seo", seoCaption)}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold"
                      >
                        {copiedKey === "seo" ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copiar SEO
                          </>
                        )}
                      </button>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900 p-2.5 rounded-xl">
                      {seoCaption}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        Resposta automática (Direct / WhatsApp)
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText("dm", latestCreative.dm_reply_text)
                        }
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold"
                      >
                        {copiedKey === "dm" ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copiar DM
                          </>
                        )}
                      </button>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900 p-2.5 rounded-xl">
                      {latestCreative.dm_reply_text}
                    </p>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
