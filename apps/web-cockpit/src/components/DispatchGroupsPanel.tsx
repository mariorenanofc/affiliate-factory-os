"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Pause, Play, Plus, ShieldAlert, Trash2, Zap } from "lucide-react";
import { apiFetch } from "../lib/api";
import { extrairMensagemErro, formatarDataPTBR } from "../lib/sanitization";

export interface DispatchGroupItem {
  id: number;
  name: string;
  preset_key: string;
  target_group: string;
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
  const [busy, setBusy] = useState<boolean>(false);

  // Formulário único com preset
  const [editingId, setEditingId] = useState<number | null>(null);
  const [presetKey, setPresetKey] = useState<string>("vip_safe");
  const [name, setName] = useState<string>("Grupo VIP — Seguro");
  const [targetGroup, setTargetGroup] = useState<string>("Achadinhos & Ofertas VIP");
  const [minDiscount, setMinDiscount] = useState<number>(15);
  const [priceMin, setPriceMin] = useState<number>(15);
  const [priceMax, setPriceMax] = useState<number>(120);
  const [minSales, setMinSales] = useState<number>(50);
  const [kwReq, setKwReq] = useState<string>("");
  const [kwBlk, setKwBlk] = useState<string>("ebook, digital, curso");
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

  const loadGroups = useCallback(async () => {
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
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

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
    setKwBlk((p.keywords_blocked || []).join(", "));
    setDailyLimit(p.daily_limit);
    setWindowStart(p.window_start);
    setWindowEnd(p.window_end);
    setMinInterval(p.min_interval_minutes);
    setApprovalMode(p.approval_mode);
    setTtlHours(p.queue_ttl_hours);
    setTemplate(p.template);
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
    setBusy(true);
    try {
      const payload = {
        preset_key: presetKey,
        name,
        target_group: targetGroup,
        min_discount_pct: minDiscount,
        price_min: priceMin,
        price_max: priceMax,
        min_sales: minSales,
        keywords_required: kwReq.split(",").map((s) => s.trim()).filter(Boolean),
        keywords_blocked: kwBlk.split(",").map((s) => s.trim()).filter(Boolean),
        stores: ["shopee"],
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
      setEditingId(null);
      await loadGroups();
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleKillSwitch = async () => {
    const next = !killSwitch;
    try {
      await apiFetch("/api/automation/kill-switch", {
        method: "POST",
        body: JSON.stringify({ enabled: next }),
      });
      setKillSwitch(next);
      onNotify(next ? "Kill Switch ATIVADO: todos os disparos pausados!" : "Disparos liberados.");
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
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

      {/* Instância WhatsApp Server-Side (Fase 3) */}
      {waStatus && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-extrabold">
                  Instância WhatsApp no Servidor (24h — sem PC ligado)
                </span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    waStatus.state === "connected"
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                      : waStatus.state === "qr_ready"
                      ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                      : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  {waStatus.state === "connected"
                    ? `Conectado (${waStatus.phone || "Business"})`
                    : waStatus.state === "qr_ready"
                    ? "Aguardando Pareamento QR"
                    : waStatus.state === "not_configured"
                    ? "Aguardando Worker (Extensão Chrome ativa como fallback)"
                    : "Desconectado"}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Último heartbeat:{" "}
                {waStatus.last_heartbeat ? formatarDataPTBR(waStatus.last_heartbeat) : "Ainda não conectado"}
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void loadGroups()}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer"
              >
                Atualizar Status
              </button>
              {waStatus.wa_worker_url_set && (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await apiFetch("/api/whatsapp-worker/action", {
                          method: "POST",
                          body: JSON.stringify({ action: "reconnect" }),
                        });
                        onNotify("Reconexão do WhatsApp Worker solicitada.");
                        await loadGroups();
                      } catch (err: unknown) {
                        onNotify(extrairMensagemErro(err));
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer"
                  >
                    Reconectar
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await apiFetch("/api/whatsapp-worker/action", {
                          method: "POST",
                          body: JSON.stringify({ action: "logout" }),
                        });
                        onNotify("Sessão encerrada; novo QR Code será gerado.");
                        await loadGroups();
                      } catch (err: unknown) {
                        onNotify(extrairMensagemErro(err));
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-bold cursor-pointer"
                  >
                    Novo QR Code
                  </button>
                </>
              )}
            </div>
          </div>

          {waStatus.alert && (
            <div className="rounded-xl border border-rose-500/50 bg-rose-950/20 px-3 py-2 text-xs text-rose-400 font-semibold">
              Alerta: {waStatus.alert}
            </div>
          )}

          {waStatus.state === "qr_ready" && waStatus.qr_data_url && (
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-amber-500/40 bg-amber-950/10 p-3">
              <img
                src={waStatus.qr_data_url}
                alt="QR Code WhatsApp"
                className="w-40 h-40 rounded-lg bg-white p-1"
              />
              <div className="text-xs space-y-1 max-w-md">
                <div className="font-bold text-amber-400">Escaneie com seu WhatsApp Business dedicado:</div>
                <div>1. Abra o WhatsApp Business → Aparelhos conectados → Conectar aparelho.</div>
                <div>2. Aponte para este QR Code. Após conectar, a fila passa a rodar sozinha 24h.</div>
              </div>
            </div>
          )}

          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-400">
            <strong>Aviso de risco &amp; hospedagem:</strong> Automação não oficial (Baileys): o risco de restrição/banimento do número é mitigado pelas travas (45 min, 08h–22h, aquecimento), não eliminado. Use <strong>número WhatsApp Business dedicado</strong> + ADM reserva. Hospedagem sempre-ligada: <strong>Oracle Cloud Always Free (R$ 0/mês)</strong> ou VPS Linux (~US$ 4–5/mês). Não usar Render Free/Cloud Run para sessão persistente.
          </div>
        </div>
      )}

      {/* Lista de Grupos */}
      <div className="grid md:grid-cols-2 gap-4">
        {loading ? (
          <div className="text-xs text-slate-500">Carregando grupos de disparo...</div>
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
                    Destino: <strong>{g.target_group}</strong> • Intervalo ≥ {g.min_interval_minutes} min • TTL {g.queue_ttl_hours}h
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
                  onClick={() => {
                    setEditingId(g.id);
                    setPresetKey(g.preset_key);
                    setName(g.name);
                    setTargetGroup(g.target_group);
                    setMinDiscount(g.min_discount_pct);
                    setPriceMin(g.price_min);
                    setPriceMax(g.price_max);
                    setMinSales(g.min_sales);
                    setKwReq((g.keywords_required || []).join(", "));
                    setKwBlk((g.keywords_blocked || []).join(", "));
                    setDailyLimit(g.daily_limit);
                    setWindowStart(g.window_start);
                    setWindowEnd(g.window_end);
                    setMinInterval(g.min_interval_minutes);
                    setApprovalMode(g.approval_mode);
                    setTtlHours(g.queue_ttl_hours);
                    setTemplate(g.template);
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-slate-700 cursor-pointer"
                >
                  Editar
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch(`/api/dispatch-groups/${g.id}`, { method: "DELETE" });
                    await loadGroups();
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
        onSubmit={handleSave}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-extrabold">
            {editingId ? `Editando Grupo #${editingId}` : "Novo Grupo de Disparo"}
          </h4>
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
            <label className="block font-bold mb-1">Grupo WhatsApp Alvo</label>
            <input
              value={targetGroup}
              onChange={(e) => setTargetGroup(e.target.value)}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
            />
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

        <details className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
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
            <label className="block font-bold mb-1">Palavras Obrigatórias (vírgula)</label>
            <input
              value={kwReq}
              onChange={(e) => setKwReq(e.target.value)}
              placeholder="Opcional"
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
              onClick={() => setEditingId(null)}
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
