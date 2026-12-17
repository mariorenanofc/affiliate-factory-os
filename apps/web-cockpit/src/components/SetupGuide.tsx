"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  Circle,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  PlugZap,
  Rocket,
  ShoppingBag,
  Sparkles,
  Tag,
  Video,
} from "lucide-react";
import { DotMatrixLoader } from "./DotMatrixLoader";
import { urlSegura } from "../lib/sanitization";
import type {
  SetupItem,
  SetupStatus,
  StationId,
  SystemSettings,
  VerifyKeyResult,
} from "../types/domain";

type Provider = "gemini" | "shopee" | "youtube";

interface SetupGuideProps {
  status: SetupStatus | null;
  settings: SystemSettings;
  onSettingsChange: (next: SystemSettings) => void;
  onSave: () => Promise<void>;
  saving: boolean;
  onVerify: (provider: Provider) => Promise<VerifyKeyResult>;
  onSetFlag: (key: "has_shopee_account" | "has_meli_account", value: "yes" | "no") => Promise<void>;
  onGoTo: (station: StationId) => void;
}

const FIELD_CLASS =
  "w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white";

export const SetupGuide: React.FC<SetupGuideProps> = ({
  status,
  settings,
  onSettingsChange,
  onSave,
  saving,
  onVerify,
  onSetFlag,
  onGoTo,
}) => {
  const [openId, setOpenId] = useState<string>("");
  const [showCompleted, setShowCompleted] = useState<boolean>(false);
  const [verifying, setVerifying] = useState<Provider | "">("");
  const [results, setResults] = useState<Partial<Record<Provider, VerifyKeyResult>>>({});

  if (!status) {
    return <DotMatrixLoader label="Verificando o que já está configurado..." />;
  }

  const total = status.items.length;
  const ready = status.items.filter((i) => i.done).length;
  const pendingItems = status.items.filter((i) => !i.done);
  const visibleItems = showCompleted ? status.items : pendingItems;
  const pct = Math.round((ready / total) * 100);

  const renderItemIcon = (id: string) => {
    switch (id) {
      case "engine":
        return (
          <span className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <Cpu className="w-4 h-4" />
          </span>
        );
      case "shopee_account":
        return (
          <span className="w-9 h-9 rounded-xl bg-orange-100 dark:bg-orange-950/60 text-commerce-orange flex items-center justify-center shrink-0">
            <ShoppingBag className="w-4 h-4" />
          </span>
        );
      case "shopee_api":
        return (
          <span className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
            <KeyRound className="w-4 h-4" />
          </span>
        );
      case "gemini":
        return (
          <span className="w-9 h-9 rounded-xl bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4" />
          </span>
        );
      case "meli":
        return (
          <span className="w-9 h-9 rounded-xl bg-yellow-100 dark:bg-yellow-950/60 text-yellow-700 dark:text-yellow-400 flex items-center justify-center shrink-0">
            <Tag className="w-4 h-4" />
          </span>
        );
      default:
        return (
          <span className="w-9 h-9 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
            <Video className="w-4 h-4" />
          </span>
        );
    }
  };

  const runVerify = async (provider: Provider) => {
    setVerifying(provider);
    try {
      const res = await onVerify(provider);
      setResults((prev) => ({ ...prev, [provider]: res }));
    } finally {
      setVerifying("");
    }
  };

  const renderResult = (provider: Provider) => {
    const r = results[provider];
    if (!r) return null;
    return (
      <p
        role="status"
        className={`text-sm font-medium mt-2 ${
          r.ok
            ? "text-emerald-700 dark:text-emerald-400"
            : "text-red-700 dark:text-red-400"
        }`}
      >
        {r.ok ? "✓ " : "✗ "}
        {r.message}
      </p>
    );
  };

  const renderTester = (provider: Provider) => (
    <div className="flex flex-wrap items-center gap-2 mt-3">
      <button
        type="button"
        onClick={() => void onSave().then(() => runVerify(provider))}
        disabled={verifying === provider || saving}
        className="press-feedback bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold px-4 py-2 rounded-xl text-sm inline-flex items-center gap-2 disabled:opacity-60"
      >
        <PlugZap className="w-4 h-4" />
        {verifying === provider ? (
          <DotMatrixLoader label="Testando..." compact />
        ) : (
          "Salvar e testar conexão"
        )}
      </button>
    </div>
  );

  const renderFields = (item: SetupItem) => {
    switch (item.id) {
      case "shopee_account":
        return (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() =>
                void onSetFlag(
                  "has_shopee_account",
                  item.done ? "no" : "yes"
                )
              }
              className="press-feedback bg-commerce-orange hover:bg-orange-700 text-white font-bold px-4 py-2.5 rounded-xl text-sm"
            >
              {item.done
                ? "Desmarcar (ainda não tenho)"
                : "Já tenho minha conta de afiliado aprovada"}
            </button>
          </div>
        );
      case "shopee_api":
        return (
          <div className="mt-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold mb-1">AppId</label>
                <input
                  type="text"
                  value={settings.shopee_app_id || ""}
                  onChange={(e) =>
                    onSettingsChange({ ...settings, shopee_app_id: e.target.value.trim() })
                  }
                  className={FIELD_CLASS}
                />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">AppSecret</label>
                <input
                  type="password"
                  value={settings.shopee_app_secret || ""}
                  onChange={(e) =>
                    onSettingsChange({ ...settings, shopee_app_secret: e.target.value.trim() })
                  }
                  className={FIELD_CLASS}
                />
              </div>
            </div>
            {renderTester("shopee")}
            {renderResult("shopee")}
          </div>
        );
      case "gemini":
        return (
          <div className="mt-4">
            <label className="block text-xs font-bold mb-1">Chave do Gemini</label>
            <input
              type="password"
              value={settings.gemini_api_key || ""}
              onChange={(e) =>
                onSettingsChange({ ...settings, gemini_api_key: e.target.value.trim() })
              }
              placeholder="Cole aqui a chave copiada do AI Studio"
              className={FIELD_CLASS}
            />
            {renderTester("gemini")}
            {renderResult("gemini")}
          </div>
        );
      case "youtube":
        return (
          <div className="mt-4">
            <label className="block text-xs font-bold mb-1">Chave do YouTube</label>
            <input
              type="password"
              value={settings.youtube_api_key || ""}
              onChange={(e) =>
                onSettingsChange({ ...settings, youtube_api_key: e.target.value.trim() })
              }
              className={FIELD_CLASS}
            />
            {renderTester("youtube")}
            {renderResult("youtube")}
          </div>
        );
      case "meli":
        return (
          <div className="mt-4">
            <label className="block text-xs font-bold mb-1">Etiqueta (tag) de afiliado</label>
            <input
              type="text"
              value={settings.meli_affiliate_tag || ""}
              onChange={(e) =>
                onSettingsChange({ ...settings, meli_affiliate_tag: e.target.value.trim() })
              }
              className={FIELD_CLASS}
            />
            <div className="mt-3">
              <button
                type="button"
                onClick={() => void onSave()}
                disabled={saving}
                className="press-feedback bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold px-4 py-2 rounded-xl text-sm"
              >
                {saving ? "Salvando..." : "Salvar etiqueta"}
              </button>
            </div>
          </div>
        );
      default:
        return null;
    }
  };

  return (
    <div className="space-y-6 animate-ease-out-enter">
      {/* Situação atual em uma frase clara */}
      <section className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="max-w-2xl">
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {status.can_start
                ? status.mode === "completo"
                  ? "Tudo configurado. Você está no modo completo."
                  : "Você já pode começar, no modo manual."
                : "Antes de começar, falta pouco."}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
              {status.can_start
                ? "No modo manual você cola o link do produto e informa a comissão. As chaves abaixo automatizam a busca e a geração."
                : `Para receber comissão você precisa de: ${status.required_pending.join(", ")}. Siga os passos abaixo.`}
            </p>
          </div>

          <div className="shrink-0 min-w-[200px]">
            <div className="flex justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              <span>Progresso</span>
              <span className="font-mono tabular-nums">
                {ready}/{total}
              </span>
            </div>
            <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full goal-progress-sheen transition-all duration-500"
                style={{ width: `${Math.max(6, pct)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Fluxo diário em cards visuais curtos */}
        <div className="mt-5 pt-5 border-t border-slate-100 dark:border-slate-800/80">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3">
            Fluxo diário recomendado
          </h3>
          <ol className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {status.daily_flow.map((line, idx) => (
              <li
                key={idx}
                className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 px-3 py-2.5 text-xs text-slate-700 dark:text-slate-300 leading-snug"
              >
                {line}
              </li>
            ))}
          </ol>
        </div>

        {(!status.can_start || pendingItems.length > 0) && (
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={!status.can_start}
              onClick={() => onGoTo("ideas")}
              className="press-feedback bg-commerce-orange hover:bg-orange-700 disabled:opacity-45 disabled:cursor-not-allowed text-white font-bold px-6 py-3 rounded-xl text-sm inline-flex items-center gap-2"
            >
              <Rocket className="w-4 h-4" />
              {status.can_start
                ? "Começar pela Etapa 1"
                : "Conclua os itens obrigatórios para liberar"}
            </button>
          </div>
        )}
      </section>

      {/* Barra de filtro para manter visualização limpa (oculta concluídos por padrão) */}
      <div className="flex items-center justify-between gap-3 px-1">
        <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {pendingItems.length > 0
            ? `Atividades pendentes (${pendingItems.length})`
            : "Todas as configurações concluídas ✓"}
        </span>
        {ready > 0 && (
          <button
            type="button"
            onClick={() => setShowCompleted((prev) => !prev)}
            className="press-feedback inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {showCompleted ? (
              <>
                <EyeOff className="w-3.5 h-3.5" />
                Ocultar concluídos ({ready})
              </>
            ) : (
              <>
                <Eye className="w-3.5 h-3.5" />
                Ver concluídos ({ready})
              </>
            )}
          </button>
        )}
      </div>

      {/* Checklist */}
      <section className="space-y-3">
        {visibleItems.map((item) => {
          const open = openId === item.id;
          return (
            <article
              key={item.id}
              className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl overflow-hidden transition-colors hover:border-slate-300 dark:hover:border-slate-700"
            >
              <button
                type="button"
                onClick={() => setOpenId(open ? "" : item.id)}
                aria-expanded={open}
                className="press-feedback w-full flex items-center gap-3.5 text-left p-5"
              >
                {renderItemIcon(item.id)}
                {item.done ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <Circle className="w-4 h-4 text-slate-400 shrink-0" />
                )}
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                      {item.title}
                    </span>
                    <span
                      className={`text-xs font-bold px-2 py-0.5 rounded-md ${
                        item.required
                          ? "bg-orange-100 dark:bg-orange-950/50 text-orange-800 dark:text-orange-300"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                      }`}
                    >
                      {item.required ? "Obrigatório" : "Opcional"}
                    </span>
                    {item.done && (
                      <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                        Pronto
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                    {item.why}
                  </p>
                </div>
                <ChevronDown
                  className={`w-5 h-5 text-slate-500 shrink-0 transition-transform ${
                    open ? "rotate-180" : ""
                  }`}
                />
              </button>

              {open && (
                <div className="px-5 pb-6 pt-1 border-t border-slate-100 dark:border-slate-800 animate-ease-out-enter">
                  <div className="grid sm:grid-cols-2 gap-3 mt-4">
                    <div className="bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/50 rounded-xl p-3.5 text-sm">
                      <div className="font-bold text-amber-900 dark:text-amber-300 mb-0.5">
                        Se eu não configurar
                      </div>
                      <p className="text-amber-950/90 dark:text-amber-200/90">
                        {item.without_it}
                      </p>
                    </div>
                    <div className="bg-emerald-50 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-900/50 rounded-xl p-3.5 text-sm">
                      <div className="font-bold text-emerald-900 dark:text-emerald-300 mb-0.5">
                        O que isso libera
                      </div>
                      <p className="text-emerald-950/90 dark:text-emerald-200/90">
                        {item.unlocks}
                      </p>
                    </div>
                  </div>

                  {item.steps.length > 0 && (
                    <div className="mt-5">
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-2">
                        Passo a passo
                      </h4>
                      <ol className="space-y-2">
                        {item.steps.map((step, idx) => (
                          <li key={idx} className="flex gap-3 text-sm text-slate-700 dark:text-slate-300">
                            <span className="w-6 h-6 rounded-full bg-slate-100 dark:bg-slate-800 font-mono text-xs font-bold flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <span className="leading-relaxed">{step}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}

                  {urlSegura(item.link) && (
                    <a
                      href={urlSegura(item.link)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="press-feedback mt-4 inline-flex items-center gap-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white font-bold px-4 py-2.5 rounded-xl text-sm"
                    >
                      {item.link_label}
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  )}

                  {renderFields(item)}
                </div>
              )}
            </article>
          );
        })}
      </section>
    </div>
  );
};
