"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play, Plus, QrCode, ShieldAlert, Trash2, Zap } from "lucide-react";
import { apiFetch } from "../lib/api";
import { extrairMensagemErro, formatarDataPTBR } from "../lib/sanitization";
import { WhatsAppConnectionModal } from "./WhatsAppConnectionModal";

export interface DispatchGroupItem {
  id: number;
  name: string;
  preset_key: string;
  target_group: string;
  target_group_jid?: string;
  enabled: boolean;
  min_discount_pct: number;
  price_min: number;
  price_max: number;
  min_sales: number;
  keywords_required: string[];
  keywords_blocked: string[];
  stores: string[];
  daily_limit: number;
  window_start: string;
  window_end: string;
  min_interval_minutes: number;
  template: string;
  approval_mode: "manual" | "auto";
  queue_ttl_hours: number;
  dedupe_days: number;
  stats?: {
    sent_today: number;
    daily_limit: number;
    remaining_today: number;
    pending_count: number;
    last_sent_at: string;
    next_scheduled_at: string;
  };
}

interface PresetDef {
  preset_key: string;
  name: string;
  target_group: string;
  min_discount_pct: number;
  price_min: number;
  price_max: number;
  min_sales: number;
  keywords_blocked: string[];
  stores: string[];
  daily_limit: number;
  window_start: string;
  window_end: string;
  min_interval_minutes: number;
  approval_mode: "manual" | "auto";
  queue_ttl_hours: number;
  template: string;
}

interface DailySummary {
  date_sp: string;
  generated_at_sp: string;
  sent_count: number;
  failed_count: number;
  expired_count: number;
  pending_count: number;
  pending_approval_count: number;
  failures: Array<{ id: number; group: string; reason: string }>;
  filter_warnings: string[];
}

interface WaWorkerStatus {
  configured: boolean;
  wa_worker_url_set: boolean;
  state: string;
  phone: string;
  qr_data_url: string;
  last_heartbeat: string;
  last_error: string;
  alert: string;
  groups: Array<{ jid: string; subject: string; participants: number }>;
}

interface DispatchGroupsPanelProps {
  onNotify: (msg: string) => void;
  onQueueChanged: () => void;
}

const DEFAULT_TPL =
  "🔥 *{titulo}*\n💸 Por *{preco}* ({desconto} OFF)\n🏷️ De ~{preco_antigo}~\n🎟️ Cupom: {cupom}\n💳 {parcelamento}\n🛒 Loja: {marketplace}\n👉 {link}\n\n_Grupo independente de ofertas. Promoção sujeita a alteração de preço e estoque._";

export function DispatchGroupsPanel({ onNotify, onQueueChanged }: DispatchGroupsPanelProps) {
  const [groups, setGroups] = useState<DispatchGroupItem[]>([]);
  const [presets, setPresets] = useState<Record<string, PresetDef>>({});
  const [allowedVars, setAllowedVars] = useState<string[]>([]);
  const [killSwitch, setKillSwitch] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);

  // Formulário único com preset
  const formRef = useRef<HTMLFormElement | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);
  const [presetKey, setPresetKey] = useState<string>("vip_safe");
  const [name, setName] = useState<string>("Grupo VIP — Seguro");
  const [targetGroup, setTargetGroup] = useState<string>("");
  const [targetGroupJid, setTargetGroupJid] = useState<string>("");
  const [waGroups, setWaGroups] = useState<Array<{ jid: string; subject: string; participants: number; is_admin?: boolean }>>([]);
  const [waGroupsError, setWaGroupsError] = useState<string>("");
  const [waGroupSearch, setWaGroupSearch] = useState<string>("");
  const [loadingWaGroups, setLoadingWaGroups] = useState<boolean>(false);
  const [minDiscount, setMinDiscount] = useState<number>(15);
  const [priceMin, setPriceMin] = useState<number>(15);
  const [priceMax, setPriceMax] = useState<number>(120);
  const [minSales, setMinSales] = useState<number>(50);
  const [kwReq, setKwReq] = useState<string>("");
  const [kwBlk, setKwBlk] = useState<string>("ebook, digital, curso");
  const [stores, setStores] = useState<string[]>(["shopee"]);
  const [dailyLimit, setDailyLimit] = useState<number>(6);
  const [windowStart, setWindowStart] = useState<string>("08:00");
  const [windowEnd, setWindowEnd] = useState<string>("22:00");
  const [minInterval, setMinInterval] = useState<number>(45);
  const [approvalMode, setApprovalMode] = useState<"manual" | "auto">("manual");
  const [ttlHours, setTtlHours] = useState<number>(12);
  const [template, setTemplate] = useState<string>(DEFAULT_TPL);
  const [previewText, setPreviewText] = useState<string>("");
  const [previewProd, setPreviewProd] = useState<string>("");
  const [dailySummary, setDailySummary] = useState<DailySummary | null>(null);
  const [waStatus, setWaStatus] = useState<WaWorkerStatus | null>(null);
  const [waModalOpen, setWaModalOpen] = useState<boolean>(false);

  const loadWaGroups = useCallback(async () => {
    setLoadingWaGroups(true);
    setWaGroupsError("");
    try {
      const gRes = await apiFetch<{
        ok: boolean;
        connected: boolean;
        detail?: string;
        groups: Array<{ jid: string; subject: string; participants: number; is_admin?: boolean }>;
      }>("/api/whatsapp-worker/groups");
      setWaGroups(gRes.groups || []);
      if (!gRes.connected && gRes.detail) {
        setWaGroupsError(gRes.detail);
      }
    } catch (err: unknown) {
      setWaGroupsError(extrairMensagemErro(err));
    } finally {
      setLoadingWaGroups(false);
    }
  }, []);

  const loadGroups = useCallback(async () => {
    setLoadError("");
    try {
      const [res, sumRes, waRes] = await Promise.all([
        apiFetch<{
          items: DispatchGroupItem[];
          presets: Record<string, PresetDef>;
          allowed_template_vars: string[];
          kill_switch: boolean;
        }>("/api/dispatch-groups"),
        apiFetch<DailySummary>("/api/automation/daily-summary").catch(() => null),
        apiFetch<WaWorkerStatus>("/api/whatsapp-worker/status").catch(() => null),
      ]);
      setGroups(res.items || []);
      setPresets(res.presets || {});
      setAllowedVars(res.allowed_template_vars || []);
      setKillSwitch(Boolean(res.kill_switch));
      if (sumRes) setDailySummary(sumRes);
      if (waRes) setWaStatus(waRes);
      void loadWaGroups();
    } catch (err: unknown) {
      const msg = extrairMensagemErro(err);
      setLoadError(msg);
      onNotify(msg);
    } finally {
      setLoading(false);
    }
  }, [onNotify, loadWaGroups]);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  const applyPreset = (key: string) => {
    setPresetKey(key);
    const p = presets[key];
    if (!p) return;
    setName(p.name);
    setTargetGroup(p.target_group);
    setMinDiscount(p.min_discount_pct);
    setPriceMin(p.price_min);
    setPriceMax(p.price_max);
    setMinSales(p.min_sales);
    setKwReq("");
    setKwBlk((p.keywords_blocked || []).join(", "));
    setStores(p.stores && p.stores.length ? p.stores : ["shopee"]);
    setDailyLimit(p.daily_limit);
    setWindowStart(p.window_start);
    setWindowEnd(p.window_end);
    setMinInterval(p.min_interval_minutes);
    setApprovalMode(p.approval_mode);
    setTtlHours(p.queue_ttl_hours);
    setTemplate(p.template);
  };

  const startEditing = (g: DispatchGroupItem) => {
    setEditingId(g.id);
    setPresetKey(g.preset_key || "vip_safe");
    setName(g.name || "");
    setTargetGroup(g.target_group || "");
    setTargetGroupJid(g.target_group_jid || "");
    setWaGroupSearch("");
    setMinDiscount(g.min_discount_pct ?? 15);
    setPriceMin(g.price_min ?? 15);
    setPriceMax(g.price_max ?? 120);
    setMinSales(g.min_sales ?? 50);
    setKwReq((g.keywords_required || []).join(", "));
    setKwBlk((g.keywords_blocked || []).join(", "));
    setStores(g.stores && g.stores.length ? g.stores : ["shopee"]);
    setDailyLimit(g.daily_limit ?? 6);
    setWindowStart(g.window_start || "08:00");
    setWindowEnd(g.window_end || "22:00");
    setMinInterval(g.min_interval_minutes ?? 45);
    setApprovalMode(g.approval_mode === "auto" ? "auto" : "manual");
    setTtlHours(g.queue_ttl_hours ?? 12);
    setTemplate(g.template || DEFAULT_TPL);
    setPreviewText("");
    setShowAdvanced(true);
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const cancelEditing = () => {
    setEditingId(null);
    setWaGroupSearch("");
    setTargetGroupJid("");
    setPreviewText("");
    setShowAdvanced(false);
    applyPreset("vip_safe");
  };

  const handlePreview = async () => {
    try {
      const res = await apiFetch<{ ok: boolean; preview: string; product_title: string }>(
        "/api/dispatch-groups/preview-template",
        { method: "POST", body: JSON.stringify({ template }) }
      );
      setPreviewText(res.preview);
      setPreviewProd(res.product_title || "");
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetGroupJid || !targetGroupJid.endsWith("@g.us")) {
      onNotify("Selecione um grupo real do WhatsApp na lista conectada (texto livre não é permitido).");
      return;
    }
    setBusy(true);
    try {
      const payload = {
        preset_key: presetKey,
        name,
        target_group: targetGroup,
        target_group_jid: targetGroupJid,
        min_discount_pct: minDiscount,
        price_min: priceMin,
        price_max: priceMax,
        min_sales: minSales,
        keywords_required: kwReq.split(",").map((s) => s.trim()).filter(Boolean),
        keywords_blocked: kwBlk.split(",").map((s) => s.trim()).filter(Boolean),
        stores: stores.length ? stores : ["shopee"],
        daily_limit: dailyLimit,
        window_start: windowStart,
        window_end: windowEnd,
        min_interval_minutes: Math.max(30, minInterval),
        approval_mode: approvalMode,
        queue_ttl_hours: ttlHours,
        template,
      };
      if (editingId) {
        await apiFetch(`/api/dispatch-groups/${editingId}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        onNotify("Grupo de disparo atualizado!");
      } else {
        await apiFetch("/api/dispatch-groups", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        onNotify("Grupo de disparo criado com padrões seguros!");
      }
      cancelEditing();
      await loadGroups();
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleKillSwitch = async () => {
    const prev = killSwitch;
    const next = !prev;
    setKillSwitch(next);
    onNotify(next ? "Kill Switch ATIVADO: todos os disparos pausados!" : "Disparos liberados.");
    try {
      await apiFetch("/api/automation/kill-switch", {
        method: "POST",
        body: JSON.stringify({ enabled: next }),
      });
    } catch (err: unknown) {
      setKillSwitch(prev);
      onNotify(`${extrairMensagemErro(err)} (Alteração desfeita.)`);
    }
  };

  return (
    <div className="space-y-5">
      {/* Kill Switch Global */}
      <div
        className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
          killSwitch
            ? "bg-red-950/30 border-red-500/60 text-red-100"
            : "bg-emerald-950/20 border-emerald-500/40 text-slate-900 dark:text-slate-100"
        }`}
      >
        <div className="flex items-center gap-3">
          <ShieldAlert className={`w-5 h-5 ${killSwitch ? "text-red-400" : "text-emerald-500"}`} />
          <div>
            <div className="text-xs font-extrabold">
              {killSwitch
                ? "KILL SWITCH ATIVO — Todos os disparos estão pausados"
                : "Automação Liberada (com proteção anti-ban 45 min e janela 08h–22h)"}
            </div>
            <div className="text-[11px] opacity-80">
              Pausa ou retoma instantaneamente qualquer disparo de todos os grupos.
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const res = await apiFetch<{ total_enqueued: number; warnings: string[] }>(
                  "/api/dispatch-groups/auto-fill",
                  { method: "POST", body: JSON.stringify({}) }
                );
                onNotify(
                  `Grade montada: ${res.total_enqueued} oferta(s) enfileirada(s).${
                    res.warnings?.length ? ` (${res.warnings[0]})` : ""
                  }`
                );
                await loadGroups();
                onQueueChanged();
              } catch (err: unknown) {
                onNotify(extrairMensagemErro(err));
              } finally {
                setBusy(false);
              }
            }}
            className="px-4 py-2 rounded-xl bg-orange-600 text-white text-xs font-bold cursor-pointer"
          >
            Montar Grade Automática Agora
          </button>
          <button
            type="button"
            onClick={() => void handleToggleKillSwitch()}
            className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
              killSwitch ? "bg-emerald-600 text-white" : "bg-red-600 text-white"
            }`}
          >
            {killSwitch ? "Retomar Disparos" : "Pausar Tudo (Kill Switch)"}
          </button>
        </div>
      </div>

      {/* Resumo Diário Automático */}
      {dailySummary && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-extrabold">
              Resumo Diário da Automação ({dailySummary.date_sp})
            </div>
            <div className="flex flex-wrap gap-3 text-[11px]">
              <span>Enviados: <strong className="text-emerald-500">{dailySummary.sent_count}</strong></span>
              <span>Aguard. Aprovação: <strong className="text-amber-500">{dailySummary.pending_approval_count}</strong></span>
              <span>Na Fila: <strong>{dailySummary.pending_count}</strong></span>
              <span>Expirados: <strong>{dailySummary.expired_count}</strong></span>
              <span>Falhas: <strong className="text-rose-500">{dailySummary.failed_count}</strong></span>
            </div>
          </div>
          {dailySummary.filter_warnings.length > 0 && (
            <div className="text-[11px] text-amber-500">
              {dailySummary.filter_warnings.join(" • ")}
            </div>
          )}
          {dailySummary.failures.length > 0 && (
            <div className="text-[11px] text-rose-400">
              Última falha (#{dailySummary.failures[0].id}): {dailySummary.failures[0].reason}
            </div>
          )}
        </div>
      )}

      {/* Instância WhatsApp Server-Side (Fase 3) — sempre visível */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-extrabold">
                Conexão WhatsApp do Grupo (24h ou Extensão)
              </span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  waStatus?.state === "connected"
                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                    : waStatus?.state === "qr_ready"
                    ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                    : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                }`}
              >
                {waStatus?.state === "connected"
                  ? `Conectado (${waStatus.phone || "Business"})`
                  : waStatus?.state === "qr_ready"
                  ? "Aguardando Pareamento QR"
                  : !waStatus?.wa_worker_url_set
                  ? "Postagem manual pela extensão no seu PC"
                  : "Desconectado"}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {waStatus?.wa_worker_url_set
                ? `Último heartbeat: ${
                    waStatus.last_heartbeat ? formatarDataPTBR(waStatus.last_heartbeat) : "Aguardando"
                  }`
                : "Servidor 24h ainda não provisionado (WA_WORKER_URL ausente). Use o botão ao lado para ver o status e instruções."}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setWaModalOpen(true)}
              className="px-3.5 py-2 rounded-xl bg-orange-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" /> Conectar por QR Code
            </button>
          </div>
        </div>
        {waStatus?.alert && (
          <div className="rounded-xl border border-rose-500/50 bg-rose-950/20 px-3 py-2 text-xs text-rose-400 font-semibold">
            Alerta: {waStatus.alert}
          </div>
        )}
      </div>

      <WhatsAppConnectionModal
        open={waModalOpen}
        onClose={() => setWaModalOpen(false)}
        onNotify={onNotify}
        onStatusUpdated={(st) => setWaStatus((prev) => (prev ? { ...prev, ...st } : { ...st, last_error: st.last_error || "" }))}
      />

      {/* Lista de Grupos */}
      <div className="grid md:grid-cols-2 gap-4">
        {loading ? (
          <div className="text-xs text-slate-500">Carregando grupos de disparo...</div>
        ) : loadError ? (
          <div className="md:col-span-2 rounded-2xl border border-rose-300 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/30 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-rose-800 dark:text-rose-200">
              <strong>Não foi possível carregar os grupos de disparo:</strong> {loadError}
            </div>
            <button
              type="button"
              onClick={() => void loadGroups()}
              className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer"
            >
              Tentar novamente
            </button>
          </div>
        ) : groups.length === 0 ? (
          <div className="md:col-span-2 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-5 text-xs text-slate-500">
            Nenhum grupo de disparo criado ainda. Use o formulário abaixo com um preset pronto!
          </div>
        ) : (
          groups.map((g) => (
            <div
              key={g.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-extrabold text-slate-900 dark:text-white">
                      {g.name}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        g.enabled
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                          : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      }`}
                    >
                      {g.enabled ? "Ativo" : "Pausado"}
                    </span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      {g.approval_mode === "manual" ? "Aprovação Manual" : "Auto"}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Destino: <strong>{g.target_group}</strong>
                    {g.target_group_jid ? (
                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-mono text-[10px]">
                        JID vinculado ✓
                      </span>
                    ) : (
                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-bold text-[10px]">
                        Sem JID — clique em Editar para selecionar o grupo real
                      </span>
                    )}{" "}
                    • Intervalo ≥ {g.min_interval_minutes} min • TTL {g.queue_ttl_hours}h
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-[11px] bg-slate-50 dark:bg-slate-900/60 rounded-xl p-2.5">
                <div>
                  <div className="text-slate-500">Enviados hoje</div>
                  <div className="font-bold">
                    {g.stats?.sent_today || 0} / {g.daily_limit}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Na fila</div>
                  <div className="font-bold">{g.stats?.pending_count || 0}</div>
                </div>
                <div>
                  <div className="text-slate-500">Último envio</div>
                  <div className="font-bold truncate">
                    {g.stats?.last_sent_at ? formatarDataPTBR(g.stats.last_sent_at) : "—"}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch(`/api/dispatch-groups/${g.id}/toggle`, { method: "POST" });
                    await loadGroups();
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1 cursor-pointer"
                >
                  {g.enabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {g.enabled ? "Pausar" : "Ativar"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await apiFetch<{ message: string }>(
                        `/api/dispatch-groups/${g.id}/trigger-now`,
                        { method: "POST" }
                      );
                      onNotify(res.message);
                      await loadGroups();
                      onQueueChanged();
                    } catch (err: unknown) {
                      onNotify(extrairMensagemErro(err));
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-orange-600 text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" /> Disparar agora
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await apiFetch<{ removed: number }>(
                      `/api/dispatch-groups/${g.id}/clear-queue`,
                      { method: "POST" }
                    );
                    onNotify(`${res.removed} item(ns) removidos da fila do grupo.`);
                    await loadGroups();
                    onQueueChanged();
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-slate-700 cursor-pointer"
                >
                  Limpar fila
                </button>
                <button
                  type="button"
                  onClick={() => startEditing(g)}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-slate-700 cursor-pointer"
                >
                  Editar
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (typeof window !== "undefined" && !window.confirm(`Tem certeza que deseja excluir o grupo "${g.name}"?`)) {
                      return;
                    }
                    const prevGroups = groups;
                    setGroups((curr) => curr.filter((item) => item.id !== g.id));
                    try {
                      await apiFetch(`/api/dispatch-groups/${g.id}`, { method: "DELETE" });
                      onNotify("Grupo removido com sucesso.");
                    } catch (err: unknown) {
                      setGroups(prevGroups);
                      onNotify(`${extrairMensagemErro(err)} (Grupo restaurado.)`);
                    }
                  }}
                  className="px-2.5 py-1.5 rounded-lg text-xs text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Formulário único com Presets */}
      <form
        ref={formRef}
        onSubmit={handleSave}
        className={`rounded-2xl border bg-white dark:bg-[#111827] p-5 space-y-4 ${
          editingId ? "border-orange-500/60" : "border-slate-200 dark:border-slate-800"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-extrabold">
            {editingId ? `Editando Grupo #${editingId}: ${name}` : "Novo Grupo de Disparo"}
          </h4>
          {editingId ? (
            <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-orange-500/10 text-orange-500 border border-orange-500/30">
              Valores salvos carregados — selecione o grupo e salve
            </span>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => applyPreset("vip_safe")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  presetKey === "vip_safe" ? "bg-orange-600 text-white" : "bg-slate-100 dark:bg-slate-800"
                }`}
              >
                Preset: Grupo VIP — Seguro
              </button>
              <button
                type="button"
                onClick={() => applyPreset("vip_growth")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  presetKey === "vip_growth" ? "bg-orange-600 text-white" : "bg-slate-100 dark:bg-slate-800"
                }`}
              >
                Preset: Grupo VIP — Crescimento
              </button>
            </div>
          )}
        </div>

        <div className="grid sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block font-bold mb-1">Nome da Regra</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="font-bold">Grupo WhatsApp Alvo (lista real)</label>
              <button
                type="button"
                disabled={loadingWaGroups}
                onClick={() => void loadWaGroups()}
                className="text-[10px] font-bold text-orange-500 hover:underline cursor-pointer"
              >
                {loadingWaGroups ? "Atualizando..." : "Atualizar grupos"}
              </button>
            </div>
            <input
              type="text"
              value={waGroupSearch}
              onChange={(e) => setWaGroupSearch(e.target.value)}
              placeholder="Buscar grupo pelo nome..."
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 mb-1.5 text-[11px]"
            />
            <select
              value={targetGroupJid}
              onChange={(e) => {
                const jid = e.target.value;
                setTargetGroupJid(jid);
                const found = waGroups.find((wg) => wg.jid === jid);
                if (found) setTargetGroup(found.subject);
              }}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
            >
              <option value="">
                {waGroups.length === 0
                  ? "Conecte o WhatsApp para listar os grupos..."
                  : "Selecione um grupo da conta..."}
              </option>
              {targetGroupJid && !waGroups.some((wg) => wg.jid === targetGroupJid) && (
                <option value={targetGroupJid}>
                  {targetGroup || targetGroupJid} (JID salvo)
                </option>
              )}
              {waGroups
                .filter((wg) =>
                  !waGroupSearch.trim()
                    ? true
                    : wg.subject.toLowerCase().includes(waGroupSearch.trim().toLowerCase())
                )
                .map((wg) => (
                  <option key={wg.jid} value={wg.jid}>
                    {wg.subject} ({wg.participants} membros{wg.is_admin ? " • Admin ✓" : ""})
                  </option>
                ))}
            </select>
            {editingId && !targetGroupJid && targetGroup && (
              <p className="text-[10px] text-amber-500 mt-1">
                Grupo salvo sem JID: &quot;{targetGroup}&quot; — selecione o grupo real acima para vincular.
              </p>
            )}
            {waGroupsError && (
              <p className="text-[10px] text-amber-500 mt-1">{waGroupsError}</p>
            )}
            {targetGroupJid && (
              <div className="mt-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 px-2.5 py-1.5 text-[10px] text-emerald-800 dark:text-emerald-200">
                <strong>Selecionado:</strong> {targetGroup} •{" "}
                {waGroups.find((wg) => wg.jid === targetGroupJid)?.participants ?? "?"} membros
              </div>
            )}
          </div>
          <div>
            <label className="block font-bold mb-1">Modo de Aprovação</label>
            <select
              value={approvalMode}
              onChange={(e) => setApprovalMode(e.target.value === "auto" ? "auto" : "manual")}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
            >
              <option value="manual">Aprovação Manual (Recomendado)</option>
              <option value="auto">Automático Direto</option>
            </select>
          </div>
        </div>

        <details
          open={showAdvanced}
          onToggle={(e) => setShowAdvanced(e.currentTarget.open)}
          className="rounded-xl border border-slate-200 dark:border-slate-800 p-3"
        >
          <summary className="text-xs font-bold cursor-pointer">
            Ajustes finos (opcional — descontos, preços, palavras bloqueadas, horários e mensagem)
          </summary>
          <div className="mt-3 space-y-3">
        <div className="grid sm:grid-cols-3 gap-3 text-xs">

          <div>
            <label className="block font-bold mb-1">Desconto mínimo (%)</label>
            <input
              type="number"
              value={minDiscount}
              onChange={(e) => setMinDiscount(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-bold mb-1">Preço Mín / Máx (R$)</label>
            <div className="flex gap-2">
              <input
                type="number"
                value={priceMin}
                onChange={(e) => setPriceMin(Number(e.target.value))}
                className="w-1/2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              />
              <input
                type="number"
                value={priceMax}
                onChange={(e) => setPriceMax(Number(e.target.value))}
                className="w-1/2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              />
            </div>
          </div>
          <div>
            <label className="block font-bold mb-1">Limite Diário / Intervalo (min ≥30)</label>
            <div className="flex gap-2">
              <input
                type="number"
                value={dailyLimit}
                onChange={(e) => setDailyLimit(Number(e.target.value))}
                className="w-1/2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              />
              <input
                type="number"
                min={30}
                value={minInterval}
                onChange={(e) => setMinInterval(Number(e.target.value))}
                className="w-1/2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              />
            </div>
          </div>

          <div>
            <label className="block font-bold mb-1">Nicho / Palavras Obrigatórias (vírgula)</label>
            <input
              value={kwReq}
              onChange={(e) => setKwReq(e.target.value)}
              placeholder="Ex: casa, cozinha, organizador, ferramenta"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-bold mb-1">Palavras Bloqueadas (vírgula)</label>
            <input
              value={kwBlk}
              onChange={(e) => setKwBlk(e.target.value)}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-bold mb-1">TTL da Fila (horas) / Janela</label>
            <div className="flex gap-1.5">
              <input
                type="number"
                value={ttlHours}
                onChange={(e) => setTtlHours(Number(e.target.value))}
                className="w-1/3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-2"
              />
              <input
                value={windowStart}
                onChange={(e) => setWindowStart(e.target.value)}
                className="w-1/3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-2"
              />
              <input
                value={windowEnd}
                onChange={(e) => setWindowEnd(e.target.value)}
                className="w-1/3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-2"
              />
            </div>
          </div>
        </div>

        <div className="text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
            <label className="font-bold">Template da Mensagem (linhas condicionais vazias são omitidas)</label>
            <div className="flex flex-wrap gap-1">
              {allowedVars.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setTemplate((t) => `${t} {${v}}`)}
                  className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono cursor-pointer"
                >
                  {`{${v}}`}
                </button>
              ))}
            </div>
          </div>
          <textarea
            rows={5}
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 font-mono text-xs"
          />
        </div>
          </div>
        </details>

        {previewText && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/10 p-3 text-xs">
            <div className="font-bold text-emerald-500 mb-1">
              Prévia com produto real ({previewProd}):
            </div>
            <pre className="whitespace-pre-wrap font-sans text-xs">{previewText}</pre>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handlePreview()}
            className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer"
          >
            Testar Prévia com Produto Real
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-xl bg-orange-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {editingId ? "Salvar Alterações" : "Criar Grupo de Disparo"}
          </button>
          {editingId && (
            <button
              type="button"
              onClick={cancelEditing}
              className="px-3 py-2 rounded-xl text-xs font-bold text-slate-500 cursor-pointer"
            >
              Cancelar edição
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
