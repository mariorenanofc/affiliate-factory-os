"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Bot,
  Check,
  Image as ImageIcon,
  Layout,
  MessageSquareText,
  Palette,
  Save,
  Sparkles,
  Upload,
} from "lucide-react";
import type {
  BotBehaviorSettings,
  DispatchTemplate,
  StoryTemplate,
  StoryTemplateColors,
} from "../types/domain";
import { apiFetch, API_BASE, getSwrCache, mediaUrl, setSwrCache } from "../lib/api";
import { extrairMensagemErro } from "../lib/sanitization";
import { DotMatrixLoader } from "./DotMatrixLoader";
import { ActionTooltip, SectionCard } from "./ui/UiPrimitives";

interface TemplatesStudioSectionProps {
  onNotify: (msg: string) => void;
}

const DEFAULT_COLORS: StoryTemplateColors = {
  product_name: "#0f172a",
  old_price: "#64748b",
  new_price: "#ea580c",
  price_bg: "#fff7ed",
  installment: "#1e293b",
};

const DEFAULT_BEHAVIOR: BotBehaviorSettings = {
  auto_coupon_flow: true,
  always_show_edit_dialog: false,
  disable_auto_coupon_apply: false,
  disable_post_group: false,
  use_raw_product_image: false,
  disable_unit_price: false,
  no_reuse_sales_trigger: false,
  no_reuse_extra_info: false,
  no_reuse_cached_title: false,
  auto_sales_trigger_ai: true,
};

const TEMPLATE_VARIABLES = [
  { token: "{{gatilho_de_venda}}", tip: "Frase curta de urgência ou prova social gerada pela IA." },
  { token: "{{titulo}}", tip: "Nome limpo do produto no anúncio." },
  { token: "{{preco_de}}", tip: "Preço antigo riscado (quando houver desconto)." },
  { token: "{{preco_por}}", tip: "Preço atual em oferta." },
  { token: "{{parcelamento}}", tip: "Parcelamento automático estimado." },
  { token: "{{frete}}", tip: "Aviso de Frete Grátis quando elegível." },
  { token: "{{cupom}}", tip: "Código do cupom ativo para o produto." },
  { token: "{{informacao_extra}}", tip: "Instrução extra (ex.: cupom do Shopee Vídeo)." },
  { token: "{{link_comissionado}}", tip: "Seu link de afiliado rastreado." },
  { token: "{{loja}}", tip: "Nome da loja (Shopee ou Mercado Livre)." },
  { token: "{{link_site_promos_pagina_inicial}}", tip: "Link da sua vitrine pública /ofertas." },
  { token: "{{link_comissionado_2}}", tip: "Link secundário / alternativo." },
];

export function TemplatesStudioSection({ onNotify }: TemplatesStudioSectionProps) {
  const [subTab, setSubTab] = useState<"dispatch" | "story" | "bot">("dispatch");
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);

  // Texto de disparo state
  const [storeKey, setStoreKey] = useState<string>("DEFAULT");
  const [dispatchTemplates, setDispatchTemplates] = useState<DispatchTemplate[]>([]);
  const [mode, setMode] = useState<"simple" | "advanced">("simple");
  const [titleEmoji, setTitleEmoji] = useState<string>("🛍️");
  const [ctaText, setCtaText] = useState<string>("👉Link p/ comprar:");
  const [priceBeforeEmoji, setPriceBeforeEmoji] = useState<string>("💸");
  const [priceAfterEmoji, setPriceAfterEmoji] = useState<string>("🚨");
  const [footerText, setFooterText] = useState<string>(
    "Promoção sujeita a alteração de preço e estoque."
  );
  const [rawTemplate, setRawTemplate] = useState<string>("");
  const [previewText, setPreviewText] = useState<string>("");

  // Story template state
  const [storyTemplates, setStoryTemplates] = useState<StoryTemplate[]>([]);
  const [storyVariant, setStoryVariant] = useState<"default" | "voltou" | "baixou">("default");
  const [storyLayout, setStoryLayout] = useState<"padrao" | "expandido" | "engajamento">("padrao");
  const [storyColors, setStoryColors] = useState<StoryTemplateColors>(DEFAULT_COLORS);
  const [storyBgUrl, setStoryBgUrl] = useState<string>("");
  const [uploadingBg, setUploadingBg] = useState<boolean>(false);

  // Bot behavior state
  const [behavior, setBehavior] = useState<BotBehaviorSettings>(DEFAULT_BEHAVIOR);
  const [shopeeExtraInfo, setShopeeExtraInfo] = useState<string>("");

  const applyDispatchToForm = useCallback((tpl: DispatchTemplate | undefined) => {
    if (!tpl) {
      setMode("simple");
      setTitleEmoji("🛍️");
      setCtaText("👉Link p/ comprar:");
      setPriceBeforeEmoji("💸");
      setPriceAfterEmoji("🚨");
      setFooterText("Promoção sujeita a alteração de preço e estoque.");
      setRawTemplate(
        "{{#gatilho_de_venda}}🔥 {{gatilho_de_venda}}\n\n{{/gatilho_de_venda}}🛍️ *{{titulo}}*\n{{#preco_de}}~{{preco_de}}~ {{/preco_de}}💸 *{{preco_por}}* 🚨\n{{#cupom}}🎟️ Use o cupom: *{{cupom}}*\n{{/cupom}}\n👉 *Compre aqui:* {{link_comissionado}}"
      );
      return;
    }
    setMode(tpl.mode === "advanced" ? "advanced" : "simple");
    setTitleEmoji(tpl.title_emoji || "🛍️");
    setCtaText(tpl.cta_text || "👉Link p/ comprar:");
    setPriceBeforeEmoji(tpl.price_before_emoji || "💸");
    setPriceAfterEmoji(tpl.price_after_emoji || "🚨");
    setFooterText(tpl.footer_text || "");
    setRawTemplate(tpl.raw_template || "");
  }, []);

  const applyStoryToForm = useCallback((tpl: StoryTemplate | undefined) => {
    if (!tpl) {
      setStoryLayout("padrao");
      setStoryColors(DEFAULT_COLORS);
      setStoryBgUrl("");
      return;
    }
    setStoryLayout(
      tpl.layout === "expandido" || tpl.layout === "engajamento"
        ? tpl.layout
        : "padrao"
    );
    try {
      const parsed = JSON.parse(tpl.colors_json || "{}") as Partial<StoryTemplateColors>;
      setStoryColors({ ...DEFAULT_COLORS, ...parsed });
    } catch {
      setStoryColors(DEFAULT_COLORS);
    }
    setStoryBgUrl(tpl.background_image_url || "");
  }, []);

  useEffect(() => {
    let active = true;
    type TemplatesCachePayload = {
      dtRes: { items: DispatchTemplate[] };
      stRes: { items: StoryTemplate[] };
      botRes: { behavior: Partial<BotBehaviorSettings>; shopee_video_extra_info: string };
    };
    const applyPayload = (data: TemplatesCachePayload) => {
      const dList = data.dtRes.items || [];
      const sList = data.stRes.items || [];
      setDispatchTemplates(dList);
      setStoryTemplates(sList);
      applyDispatchToForm(
        dList.find((t) => t.store_key === "DEFAULT") || dList[0]
      );
      applyStoryToForm(
        sList.find((t) => t.variant === "default") || sList[0]
      );
      setBehavior({ ...DEFAULT_BEHAVIOR, ...(data.botRes.behavior || {}) });
      setShopeeExtraInfo(data.botRes.shopee_video_extra_info || "");
    };

    const cached = getSwrCache<TemplatesCachePayload>("templates:all");
    if (cached) {
      applyPayload(cached);
      setLoading(false);
    }

    const loadAll = async () => {
      if (!cached) setLoading(true);
      try {
        const [dtRes, stRes, botRes] = await Promise.all([
          apiFetch<{ items: DispatchTemplate[] }>("/api/templates/dispatch"),
          apiFetch<{ items: StoryTemplate[] }>("/api/templates/story"),
          apiFetch<{
            behavior: Partial<BotBehaviorSettings>;
            shopee_video_extra_info: string;
          }>("/api/bot/settings"),
        ]);
        if (!active) return;
        const fresh: TemplatesCachePayload = { dtRes, stRes, botRes };
        setSwrCache("templates:all", fresh);
        applyPayload(fresh);
      } catch (err: unknown) {
        if (active && !cached) onNotify(extrairMensagemErro(err));
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadAll();
    return () => {
      active = false;
    };
  }, [applyDispatchToForm, applyStoryToForm, onNotify]);

  // Live preview do texto de disparo
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiFetch<{ preview: string }>(
          "/api/templates/dispatch/preview",
          {
            method: "POST",
            body: JSON.stringify({
              store_key: storeKey,
              mode,
              title_emoji: titleEmoji,
              cta_text: ctaText,
              price_before_emoji: priceBeforeEmoji,
              price_after_emoji: priceAfterEmoji,
              footer_text: footerText,
              raw_template: rawTemplate,
            }),
          }
        );
        if (active) setPreviewText(res.preview || "");
      } catch {
        // Silencioso durante digitação
      }
    }, 220);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    storeKey,
    mode,
    titleEmoji,
    ctaText,
    priceBeforeEmoji,
    priceAfterEmoji,
    footerText,
    rawTemplate,
  ]);

  const handleSaveDispatch = async () => {
    setSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; item: DispatchTemplate }>(
        "/api/templates/dispatch",
        {
          method: "PUT",
          body: JSON.stringify({
            profile_id: 1,
            store_key: storeKey,
            mode,
            title_emoji: titleEmoji,
            cta_text: ctaText,
            price_before_emoji: priceBeforeEmoji,
            price_after_emoji: priceAfterEmoji,
            footer_text: footerText,
            raw_template: rawTemplate,
          }),
        }
      );
      setDispatchTemplates((prev) => [
        ...prev.filter((i) => i.store_key !== res.item.store_key),
        res.item,
      ]);
      onNotify("Modelo de texto de disparo salvo!");
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveStory = async () => {
    setSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; item: StoryTemplate }>(
        "/api/templates/story",
        {
          method: "PUT",
          body: JSON.stringify({
            profile_id: 1,
            variant: storyVariant,
            layout: storyLayout,
            colors_json: storyColors,
            background_image_url: storyBgUrl,
          }),
        }
      );
      setStoryTemplates((prev) => [
        ...prev.filter((i) => i.variant !== res.item.variant),
        res.item,
      ]);
      onNotify("Template de Story salvo!");
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setSaving(false);
    }
  };

  const handleUploadBg = async (file: File | undefined) => {
    if (!file) return;
    setUploadingBg(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${API_BASE}/api/templates/story/upload-bg`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) throw new Error("Falha ao enviar fundo.");
      const data = (await res.json()) as { background_image_url: string };
      setStoryBgUrl(data.background_image_url);
      onNotify("Imagem de fundo carregada! Clique em Salvar Template.");
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setUploadingBg(false);
    }
  };

  const handleSaveBotSettings = async () => {
    setSaving(true);
    try {
      await apiFetch("/api/bot/settings", {
        method: "PUT",
        body: JSON.stringify({
          behavior,
          shopee_video_extra_info: shopeeExtraInfo,
        }),
      });
      onNotify("Ajustes do Bot e Shopee Vídeo salvos!");
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="py-16 flex justify-center">
        <DotMatrixLoader label="Carregando templates e ajustes do bot..." />
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-ease-out-enter">
      {/* Navegação por Sub-abas */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-2 shadow-xs flex flex-wrap items-center gap-1.5">
        {(
          [
            {
              id: "dispatch",
              label: "Texto de Disparo",
              icon: MessageSquareText,
              tip: "Configure como os textos saem no WhatsApp e Telegram.",
            },
            {
              id: "story",
              label: "Template de Stories (9:16)",
              icon: Palette,
              tip: "Escolha layout, cores e imagem de fundo dos Stories.",
            },
            {
              id: "bot",
              label: "Ajustes do Bot & Shopee Vídeo",
              icon: Bot,
              tip: "Controle cache, cupom automático e gatilho de venda por IA.",
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              title={tab.tip}
              className={`press-feedback flex-1 min-w-[180px] px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 transition ${
                active
                  ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-sm"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? "text-commerce-orange" : ""}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ABA 1: TEXTO DE DISPARO */}
      {subTab === "dispatch" && (
        <div className="grid lg:grid-cols-12 gap-5 items-start">
          <SectionCard className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  Construtor de Texto de Disparo
                  <ActionTooltip text="Define a estrutura automática das mensagens de oferta para WhatsApp e Telegram." />
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Personalize o modelo geral ou crie uma variação exclusiva por loja.
                </p>
              </div>
              <select
                aria-label="Loja do modelo"
                value={storeKey}
                onChange={(e) => {
                  const key = e.target.value;
                  setStoreKey(key);
                  const found =
                    dispatchTemplates.find((t) => t.store_key === key) ||
                    dispatchTemplates.find((t) => t.store_key === "DEFAULT");
                  applyDispatchToForm(found);
                }}
                className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-white"
              >
                <option value="DEFAULT">Modelo Geral (Todas as Lojas)</option>
                <option value="shopee">Somente Shopee</option>
                <option value="mercadolivre">Somente Mercado Livre</option>
              </select>
            </div>

            <label className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={mode === "advanced"}
                onChange={(e) => setMode(e.target.checked ? "advanced" : "simple")}
                className="w-4 h-4 rounded accent-orange-600"
              />
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Modo avançado — construir texto livremente com variáveis
              </span>
            </label>

            {mode === "simple" ? (
              <div className="grid sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Emoji do título
                  </label>
                  <input
                    type="text"
                    value={titleEmoji}
                    onChange={(e) => setTitleEmoji(e.target.value)}
                    className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Chamada pro clique (CTA)
                  </label>
                  <input
                    type="text"
                    value={ctaText}
                    onChange={(e) => setCtaText(e.target.value)}
                    className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Emoji antes do preço
                  </label>
                  <input
                    type="text"
                    value={priceBeforeEmoji}
                    onChange={(e) => setPriceBeforeEmoji(e.target.value)}
                    className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Emoji depois do preço
                  </label>
                  <input
                    type="text"
                    value={priceAfterEmoji}
                    onChange={(e) => setPriceAfterEmoji(e.target.value)}
                    className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Texto do rodapé
                  </label>
                  <textarea
                    rows={2}
                    value={footerText}
                    onChange={(e) => setFooterText(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-xs"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {TEMPLATE_VARIABLES.map((v) => (
                    <button
                      key={v.token}
                      type="button"
                      title={v.tip}
                      onClick={() => setRawTemplate((prev) => `${prev}${prev ? " " : ""}${v.token}`)}
                      className="press-feedback px-2.5 py-1 rounded-lg bg-orange-50 dark:bg-orange-950/40 border border-orange-200 dark:border-orange-900/50 text-commerce-orange font-mono text-[11px] font-bold hover:bg-orange-100"
                    >
                      {v.token}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={8}
                  value={rawTemplate}
                  onChange={(e) => setRawTemplate(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 text-xs font-mono leading-relaxed"
                />
                <p className="text-[11px] text-slate-500">
                  Dica: use <code>{"{{#cupom}}...{{/cupom}}"}</code> para exibir um bloco apenas quando houver valor.
                </p>
              </div>
            )}

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveDispatch()}
                className="press-feedback inline-flex items-center gap-2 bg-commerce-orange hover:bg-orange-700 text-white font-bold px-5 py-2.5 rounded-xl text-xs disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {saving ? "Salvando..." : "Salvar Modelo"}
              </button>
            </div>
          </SectionCard>

          {/* Prévia ao Vivo WhatsApp */}
          <SectionCard className="lg:col-span-5 space-y-3 bg-emerald-50/40 dark:bg-emerald-950/10">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold text-slate-900 dark:text-white">
                Pré-visualização no WhatsApp
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
                Tempo real
              </span>
            </div>
            <div className="bg-white dark:bg-[#0B141A] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm space-y-2">
              <div className="text-xs text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed font-sans">
                {previewText || "Carregando prévia..."}
              </div>
              <div className="text-[10px] text-right text-slate-400 flex items-center justify-end gap-1">
                <span>14:20</span>
                <Check className="w-3 h-3 text-sky-500" />
              </div>
            </div>
          </SectionCard>
        </div>
      )}

      {/* ABA 2: TEMPLATE DE STORIES */}
      {subTab === "story" && (
        <div className="grid lg:grid-cols-12 gap-5 items-start">
          <SectionCard className="lg:col-span-8 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  Editor de Template de Stories (9:16)
                  <ActionTooltip text="Personalize o visual automático dos Stories PNG gerados para Instagram e Status do WhatsApp." />
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Escolha o layout, cores e variações para quedas de preço ou retorno de estoque.
                </p>
              </div>
              <div className="inline-flex bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-800">
                {(
                  [
                    { id: "default", label: "Padrão" },
                    { id: "voltou", label: "Voltou" },
                    { id: "baixou", label: "Baixou" },
                  ] as const
                ).map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setStoryVariant(v.id);
                      applyStoryToForm(storyTemplates.find((s) => s.variant === v.id));
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                      storyVariant === v.id
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
                        : "text-slate-500"
                    }`}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 3 Layouts */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                Layout da Arte
              </label>
              <div className="grid sm:grid-cols-3 gap-3">
                {(
                  [
                    { id: "padrao", label: "Padrão", desc: "Equilíbrio entre foto, título e preço" },
                    { id: "expandido", label: "Expandido", desc: "Foto grande em destaque no topo" },
                    { id: "engajamento", label: "Engajamento", desc: "CTA estilo enquete no rodapé" },
                  ] as const
                ).map((lay) => (
                  <button
                    key={lay.id}
                    type="button"
                    onClick={() => setStoryLayout(lay.id)}
                    className={`hover-lift press-feedback text-left p-3.5 rounded-2xl border transition ${
                      storyLayout === lay.id
                        ? "border-commerce-orange bg-orange-50/60 dark:bg-orange-950/20"
                        : "border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40"
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900 dark:text-white">
                      <Layout className="w-3.5 h-3.5 text-commerce-orange" />
                      {lay.label}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      {lay.desc}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            {/* 5 Cores */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                Paleta de Cores (5 campos)
              </label>
              <div className="grid sm:grid-cols-3 gap-3">
                {(
                  [
                    { key: "product_name", label: "Nome do produto" },
                    { key: "old_price", label: "Preço antigo (de)" },
                    { key: "new_price", label: "Preço atual (por)" },
                    { key: "price_bg", label: "Fundo da caixa de preço" },
                    { key: "installment", label: "Texto parcelamento" },
                  ] as const
                ).map((c) => (
                  <div
                    key={c.key}
                    className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                  >
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 truncate">
                      {c.label}
                    </span>
                    <input
                      type="color"
                      value={storyColors[c.key]}
                      onChange={(e) =>
                        setStoryColors((prev) => ({ ...prev, [c.key]: e.target.value }))
                      }
                      className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Imagem de Fundo */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <label className="press-feedback cursor-pointer inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold">
                  <Upload className="w-3.5 h-3.5 text-commerce-orange" />
                  {uploadingBg ? "Enviando..." : "Subir Fundo (1080×1920)"}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={(e) => {
                      void handleUploadBg(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
                {storyBgUrl && (
                  <button
                    type="button"
                    onClick={() => setStoryBgUrl("")}
                    className="text-xs font-bold text-rose-600 hover:underline"
                  >
                    Remover fundo
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveStory()}
                className="press-feedback inline-flex items-center gap-2 bg-commerce-orange hover:bg-orange-700 text-white font-bold px-5 py-2.5 rounded-xl text-xs disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {saving ? "Salvando..." : "Salvar Template de Story"}
              </button>
            </div>
          </SectionCard>

          {/* Preview Conceitual do Story */}
          <SectionCard className="lg:col-span-4 flex flex-col items-center space-y-3">
            <span className="text-xs font-extrabold text-slate-900 dark:text-white">
              Prévia da Estrutura ({storyLayout})
            </span>
            <div
              className="w-[220px] h-[390px] rounded-2xl border border-slate-700 p-3 flex flex-col justify-between items-center relative overflow-hidden bg-slate-900 shadow-lg"
              style={
                storyBgUrl
                  ? {
                      backgroundImage: `url(${mediaUrl(storyBgUrl)})`,
                      backgroundSize: "cover",
                      backgroundPosition: "center",
                    }
                  : undefined
              }
            >
              <span className="px-3 py-1 rounded-full bg-commerce-orange text-white text-[9px] font-extrabold">
                {storyVariant === "voltou"
                  ? "VOLTOU AO ESTOQUE"
                  : storyVariant === "baixou"
                  ? "BAIXOU O PREÇO"
                  : "ACHADINHO SHOPEE"}
              </span>
              <div className="w-full bg-white rounded-2xl p-3 space-y-2 text-center shadow">
                <div
                  className={`w-full rounded-xl bg-slate-100 flex items-center justify-center ${
                    storyLayout === "expandido" ? "h-28" : "h-24"
                  }`}
                >
                  <ImageIcon className="w-7 h-7 text-slate-400" />
                </div>
                <div
                  className="text-[10px] font-extrabold line-clamp-2"
                  style={{ color: storyColors.product_name }}
                >
                  Lavadora de Alta Pressão Sem Fio
                </div>
                <div
                  className="rounded-xl py-1.5 px-2"
                  style={{ backgroundColor: storyColors.price_bg }}
                >
                  <div
                    className="text-[9px] line-through"
                    style={{ color: storyColors.old_price }}
                  >
                    De R$ 219,00
                  </div>
                  <div
                    className="text-sm font-black"
                    style={{ color: storyColors.new_price }}
                  >
                    R$ 159,00
                  </div>
                  <div
                    className="text-[8px] font-bold"
                    style={{ color: storyColors.installment }}
                  >
                    12x de R$ 13,25
                  </div>
                </div>
              </div>
              <span className="w-full py-1.5 rounded-full bg-commerce-orange text-white text-[9px] font-extrabold text-center">
                {storyLayout === "engajamento"
                  ? "ENQUETE: VOCÊ USARIA? 👇"
                  : "TOQUE NO LINK ABAIXO 👇"}
              </span>
            </div>
          </SectionCard>
        </div>
      )}

      {/* ABA 3: AJUSTES DO BOT & SHOPEE VÍDEO */}
      {subTab === "bot" && (
        <SectionCard className="space-y-5">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-commerce-orange" />
              Comportamento Automático do Bot &amp; IA
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Ajuste como os produtos são enriquecidos, cacheados e enviados para os seus grupos.
            </p>
          </div>

          <div className="grid md:grid-cols-2 gap-3">
            {(
              [
                {
                  key: "auto_sales_trigger_ai",
                  label: "Gatilho de venda automático via IA",
                  desc: "Gera automaticamente uma frase curta de prova social/urgência ao cadastrar ou ler o produto.",
                },
                {
                  key: "auto_coupon_flow",
                  label: "Cálculo automático de cupom",
                  desc: "Aplica automaticamente o melhor cupom compatível da loja.",
                },
                {
                  key: "use_raw_product_image",
                  label: "Usar foto limpa no texto de disparo",
                  desc: "Envia a foto original do produto no grupo e reserva a arte 9:16 apenas para Stories.",
                },
                {
                  key: "disable_unit_price",
                  label: "Ocultar preço por unidade",
                  desc: "Não exibe cálculo por unidade em kits ou pacotes.",
                },
                {
                  key: "no_reuse_sales_trigger",
                  label: "Não reutilizar gatilho do cache",
                  desc: "Força geração de um gatilho novo mesmo se o produto já existir.",
                },
                {
                  key: "no_reuse_cached_title",
                  label: "Sempre ler título atualizado da loja",
                  desc: "Ignora títulos antigos salvos quando o link for lido novamente.",
                },
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 cursor-pointer hover:border-orange-300/70 transition"
              >
                <input
                  type="checkbox"
                  checked={Boolean(behavior[item.key])}
                  onChange={(e) =>
                    setBehavior((prev) => ({ ...prev, [item.key]: e.target.checked }))
                  }
                  className="mt-0.5 w-4 h-4 rounded accent-orange-600"
                />
                <div className="space-y-0.5">
                  <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    {item.label}
                    <ActionTooltip text={item.desc} />
                  </div>
                </div>
              </label>
            ))}
          </div>

          <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
            <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              Informação extra ao gerar Shopee Vídeo
              <ActionTooltip text="Texto inserido automaticamente nas legendas/disparos de produtos da Shopee (ex.: instrução de cupom Shopee Vídeo)." />
            </label>
            <textarea
              rows={2}
              value={shopeeExtraInfo}
              onChange={(e) => setShopeeExtraInfo(e.target.value)}
              placeholder='Ex: Como comprar: aguarde aparecer "COMPRAR AGORA" e use o cupom SHOPEE VÍDEO'
              className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-xs"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveBotSettings()}
              className="press-feedback inline-flex items-center gap-2 bg-commerce-orange hover:bg-orange-700 text-white font-bold px-5 py-2.5 rounded-xl text-xs disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? "Salvando..." : "Salvar Ajustes"}
            </button>
          </div>
        </SectionCard>
      )}
    </div>
  );
}
