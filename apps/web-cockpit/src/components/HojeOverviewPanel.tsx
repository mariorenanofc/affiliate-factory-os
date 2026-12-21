"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  PauseCircle,
  PlayCircle,
  Rocket,
  ShieldAlert,
  Smartphone,
  Video,
} from "lucide-react";
import { apiFetch } from "../lib/api";
import { formatarDataPTBR } from "../lib/sanitization";
import { WhatsAppConnectionModal } from "./WhatsAppConnectionModal";

interface HojeOverviewPanelProps {
  productsCount: number;
  creativesCount: number;
  onNavigate: (target: "hot_offers" | "evaluate" | "automation" | "publish" | "rules") => void;
  onNotify: (msg: string) => void;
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
}

export function HojeOverviewPanel({
  productsCount,
  creativesCount,
  onNavigate,
  onNotify,
}: HojeOverviewPanelProps) {
  const [data, setData] = useState<OverviewState | null>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [waModalOpen, setWaModalOpen] = useState<boolean>(false);

  const loadOverview = useCallback(async () => {
    try {
      const [grpRes, sumRes, waRes, schedRes, draftRes] = await Promise.all([
        apiFetch<{
          items: Array<{ id: number; enabled: boolean }>;
          kill_switch: boolean;
        }>("/api/dispatch-groups").catch(() => ({ items: [], kill_switch: false })),
        apiFetch<{
          sent_count: number;
          pending_count: number;
          pending_approval_count: number;
          pending_total?: number;
          filter_warnings: string[];
        }>("/api/automation/daily-summary").catch(() => ({
          sent_count: 0,
          pending_count: 0,
          pending_approval_count: 0,
          pending_total: 0,
          filter_warnings: [],
        })),
        apiFetch<{
          state: string;
          phone: string;
          alert: string;
          last_heartbeat: string;
        }>("/api/whatsapp-worker/status").catch(() => ({
          state: "not_configured",
          phone: "",
          alert: "",
          last_heartbeat: "",
        })),
        apiFetch<{
          upcoming: Array<{ scheduled_for: string; status: string }>;
          counts?: { pending_total: number; sent_today: number };
        }>("/api/scheduler").catch(() => ({ upcoming: [], counts: undefined })),
        apiFetch<{ items: Array<{ id: number }> }>("/api/videos/draft-queue").catch(() => ({
          items: [],
        })),
      ]);

      const nextItem = (schedRes.upcoming || []).find((i) => i.status === "pending");
      const unifiedPending =
        schedRes.counts?.pending_total ??
        sumRes.pending_total ??
        (sumRes.pending_count || 0) + (sumRes.pending_approval_count || 0);
      const unifiedSentToday = schedRes.counts?.sent_today ?? sumRes.sent_count ?? 0;

      setData({
        killSwitch: Boolean(grpRes.kill_switch),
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
      });
    } catch {
      // mantém estado anterior em erro transitório
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const toggleKillSwitch = async () => {
    if (!data) return;
    setBusy(true);
    try {
      const next = !data.killSwitch;
      await apiFetch("/api/automation/kill-switch", {
        method: "POST",
        body: JSON.stringify({ enabled: next }),
      });
      onNotify(next ? "Automação pausada imediatamente." : "Automação ligada com proteção anti-ban.");
      await loadOverview();
    } catch {
      onNotify("Não foi possível alterar o estado da automação.");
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
        {data && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void toggleKillSwitch()}
            className={`px-4 py-2.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer ${
              data.killSwitch
                ? "bg-emerald-600 text-white"
                : "bg-rose-600 text-white"
            }`}
          >
            {data.killSwitch ? (
              <>
                <PlayCircle className="w-4 h-4" /> Ligar Automação
              </>
            ) : (
              <>
                <PauseCircle className="w-4 h-4" /> Pausar Tudo Agora
              </>
            )}
          </button>
        )}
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
        onStatusUpdated={() => void loadOverview()}
      />
    </div>
  );
}
