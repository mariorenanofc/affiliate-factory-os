"use client";

import React, { useEffect, useState } from "react";
import {
  Bot,
  CalendarClock,
  CheckCircle2,
  Clock,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Rocket,
  Save,
  Send,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";
import type {
  AutopilotRoutine,
  ProductItem,
  ScheduledDispatch,
} from "../types/domain";
import { apiFetch, getSwrCache, setSwrCache } from "../lib/api";
import {
  extrairMensagemErro,
  formatarDataPTBR,
  formatarMoedaBRL,
} from "../lib/sanitization";
import { DotMatrixLoader } from "./DotMatrixLoader";
import { ConnectAiMcpCard } from "./ConnectAiMcpCard";
import { DispatchGroupsPanel } from "./DispatchGroupsPanel";
import { ActionTooltip, PaginationBar, SectionCard } from "./ui/UiPrimitives";

interface AutomationSectionProps {
  products: ProductItem[];
  onNotify: (msg: string) => void;
}

interface MonitoringRuleItem {
  id: number;
  source_group_name: string;
  target_channel: string;
  active_start_hour: string;
  active_end_hour: string;
  is_active: number;
  captured_count: number;
}

export function AutomationSection({ products, onNotify }: AutomationSectionProps) {
  const [subTab, setSubTab] = useState<
    "groups" | "queue" | "autopilot" | "monitoring" | "telegram" | "connect"
  >("groups");
  const [selectedQueueIds, setSelectedQueueIds] = useState<number[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [queueLoadError, setQueueLoadError] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);

  // Fila de envios
  const [upcoming, setUpcoming] = useState<ScheduledDispatch[]>([]);
  const [failedItems, setFailedItems] = useState<ScheduledDispatch[]>([]);
  const [sentHistory, setSentHistory] = useState<ScheduledDispatch[]>([]);
  const [queueCounts, setQueueCounts] = useState<{
    pending_total: number;
    sent_today: number;
    failed_total: number;
  }>({ pending_total: 0, sent_today: 0, failed_total: 0 });
  const [brokenMediaIds, setBrokenMediaIds] = useState<Record<number, boolean>>({});
  const [expandedQueueIds, setExpandedQueueIds] = useState<Record<number, boolean>>({});
  const [channelFilter, setChannelFilter] = useState<"ALL" | "telegram" | "whatsapp_queue">("ALL");
  const [schedChannel, setSchedChannel] = useState<"telegram" | "whatsapp_queue">("telegram");
  const [schedProductId, setSchedProductId] = useState<string>("");
  const [schedText, setSchedText] = useState<string>("");
  const [schedTime, setSchedTime] = useState<string>("");

  // Piloto automático (rotinas)
  const [routines, setRoutines] = useState<AutopilotRoutine[]>([]);
  const [rotTitle, setRotTitle] = useState<string>("Ofertas do Dia 07h (Até R$ 100)");
  const [rotTime, setRotTime] = useState<string>("07:00");
  const [rotKeywords, setRotKeywords] = useState<string>("organizador, cozinha, limpeza");
  const [rotMaxPrice, setRotMaxPrice] = useState<number>(100);
  const [rotMinComm, setRotMinComm] = useState<number>(10);

  // Telegram Bot
  const [botConfigured, setBotConfigured] = useState<boolean>(false);
  const [botTokenInput, setBotTokenInput] = useState<string>("");
  const [channelIdInput, setChannelIdInput] = useState<string>("");
  const [telegramTestStatus, setTelegramTestStatus] = useState<string>("");

  // Monitorar Grupos
  const [monRules, setMonRules] = useState<MonitoringRuleItem[]>([]);
  const [monSourceName, setMonSourceName] = useState<string>("");
  const [monStartH, setMonStartH] = useState<string>("08:00");
  const [monEndH, setMonEndH] = useState<string>("22:00");
  const [mirrorText, setMirrorText] = useState<string>("");
  const [mirrorAutoSend, setMirrorAutoSend] = useState<boolean>(false);
  const [mcpTokenPreview, setMcpTokenPreview] = useState<string>("");
  const [freshMcpToken, setFreshMcpToken] = useState<string>("");
  const [historyPage, setHistoryPage] = useState<number>(1);
  const historyPageSize = 6;

  const loadAll = async () => {
    type SchedulerResponse = {
      upcoming: ScheduledDispatch[];
      failed?: ScheduledDispatch[];
      sent: ScheduledDispatch[];
      counts?: { pending_total: number; sent_today: number; failed_total: number };
    };
    type AutomationCachePayload = {
      schedRes: SchedulerResponse;
      rotRes: { items: AutopilotRoutine[] };
      botRes: { telegram_bot_configured: boolean; telegram_channel_id: string };
      monRes: { items: MonitoringRuleItem[] };
      mcpRes: { token_preview: string };
    };
    const cached = getSwrCache<AutomationCachePayload>("automation:all");
    setQueueLoadError("");
    if (cached) {
      setUpcoming(cached.schedRes.upcoming || []);
      setFailedItems(cached.schedRes.failed || []);
      setSentHistory(cached.schedRes.sent || []);
      setQueueCounts(
        cached.schedRes.counts || {
          pending_total: (cached.schedRes.upcoming || []).length,
          sent_today: 0,
          failed_total: (cached.schedRes.failed || []).length,
        }
      );
      setRoutines(cached.rotRes.items || []);
      setBotConfigured(Boolean(cached.botRes.telegram_bot_configured));
      setChannelIdInput(cached.botRes.telegram_channel_id || "");
      setMonRules(cached.monRes.items || []);
      setMcpTokenPreview(cached.mcpRes.token_preview || "");
      setLoading(false);
    } else {
      setLoading(true);
    }

    try {
      const [schedRes, rotRes, botRes, monRes, mcpRes] = await Promise.all([
        apiFetch<SchedulerResponse>("/api/scheduler"),
        apiFetch<{ items: AutopilotRoutine[] }>("/api/autopilot/routines"),
        apiFetch<{
          telegram_bot_configured: boolean;
          telegram_channel_id: string;
        }>("/api/bot/settings"),
        apiFetch<{ items: MonitoringRuleItem[] }>("/api/monitoring/rules"),
        apiFetch<{ token_preview: string }>("/api/mcp/info"),
      ]);
      setSwrCache<AutomationCachePayload>("automation:all", {
        schedRes,
        rotRes,
        botRes,
        monRes,
        mcpRes,
      });
      setUpcoming(schedRes.upcoming || []);
      setFailedItems(schedRes.failed || []);
      setSentHistory(schedRes.sent || []);
      setQueueCounts(
        schedRes.counts || {
          pending_total: (schedRes.upcoming || []).length,
          sent_today: 0,
          failed_total: (schedRes.failed || []).length,
        }
      );
      setRoutines(rotRes.items || []);
      setBotConfigured(Boolean(botRes.telegram_bot_configured));
      setChannelIdInput(botRes.telegram_channel_id || "");
      setMonRules(monRes.items || []);
      setMcpTokenPreview(mcpRes.token_preview || "");
    } catch (err: unknown) {
      const msg = extrairMensagemErro(err);
      setQueueLoadError(msg);
      if (!cached) onNotify(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleScheduleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const prod = products.find((p) => String(p.id) === schedProductId);
      const isoTarget = schedTime
        ? new Date(schedTime).toISOString()
        : new Date().toISOString();
      await apiFetch("/api/scheduler", {
        method: "POST",
        body: JSON.stringify({
          profile_id: 1,
          product_id: prod ? prod.id : null,
          channel: schedChannel,
          store_key: prod ? prod.platform : "shopee",
          payload_text:
            schedText.trim() ||
            (prod
              ? `🔥 ${prod.title}\n💰 ${formatarMoedaBRL(prod.price)}\n👉 ${prod.affiliate_url || prod.original_url}`
              : ""),
          media_url: prod ? prod.image_url : "",
          scheduled_for: isoTarget,
        }),
      });
      setSchedText("");
      setSchedTime("");
      onNotify("Envio agendado na fila!");
      await loadAll();
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSendNow = async (id: number) => {
    setBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; error?: string }>(
        `/api/scheduler/${id}/send-now`,
        { method: "POST" }
      );
      onNotify(res.ok ? "Disparo executado!" : res.error || "Falha ao enviar.");
      await loadAll();
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDispatch = async (id: number) => {
    try {
      await apiFetch(`/api/scheduler/${id}`, { method: "DELETE" });
      setUpcoming((p) => p.filter((x) => x.id !== id));
      setFailedItems((p) => p.filter((x) => x.id !== id));
      setSentHistory((p) => p.filter((x) => x.id !== id));
      onNotify("Item removido da fila.");
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    }
  };

  const handleCreateRoutine = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch("/api/autopilot/routines", {
        method: "POST",
        body: JSON.stringify({
          profile_id: 1,
          title: rotTitle,
          cron_time: rotTime,
          niche_keywords: rotKeywords,
          max_price_brl: rotMaxPrice,
          min_commission_pct: rotMinComm,
          target_channel: "telegram",
        }),
      });
      onNotify("Rotina automática criada!");
      await loadAll();
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRoutine = async (rt: AutopilotRoutine) => {
    try {
      await apiFetch(`/api/autopilot/routines/${rt.id}`, {
        method: "PUT",
        body: JSON.stringify({ is_active: rt.is_active !== 1 }),
      });
      await loadAll();
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    }
  };

  const handleRunRoutineNow = async (id: number) => {
    setBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; dispatches_created: number }>(
        `/api/autopilot/routines/${id}/run-now`,
        { method: "POST" }
      );
      onNotify(
        `Rotina executada! ${res.dispatches_created || 0} oferta(s) processada(s).`
      );
      await loadAll();
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTelegram = async () => {
    setBusy(true);
    try {
      await apiFetch("/api/bot/settings", {
        method: "PUT",
        body: JSON.stringify({
          telegram_bot_token: botTokenInput || undefined,
          telegram_channel_id: channelIdInput,
        }),
      });
      setBotTokenInput("");
      onNotify("Configurações do Bot do Telegram salvas!");
      await loadAll();
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTestTelegram = async () => {
    setBusy(true);
    setTelegramTestStatus("");
    try {
      const res = await apiFetch<{ ok: boolean; detail: string }>(
        "/api/telegram/test",
        { method: "POST" }
      );
      setTelegramTestStatus(res.detail);
      onNotify(res.detail);
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePollTelegram = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; processed: number }>(
        "/api/telegram/poll",
        { method: "POST" }
      );
      onNotify(
        `Verificação concluída: ${res.processed || 0} link(s) processado(s) do bot.`
      );
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateMonRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch("/api/monitoring/rules", {
        method: "POST",
        body: JSON.stringify({
          profile_id: 1,
          source_group_name: monSourceName,
          target_channel: "telegram",
          active_start_hour: monStartH,
          active_end_hour: monEndH,
        }),
      });
      setMonSourceName("");
      onNotify("Regra de monitoramento criada!");
      await loadAll();
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  const handleProcessMirrorMessage = async () => {
    if (!mirrorText.trim()) return;
    setBusy(true);
    try {
      await apiFetch("/api/monitoring/process-message", {
        method: "POST",
        body: JSON.stringify({
          message_text: mirrorText,
          rule_id: monRules[0]?.id || null,
          auto_send: mirrorAutoSend,
        }),
      });
      setMirrorText("");
      onNotify("Oferta espelhada, convertida com seu template e adicionada à fila!");
      await loadAll();
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="py-16 flex justify-center">
        <DotMatrixLoader label="Carregando fila de envios e piloto automático..." />
      </div>
    );
  }

  const filterFn = (i: ScheduledDispatch) =>
    channelFilter === "ALL" || i.channel === channelFilter;

  return (
    <div className="space-y-5 animate-ease-out-enter">
      {/* Sub-abas */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-2 shadow-xs flex flex-wrap items-center gap-1.5">
        {(
          [
            {
              id: "groups",
              label: "Grupos de Disparo",
              icon: Zap,
            },
            {
              id: "queue",
              label: `Fila de Envios (${queueCounts.pending_total || upcoming.length})`,
              icon: CalendarClock,
            },
            {
              id: "autopilot",
              label: `Piloto Automático (${routines.length})`,
              icon: Rocket,
            },
            {
              id: "monitoring",
              label: `Monitorar Grupos (${monRules.length})`,
              icon: Radio,
            },
            {
              id: "telegram",
              label: "Bot do Telegram",
              icon: Bot,
            },
            {
              id: "connect",
              label: "Conectar IA (MCP) & Extensão",
              icon: Sparkles,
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
              className={`press-feedback flex-1 min-w-[160px] px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 transition ${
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

      {/* ABA 0: GRUPOS DE DISPARO (FASE 1) */}
      {subTab === "groups" && (
        <DispatchGroupsPanel
          onNotify={onNotify}
          onQueueChanged={() => void loadAll()}
        />
      )}

      {/* ABA 1: FILA DE ENVIOS */}
      {subTab === "queue" && (
        <div className="grid lg:grid-cols-12 gap-5 items-start">
          <SectionCard className="lg:col-span-5 space-y-4">
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              Agendar Envio
              <ActionTooltip text="Programa uma oferta ou mensagem para sair no horário escolhido." />
            </h3>
            <form onSubmit={(e) => void handleScheduleDispatch(e)} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={schedChannel}
                  onChange={(e) =>
                    setSchedChannel(e.target.value as "telegram" | "whatsapp_queue")
                  }
                  className="h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs font-bold"
                >
                  <option value="telegram">Telegram</option>
                  <option value="whatsapp_queue">Fila WhatsApp</option>
                </select>
                <input
                  type="datetime-local"
                  value={schedTime}
                  onChange={(e) => setSchedTime(e.target.value)}
                  className="h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
                />
              </div>

              <select
                value={schedProductId}
                onChange={(e) => {
                  const idStr = e.target.value;
                  setSchedProductId(idStr);
                  const prod = products.find((p) => String(p.id) === idStr);
                  if (prod) {
                    setSchedText(
                      `🔥 *${prod.title}*\n💰 Por ${formatarMoedaBRL(prod.price)}\n👉 ${prod.affiliate_url || prod.original_url}`
                    );
                  }
                }}
                className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
              >
                <option value="">Escolher produto salvo (opcional)...</option>
                {products.slice(0, 40).map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.title.slice(0, 55)} ({formatarMoedaBRL(p.price)})
                  </option>
                ))}
              </select>

              <textarea
                rows={4}
                required
                value={schedText}
                onChange={(e) => setSchedText(e.target.value)}
                placeholder="Mensagem da oferta ou aviso para o grupo..."
                className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="press-feedback w-full py-2.5 rounded-xl bg-commerce-orange hover:bg-orange-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                Agendar na Fila
              </button>
            </form>
          </SectionCard>

          <SectionCard className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Linha do Tempo (PRÓXIMOS &amp; ÚLTIMAS 48H)
              </h4>
              <div className="inline-flex bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-800">
                {(
                  [
                    { id: "ALL", label: "Todos" },
                    { id: "telegram", label: "Telegram" },
                    { id: "whatsapp_queue", label: "WhatsApp" },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setChannelFilter(c.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                      channelFilter === c.id
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs"
                        : "text-slate-500"
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-commerce-orange">
                  PRÓXIMOS (em ordem de saída)
                </div>
                {selectedQueueIds.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch("/api/scheduler/batch-action", {
                          method: "POST",
                          body: JSON.stringify({ action: "approve", ids: selectedQueueIds }),
                        });
                        setSelectedQueueIds([]);
                        onNotify("Itens selecionados aprovados para disparo!");
                        await loadAll();
                      }}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold cursor-pointer"
                    >
                      Aprovar ({selectedQueueIds.length})
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch("/api/scheduler/batch-action", {
                          method: "POST",
                          body: JSON.stringify({ action: "remove", ids: selectedQueueIds }),
                        });
                        setSelectedQueueIds([]);
                        onNotify("Itens removidos da fila.");
                        await loadAll();
                      }}
                      className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                    >
                      Remover ({selectedQueueIds.length})
                    </button>
                  </div>
                )}
              </div>
              {queueLoadError && upcoming.length === 0 ? (
                <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800 dark:text-rose-200">
                  <span>Erro ao carregar a fila: {queueLoadError}</span>
                  <button
                    type="button"
                    onClick={() => void loadAll()}
                    className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
                  >
                    Tentar novamente
                  </button>
                </div>
              ) : upcoming.filter(filterFn).length === 0 ? (
                <p className="text-xs text-slate-500 py-2">Nenhum envio pendente.</p>
              ) : (
                upcoming.filter(filterFn).map((d) => (
                  <div
                    key={d.id}
                    className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex items-start justify-between gap-3"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={selectedQueueIds.includes(d.id)}
                        onChange={(e) =>
                          setSelectedQueueIds((prev) =>
                            e.target.checked ? [...prev, d.id] : prev.filter((x) => x !== d.id)
                          )
                        }
                        className="mt-1"
                      />
                      {d.media_url && !brokenMediaIds[d.id] ? (
                        <img
                          src={d.media_url}
                          alt=""
                          onError={() =>
                            setBrokenMediaIds((prev) => ({ ...prev, [d.id]: true }))
                          }
                          className="w-10 h-10 rounded-lg object-cover border border-slate-300 dark:border-slate-700 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-slate-200 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 flex items-center justify-center text-[10px] font-bold text-slate-500 shrink-0">
                          IMG
                        </div>
                      )}
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold text-slate-500">
                          <Clock className="w-3 h-3 text-commerce-orange" />
                          <span>{formatarDataPTBR(d.scheduled_for)}</span>
                          <span className="uppercase">{d.channel}</span>
                          {d.target_group && (
                            <span className="text-slate-600 dark:text-slate-300 truncate max-w-[200px]">
                              → {d.target_group}
                            </span>
                          )}
                          <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[9px] uppercase">
                            {d.status === "pending_approval"
                              ? "Aguardando Aprovação"
                              : d.status === "pending"
                              ? d.is_due
                                ? "Na vez • pronto para envio"
                                : "Agendado • aguarda horário"
                              : d.status}
                          </span>
                        </div>
                        <p
                          className={`text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words ${
                            expandedQueueIds[d.id] ? "" : "line-clamp-3"
                          }`}
                        >
                          {d.payload_text}
                        </p>
                        {(() => {
                          const links = d.payload_text.match(/https?:\/\/[^\s]+/g) || [];
                          const firstLink = links[0] ? links[0].replace(/[.,);!]+$/, "") : "";
                          return (
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedQueueIds((prev) => ({ ...prev, [d.id]: !prev[d.id] }))
                                }
                                className="text-[11px] font-bold text-orange-500 hover:underline cursor-pointer"
                              >
                                {expandedQueueIds[d.id] ? "Recolher texto" : "Ver texto completo e link"}
                              </button>
                              {firstLink && (
                                <a
                                  href={firstLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[11px] font-semibold text-sky-500 hover:underline truncate max-w-[260px]"
                                  title={firstLink}
                                >
                                  Conferir link ↗ ({firstLink})
                                </a>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSendNow(d.id)}
                        title="Disparar agora"
                        className="p-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900"
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteDispatch(d.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {failedItems.filter(filterFn).length > 0 && (
              <div className="space-y-2 pt-3 border-t border-rose-200/80 dark:border-rose-900/40">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-rose-700 dark:text-rose-300">
                    Falhas &amp; Expirados ({failedItems.filter(filterFn).length})
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const ids = failedItems.filter(filterFn).map((x) => x.id);
                          await apiFetch("/api/scheduler/batch-action", {
                            method: "POST",
                            body: JSON.stringify({ action: "retry", ids }),
                          });
                          onNotify("Itens reenfileirados para novo envio.");
                          await loadAll();
                        } catch (err: unknown) {
                          onNotify(extrairMensagemErro(err));
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer"
                    >
                      Tentar todas de novo
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const ids = failedItems.filter(filterFn).map((x) => x.id);
                          await apiFetch("/api/scheduler/batch-action", {
                            method: "POST",
                            body: JSON.stringify({ action: "remove", ids }),
                          });
                          onNotify("Falhas removidas da fila.");
                          await loadAll();
                        } catch (err: unknown) {
                          onNotify(extrairMensagemErro(err));
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                    >
                      Remover todas
                    </button>
                  </div>
                </div>
                {failedItems.filter(filterFn).map((d) => (
                  <div
                    key={d.id}
                    className="p-3 rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/50 dark:bg-rose-950/20 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {d.media_url && !brokenMediaIds[d.id] ? (
                        <img
                          src={d.media_url}
                          alt=""
                          onError={() =>
                            setBrokenMediaIds((prev) => ({ ...prev, [d.id]: true }))
                          }
                          className="w-10 h-10 rounded-lg object-cover border border-rose-200 dark:border-rose-800 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-rose-100 dark:bg-rose-900/40 border border-rose-200 dark:border-rose-800 flex items-center justify-center text-[10px] font-bold text-rose-500 shrink-0">
                          IMG
                        </div>
                      )}
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                          <span className="text-rose-700 dark:text-rose-300 uppercase">
                            {d.status === "expired" ? "Expirado (TTL)" : "Falhou"}
                          </span>
                          <span className="uppercase text-slate-500">{d.channel}</span>
                          <span className="text-slate-500">
                            {formatarDataPTBR(d.last_attempt_at || d.created_at)}
                          </span>
                        </div>
                        <p className="text-slate-800 dark:text-slate-200 line-clamp-1">
                          {d.payload_text}
                        </p>
                        <p className="text-[11px] text-rose-700 dark:text-rose-300">
                          {d.error_message || "Falha no envio anterior."}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await apiFetch("/api/scheduler/batch-action", {
                              method: "POST",
                              body: JSON.stringify({ action: "retry", ids: [d.id] }),
                            });
                            onNotify("Item reenfileirado.");
                            await loadAll();
                          } catch (err: unknown) {
                            onNotify(extrairMensagemErro(err));
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="px-2 py-1 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[10px] font-bold cursor-pointer"
                      >
                        Tentar de novo
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteDispatch(d.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-600"
                        title="Remover falha"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2 pt-3 border-t border-slate-200/80 dark:border-white/[0.08]">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Enviados nas últimas 48h
              </div>
              {sentHistory.filter(filterFn).length === 0 ? (
                <p className="text-xs text-slate-500 py-2">
                  Nenhum disparo registrado nas últimas 48 horas.
                </p>
              ) : (
                <>
                {sentHistory
                  .filter(filterFn)
                  .slice((historyPage - 1) * historyPageSize, historyPage * historyPageSize)
                  .map((d) => (
                  <div
                    key={d.id}
                    className="p-3 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#11141c] flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[10px] font-semibold">
                        <CheckCircle2
                          className={`w-3.5 h-3.5 ${
                            d.status === "sent" ? "text-emerald-600" : "text-rose-600"
                          }`}
                        />
                        <span>
                          {d.status === "sent"
                            ? d.origin === "manual_direct"
                              ? "Publicado manualmente"
                              : "Enviado"
                            : d.status === "expired"
                            ? "Expirado (TTL)"
                            : "Falhou"}
                        </span>
                        <span className="text-slate-500">
                          {formatarDataPTBR(d.sent_at || d.created_at)}
                        </span>
                        {d.target_group && (
                          <span className="text-slate-500 font-normal truncate max-w-[220px]">
                            → {d.target_group}
                          </span>
                        )}
                      </div>
                      <p className="text-slate-700 dark:text-slate-300 truncate mt-0.5">
                        {d.payload_text}
                      </p>
                      {d.error_message && (
                        <p className="text-[10px] text-rose-500">{d.error_message}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteDispatch(d.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                <PaginationBar
                  page={historyPage}
                  pageSize={historyPageSize}
                  totalItems={sentHistory.filter(filterFn).length}
                  onPageChange={setHistoryPage}
                  itemLabel="envios"
                />
                </>
              )}
            </div>
          </SectionCard>
        </div>
      )}

      {/* ABA 2: PILOTO AUTOMÁTICO (ROTINA DAS 07H) */}
      {subTab === "autopilot" && (
        <div className="grid lg:grid-cols-12 gap-5 items-start">
          <SectionCard className="lg:col-span-5 space-y-4">
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              Nova Rotina Automática
              <ActionTooltip text="Todo dia no horário definido, o sistema busca ofertas na Shopee API dentro do seu teto de preço e gera Story + Texto automaticamente." />
            </h3>
            <form onSubmit={(e) => void handleCreateRoutine(e)} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Nome da Rotina
                </label>
                <input
                  type="text"
                  required
                  value={rotTitle}
                  onChange={(e) => setRotTitle(e.target.value)}
                  className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                    Horário
                  </label>
                  <input
                    type="time"
                    value={rotTime}
                    onChange={(e) => setRotTime(e.target.value)}
                    className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                    Teto (R$)
                  </label>
                  <input
                    type="number"
                    min={10}
                    value={rotMaxPrice}
                    onChange={(e) => setRotMaxPrice(Number(e.target.value))}
                    className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                    Comissão ≥ %
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={rotMinComm}
                    onChange={(e) => setRotMinComm(Number(e.target.value))}
                    className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2 text-xs font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Palavras-chave do Nicho (separadas por vírgula)
                </label>
                <input
                  type="text"
                  value={rotKeywords}
                  onChange={(e) => setRotKeywords(e.target.value)}
                  className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="press-feedback w-full py-2.5 rounded-xl bg-commerce-orange hover:bg-orange-700 text-white text-xs font-bold"
              >
                Ativar Rotina Diária
              </button>
            </form>
          </SectionCard>

          <SectionCard className="lg:col-span-7 space-y-3">
            <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
              Rotinas Configuradas
            </h4>
            {routines.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                Nenhuma rotina criada ainda. Crie sua rotina das 07:00h ao lado!
              </p>
            ) : (
              routines.map((rt) => (
                <div
                  key={rt.id}
                  className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-orange-100 dark:bg-orange-950 text-commerce-orange font-mono text-xs font-black">
                        {rt.cron_time}
                      </span>
                      <span className="text-xs font-extrabold text-slate-900 dark:text-white">
                        {rt.title}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Nichos: {rt.niche_keywords} • Até {formatarMoedaBRL(rt.max_price_brl)} • Comissão ≥ {rt.min_commission_pct}%
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRunRoutineNow(rt.id)}
                      className="press-feedback px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold inline-flex items-center gap-1"
                    >
                      <Play className="w-3 h-3 text-commerce-orange" />
                      Executar Agora
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleRoutine(rt)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                        rt.is_active === 1
                          ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                          : "border-slate-300 bg-white text-slate-500"
                      }`}
                    >
                      {rt.is_active === 1 ? "Ativa" : "Pausada"}
                    </button>
                  </div>
                </div>
              ))
            )}
          </SectionCard>
        </div>
      )}

      {/* ABA 3: BOT DO TELEGRAM */}
      {subTab === "telegram" && (
        <SectionCard className="max-w-2xl space-y-4">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Bot className="w-5 h-5 text-commerce-orange" />
              Bot Próprio no Telegram (Estilo Divulgador)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              1. Crie um bot no <strong>@BotFather</strong> no Telegram • 2. Cole o token abaixo • 3. Envie qualquer link da Shopee para o seu bot receber Story PNG + Texto na hora!
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Token do Bot (@BotFather){" "}
                {botConfigured && (
                  <span className="text-emerald-600 font-bold">(Já configurado ✓)</span>
                )}
              </label>
              <input
                type="password"
                value={botTokenInput}
                onChange={(e) => setBotTokenInput(e.target.value)}
                placeholder={
                  botConfigured
                    ? "•••••••••••• (deixe vazio para manter o atual)"
                    : "Cole aqui o token 123456:ABC-DEF..."
                }
                className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                ID do Canal/Grupo de Ofertas (ex: @meucanal ou -100123456789)
              </label>
              <input
                type="text"
                value={channelIdInput}
                onChange={(e) => setChannelIdInput(e.target.value)}
                placeholder="@seucanaldeofertas ou -100..."
                className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs font-mono"
              />
            </div>
          </div>

          {telegramTestStatus && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200">
              {telegramTestStatus}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveTelegram()}
              className="press-feedback inline-flex items-center gap-1.5 bg-commerce-orange hover:bg-orange-700 text-white font-bold px-4 py-2.5 rounded-xl text-xs"
            >
              <Save className="w-4 h-4" />
              Salvar Bot
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleTestTelegram()}
              className="press-feedback inline-flex items-center gap-1.5 bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold px-4 py-2.5 rounded-xl text-xs"
            >
              Testar Conexão
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePollTelegram()}
              className="press-feedback inline-flex items-center gap-1.5 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-bold px-4 py-2.5 rounded-xl text-xs"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Ler Links do Bot Agora
            </button>
          </div>
        </SectionCard>
      )}

      {/* ABA 4: MONITORAR GRUPOS & ESPELHAMENTO SEGURO */}
      {subTab === "monitoring" && (
        <div className="grid lg:grid-cols-12 gap-5 items-start">
          <SectionCard className="lg:col-span-6 space-y-4">
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Radio className="w-4 h-4 text-commerce-orange" />
              Monitorar Grupos (Espelhamento Seguro)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Cadastre grupos de referência e horário permitido, ou cole uma mensagem capturada para converter o link no seu afiliado + Story + Fila automaticamente.
            </p>
            <form onSubmit={(e) => void handleCreateMonRule(e)} className="grid grid-cols-12 gap-2">
              <input
                type="text"
                required
                value={monSourceName}
                onChange={(e) => setMonSourceName(e.target.value)}
                placeholder="Nome do grupo monitorado..."
                className="col-span-6 h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
              />
              <input
                type="time"
                value={monStartH}
                onChange={(e) => setMonStartH(e.target.value)}
                className="col-span-2 h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2 text-xs font-mono"
              />
              <input
                type="time"
                value={monEndH}
                onChange={(e) => setMonEndH(e.target.value)}
                className="col-span-2 h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2 text-xs font-mono"
              />
              <button
                type="submit"
                disabled={busy}
                className="col-span-2 press-feedback h-10 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold"
              >
                + Regra
              </button>
            </form>

            <div className="space-y-2">
              {monRules.map((mr) => (
                <div
                  key={mr.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      {mr.source_group_name}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Horário: {mr.active_start_hour} às {mr.active_end_hour} • {mr.captured_count} capturadas
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-bold">
                    Ativo
                  </span>
                </div>
              ))}
            </div>
          </SectionCard>

          <SectionCard className="lg:col-span-6 space-y-3">
            <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
              Espelhar Oferta Capturada Agora
            </h4>
            <textarea
              rows={5}
              value={mirrorText}
              onChange={(e) => setMirrorText(e.target.value)}
              placeholder="Cole aqui qualquer mensagem com link da Shopee/ML de um grupo para converter no seu link, gerar Story 9:16 e colocar na fila..."
              className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-xs"
            />
            <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
              <input
                type="checkbox"
                checked={mirrorAutoSend}
                onChange={(e) => setMirrorAutoSend(e.target.checked)}
                className="w-4 h-4 rounded accent-orange-600"
              />
              Disparar imediatamente no Telegram após converter
            </label>
            <button
              type="button"
              disabled={busy || !mirrorText.trim()}
              onClick={() => void handleProcessMirrorMessage()}
              className="press-feedback w-full py-2.5 rounded-xl bg-commerce-orange hover:bg-orange-700 text-white text-xs font-bold disabled:opacity-50"
            >
              Converter Oferta &amp; Gerar Story
            </button>
          </SectionCard>
        </div>
      )}

      {/* ABA 5: CONECTAR IA (MCP) & EXTENSÃO DO CHROME */}
      {subTab === "connect" && (
        <ConnectAiMcpCard
          tokenPreview={mcpTokenPreview}
          freshToken={freshMcpToken}
          onTokenRotated={(token, preview) => {
            setFreshMcpToken(token);
            setMcpTokenPreview(preview);
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
