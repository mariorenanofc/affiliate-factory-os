"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Check,
  CheckCircle2,
  Eye,
  Flame,
  Layers,
  Package,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Video,
} from "lucide-react";
import { apiFetch } from "../lib/api";
import {
  extrairMensagemErro,
  formatarMoedaBRL,
  formatarNumeroPTBR,
  traduzirConstantePTBR,
} from "../lib/sanitization";
import type {
  ConversionReportResponse,
  CreativeJob,
  ProductItem,
} from "../types/domain";
import { PaginationBar } from "./ui/UiPrimitives";

interface MonitoringDashboardProps {
  creatives: CreativeJob[];
  products: ProductItem[];
  conversionReport: ConversionReportResponse | null;
  onRefresh: () => Promise<void> | void;
  onOpenStudio: (job: CreativeJob) => void;
  onOpenPackage: (product: ProductItem) => void;
  onAskCopilot: (prompt: string) => void;
  onNotify: (msg: string) => void;
}

type FilterMode = "all" | "published" | "ready" | "with_sales";

interface MetricHistoryPoint {
  id: number;
  creative_job_id: number;
  label: string;
  views_total: number;
  sales_total: number;
  delta_views: number;
  delta_sales: number;
  product_title: string;
}

interface MetricDeltaInfo {
  delta_views: number;
  delta_sales: number;
  recorded_at: string;
  updates_count: number;
}

interface MetricsHistoryResponse {
  points: MetricHistoryPoint[];
  latest_deltas: Record<string, MetricDeltaInfo>;
}

function formatEngineLabel(engine?: string): string {
  const traduzido = traduzirConstantePTBR(engine);
  if (traduzido && traduzido !== "—" && traduzido !== (engine || "").trim()) {
    return traduzido;
  }
  const low = (engine || "").toLowerCase();
  if (low === "external_published") return "Publicado Externamente";
  if (low.includes("omni") && low.includes("remix")) return "Remix Viral IA";
  if (low.includes("omni")) return "Omni IA";
  if (low.includes("attached") || low.includes("flow") || low.includes("real")) {
    return "Fluxo Híbrido (Clipes Reais)";
  }
  return "Motor Local FFmpeg";
}

export function MonitoringDashboard({
  creatives,
  products,
  conversionReport,
  onRefresh,
  onOpenStudio,
  onOpenPackage,
  onAskCopilot,
  onNotify,
}: MonitoringDashboardProps) {
  const [filter, setFilter] = useState<FilterMode>("all");
  const [tablePage, setTablePage] = useState<number>(1);
  const tablePageSize = 8;
  const [editingId, setEditingId] = useState<number | null>(null);
  const [viewsDraft, setViewsDraft] = useState<number>(0);
  const [salesDraft, setSalesDraft] = useState<number>(0);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [scalingId, setScalingId] = useState<number | null>(null);
  const [healthPoints, setHealthPoints] = useState<number>(4);
  const [extProductId, setExtProductId] = useState<number>(products[0]?.id || 0);
  const [extViews, setExtViews] = useState<number>(0);
  const [extSales, setExtSales] = useState<number>(0);
  const [registeringExt, setRegisteringExt] = useState<boolean>(false);
  const [chartJobId, setChartJobId] = useState<number | null>(null);
  const [chartMode, setChartMode] = useState<"total" | "delta">("total");
  const [historyData, setHistoryData] = useState<MetricsHistoryResponse>({
    points: [],
    latest_deltas: {},
  });

  useEffect(() => {
    let active = true;
    const qs = chartJobId ? `?creative_id=${chartJobId}` : "";
    apiFetch<MetricsHistoryResponse>(`/api/creatives/metrics-history${qs}`)
      .then((res) => {
        if (active && res) setHistoryData(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [creatives, chartJobId]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("shopee_health_points");
      if (saved !== null && !Number.isNaN(Number(saved))) {
        setHealthPoints(Math.max(0, Math.min(15, Number(saved))));
      }
    } catch {
      // ignore
    }
  }, []);

  const updateHealthPoints = (val: number) => {
    const clamped = Math.max(0, Math.min(15, val));
    setHealthPoints(clamped);
    try {
      window.localStorage.setItem("shopee_health_points", String(clamped));
    } catch {
      // ignore
    }
  };

  const productById = useMemo(() => {
    const map = new Map<number, ProductItem>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  const stats = useMemo(() => {
    const total = creatives.length;
    const published = creatives.filter((c) => c.status === "published");
    const totalViews = creatives.reduce((acc, c) => acc + (c.views_count || 0), 0);
    const totalSales = creatives.reduce((acc, c) => acc + (c.sales_count || 0), 0);
    const avgViewsAll = total > 0 ? totalViews / total : 0;
    const avgViewsPublished =
      published.length > 0
        ? published.reduce((acc, c) => acc + (c.views_count || 0), 0) / published.length
        : 0;

    const vitrineCount = creatives.filter((c) => c.product_in_vitrine).length;
    const vitrinePct = total > 0 ? Math.round((vitrineCount / total) * 100) : 80;

    const bestVideo = [...creatives].sort(
      (a, b) => (b.views_count || 0) - (a.views_count || 0)
    )[0];

    const byEngine = new Map<
      string,
      { label: string; count: number; views: number; sales: number }
    >();
    for (const c of creatives) {
      const label = formatEngineLabel(c.render_engine);
      const cur = byEngine.get(label) || { label, count: 0, views: 0, sales: 0 };
      cur.count += 1;
      cur.views += c.views_count || 0;
      cur.sales += c.sales_count || 0;
      byEngine.set(label, cur);
    }

    return {
      total,
      publishedCount: published.length,
      publishRatePct: total > 0 ? Math.round((published.length / total) * 100) : 0,
      totalViews,
      totalSales,
      avgViewsAll,
      avgViewsPublished,
      vitrinePct,
      bestVideo,
      engines: Array.from(byEngine.values()),
    };
  }, [creatives]);

  const filteredCreatives = useMemo(() => {
    if (filter === "published") return creatives.filter((c) => c.status === "published");
    if (filter === "ready") return creatives.filter((c) => c.status !== "published");
    if (filter === "with_sales") return creatives.filter((c) => (c.sales_count || 0) > 0);
    return creatives;
  }, [creatives, filter]);

  const handleSaveInlineMetrics = async (jobId: number) => {
    setSavingId(jobId);
    try {
      await apiFetch(`/api/creatives/${jobId}/metrics`, {
        method: "PATCH",
        body: JSON.stringify({ views_count: viewsDraft, sales_count: salesDraft }),
      });
      setEditingId(null);
      await onRefresh();
      onNotify("Views e vendas atualizados no monitoramento!");
    } catch (err) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setSavingId(null);
    }
  };

  const handleTogglePublished = async (job: CreativeJob) => {
    const nextStatus = job.status === "published" ? "ready" : "published";
    setSavingId(job.id);
    try {
      await apiFetch(`/api/creatives/${job.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      await onRefresh();
      onNotify(
        nextStatus === "published"
          ? "Vídeo marcado como Publicado!"
          : "Vídeo movido para Pronto (rascunho)."
      );
    } catch (err) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setSavingId(null);
    }
  };

  const handleRegisterExternal = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = extProductId || products[0]?.id;
    if (!targetId) {
      onNotify("Cadastre primeiro o produto na aba Produtos.");
      return;
    }
    setRegisteringExt(true);
    try {
      await apiFetch("/api/creatives/register-external", {
        method: "POST",
        body: JSON.stringify({
          product_id: targetId,
          views_count: extViews,
          sales_count: extSales,
        }),
      });
      setExtViews(0);
      setExtSales(0);
      await onRefresh();
      onNotify("Vídeo externo registrado como Publicado no monitoramento!");
    } catch (err) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setRegisteringExt(false);
    }
  };

  const handleScaleWinner = async (job: CreativeJob) => {
    setScalingId(job.id);
    try {
      const created = await apiFetch<CreativeJob>(
        `/api/creatives/${job.id}/variation`,
        {
          method: "POST",
          body: JSON.stringify({
            angle: "curiosity",
            voice_rate: "+6%",
          }),
        },
        360000
      );
      await onRefresh();
      onNotify("Variação vencedora criada com novo gancho e Áudio Pro!");
      onOpenStudio(created);
    } catch (err) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setScalingId(null);
    }
  };

  const healthStatus =
    healthPoints <= 5
      ? { label: "Bom", color: "text-emerald-700 dark:text-emerald-400", bg: "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/50" }
      : healthPoints <= 11
      ? { label: "Atenção", color: "text-amber-700 dark:text-amber-300", bg: "bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/50" }
      : { label: "Risco Alto", color: "text-red-700 dark:text-red-300", bg: "bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/50" };

  return (
    <div className="space-y-6 animate-ease-out-enter">
      {/* Cabeçalho + Ação Copiloto */}
      <section className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl px-5 py-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-commerce-orange" />
            Monitoramento de Vídeos, Views &amp; Publicações
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Acompanhe o contador total de views, média por vídeo, equilíbrio 80/20 e saúde da conta Shopee.
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            onAskCopilot(
              `Analise meus ${stats.total} vídeos (${stats.publishedCount} publicados, ${stats.totalViews} views totais, média ${stats.avgViewsAll.toFixed(1)} views/vídeo, ${stats.totalSales} vendas) e me diga o que priorizar hoje.`
            )
          }
          className="press-feedback shrink-0 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold"
        >
          <Sparkles className="w-3.5 h-3.5 text-commerce-orange" />
          Analisar desempenho com Copiloto
        </button>
      </section>

      {/* Bloco 1: KPIs Principais com Contador e Média de Views */}
      <section className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-5 space-y-1">
          <div className="text-xs font-bold text-slate-500 flex items-center justify-between">
            <span>Contador Geral de Views</span>
            <Eye className="w-4 h-4 text-commerce-orange" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
            {stats.totalViews.toLocaleString("pt-BR")}
          </div>
          <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
            Média geral: {formatarNumeroPTBR(stats.avgViewsAll, 1)} views/vídeo
            {stats.publishedCount > 0 &&
              ` • ${formatarNumeroPTBR(stats.avgViewsPublished, 1)} nos publicados`}
          </div>
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-5 space-y-1">
          <div className="text-xs font-bold text-slate-500 flex items-center justify-between">
            <span>Gerados vs. Publicados</span>
            <Video className="w-4 h-4 text-sky-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
            {stats.publishedCount} / {stats.total}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Taxa de publicação: <strong>{stats.publishRatePct}%</strong>
          </div>
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-5 space-y-1">
          <div className="text-xs font-bold text-slate-500 flex items-center justify-between">
            <span>Vendas &amp; Comissão</span>
            <TrendingUp className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
            {stats.totalSales} vendas
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {conversionReport
              ? `Comissão líq. média: ${formatarMoedaBRL(conversionReport.local_stats.avg_net_commission)}/item`
              : "Atualize vendas na tabela abaixo"}
          </div>
        </div>

        <div className={`border rounded-2xl p-5 space-y-1.5 ${healthStatus.bg}`}>
          <div className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
            <span>Saúde Shopee Vídeo</span>
            {healthPoints <= 5 ? (
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-amber-600" />
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className={`text-xl font-extrabold font-mono ${healthStatus.color}`}>
              {healthPoints}/15 ({healthStatus.label})
            </span>
            <input
              type="number"
              min={0}
              max={15}
              aria-label="Pontos de penalidade Shopee"
              value={healthPoints}
              onChange={(e) => updateHealthPoints(Number(e.target.value) || 0)}
              className="w-14 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-mono text-center"
            />
          </div>
          <div className="text-[11px] text-slate-600 dark:text-slate-400">
            Alerta em 6+ pts • Sempre mostre o produto real.
          </div>
        </div>
      </section>

      {/* Bloco 2: Regra 80/20 & Comparativo por Motor */}
      <section className="grid lg:grid-cols-2 gap-5">
        <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-commerce-orange" />
              Equilíbrio Vitrine (80%) vs. Feed (20%)
            </h3>
            <span className="text-xs font-mono font-bold text-slate-600 dark:text-slate-300">
              {stats.vitrinePct}% Vitrine • {100 - stats.vitrinePct}% Feed
            </span>
          </div>
          <div className="w-full h-3 rounded-full bg-amber-200 dark:bg-amber-950/60 overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all"
              style={{ width: `${stats.vitrinePct}%` }}
            />
          </div>
          {stats.bestVideo && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <span className="font-bold text-commerce-orange inline-flex items-center gap-1">
                  <Flame className="w-3.5 h-3.5" />
                  Campeão de views:
                </span>{" "}
                <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                  {stats.bestVideo.product_title}
                </span>
              </div>
              <span className="font-mono font-extrabold text-slate-900 dark:text-white shrink-0">
                {stats.bestVideo.views_count || 0} views
              </span>
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
            Média de Views por Motor de Vídeo
          </h3>
          {stats.engines.length === 0 ? (
            <p className="text-xs text-slate-500">Nenhum vídeo gerado ainda.</p>
          ) : (
            <div className="space-y-2">
              {stats.engines.map((eng) => {
                const avg = eng.count > 0 ? eng.views / eng.count : 0;
                return (
                  <div
                    key={eng.label}
                    className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2 text-xs"
                  >
                    <div>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {eng.label}
                      </span>
                      <span className="text-slate-500 ml-2">({eng.count} vídeos)</span>
                    </div>
                    <div className="font-mono font-bold text-slate-800 dark:text-slate-200">
                      {eng.views} views •{" "}
                      <span className="text-commerce-orange">
                        {avg.toFixed(1)}/vídeo
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Bloco 2.5: Gráfico de Evolução Histórica de Contadores */}
      <section className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-commerce-orange" />
              Histórico &amp; Evolução de Views (Snapshots)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Cada atualização salva o ganho (+delta) para você acompanhar o ritmo real dos vídeos.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filtrar gráfico por vídeo"
              value={chartJobId ?? ""}
              onChange={(e) =>
                setChartJobId(e.target.value ? Number(e.target.value) : null)
              }
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 max-w-[230px]"
            >
              <option value="">Toda a Conta (Acumulado)</option>
              {creatives.map((c) => (
                <option key={c.id} value={c.id}>
                  #{c.id} — {c.product_title.slice(0, 35)}
                </option>
              ))}
            </select>
            <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 p-0.5">
              <button
                type="button"
                onClick={() => setChartMode("total")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                  chartMode === "total"
                    ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs"
                    : "text-slate-500"
                }`}
              >
                Total
              </button>
              <button
                type="button"
                onClick={() => setChartMode("delta")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                  chartMode === "delta"
                    ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs"
                    : "text-slate-500"
                }`}
              >
                +Ganho
              </button>
            </div>
          </div>
        </div>

        {historyData.points.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">
            Atualize as views de qualquer vídeo para iniciar a linha histórica de snapshots.
          </p>
        ) : (
          (() => {
            const visiblePts = historyData.points.slice(-16);
            const values = visiblePts.map((pt) =>
              chartMode === "total" ? pt.views_total : Math.max(0, pt.delta_views)
            );
            const maxVal = Math.max(1, ...values);
            return (
              <div className="space-y-2">
                <div className="h-36 flex items-end gap-2 pt-4 px-1 border-b border-slate-200 dark:border-slate-800">
                  {visiblePts.map((pt) => {
                    const val =
                      chartMode === "total" ? pt.views_total : Math.max(0, pt.delta_views);
                    const heightPct = Math.max(8, Math.round((val / maxVal) * 100));
                    return (
                      <div
                        key={pt.id}
                        title={`${pt.label} | ${pt.product_title}: ${pt.views_total} views (${pt.delta_views >= 0 ? "+" : ""}${pt.delta_views}) | ${pt.sales_total} vendas`}
                        className="flex-1 min-w-[16px] flex flex-col items-center justify-end h-full group"
                      >
                        <span className="text-[10px] font-mono font-bold text-slate-600 dark:text-slate-300 mb-1">
                          {chartMode === "delta" ? `+${val}` : val}
                        </span>
                        <div
                          className={`w-full rounded-t-lg transition-colors ${
                            chartMode === "delta"
                              ? "bg-emerald-500 group-hover:bg-emerald-400"
                              : "bg-commerce-orange group-hover:bg-orange-400"
                          }`}
                          style={{ height: `${heightPct}%` }}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="flex justify-between gap-2 px-1 text-[10px] font-mono text-slate-400 overflow-hidden">
                  <span>{visiblePts[0]?.label}</span>
                  <span>
                    Última leitura: {visiblePts[visiblePts.length - 1]?.label}
                  </span>
                </div>
              </div>
            );
          })()
        )}
      </section>

      {/* Bloco 3: Tabela de Controle de Publicações */}
      <section className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-5 space-y-4">
        <form
          onSubmit={(e) => void handleRegisterExternal(e)}
          className="rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#1a1e28]/60 p-3.5 flex flex-col lg:flex-row lg:items-end gap-3"
        >
          <div className="flex-1 min-w-0 space-y-1">
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">
              Já publicou fora da plataforma? Selecione o produto para registrar no Monitoramento:
            </label>
            <select
              value={extProductId || products[0]?.id || ""}
              onChange={(e) => setExtProductId(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  #{p.id} — {p.title}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end gap-2 shrink-0">
            <div className="space-y-1">
              <label className="block text-[10px] font-bold text-slate-500">Views</label>
              <input
                type="number"
                min={0}
                value={extViews}
                onChange={(e) => setExtViews(Number(e.target.value) || 0)}
                className="w-24 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] font-bold text-slate-500">Vendas</label>
              <input
                type="number"
                min={0}
                value={extSales}
                onChange={(e) => setExtSales(Number(e.target.value) || 0)}
                className="w-20 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono"
              />
            </div>
            <button
              type="submit"
              disabled={registeringExt || products.length === 0}
              className="px-3.5 py-2 rounded-xl bg-commerce-orange hover:bg-orange-600 text-white text-xs font-bold disabled:opacity-50"
            >
              {registeringExt ? "Salvando..." : "+ Marcar como Publicado"}
            </button>
          </div>
        </form>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
            Controle de Publicações ({filteredCreatives.length})
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: "all" as const, label: "Todos" },
              { id: "published" as const, label: "Publicados" },
              { id: "ready" as const, label: "Prontos / Rascunho" },
              { id: "with_sales" as const, label: "Com Venda" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setFilter(tab.id);
                  setTablePage(1);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                  filter === tab.id
                    ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white"
                    : "bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                <th className="py-2.5 px-3">Produto / Gancho</th>
                <th className="py-2.5 px-3">Motor &amp; Foto</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Views</th>
                <th className="py-2.5 px-3">Vendas</th>
                <th className="py-2.5 px-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {filteredCreatives
                .slice((tablePage - 1) * tablePageSize, tablePage * tablePageSize)
                .map((job) => {
                const prod = productById.get(job.product_id);
                const hasRealPhoto = Boolean(prod?.image_url);
                const isEditing = editingId === job.id;
                const isPublished = job.status === "published";
                const isWinner =
                  (job.sales_count || 0) > 0 ||
                  (stats.avgViewsAll > 0 && (job.views_count || 0) >= stats.avgViewsAll);

                return (
                  <tr
                    key={job.id}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40"
                  >
                    <td className="py-3 px-3 max-w-[260px]">
                      <div className="font-bold text-slate-900 dark:text-white truncate">
                        {job.product_title}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {job.hook}
                      </div>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="font-semibold text-slate-700 dark:text-slate-300">
                        {formatEngineLabel(job.render_engine)}
                      </div>
                      <div className="mt-0.5">
                        {hasRealPhoto ? (
                          <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                            ✓ Foto oficial OK
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold text-amber-600">
                            ⚠ Sem foto oficial
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={savingId === job.id}
                        onClick={() => void handleTogglePublished(job)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold ${
                          isPublished
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        {isPublished ? "Publicado" : "Pronto"}
                      </button>
                    </td>

                    <td className="py-3 px-3 font-mono font-bold whitespace-nowrap">
                      {isEditing ? (
                        <input
                          type="number"
                          min={0}
                          value={viewsDraft}
                          onChange={(e) => setViewsDraft(Number(e.target.value) || 0)}
                          className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                        />
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <span>{(job.views_count || 0).toLocaleString("pt-BR")}</span>
                          {historyData.latest_deltas[String(job.id)] &&
                            historyData.latest_deltas[String(job.id)].delta_views > 0 && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                                +{historyData.latest_deltas[String(job.id)].delta_views}
                              </span>
                            )}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 font-mono font-bold whitespace-nowrap">
                      {isEditing ? (
                        <input
                          type="number"
                          min={0}
                          value={salesDraft}
                          onChange={(e) => setSalesDraft(Number(e.target.value) || 0)}
                          className="w-16 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                        />
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <span>{job.sales_count || 0}</span>
                          {historyData.latest_deltas[String(job.id)] &&
                            historyData.latest_deltas[String(job.id)].delta_sales > 0 && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                +{historyData.latest_deltas[String(job.id)].delta_sales}
                              </span>
                            )}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {isEditing ? (
                          <button
                            type="button"
                            disabled={savingId === job.id}
                            onClick={() => void handleSaveInlineMetrics(job.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold"
                          >
                            <Check className="w-3 h-3" />
                            Salvar
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(job.id);
                              setViewsDraft(job.views_count || 0);
                              setSalesDraft(job.sales_count || 0);
                            }}
                            className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            + Views/Vendas
                          </button>
                        )}
                        {isWinner && (
                          <button
                            type="button"
                            disabled={scalingId === job.id}
                            onClick={() => void handleScaleWinner(job)}
                            title="Criar variação B com novo gancho e legenda CapCut"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-commerce-orange hover:bg-orange-600 text-white text-[11px] font-bold disabled:opacity-50"
                          >
                            <Flame className="w-3 h-3" />
                            {scalingId === job.id ? "Escalando..." : "Escalar"}
                          </button>
                        )}
                        {prod && (
                          <button
                            type="button"
                            onClick={() => onOpenPackage(prod)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold"
                          >
                            <Package className="w-3 h-3 text-commerce-orange" />
                            Pacote
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenStudio(job)}
                          className="px-2.5 py-1 rounded-lg bg-orange-50 dark:bg-orange-950/40 text-commerce-orange text-[11px] font-bold"
                        >
                          Estúdio
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={tablePage}
          pageSize={tablePageSize}
          totalItems={filteredCreatives.length}
          onPageChange={setTablePage}
          itemLabel="vídeos"
        />
      </section>
    </div>
  );
}
