"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Rocket,
  ShieldAlert,
  Smartphone,
  Video,
} from "lucide-react";
import { apiFetch } from "../lib/api";
import { extrairMensagemErro, formatarDataPTBR } from "../lib/sanitization";
import type { ScheduledDispatch } from "../types/domain";
import { WhatsAppConnectionModal } from "./WhatsAppConnectionModal";

interface HojeOverviewPanelProps {
  productsCount: number;
  creativesCount: number;
  onNavigate: (target: "hot_offers" | "evaluate" | "automation" | "publish" | "rules") => void;
  onNotify: (msg: string) => void;
}

interface AgentTaskMessage {
  id: number;
  author: string;
  message: string;
  created_at: string;
}

interface AgentTaskItem {
  id: number;
  title: string;
  status: string;
  priority: string;
  commit_sha?: string;
  updated_at: string;
  messages?: AgentTaskMessage[];
}

interface OverviewState {
  killSwitch: boolean;
  groupsCount: number;
  activeGroupsCount: number;
  waState: string;
  waPhone: string;
  waAlert: string;
  waLastHb: string;
  sentToday: number;
  pendingCount: number;
  pendingApprovalCount: number;
  draftReviewCount: number;
  filterWarnings: string[];
  nextScheduled: string;
  upcomingTimeline: ScheduledDispatch[];
  sentTimeline: ScheduledDispatch[];
  failedTimeline: ScheduledDispatch[];
}

const BRIDGE_STATUS_LABEL: Record<string, string> = {
  open: "Aberta",
  questions: "Com dúvida",
  building: "Em construção",
  to_validate: "Para validar",
  adjustments: "Ajustes",
  done: "Concluída",
  blocked: "Bloqueada",
};

export function HojeOverviewPanel({
  productsCount,
  creativesCount,
  onNavigate,
  onNotify,
}: HojeOverviewPanelProps) {
  const [data, setData] = useState<OverviewState | null>(null);
  const [loadError, setLoadError] = useState<string>("");
  const [wakingServer, setWakingServer] = useState<boolean>(false);
  const [bridgeTasks, setBridgeTasks] = useState<AgentTaskItem[]>([]);
  const [bridgeError, setBridgeError] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);
  const [waModalOpen, setWaModalOpen] = useState<boolean>(false);
  const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});

  const loadOverview = useCallback(async (isRetry = false) => {
    setLoadError("");
    setBridgeError("");
    if (!isRetry) setWakingServer(false);
    const [grpSettled, sumSettled, waSettled, schedSettled, draftSettled, bridgeSettled] =
      await Promise.allSettled([
        apiFetch<{
          items: Array<{ id: number; enabled: boolean }>;
          kill_switch: boolean;
        }>("/api/dispatch-groups"),
        apiFetch<{
          sent_count: number;
          pending_count: number;
          pending_approval_count: number;
          pending_total?: number;
          filter_warnings: string[];
        }>("/api/automation/daily-summary"),
        apiFetch<{
          state: string;
          phone: string;
          alert: string;
          last_heartbeat: string;
        }>("/api/whatsapp-worker/status"),
        apiFetch<{
          upcoming: ScheduledDispatch[];
          sent?: ScheduledDispatch[];
          failed?: ScheduledDispatch[];
          kill_switch?: boolean;
          counts?: { pending_total: number; sent_today: number };
        }>("/api/scheduler"),
        apiFetch<{ items: Array<{ id: number }> }>("/api/videos/draft-queue"),
        apiFetch<{ items: AgentTaskItem[] }>("/api/agent-tasks?summary=1"),
      ]);

    const coreFailed =
      grpSettled.status === "rejected" && schedSettled.status === "rejected";
    if (coreFailed) {
      if (!isRetry) {
        setWakingServer(true);
        window.setTimeout(() => {
          void loadOverview(true);
        }, 3000);
        return;
      }
      setWakingServer(false);
      setLoadError(extrairMensagemErro(schedSettled.reason));
    } else {
      setWakingServer(false);
    }

    const grpRes =
      grpSettled.status === "fulfilled"
        ? grpSettled.value
        : { items: [], kill_switch: false };
    const sumRes =
      sumSettled.status === "fulfilled"
        ? sumSettled.value
        : {
            sent_count: 0,
            pending_count: 0,
            pending_approval_count: 0,
            pending_total: 0,
            filter_warnings: [],
          };
    const waRes =
      waSettled.status === "fulfilled"
        ? waSettled.value
        : { state: "not_configured", phone: "", alert: "", last_heartbeat: "" };
    const schedRes =
      schedSettled.status === "fulfilled"
        ? schedSettled.value
        : { upcoming: [], sent: [], failed: [], counts: undefined, kill_switch: undefined };
    const draftRes =
      draftSettled.status === "fulfilled" ? draftSettled.value : { items: [] };

    if (bridgeSettled.status === "fulfilled") {
      setBridgeTasks(bridgeSettled.value.items || []);
    } else {
      setBridgeError(extrairMensagemErro(bridgeSettled.reason));
    }

    if (!coreFailed) {
      const nextItem = (schedRes.upcoming || []).find((i) => i.status === "pending");
      const unifiedPending =
        schedRes.counts?.pending_total ??
        sumRes.pending_total ??
        (sumRes.pending_count || 0) + (sumRes.pending_approval_count || 0);
      const unifiedSentToday = schedRes.counts?.sent_today ?? sumRes.sent_count ?? 0;

      setData({
        killSwitch: Boolean(
          grpSettled.status === "fulfilled" ? grpRes.kill_switch : schedRes.kill_switch
        ),
        groupsCount: (grpRes.items || []).length,
        activeGroupsCount: (grpRes.items || []).filter((g) => g.enabled).length,
        waState: waRes.state || "not_configured",
        waPhone: waRes.phone || "",
        waAlert: waRes.alert || "",
        waLastHb: waRes.last_heartbeat || "",
        sentToday: unifiedSentToday,
        pendingCount: unifiedPending,
        pendingApprovalCount: sumRes.pending_approval_count || 0,
        draftReviewCount: (draftRes.items || []).length,
        filterWarnings: sumRes.filter_warnings || [],
        nextScheduled: nextItem?.scheduled_for || "",
        upcomingTimeline: (schedRes.upcoming || []).slice(0, 4),
        sentTimeline: (schedRes.sent || []).slice(0, 4),
        failedTimeline: (schedRes.failed || []).slice(0, 3),
      });
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const toggleKillSwitch = async () => {
    const prev = data?.killSwitch ?? false;
    const next = !prev;
    setData((curr) => (curr ? { ...curr, killSwitch: next } : curr));
    onNotify(next ? "Pausando automação..." : "Ligando automação...");
    setBusy(true);
    try {
      await apiFetch("/api/automation/kill-switch", {
        method: "POST",
        body: JSON.stringify({ enabled: next }),
      });
      onNotify(next ? "Automação pausada imediatamente." : "Automação ligada com proteção anti-ban.");
      await loadOverview(true);
    } catch {
      setData((curr) => (curr ? { ...curr, killSwitch: prev } : curr));
      onNotify("Não foi possível alterar o estado da automação. Alteração desfeita.");
    } finally {
      setBusy(false);
    }
  };

  const step1Done = data?.waState === "connected";
  const step2Done = (data?.groupsCount || 0) > 0;
  const step3Done = (data?.pendingCount || 0) > 0 || (data?.sentToday || 0) > 0;
  const step4Done = Boolean(data && !data.killSwitch && data.activeGroupsCount > 0);

  return (
    <div className="space-y-5">
      {/* Cold start / Erro honesto de leitura */}
      {wakingServer && !loadError && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          Conectando ao servidor da API... tentando novamente automaticamente.
        </div>
      )}
      {loadError && (
        <div className="rounded-2xl border border-rose-300 dark:border-rose-800 bg-rose-50/90 dark:bg-rose-950/30 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-rose-800 dark:text-rose-200">
            <strong>Não foi possível carregar o painel Hoje:</strong> {loadError}
          </div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Tentar novamente
          </button>
        </div>
      )}

      {/* Cabeçalho direto ao ponto */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
            Hoje — Visão Geral da Operação
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Confira em 10 segundos se o WhatsApp está conectado, quantas ofertas saem hoje e se há algo aguardando sua aprovação.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void toggleKillSwitch()}
          className={`px-4 py-2.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer ${
            data?.killSwitch
              ? "bg-emerald-600 text-white"
              : "bg-rose-600 text-white"
          }`}
        >
          {data?.killSwitch ? (
            <>
              <PlayCircle className="w-4 h-4" /> Ligar Automação
            </>
          ) : (
            <>
              <PauseCircle className="w-4 h-4" /> Pausar Tudo Agora
            </>
          )}
        </button>
      </div>

      {/* Semáforo de Saúde (4 cards simples) */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setWaModalOpen(true)}
          className="text-left rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 hover:border-orange-500/60 transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>WhatsApp do Grupo</span>
            <Smartphone className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-sm font-extrabold">
            {data?.waState === "connected"
              ? "Conectado 24h"
              : data?.waState === "qr_ready"
              ? "Aguardando QR Code"
              : "Extensão Chrome (manual)"}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {data?.waPhone ? `Número: ${data.waPhone}` : "Toque para conectar ou ver status"}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("automation")}
          className="text-left rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 hover:border-orange-500/60 transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Postagens de Hoje</span>
            <Clock className="w-4 h-4 text-orange-500" />
          </div>
          <div className="text-sm font-extrabold">
            {data?.sentToday ?? 0} enviadas • {data?.pendingCount ?? 0} na fila
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {data?.nextScheduled
              ? `Próximo: ${formatarDataPTBR(data.nextScheduled)}`
              : "Toque para montar ou aprovar a grade"}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("publish")}
          className="text-left rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 hover:border-orange-500/60 transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Rascunhos de Vídeo</span>
            <Video className="w-4 h-4 text-sky-500" />
          </div>
          <div className="text-sm font-extrabold">
            {data?.draftReviewCount ?? 0} para revisar
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {creativesCount} vídeos prontos no Estúdio
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("hot_offers")}
          className="text-left rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 hover:border-orange-500/60 transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Catálogo &amp; Ofertas</span>
            <Rocket className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-sm font-extrabold">{productsCount} produtos salvos</div>
          <div className="text-[11px] text-slate-500 mt-1">
            Buscar ofertas reais para o grupo
          </div>
        </button>
      </div>

      {/* Alertas Acionáveis */}
      {data && (data.waAlert || data.pendingApprovalCount > 0 || data.draftReviewCount > 0 || data.filterWarnings.length > 0 || data.killSwitch) && (
        <div className="rounded-2xl border border-amber-500/50 bg-amber-950/10 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-extrabold text-amber-500">
            <AlertTriangle className="w-4 h-4" />
            O que precisa da sua atenção agora
          </div>
          <div className="space-y-1.5 text-xs">
            {data.killSwitch && (
              <div className="flex items-center justify-between gap-2">
                <span>A automação está pausada pelo botão de emergência (Kill Switch).</span>
                <button type="button" onClick={() => void toggleKillSwitch()} className="font-bold text-emerald-500 underline cursor-pointer">
                  Ligar agora
                </button>
              </div>
            )}
            {data.waAlert && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-rose-400">{data.waAlert}</span>
                <button type="button" onClick={() => onNavigate("automation")} className="font-bold text-orange-500 underline cursor-pointer">
                  Reconectar WhatsApp
                </button>
              </div>
            )}
            {data.pendingApprovalCount > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span>Você tem <strong>{data.pendingApprovalCount}</strong> oferta(s) aguardando aprovação para sair no grupo.</span>
                <button type="button" onClick={() => onNavigate("automation")} className="font-bold text-orange-500 underline cursor-pointer">
                  Aprovar grade
                </button>
              </div>
            )}
            {data.draftReviewCount > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span>Você tem <strong>{data.draftReviewCount}</strong> rascunho(s) de vídeo aguardando revisão.</span>
                <button type="button" onClick={() => onNavigate("publish")} className="font-bold text-orange-500 underline cursor-pointer">
                  Revisar vídeos
                </button>
              </div>
            )}
            {data.filterWarnings.length > 0 && (
              <div className="text-amber-400">{data.filterWarnings[0]}</div>
            )}
          </div>
        </div>
      )}

      {/* Linha do Tempo Central (postou / vai postar / falhou) */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              Linha do Tempo do Grupo
            </h3>
            <p className="text-[11px] text-slate-500">
              Acompanhe o que já foi postado, o que vai sair hoje e qualquer falha de envio.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("automation")}
            className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold hover:border-orange-500 cursor-pointer"
          >
            Abrir fila completa
          </button>
        </div>

        <div className="grid md:grid-cols-3 gap-3 text-xs">
          {/* Próximos */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
            <div className="font-extrabold text-orange-500">
              Vai postar ({data?.pendingCount ?? 0})
            </div>
            {!data || data.upcomingTimeline.length === 0 ? (
              <p className="text-[11px] text-slate-500">Nenhuma oferta na fila.</p>
            ) : (
              data.upcomingTimeline.map((item) => (
                <div key={item.id} className="flex items-center gap-2 border-t border-slate-100 dark:border-slate-800/80 pt-2">
                  {item.media_url ? (
                    <img src={item.media_url} alt="" className="w-8 h-8 rounded-lg object-cover shrink-0 bg-slate-100" />
                  ) : (
                    <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-[9px] font-bold text-slate-400 shrink-0">
                      IMG
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-bold text-slate-500">
                      {formatarDataPTBR(item.scheduled_for)}
                    </div>
                    <div
                      className={`font-semibold text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words ${
                        expandedIds[item.id] ? "" : "line-clamp-2"
                      }`}
                    >
                      {item.payload_text}
                    </div>
                    {(() => {
                      const links = item.payload_text.match(/https?:\/\/[^\s]+/g) || [];
                      const firstLink = links[0] ? links[0].replace(/[.,);!]+$/, "") : "";
                      return (
                        <div className="flex flex-wrap items-center gap-2 mt-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                            }
                            className="text-[10px] font-bold text-orange-500 hover:underline cursor-pointer"
                          >
                            {expandedIds[item.id] ? "Recolher" : "Ver texto completo e link"}
                          </button>
                          {firstLink && (
                            <a
                              href={firstLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[10px] font-semibold text-sky-500 hover:underline truncate max-w-[200px]"
                              title={firstLink}
                            >
                              Conferir link ↗
                            </a>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Enviados */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
            <div className="font-extrabold text-emerald-500">
              Já postado ({data?.sentToday ?? 0} hoje • {data?.sentTimeline.length ?? 0} recentes)
            </div>
            {!data || data.sentTimeline.length === 0 ? (
              <p className="text-[11px] text-slate-500">Nenhum envio registrado ainda.</p>
            ) : (
              data.sentTimeline.map((item) => (
                <div key={item.id} className="flex items-center gap-2 border-t border-slate-100 dark:border-slate-800/80 pt-2">
                  {item.media_url ? (
                    <img src={item.media_url} alt="" className="w-8 h-8 rounded-lg object-cover shrink-0 bg-slate-100" />
                  ) : (
                    <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 flex items-center justify-center text-[9px] font-bold text-emerald-600 shrink-0">
                      OK
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold text-slate-500">
                      <span>{formatarDataPTBR(item.sent_at || item.created_at)}</span>
                      {item.target_group && (
                        <span className="font-normal truncate max-w-[160px]">
                          → {item.target_group}
                        </span>
                      )}
                      {item.origin === "manual_direct" && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 text-[9px]">
                          Publicado manualmente
                        </span>
                      )}
                    </div>
                    <div className="truncate font-semibold text-slate-800 dark:text-slate-200">
                      {item.payload_text}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Falhas */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
            <div className="font-extrabold text-rose-500">
              Falhou ({data?.failedTimeline.length ?? 0})
            </div>
            {!data || data.failedTimeline.length === 0 ? (
              <p className="text-[11px] text-slate-500">Sem falhas recentes.</p>
            ) : (
              data.failedTimeline.map((item) => (
                <div key={item.id} className="border-t border-slate-100 dark:border-slate-800/80 pt-2 space-y-0.5">
                  <div className="truncate font-semibold text-slate-800 dark:text-slate-200">
                    {item.payload_text}
                  </div>
                  <div className="text-[10px] text-rose-500 line-clamp-2">
                    {item.error_message || "Falha no envio"}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Ponte Muse <-> Agente Desenvolvedor visível no painel */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-extrabold">
            <Bot className="w-4 h-4 text-sky-500" />
            Ponte Muse ↔ Agente Desenvolvedor
          </div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" /> Atualizar
          </button>
        </div>
        {bridgeError ? (
          <div className="text-xs text-rose-500 flex items-center justify-between gap-2">
            <span>Não foi possível ler a ponte: {bridgeError}</span>
            <button type="button" onClick={() => void loadOverview()} className="underline font-bold cursor-pointer">
              Tentar novamente
            </button>
          </div>
        ) : bridgeTasks.length === 0 ? (
          <p className="text-xs text-slate-500">Nenhuma tarefa registrada na ponte ainda.</p>
        ) : (
          <div className="space-y-2">
            {bridgeTasks.slice(0, 5).map((t) => {
              const lastMsg = t.messages && t.messages.length > 0 ? t.messages[t.messages.length - 1] : null;
              return (
                <div
                  key={t.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-white">
                      #{t.id} • {t.title}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-[10px] font-bold">
                      {BRIDGE_STATUS_LABEL[t.status] || t.status}
                    </span>
                  </div>
                  {lastMsg && (
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                      <strong>{lastMsg.author === "muse" ? "Muse" : lastMsg.author === "dev_agent" ? "Agente" : "Dono"}:</strong>{" "}
                      {lastMsg.message}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Configuração Guiada em 4 passos */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
        <div className="flex items-center gap-2 text-xs font-extrabold">
          <ShieldAlert className="w-4 h-4 text-orange-500" />
          Configuração Guiada — Configurar uma vez e deixar rodando
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {[
            {
              num: "1",
              title: "Conectar WhatsApp",
              desc: "Escaneie o QR Code no servidor (ou use a extensão).",
              done: step1Done,
              action: () => setWaModalOpen(true),
            },
            {
              num: "2",
              title: "Escolher Preset do Grupo",
              desc: "Selecione 'Grupo VIP — Seguro' com 1 clique.",
              done: step2Done,
              action: () => onNavigate("automation"),
            },
            {
              num: "3",
              title: "Revisar Grade de Hoje",
              desc: "Aprove as ofertas selecionadas automaticamente.",
              done: step3Done,
              action: () => onNavigate("automation"),
            },
            {
              num: "4",
              title: "Automação Ligada",
              desc: "Postagens saem com 45 min de intervalo (08h–22h).",
              done: step4Done,
              action: () => onNavigate("automation"),
            },
          ].map((s) => (
            <button
              key={s.num}
              type="button"
              onClick={s.action}
              className="text-left rounded-xl border border-slate-200 dark:border-slate-800 p-3 hover:border-orange-500/60 transition cursor-pointer"
            >
              <div className="flex items-center justify-between mb-1">
                <span className="font-extrabold text-orange-500">Passo {s.num}</span>
                {s.done && <CheckCircle2 className="w-4 h-4 text-emerald-500" />}
              </div>
              <div className="font-bold text-slate-900 dark:text-white">{s.title}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">{s.desc}</div>
            </button>
          ))}
        </div>
      </div>

      <WhatsAppConnectionModal
        open={waModalOpen}
        onClose={() => setWaModalOpen(false)}
        onNotify={onNotify}
        onStatusUpdated={(st) =>
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  waState: st.state || prev.waState,
                  waPhone: st.phone || prev.waPhone,
                  waAlert: st.alert || "",
                  waLastHb: st.last_heartbeat || prev.waLastHb,
                }
              : prev
          )
        }
      />
    </div>
  );
}
