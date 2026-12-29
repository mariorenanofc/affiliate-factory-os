"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  BarChart3,
  BookOpen,
  Calculator,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Flame,
  KeyRound,
  Layers,
  Lock,
  Moon,
  Package,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Sun,
  Tag,
  Trash2,
  TrendingUp,
  Upload,
  Video,
  X,
} from "lucide-react";
import { apiFetch, mediaUrl, API_BASE, MEDIA_WORKER_BASE, mediaWorkerFetch, getAdminAuthHeaders } from "../lib/api";
import {
  extrairMensagemErro,
  formatarDataPTBR,
  formatarMoedaBRL,
  formatarNumeroPTBR,
  sanitizarNumeroSeguro,
  sanitizarTextoLivre,
  traduzirConstantePTBR,
  urlSegura,
} from "../lib/sanitization";
import { DotMatrixLoader, Skeleton } from "../components/DotMatrixLoader";
import { PaginationBar } from "../components/ui/UiPrimitives";
import {
  CopilotDrawer,
  type CopilotPreferences,
} from "../components/CopilotDrawer";
import { ProductWorkspaceModal } from "../components/ProductWorkspaceModal";
import { AdminLockScreen } from "../components/AdminLockScreen";
import { LATEST_EXTENSION_VERSION } from "../lib/extensionVersion";
import { ScriptPreviewModal } from "../components/ScriptPreviewModal";
import { MonitoringDashboard } from "../components/MonitoringDashboard";
import { StudioGallery } from "../components/StudioGallery";
import { StudioWorkspaceModal } from "../components/StudioWorkspaceModal";
import { VideoDownloaderPanel } from "../components/VideoDownloaderPanel";
import { VideoDraftQueueCard } from "../components/VideoDraftQueueCard";
import { HojeOverviewPanel } from "../components/HojeOverviewPanel";
import { StoryDispatchModal } from "../components/StoryDispatchModal";
import { TemplatesStudioSection } from "../components/TemplatesStudioSection";
import { AutomationSection } from "../components/AutomationSection";
import { GrowthSection } from "../components/GrowthSection";
import { HotOffersDiscovery } from "../components/HotOffersDiscovery";
import {
  checkLocalAndroidAgent,
  sendCreativeToShopeeDraft,
  sendLocalFileToShopeeDraft,
  type AndroidAgentHealth,
  type AndroidDraftResult,
} from "../lib/androidBridge";
import { SetupGuide } from "../components/SetupGuide";
import {
  BusinessRuleVisual,
  ChampionProductVisual,
  WeeklyDayVisualHeader,
} from "../components/VisualReferenceCards";
import type {
  AdvisorConsultResponse,
  ApiCapabilities,
  BusinessRulesBundleResponse,
  CanonicalBusinessRule,
  ConversionReportResponse,
  CreativeJob,
  DashboardMetrics,
  DashboardSummaryResponse,
  GlobalArbitrageSignal,
  HealthResponse,
  IncomeSimulationResult,
  LiveRadarResponse,
  NicheProfile,
  ProductItem,
  SetupStatus,
  ShopeeHotSearchResponse,
  StationId,
  StrategicAdvice,
  SystemSettings,
  UploadImageResponse,
  UrlInspectionResult,
  VerifyKeyResult,
  WeeklyPlanResponse,
} from "../types/domain";

const RemotionPreview = dynamic(
  () => import("../components/RemotionPreview").then((m) => m.RemotionPreview),
  { ssr: false }
);

const INITIAL_SETTINGS: SystemSettings = {
  gemini_api_key: "",
  shopee_app_id: "",
  shopee_app_secret: "",
  meli_access_token: "",
  meli_affiliate_tag: "",
  amazon_tag: "",
  youtube_api_key: "",
  default_voice: "pt-BR-FranciscaNeural",
};

function formatPlatformBadgeLabel(platform?: string): string {
  switch ((platform || "").toLowerCase()) {
    case "shopee":
      return "Shopee";
    case "mercadolivre":
      return "Mercado Livre";
    case "amazon":
      return "Amazon";
    case "aliexpress":
      return "AliExpress";
    case "tiktok":
      return "TikTok Shop";
    default:
      return "Outra Loja";
  }
}

function formatShopeeSeoCaption(
  hook: string,
  productTitle: string,
  hashtagsShopee: string,
  maxLen = 150
): string {
  const tags = hashtagsShopee
    .trim()
    .split(/\s+/)
    .filter((t) => t.startsWith("#"))
    .slice(0, 3)
    .join(" ");
  const cleanHook = hook.trim().replace(/\s+/g, " ");
  const shortProd = productTitle.trim().split(/\s+/).slice(0, 4).join(" ");

  const fullCandidate = `${cleanHook} — ${shortProd} ${tags}`.replace(/\s+/g, " ").trim();
  if (fullCandidate.length <= maxLen) return fullCandidate;

  const hookPlusTags = `${cleanHook} ${tags}`.replace(/\s+/g, " ").trim();
  if (hookPlusTags.length <= maxLen) return hookPlusTags;

  const reserveForTags = tags ? tags.length + 1 : 0;
  const maxHookLen = Math.max(20, maxLen - reserveForTags - 1);
  const trimmedHook =
    cleanHook.length > maxHookLen
      ? `${cleanHook.slice(0, maxHookLen).trimEnd()}…`
      : cleanHook;
  return `${trimmedHook}${tags ? ` ${tags}` : ""}`.slice(0, maxLen).trim();
}

interface AiUsageSummary {
  ollama: { online: boolean; models: string[]; active_model: string };
  gemini: { configured: boolean; status: string; last_error: string };
  counters: {
    ollama_calls: number;
    gemini_text_calls: number;
    gemini_video_calls: number;
    local_fallback_calls: number;
  };
  video_engine_mode: string;
  recommendation: {
    agent: string;
    title: string;
    detail: string;
    can_switch_to_economic: boolean;
  };
}

export default function AffiliateGuidedCockpit() {
  const [adminChecked, setAdminChecked] = useState<boolean>(false);
  const [adminUnlocked, setAdminUnlocked] = useState<boolean>(false);
  const [extUpdateDismissed, setExtUpdateDismissed] = useState<boolean>(false);
  const [installedExtVersion, setInstalledExtVersion] = useState<string | null>(null);
  const [station, setStation] = useState<StationId>("start");

  useEffect(() => {
    const syncExtVersion = () => {
      const v = document.documentElement.getAttribute("data-af-ext-version");
      setInstalledExtVersion(v || "outdated");
    };
    const timer = setTimeout(syncExtVersion, 600);
    window.addEventListener("af-extension-detected", syncExtVersion);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("af-extension-detected", syncExtVersion);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const checkAdmin = async () => {
      try {
        const savedToken =
          typeof window !== "undefined"
            ? window.localStorage.getItem("af_admin_unlocked_token") || ""
            : "";
        const res = await apiFetch<{ ok: boolean; protected?: boolean }>(
          "/api/admin/verify-access",
          {
            method: "POST",
            body: JSON.stringify({ code: savedToken }),
          }
        );
        if (!cancelled && res.ok) {
          setAdminUnlocked(true);
        }
      } catch {
        if (!cancelled) {
          setAdminUnlocked(false);
        }
      } finally {
        if (!cancelled) {
          setAdminChecked(true);
        }
      }
    };
    void checkAdmin();
    const onAuthRequired = () => setAdminUnlocked(false);
    window.addEventListener("af-admin-auth-required", onAuthRequired);
    return () => {
      cancelled = true;
      window.removeEventListener("af-admin-auth-required", onAuthRequired);
    };
  }, []);
  const firstLoadDone = useRef<boolean>(false);
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState<boolean>(false);
  const [darkMode, setDarkMode] = useState<boolean>(false);

  const [initialLoading, setInitialLoading] = useState<boolean>(true);
  const [connectionError, setConnectionError] = useState<string>("");
  const [apiOnline, setApiOnline] = useState<boolean>(false);
  const [capabilities, setCapabilities] = useState<ApiCapabilities>({
    gemini_active: false,
    shopee_api_active: false,
    meli_token_active: false,
    youtube_api_active: false,
    hybrid_mode: true,
  });
  const [metrics, setMetrics] = useState<DashboardMetrics>({
    total_products: 0,
    compliant_products: 0,
    generated_videos: 0,
    published_videos: 0,
    today_generated_videos: 0,
    daily_goal_target: 3,
    avg_commission_rate: 16,
    vitrine_ratio_pct: 80,
  });

  // Dados centrais
  const [profiles, setProfiles] = useState<NicheProfile[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<number | null>(null);
  const [radar, setRadar] = useState<LiveRadarResponse | null>(null);
  const [advice, setAdvice] = useState<StrategicAdvice | null>(null);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [topSemaphore, setTopSemaphore] = useState<{
    waState: string;
    pendingTotal: number;
    sentToday: number;
    bridgeOpen: number;
  }>({ waState: "not_configured", pendingTotal: 0, sentToday: 0, bridgeOpen: 0 });

  useEffect(() => {
    let active = true;
    const loadTopSemaphore = async () => {
      try {
        const [waRes, schedRes, bridgeRes] = await Promise.all([
          apiFetch<{ state?: string }>("/api/whatsapp-worker/status").catch(() => null),
          apiFetch<{ counts?: { pending_total?: number; sent_today?: number }; upcoming?: unknown[] }>("/api/scheduler").catch(() => null),
          apiFetch<{ items?: Array<{ status?: string }> }>("/api/agent-tasks?summary=1").catch(() => null),
        ]);
        if (!active) return;
        if (schedRes) {
          setApiOnline(true);
          setConnectionError("");
        }
        const openBridge = bridgeRes
          ? (bridgeRes.items || []).filter((t) => t.status && t.status !== "done").length
          : null;
        setTopSemaphore((prev) => ({
          waState: waRes?.state || prev.waState,
          pendingTotal: schedRes
            ? (schedRes.counts?.pending_total ?? (schedRes.upcoming?.length || 0))
            : prev.pendingTotal,
          sentToday: schedRes ? (schedRes.counts?.sent_today ?? 0) : prev.sentToday,
          bridgeOpen: openBridge !== null ? openBridge : prev.bridgeOpen,
        }));
      } catch {
        // mantém último estado do semáforo
      }
    };
    void loadTopSemaphore();
    return () => {
      active = false;
    };
  }, [station]);
  const [creatives, setCreatives] = useState<CreativeJob[]>([]);
  const [selectedCreative, setSelectedCreative] = useState<CreativeJob | null>(null);
  const [rules, setRules] = useState<CanonicalBusinessRule[]>([]);
  const [selectedRulePillar, setSelectedRulePillar] = useState<string>("Todas");

  // Controles interativos da Estação 1 (Ideias do Dia)
  const [showAdvisorDrawer, setShowAdvisorDrawer] = useState<boolean>(false);
  const [ideaInput, setIdeaInput] = useState<string>("");
  const [monthSim, setMonthSim] = useState<string>("");
  const [consultingAdvisor, setConsultingAdvisor] = useState<boolean>(false);
  const [hotSearchRaw, setHotSearchRaw] = useState<string>("");
  const [hotSearchResult, setHotSearchResult] = useState<ShopeeHotSearchResponse | null>(null);
  const [loadingHotSearch, setLoadingHotSearch] = useState<boolean>(false);
  const [weeklyPlan, setWeeklyPlan] = useState<WeeklyPlanResponse | null>(null);

  // Controles interativos da Estação 2 (Avaliar Produto)
  const [showNewProductForm, setShowNewProductForm] = useState<boolean>(false);
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  const [productViewMode, setProductViewMode] = useState<"table" | "kanban">("table");
  const [productSearch, setProductSearch] = useState<string>("");
  const [productCategoryFilter, setProductCategoryFilter] = useState<string>("ALL");
  const [productPage, setProductPage] = useState<number>(1);
  const [kanbanColLimit, setKanbanColLimit] = useState<number>(10);
  const PRODUCTS_PER_PAGE = 12;
  const [reportPeriod, setReportPeriod] = useState<"day" | "month" | "year">("day");
  const [periodReport, setPeriodReport] = useState<{
    period: string;
    summary: { published: number; drafts: number; views: number; sales: number; est_commission: number };
    rows: Array<{ period_key: string; published: number; drafts: number; views: number; sales: number; est_commission: number }>;
  } | null>(null);
  const [remixModalProduct, setRemixModalProduct] = useState<ProductItem | null>(null);
  const [conversionReport, setConversionReport] = useState<ConversionReportResponse | null>(null);
  const [selectedBatchIds, setSelectedBatchIds] = useState<number[]>([]);
  const [batchRunning, setBatchRunning] = useState<boolean>(false);
  const [batchStatusLabel, setBatchStatusLabel] = useState<string>("");
  const [inspectUrlInput, setInspectUrlInput] = useState<string>("");
  const [inspectingUrl, setInspectingUrl] = useState<boolean>(false);
  const [productForm, setProductForm] = useState({
    niche_profile_id: 1,
    title: "",
    platform: "shopee",
    category: "Casa & Cozinha",
    original_url: "",
    affiliate_url: "",
    price: 49.9,
    commission_rate: 16.0,
    sales_count: 85,
    affiliate_competition: 40,
    has_ranking_video: false,
    image_url: "",
  });

  // Controles da Estação 3 (Estúdio & Passo a Passo)
  const [generatingProductId, setGeneratingProductId] = useState<number | null>(null);
  const [creatingVariation, setCreatingVariation] = useState<boolean>(false);
  const [selectedAngle, setSelectedAngle] = useState<"pain_solution" | "curiosity" | "direct_review">("pain_solution");
  const [selectedVoiceRate, setSelectedVoiceRate] = useState<"+6%" | "+10%" | "+0%">("+6%");
  const [remixingProductId, setRemixingProductId] = useState<number | null>(null);
  const [remixProgress, setRemixProgress] = useState<{
    step: number;
    total: number;
    label: string;
    percent: number;
  } | null>(null);
  const [viralUrlByProduct, setViralUrlByProduct] = useState<Record<number, string>>({});
  const [attachingVideo, setAttachingVideo] = useState<boolean>(false);
  const [dailyAutopilot, setDailyAutopilot] = useState<{
    date: string;
    product?: {
      title: string;
      category: string;
      price: number;
      commission_rate: number;
      net_commission: number;
      sales_count: number;
      affiliate_url: string;
      original_url: string;
      image_url: string;
      source: string;
      why: string;
    };
    reference_videos?: Array<{
      title: string;
      video_url: string;
      image_url: string;
      source?: string;
    }>;
  } | null>(null);
  const [loadingAutopilot, setLoadingAutopilot] = useState<boolean>(false);
  const [autopilotBusyLabel, setAutopilotBusyLabel] = useState<string>("");
  const [queuedFlowClips, setQueuedFlowClips] = useState<File[]>([]);

  const enqueueFlowClips = (files: File[] | FileList | null) => {
    const picked = files ? Array.from(files) : [];
    if (picked.length === 0) return;
    setQueuedFlowClips((prev) => [...prev, ...picked].slice(0, 6));
  };

  const moveFlowClip = (idx: number, delta: -1 | 1) => {
    setQueuedFlowClips((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const removeFlowClip = (idx: number) => {
    setQueuedFlowClips((prev) => prev.filter((_, i) => i !== idx));
  };
  const [pushingAdb, setPushingAdb] = useState<boolean>(false);
  const [savingMetrics, setSavingMetrics] = useState<boolean>(false);
  const [viewsInput, setViewsInput] = useState<number>(0);
  const [salesInput, setSalesInput] = useState<number>(0);
  const [previewMode, setPreviewMode] = useState<"mp4" | "remotion">("mp4");
  const [showSafeZones, setShowSafeZones] = useState<boolean>(false);
  const [copiedField, setCopiedField] = useState<string>("");
  const [copilotOpen, setCopilotOpen] = useState<boolean>(false);
  const [queuedCopilotPrompt, setQueuedCopilotPrompt] = useState<string | null>(null);
  const [copilotPrefs, setCopilotPrefs] = useState<CopilotPreferences | null>(null);
  const [savingCopilotPrefs, setSavingCopilotPrefs] = useState<boolean>(false);
  const [workspaceProduct, setWorkspaceProduct] = useState<ProductItem | null>(null);
  const [storyModalProduct, setStoryModalProduct] = useState<ProductItem | null>(null);
  const [aiUsage, setAiUsage] = useState<AiUsageSummary | null>(null);
  const [ideasSubTab, setIdeasSubTab] = useState<"hypes" | "seasonal" | "trends">("hypes");
  const [activeHypeIndex, setActiveHypeIndex] = useState<number | null>(null);
  const [showProductFilters, setShowProductFilters] = useState<boolean>(false);
  const [studioSubTab, setStudioSubTab] = useState<"flow" | "publish" | "extras">("flow");
  const [studioModalOpen, setStudioModalOpen] = useState<boolean>(false);
  const [rulesSubTab, setRulesSubTab] = useState<"rules" | "vault" | "simulator">("rules");
  const [autoUpdateStatus, setAutoUpdateStatus] = useState<{
    paused: boolean;
    sending_count: number;
    can_apply: boolean;
    history: Array<{
      timestamp_utc: string;
      outcome: string;
      prev_commit: string;
      target_commit: string;
      reason: string;
      local_health_ok: boolean;
      public_health_ok: boolean;
      duration_s: number;
    }>;
    install_command: string;
    simulate_command: string;
  } | null>(null);
  const [togglingAutoUpdate, setTogglingAutoUpdate] = useState<boolean>(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [androidHealth, setAndroidHealth] = useState<AndroidAgentHealth | null>(null);
  const [androidFeedback, setAndroidFeedback] = useState<AndroidDraftResult | null>(null);
  const [pushingJobId, setPushingJobId] = useState<number | null>(null);
  const [pendingStudioSuggestionProduct, setPendingStudioSuggestionProduct] =
    useState<ProductItem | null>(null);
  const [pendingDraftSuggestionJob, setPendingDraftSuggestionJob] =
    useState<CreativeJob | null>(null);
  const [previewProduct, setPreviewProduct] = useState<ProductItem | null>(null);
  const [previewHook, setPreviewHook] = useState<string>("");
  const [previewNarration, setPreviewNarration] = useState<string>("");
  const [previewLessonsCount, setPreviewLessonsCount] = useState<number>(0);
  const [loadingScriptPreview, setLoadingScriptPreview] = useState<boolean>(false);
  const [whatsappSentProductIds, setWhatsappSentProductIds] = useState<Set<number>>(
    () => new Set()
  );

  const refreshAndroidHealth = useCallback(async () => {
    const health = await checkLocalAndroidAgent();
    setAndroidHealth(health);
  }, []);

  useEffect(() => {
    if (station === "publish") {
      void refreshAndroidHealth();
    }
  }, [station, refreshAndroidHealth]);

  const openCopilotWithPrompt = useCallback((prompt: string) => {
    setQueuedCopilotPrompt(prompt);
    setCopilotOpen(true);
  }, []);

  const syncCopilotPreferences = useCallback(
    async (updates: Partial<CopilotPreferences>) => {
      setSavingCopilotPrefs(true);
      try {
        const res = await apiFetch<{ ok: boolean; preferences: CopilotPreferences }>(
          "/api/copilot/preferences",
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(updates),
          }
        );
        if (res.preferences) {
          setCopilotPrefs(res.preferences);
          const vr = res.preferences.preferred_voice_rate;
          if (vr === "+6%" || vr === "+10%" || vr === "+0%") {
            setSelectedVoiceRate(vr);
          }
        }
      } finally {
        setSavingCopilotPrefs(false);
      }
    },
    []
  );

  // Controles da Estação 4 (Simulador Financeiro & Configurações)
  const [editingKeys, setEditingKeys] = useState<boolean>(false);
  const [revealKeys, setRevealKeys] = useState<boolean>(false);
  const [simParams, setSimParams] = useState({
    videos_per_day: 5,
    avg_product_price: 54.9,
    avg_commission_pct: 16.0,
    orders_per_video_month: 3.0,
    account_type: "pf",
  });
  const [simResult, setSimResult] = useState<IncomeSimulationResult | null>(null);
  const [simulatingIncome, setSimulatingIncome] = useState<boolean>(false);
  const [settingsForm, setSettingsForm] = useState<SystemSettings>(INITIAL_SETTINGS);
  const [savingSettings, setSavingSettings] = useState<boolean>(false);
  const [backupTokenInput, setBackupTokenInput] = useState<string>("");
  const [backupBusy, setBackupBusy] = useState<boolean>(false);

  const [feedbackBanner, setFeedbackBanner] = useState<string>("");

  const showNotice = (message: string) => {
    setFeedbackBanner(message);
    window.setTimeout(() => setFeedbackBanner(""), 4500);
  };

  // Persistência do Tema Claro Editorial (padrão) vs. Modo Estúdio Escuro
  useEffect(() => {
    const saved = window.localStorage.getItem("af_theme_mode");
    const prefersDark = saved === "dark";
    setDarkMode(prefersDark);
    document.documentElement.classList.toggle("dark", prefersDark);
  }, []);

  const toggleTheme = () => {
    const next = !darkMode;
    setDarkMode(next);
    document.documentElement.classList.toggle("dark", next);
    window.localStorage.setItem("af_theme_mode", next ? "dark" : "light");
  };

  useEffect(() => {
    if (station === "rules" && rulesSubTab === "vault" && !autoUpdateStatus && adminUnlocked) {
      apiFetch<typeof autoUpdateStatus>("/api/system/auto-update/status")
        .then((res) => setAutoUpdateStatus(res))
        .catch(() => null);
    }
  }, [station, rulesSubTab, autoUpdateStatus, adminUnlocked]);

  const copyToClipboard = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(key);
    window.setTimeout(() => setCopiedField(""), 2200);
  };

  const refreshWorkspace = useCallback(async () => {
    setConnectionError("");
    // Carrega Radar e Relatório Shopee em paralelo sem travar a renderização imediata do CRM
    void apiFetch<LiveRadarResponse>(
      monthSim ? `/api/advisor/radar?month=${monthSim}` : "/api/advisor/radar"
    )
      .then((r) => setRadar(r))
      .catch(() => null);
    void apiFetch<ConversionReportResponse>("/api/shopee/conversion-report")
      .then((r) => setConversionReport(r))
      .catch(() => null);
    void apiFetch<typeof dailyAutopilot>("/api/autopilot/today")
      .then((r) => setDailyAutopilot(r))
      .catch(() => null);
    void apiFetch<WeeklyPlanResponse>("/api/advisor/weekly-plan")
      .then((r) => setWeeklyPlan(r))
      .catch(() => null);
    void apiFetch<{ preferences: CopilotPreferences }>("/api/copilot/state")
      .then((r) => {
        if (r?.preferences) {
          setCopilotPrefs(r.preferences);
          const vr = r.preferences.preferred_voice_rate;
          if (vr === "+6%" || vr === "+10%" || vr === "+0%") {
            setSelectedVoiceRate(vr);
          }
        }
      })
      .catch(() => null);
    void apiFetch<AiUsageSummary>("/api/system/ai-usage")
      .then((r) => setAiUsage(r))
      .catch(() => null);
    void apiFetch<{
      period: string;
      summary: { published: number; drafts: number; views: number; sales: number; est_commission: number };
      rows: Array<{ period_key: string; published: number; drafts: number; views: number; sales: number; est_commission: number }>;
    }>(`/api/metrics/reports?period=${reportPeriod}`)
      .then((r) => setPeriodReport(r))
      .catch(() => null);
    void apiFetch<{
      sent?: Array<{ channel?: string; product_id?: number | null }>;
    }>("/api/scheduler")
      .then((schedulerRes) => {
        if (schedulerRes?.sent) {
          const sentSet = new Set<number>();
          for (const item of schedulerRes.sent) {
            if (item.channel === "whatsapp_queue" && item.product_id) {
              sentSet.add(item.product_id);
            }
          }
          setWhatsappSentProductIds(sentSet);
        }
      })
      .catch(() => null);

    try {
      const [
        healthRes,
        summaryRes,
        profilesRes,
        productsRes,
        creativesRes,
        rulesRes,
        settingsRes,
        setupRes,
      ] = await Promise.all([
        apiFetch<HealthResponse>("/api/health"),
        apiFetch<DashboardSummaryResponse>("/api/dashboard/summary"),
        apiFetch<NicheProfile[]>("/api/profiles"),
        apiFetch<ProductItem[]>(
          selectedProfileId
            ? `/api/products?niche_profile_id=${selectedProfileId}`
            : "/api/products"
        ),
        apiFetch<CreativeJob[]>("/api/creatives"),
        apiFetch<BusinessRulesBundleResponse>("/api/business-rules"),
        apiFetch<SystemSettings>("/api/settings"),
        apiFetch<SetupStatus>("/api/setup/status"),
      ]);

      setApiOnline(healthRes.status === "online");
      setSetupStatus(setupRes);
      if (!firstLoadDone.current) {
        firstLoadDone.current = true;
        // Quem já concluiu a configuração entra direto no trabalho do dia.
        if (setupRes.can_start && setupRes.onboarding_completed) {
          setStation("ideas");
        }
      }
      setCapabilities(healthRes.capabilities);
      setMetrics(summaryRes.metrics);
      setProfiles(profilesRes);
      setProducts(productsRes);
      setCreatives(creativesRes);
      setSelectedCreative((prev) => prev || creativesRes[0] || null);
      setRules(rulesRes.rules);
      setSimResult((prev) => prev || rulesRes.default_simulation);
      setSettingsForm((prev) => ({ ...prev, ...settingsRes }));
    } catch (err: unknown) {
      setApiOnline(false);
      setConnectionError(extrairMensagemErro(err));
      if (!firstLoadDone.current) {
        window.setTimeout(() => {
          void refreshWorkspace();
        }, 3500);
      }
    } finally {
      setInitialLoading(false);
    }
  }, [selectedProfileId, monthSim]);

  useEffect(() => {
    void refreshWorkspace();
  }, [refreshWorkspace]);

  const consultAdvisor = useCallback(
    async (overrideIdea?: string) => {
      setConsultingAdvisor(true);
      try {
        const cleanIdea = sanitizarTextoLivre(
          overrideIdea !== undefined ? overrideIdea : ideaInput,
          240
        );
        const res = await apiFetch<AdvisorConsultResponse>(
          "/api/advisor/consult",
          {
            method: "POST",
            body: JSON.stringify({
              user_idea: cleanIdea,
              niche_profile_id: selectedProfileId || 1,
              month_override: monthSim ? Number(monthSim) : null,
            }),
          }
        );
        setAdvice(res.advice);
      } catch (err: unknown) {
        showNotice(extrairMensagemErro(err));
      } finally {
        setConsultingAdvisor(false);
      }
    },
    [ideaInput, monthSim, selectedProfileId]
  );

  useEffect(() => {
    void consultAdvisor("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthSim]);

  const handleInspectLink = async () => {
    const safe = urlSegura(inspectUrlInput);
    if (!safe) {
      showNotice(
        "Cole um link completo começando com https:// da Shopee ou do Mercado Livre."
      );
      return;
    }
    setInspectingUrl(true);
    try {
      const info = await apiFetch<UrlInspectionResult>(
        "/api/products/inspect-url",
        {
          method: "POST",
          body: JSON.stringify({
            url: safe,
            commission_rate: productForm.commission_rate,
          }),
        }
      );
      setProductForm((prev) => ({
        ...prev,
        title: info.title || prev.title,
        platform: info.platform || prev.platform,
        original_url: info.original_url || safe,
        affiliate_url: info.affiliate_url || safe,
        price: info.price_found && info.price > 0 ? info.price : prev.price,
        commission_rate:
          typeof info.commission_rate === "number" && info.commission_rate > 0
            ? info.commission_rate
            : prev.commission_rate,
        image_url: info.image_url || prev.image_url,
      }));
      showNotice(
        info.image_url
          ? `Link lido! Foto e dados preenchidos (Nota ${info.blue_ocean_score}/99). Confirme apenas a % de comissão.`
          : `Link lido (Nota ${info.blue_ocean_score}/99). Se a Shopee ocultou a foto, envie do computador abaixo.`
      );
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    } finally {
      setInspectingUrl(false);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = sanitizarTextoLivre(productForm.title, 200);
    if (!cleanTitle) {
      showNotice("Escreva o nome do produto antes de avaliar.");
      return;
    }
    try {
      const isEditing = editingProductId !== null;
      const saved = await apiFetch<ProductItem>(
        isEditing ? `/api/products/${editingProductId}` : "/api/products",
        {
          method: isEditing ? "PUT" : "POST",
          body: JSON.stringify({
            ...productForm,
            title: cleanTitle,
            original_url: urlSegura(productForm.original_url),
            affiliate_url: urlSegura(productForm.affiliate_url),
            image_url: urlSegura(productForm.image_url),
          }),
        }
      );
      setProducts((prev) =>
        isEditing
          ? prev.map((p) => (p.id === saved.id ? saved : p))
          : [saved, ...prev]
      );
      setProductForm((prev) => ({
        ...prev,
        title: "",
        original_url: "",
        affiliate_url: "",
        image_url: "",
      }));
      setInspectUrlInput("");
      setEditingProductId(null);
      showNotice(
        saved.compliance_status === "blocked"
          ? "Atenção: este item foi bloqueado para proteger seu CPF contra banimento."
          : isEditing
            ? `Produto atualizado com sucesso (nota ${saved.blue_ocean_score}/99).`
            : `Produto avaliado e salvo com nota ${saved.blue_ocean_score}/99.`
      );
      setShowNewProductForm(false);
      if (!isEditing) {
        const hasVideo = creatives.some(
          (c) => c.product_id === saved.id && Boolean(c.video_url)
        );
        if (!hasVideo) {
          setPendingStudioSuggestionProduct(saved);
        }
      }
      void refreshWorkspace();
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    }
  };

  const startEditProduct = (prod: ProductItem) => {
    setEditingProductId(prod.id);
    setProductForm({
      niche_profile_id: prod.niche_profile_id || 1,
      title: prod.title,
      platform: prod.platform,
      category: prod.category,
      original_url: prod.original_url || "",
      affiliate_url: prod.affiliate_url || "",
      price: prod.price,
      commission_rate: prod.commission_rate,
      sales_count: prod.sales_count || 85,
      affiliate_competition: prod.affiliate_competition || 40,
      has_ranking_video: Boolean(prod.has_ranking_video),
      image_url: prod.image_url || "",
    });
    setInspectUrlInput(prod.affiliate_url || "");
    setShowNewProductForm(true);
  };

  const handleDeleteProduct = async (prod: ProductItem) => {
    try {
      await apiFetch<{ deleted: number }>(`/api/products/${prod.id}`, {
        method: "DELETE",
      });
      setProducts((prev) => prev.filter((p) => p.id !== prod.id));
      setCreatives((prev) => prev.filter((c) => c.product_id !== prod.id));
      showNotice(`Produto "${prod.title.slice(0, 35)}..." removido.`);
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    }
  };

  const handleImportViralSignal = async (sig: GlobalArbitrageSignal) => {
    try {
      const created = await apiFetch<ProductItem>("/api/products", {
        method: "POST",
        body: JSON.stringify({
          niche_profile_id: 1,
          title: sanitizarTextoLivre(sig.product_concept, 200),
          platform: "shopee",
          category: sanitizarTextoLivre(sig.category, 80),
          original_url: `https://shopee.com.br/search?keyword=${encodeURIComponent(
            sig.suggested_search
          )}`,
          price: sig.avg_price_brl,
          commission_rate: sig.typical_commission_pct,
          sales_count: 90,
          affiliate_competition: 35,
          has_ranking_video: false,
          source_tag: "arbitragem_viral",
        }),
      });
      setProducts((prev) => [created, ...prev]);
      setStation("evaluate");
      showNotice("Produto trazido para sua lista de avaliação!");
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    }
  };

  const handleAnalyzeShopeeHotSearches = async (useLiveOnly = false) => {
    setLoadingHotSearch(true);
    try {
      const res = await apiFetch<ShopeeHotSearchResponse>(
        "/api/advisor/shopee-hot-searches",
        {
          method: "POST",
          body: JSON.stringify({ raw_text: useLiveOnly ? "" : hotSearchRaw }),
        }
      );
      setHotSearchResult(res);
      showNotice(
        `Analisados ${res.total_analyzed} termos: ${res.approved_items.length} seguros para vídeo e ${res.blocked_items.length} bloqueados (+18/restritos).`
      );
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    } finally {
      setLoadingHotSearch(false);
    }
  };

  const handleCreateVariation = async (jobId: number) => {
    setCreatingVariation(true);
    try {
      const created = await mediaWorkerFetch<CreativeJob>(
        `/api/creatives/${jobId}/variation`,
        {
          method: "POST",
          body: JSON.stringify({
            angle: selectedAngle === "pain_solution" ? "curiosity" : selectedAngle,
            voice_rate: selectedVoiceRate,
          }),
        },
        360000
      );
      setCreatives((prev) => [created, ...prev]);
      setSelectedCreative(created);
      setPreviewMode("mp4");
      showNotice("Variação A/B criada com gancho inédito e voz dinâmica!");
      void refreshWorkspace();
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    } finally {
      setCreatingVariation(false);
    }
  };

  const handleRunBatchQueue = async () => {
    const queue = products.filter(
      (p) => selectedBatchIds.includes(p.id) && p.compliance_status !== "blocked"
    );
    if (queue.length === 0) return;
    setBatchRunning(true);
    let generatedCount = 0;
    try {
      for (let i = 0; i < queue.length; i++) {
        const prod = queue[i];
        setBatchStatusLabel(`Gerando lote ${i + 1}/${queue.length}: ${prod.title.slice(0, 26)}...`);
        const created = await mediaWorkerFetch<CreativeJob>(
          "/api/creatives/generate",
          {
            method: "POST",
            body: JSON.stringify({
              product_id: prod.id,
              dm_keyword: "QUERO",
              use_ai_scene: capabilities.gemini_active,
              render_video: true,
              angle: selectedAngle,
              voice_rate: selectedVoiceRate,
            }),
          },
          360000
        );
        setCreatives((prev) => [created, ...prev]);
        setSelectedCreative(created);
        generatedCount += 1;
      }
      setSelectedBatchIds([]);
      notifyContentReady(
        "Lote concluído no Affiliate Factory!",
        `${generatedCount} vídeos gerados em sequência e prontos no Estúdio.`
      );
      showNotice(`Lote finalizado! ${generatedCount} vídeos prontos no Estúdio.`);
      setStation("publish");
      void refreshWorkspace();
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    } finally {
      setBatchRunning(false);
      setBatchStatusLabel("");
    }
  };

  const openScriptPreviewForProduct = async (
    prod: ProductItem,
    feedbackReason = "",
    angleOverride?: "pain_solution" | "curiosity" | "direct_review"
  ) => {
    const activeAngle = angleOverride || selectedAngle;
    setPreviewProduct(prod);
    setLoadingScriptPreview(true);
    try {
      const res = await apiFetch<{
        hook: string;
        narration_script: string;
        lessons_count: number;
      }>("/api/creatives/preview-script", {
        method: "POST",
        body: JSON.stringify({
          product_id: prod.id,
          angle: activeAngle,
          dm_keyword: "QUERO",
          feedback_reason: feedbackReason,
          previous_hook: previewHook,
          previous_narration: previewNarration,
        }),
      });
      setPreviewHook(res.hook || "");
      setPreviewNarration(res.narration_script || "");
      setPreviewLessonsCount(res.lessons_count || 0);
      if (feedbackReason) {
        showNotice("Feedback aprendido! Novo roteiro gerado com base na sua correção.");
      }
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    } finally {
      setLoadingScriptPreview(false);
    }
  };

  const handleCreateVideoFromProduct = async (
    prod: ProductItem,
    options?: {
      renderVideo?: boolean;
      hookOverride?: string;
      narrationOverride?: string;
    }
  ) => {
    const shouldRender = options?.renderVideo ?? true;
    setGeneratingProductId(prod.id);
    try {
      const runGenerate = shouldRender ? mediaWorkerFetch : apiFetch;
      const createdJob = await runGenerate<CreativeJob>(
        "/api/creatives/generate",
        {
          method: "POST",
          body: JSON.stringify({
            product_id: prod.id,
            dm_keyword: "QUERO",
            use_ai_scene: capabilities.gemini_active,
            render_video: shouldRender,
            angle: selectedAngle,
            voice_rate: selectedVoiceRate,
            hook_override: options?.hookOverride || undefined,
            narration_override: options?.narrationOverride || undefined,
          }),
        },
        360000
      );
      setCreatives((prev) => [createdJob, ...prev]);
      setSelectedCreative(createdJob);
      setPreviewProduct(null);
      if (createdJob.video_url) {
        setPendingDraftSuggestionJob(createdJob);
      } else if (!shouldRender) {
        setStudioModalOpen(true);
      }
      setStation("publish");
      showNotice(
        shouldRender
          ? "Vídeo vertical 9:16 e textos prontos para você publicar!"
          : "Roteiro aprovado salvo! Use o Muse, Google Flow ou envie seu MP4 no Estúdio."
      );
      void refreshWorkspace();
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    } finally {
      setGeneratingProductId(null);
    }
  };

  useEffect(() => {
    if (selectedCreative) {
      setViewsInput(selectedCreative.views_count || 0);
      setSalesInput(selectedCreative.sales_count || 0);
    }
  }, [selectedCreative]);

  const handlePushToPhoneAdb = async (jobId: number) => {
    const targetJob =
      creatives.find((c) => c.id === jobId) ||
      (selectedCreative?.id === jobId ? selectedCreative : null);

    if (!targetJob) {
      showNotice("Criativo não encontrado para envio ao celular.");
      return;
    }

    setPushingAdb(true);
    setPushingJobId(jobId);
    setAndroidFeedback(null);
    try {
      const res = await sendCreativeToShopeeDraft(targetJob, true);
      setAndroidFeedback(res);
      showNotice(res.message);
      if (res.ok) {
        setPendingDraftSuggestionJob((prev) => (prev?.id === jobId ? null : prev));
      }
      void refreshAndroidHealth();
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    } finally {
      setPushingAdb(false);
      setPushingJobId(null);
    }
  };

  const handleSendLocalMp4ToShopee = async (jobId: number, file: File) => {
    const targetJob =
      creatives.find((c) => c.id === jobId) ||
      (selectedCreative?.id === jobId ? selectedCreative : null);
    if (!targetJob) {
      showNotice("Criativo não encontrado para envio ao celular.");
      return;
    }

    setPushingAdb(true);
    setPushingJobId(jobId);
    setAndroidFeedback(null);
    try {
      const res = await sendLocalFileToShopeeDraft(targetJob, file, true);
      setAndroidFeedback(res);
      showNotice(res.message);
      void refreshAndroidHealth();
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    } finally {
      setPushingAdb(false);
      setPushingJobId(null);
    }
  };

  const handleSaveCreativeMetrics = async (jobId: number) => {
    setSavingMetrics(true);
    try {
      await apiFetch(`/api/creatives/${jobId}/metrics`, {
        method: "PATCH",
        body: JSON.stringify({ views_count: viewsInput, sales_count: salesInput }),
      });
      setCreatives((prev) =>
        prev.map((c) =>
          c.id === jobId
            ? { ...c, views_count: viewsInput, sales_count: salesInput }
            : c
        )
      );
      showNotice("Views e vendas registradas neste vídeo!");
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    } finally {
      setSavingMetrics(false);
    }
  };

  const handleConfirmPublished = async (jobId: number) => {
    // Atualização otimista imediata (0ms - Regra AGENTS.md)
    setCreatives((prev) =>
      prev.map((item) =>
        item.id === jobId ? { ...item, status: "published" } : item
      )
    );
    if (selectedCreative?.id === jobId) {
      setSelectedCreative({ ...selectedCreative, status: "published" });
    }

    try {
      await apiFetch(`/api/creatives/${jobId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: "published" }),
      });
      showNotice("Publicação registrada! Mais um passo de constância concluído.");
      void refreshWorkspace();
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    }
  };

  const handleRemoveProduct = async (productId: number) => {
    if (typeof window !== "undefined" && !window.confirm("Tem certeza que deseja excluir este produto do catálogo?")) {
      return;
    }
    const prevProducts = products;
    setProducts((prev) => prev.filter((p) => p.id !== productId));
    try {
      await apiFetch(`/api/products/${productId}`, { method: "DELETE" });
    } catch (err: unknown) {
      setProducts(prevProducts);
      showNotice(`${extrairMensagemErro(err)} (Produto restaurado.)`);
    }
  };

  const handleRemoveCreative = async (jobId: number) => {
    if (typeof window !== "undefined" && !window.confirm("Tem certeza que deseja excluir este vídeo da sua fila?")) {
      return;
    }
    const prevCreatives = creatives;
    const prevSelected = selectedCreative;
    const remaining = creatives.filter((c) => c.id !== jobId);
    setCreatives(remaining);
    if (selectedCreative?.id === jobId) {
      setSelectedCreative(remaining[0] || null);
    }
    try {
      await apiFetch(`/api/creatives/${jobId}`, { method: "DELETE" });
      showNotice("Vídeo removido da sua fila.");
    } catch (err: unknown) {
      setCreatives(prevCreatives);
      setSelectedCreative(prevSelected);
      showNotice(`${extrairMensagemErro(err)} (Vídeo restaurado.)`);
    }
  };

  const handleRunSimulation = async (nextParams: typeof simParams) => {
    setSimParams(nextParams);
    setSimulatingIncome(true);
    try {
      const res = await apiFetch<IncomeSimulationResult>(
        "/api/simulate-income",
        {
          method: "POST",
          body: JSON.stringify(nextParams),
        }
      );
      setSimResult(res);
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    } finally {
      setSimulatingIncome(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const updated = await apiFetch<SystemSettings>("/api/settings", {
        method: "PUT",
        body: JSON.stringify(settingsForm),
      });
      setSettingsForm((prev) => ({ ...prev, ...updated }));
      showNotice("Suas chaves e preferências foram salvas com segurança.");
      setEditingKeys(false);
      setRevealKeys(false);
      void refreshWorkspace();
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    } finally {
      setSavingSettings(false);
    }
  };

  const persistSettings = async (): Promise<void> => {
    setSavingSettings(true);
    try {
      const updated = await apiFetch<SystemSettings>("/api/settings", {
        method: "PUT",
        body: JSON.stringify(settingsForm),
      });
      setSettingsForm((prev) => ({ ...prev, ...updated }));
      await refreshWorkspace();
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleVerifyKey = async (
    provider: "gemini" | "shopee" | "youtube"
  ): Promise<VerifyKeyResult> => {
    try {
      return await apiFetch<VerifyKeyResult>("/api/setup/verify", {
        method: "POST",
        body: JSON.stringify({ provider }),
      });
    } catch (err: unknown) {
      return { ok: false, message: extrairMensagemErro(err) };
    }
  };

  const handleSetFlag = async (
    key: "has_shopee_account" | "has_meli_account" | "onboarding_completed",
    value: "yes" | "no"
  ): Promise<void> => {
    try {
      await apiFetch<SystemSettings>("/api/settings", {
        method: "PUT",
        body: JSON.stringify({ [key]: value }),
      });
      await refreshWorkspace();
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    }
  };

  const handleGoFromSetup = (target: StationId) => {
    if (target !== "start") {
      void handleSetFlag("onboarding_completed", "yes");
    }
    setStation(target);
  };

  const handlePhotoUpload = async (file: File | undefined) => {
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${API_BASE}/api/uploads/product-image`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const payload = (await res.json()) as { detail?: string };
        throw new Error(payload.detail || "Não consegui enviar essa imagem.");
      }
      const data = (await res.json()) as UploadImageResponse;
      setProductForm((prev) => ({ ...prev, image_url: data.image_url }));
      showNotice("Foto enviada. Ela será usada no vídeo exatamente como está.");
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleAttachBaseVideo = async (
    jobId: number,
    fileList: FileList | File[] | File | null | undefined
  ) => {
    if (!fileList) return;
    const filesArr =
      fileList instanceof File ? [fileList] : Array.from(fileList);
    if (filesArr.length === 0) return;
    setAttachingVideo(true);
    try {
      const form = new FormData();
      if (filesArr.length === 1) {
        form.append("file", filesArr[0]);
      } else {
        filesArr.slice(0, 6).forEach((f) => form.append("files", f));
      }
      const res = await fetch(
        `${MEDIA_WORKER_BASE}/api/creatives/${jobId}/attach-video`,
        {
          method: "POST",
          headers: getAdminAuthHeaders(),
          body: form,
        }
      );
      if (!res.ok) {
        const payload = (await res.json()) as { detail?: string };
        throw new Error(
          payload.detail || "Não foi possível processar o clipe enviado."
        );
      }
      const updated = (await res.json()) as CreativeJob;
      setCreatives((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
      setSelectedCreative(updated);
      if (updated.video_url) {
        setPendingDraftSuggestionJob(updated);
      }
      setQueuedFlowClips([]);
      setPreviewMode("mp4");
      showNotice(
        "Clipe atualizado! Sua cena em movimento já recebeu a narração em português e as legendas na área segura."
      );
    } catch (err: unknown) {
      showNotice(extrairMensagemErro(err));
    } finally {
      setAttachingVideo(false);
    }
  };

  const playReadyChime = () => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      [523.25, 659.25, 783.99].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + i * 0.09);
        gain.gain.setValueAtTime(0.06, now + i * 0.09);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.09 + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.09);
        osc.stop(now + i * 0.09 + 0.26);
      });
    } catch {
      // Silencioso caso o navegador bloqueie áudio automático
    }
  };

  const notifyContentReady = (title: string, body: string) => {
    playReadyChime();
    if (
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      try {
        new Notification(title, { body });
      } catch {
        // Ignora se o ambiente bloquear Notification constructor
      }
    }
  };

  const handleRemixViralVideo = async (
    productId: number,
    opts: { file?: File; videoUrl?: string }
  ) => {
    const cleanUrl = (opts.videoUrl || "").trim();
    if (!opts.file && !cleanUrl) return;
    if (
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "default"
    ) {
      void Notification.requestPermission();
    }
    const progressId = `remix_${productId}_${Date.now()}`;
    setRemixingProductId(productId);
    setRemixProgress({
      step: 0,
      total: 5,
      label: opts.file ? "Enviando arquivo..." : "Baixando vídeo do link...",
      percent: 8,
    });
    const pollId = window.setInterval(async () => {
      try {
        const pRes = await fetch(
          `${MEDIA_WORKER_BASE}/api/creatives/progress/${progressId}`,
          { headers: getAdminAuthHeaders() }
        );
        if (pRes.ok) {
          const pData = (await pRes.json()) as {
            step: number;
            total: number;
            label: string;
            percent: number;
          };
          setRemixProgress(pData);
        }
      } catch {
        // Ignora falha transitória de polling
      }
    }, 900);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 210000);
    try {
      const form = new FormData();
      form.append("product_id", String(productId));
      form.append("dm_keyword", "QUERO");
      form.append("progress_id", progressId);
      if (opts.file) {
        form.append("file", opts.file);
      } else {
        form.append("video_url", cleanUrl);
      }
      const res = await fetch(`${MEDIA_WORKER_BASE}/api/creatives/remix-viral`, {
        method: "POST",
        headers: getAdminAuthHeaders(),
        body: form,
        signal: controller.signal,
      });
      if (!res.ok) {
        const payload = (await res.json()) as { detail?: string };
        throw new Error(
          payload.detail || "Não foi possível recriar a partir do vídeo viral."
        );
      }
      const created = (await res.json()) as CreativeJob;
      setCreatives((prev) => [
        created,
        ...prev.filter((c) => c.id !== created.id),
      ]);
      setViralUrlByProduct((prev) => ({ ...prev, [productId]: "" }));
      setSelectedCreative(created);
      setPreviewMode("mp4");
      setStation("publish");
      notifyContentReady(
        "Conteúdo pronto no Affiliate Factory!",
        `${created.product_title} — vídeo 9:16 pronto para baixar e postar.`
      );
      showNotice(
        "Conteúdo pronto! Novo vídeo 9:16 com produto fiel e narração PT-BR liberado na Estação 3."
      );
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        showNotice(
          "A recriação do vídeo demorou mais que 3 minutos. Tente um clipe de referência mais curto."
        );
      } else {
        showNotice(extrairMensagemErro(err));
      }
    } finally {
      window.clearInterval(pollId);
      window.clearTimeout(timeoutId);
      setRemixingProductId(null);
      setRemixProgress(null);
    }
  };

  // Cálculo em tempo real do ganho líquido no formulário da Estação 2
  const previewGrossCommission =
    productForm.price * (productForm.commission_rate / 100);
  const previewNetCommission = previewGrossCommission * 0.89; // líquido pós 11% INSS PF

  const dailyDone = metrics.today_generated_videos ?? 0;
  const dailyTarget = metrics.daily_goal_target || 3;
  const dailyPct = Math.min(100, Math.round((dailyDone / dailyTarget) * 100));

  const pillars = [
    "Todas",
    "Seleção & Lucro",
    "Organização de Contas",
    "Blindagem de Vídeo",
    "Distribuição & Alcance",
    "Financeiro & Leis",
  ];
  const filteredRules =
    selectedRulePillar === "Todas"
      ? rules
      : rules.filter((r) => r.pillar === selectedRulePillar);

  const curWave = radar?.seasonal.current_window;
  const predWave = radar?.seasonal.predictive_t35_window;

  const navItems = [
    {
      id: "start" as const,
      group: "PRINCIPAL",
      step: "1",
      title: "Hoje",
      subtitle: "Visão geral e semáforo",
      icon: Rocket,
    },
    {
      id: "hot_offers" as const,
      group: "PRINCIPAL",
      step: "2",
      title: "Ofertas",
      subtitle: `${products.length} produtos e catálogo`,
      icon: Flame,
    },
    {
      id: "automation" as const,
      group: "PRINCIPAL",
      step: "3",
      title: "Grupo WhatsApp",
      subtitle: "Postar ofertas automaticamente",
      icon: Clock,
    },
    {
      id: "publish" as const,
      group: "PRINCIPAL",
      step: "4",
      title: "Vídeos",
      subtitle: `${creatives.length} vídeos e rascunhos`,
      icon: Video,
    },
    {
      id: "rules" as const,
      group: "PRINCIPAL",
      step: "5",
      title: "Configurações",
      subtitle: "Chaves, templates e bio",
      icon: BookOpen,
    },
  ];

  const activeNav =
    navItems.find((n) => n.id === station) ||
    (["evaluate", "ideas"].includes(station) ? navItems[1] : null) ||
    (["templates", "growth", "analytics"].includes(station) ? navItems[4] : null) ||
    navItems[0];

  if (!adminChecked) {
    return (
      <main className="min-h-screen bg-[#0b1120] text-slate-300 flex items-center justify-center text-xs font-semibold">
        Verificando acesso...
      </main>
    );
  }

  if (!adminUnlocked) {
    return (
      <AdminLockScreen
        onUnlock={(token) => {
          try {
            window.localStorage.setItem("af_admin_unlocked_token", token);
          } catch {
            // ignore storage errors
          }
          setAdminUnlocked(true);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden flex flex-col lg:flex-row bg-[var(--background)] text-[var(--foreground)]">
      {/* Aviso flutuante discreto e claro */}
      {!extUpdateDismissed &&
        installedExtVersion !== null &&
        installedExtVersion !== LATEST_EXTENSION_VERSION && (
          <div className="fixed top-3 right-4 z-[55] max-w-md bg-amber-50 dark:bg-amber-950/90 border border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100 px-4 py-2.5 rounded-2xl shadow-lg text-xs flex items-center justify-between gap-3">
            <div>
              <strong>Extensão do Chrome desatualizada</strong> (esperada v{LATEST_EXTENSION_VERSION}).
              <span className="block text-[11px] opacity-85">
                Abra <code>chrome://extensions</code> e clique em Recarregar (↻).
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  void copyToClipboard("ext_url", "chrome://extensions");
                  showNotice("Endereço chrome://extensions copiado! Cole em uma nova aba e clique em Recarregar (↻).");
                }}
                className="press-feedback px-2.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px]"
              >
                Copiar chrome://extensions
              </button>
              <button
                type="button"
                onClick={() => setExtUpdateDismissed(true)}
                className="px-2 py-1 rounded-lg hover:bg-black/10 text-[11px] font-bold"
                aria-label="Fechar aviso de extensão"
              >
                ✕
              </button>
            </div>
          </div>
        )}
      {feedbackBanner && (
        <div
          role="status"
          className="fixed bottom-6 right-6 z-[60] max-w-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-5 py-3.5 rounded-2xl shadow-2xl text-sm font-medium flex items-center gap-2.5 animate-ease-out-enter"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
          <span>{feedbackBanner}</span>
        </div>
      )}

      {/* SIDEBAR FIXA ESTILO CRM (Desktop >= lg, retrátil para zoom) */}
      <aside
        className={`sidebar-scroll hidden lg:flex ${
          sidebarCollapsed ? "lg:w-[76px] px-2.5" : "lg:w-64 px-3.5"
        } py-3.5 shrink-0 flex-col justify-between border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] overflow-y-auto overflow-x-hidden transition-[width] duration-200`}
      >
        <div className="space-y-4">
          <div className={`pt-1 flex items-center ${sidebarCollapsed ? "justify-center" : "justify-between px-2"}`}>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-commerce-orange shrink-0" />
                  <h1 className="text-base font-extrabold tracking-tight text-slate-900 dark:text-white truncate">
                    Affiliate Factory
                  </h1>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-orange-100 dark:bg-orange-950/70 text-commerce-orange">
                    CRM
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Shopee Vídeo &amp; ML Clips
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={() => setSidebarCollapsed((v) => !v)}
              title={sidebarCollapsed ? "Expandir menu lateral" : "Recolher menu lateral"}
              aria-label={sidebarCollapsed ? "Expandir menu lateral" : "Recolher menu lateral"}
              className="press-feedback p-1.5 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:text-commerce-orange shrink-0"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
          </div>

          <nav aria-label="Menu principal" className="space-y-2.5">
            {(["PRINCIPAL"] as const).map(
              (groupName) => {
                const groupItems = navItems.filter((i) => i.group === groupName);
                return (
                  <div key={groupName} className="space-y-1">
                    {!sidebarCollapsed && (
                      <div className="px-3 text-[10px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500 truncate">
                        {groupName}
                      </div>
                    )}
                    {groupItems.map((item) => {
                      const Icon = item.icon;
                      const active = activeNav.id === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setStation(item.id)}
                          title={`${item.title} — ${item.subtitle}`}
                          className={`press-feedback cursor-pointer w-full text-left rounded-xl ${
                            sidebarCollapsed ? "px-2 py-1.5 justify-center" : "px-2.5 py-1.5"
                          } transition-colors flex items-center gap-2.5 ${
                            active
                              ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-sm"
                              : "text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70"
                          }`}
                        >
                          <span
                            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition ${
                              active
                                ? "bg-commerce-orange text-white"
                                : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                            }`}
                          >
                            <Icon className="w-4 h-4" />
                          </span>
                          {!sidebarCollapsed && (
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold truncate">
                                {item.title}
                              </div>
                              <div
                                className={`text-[11px] truncate ${
                                  active
                                    ? "text-slate-300 dark:text-slate-600"
                                    : "text-slate-500 dark:text-slate-400"
                                }`}
                              >
                                {item.subtitle}
                              </div>
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              }
            )}
          </nav>
        </div>

        {/* Rodapé da Sidebar: Meta diária + Status + Tema */}
        <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
          {!sidebarCollapsed && (
            <div className="bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
              <div className="flex items-center justify-between text-[11px] font-semibold">
                <span className="text-slate-600 dark:text-slate-400">
                  Meta de vídeos hoje
                </span>
                <span className="font-mono tabular-nums text-commerce-orange">
                  {dailyDone}/{dailyTarget}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden mt-1.5">
                <div
                  className="h-full rounded-full goal-progress-sheen transition-all duration-500"
                  style={{ width: `${Math.max(10, dailyPct)}%` }}
                />
              </div>
            </div>
          )}

          <div className={`flex items-center ${sidebarCollapsed ? "flex-col gap-2" : "justify-between gap-2"}`}>
            {!sidebarCollapsed && (
              <span
                className={`flex-1 text-center text-[11px] font-semibold px-2.5 py-1.5 rounded-xl border truncate ${
                  apiOnline
                    ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60"
                    : "bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60"
                }`}
              >
              <span className="inline-flex items-center justify-center gap-1.5"><span className={`w-2 h-2 rounded-full ${apiOnline ? "bg-emerald-500" : "bg-amber-500"}`} />{apiOnline ? "Motor ativo" : "Reconectando"}</span>
              </span>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Alternar entre tema claro e escuro"
              className="press-feedback p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 shrink-0"
              title={darkMode ? "Mudar para Modo Claro" : "Mudar para Modo Escuro"}
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </aside>

      {/* CABEÇALHO MOBILE (< lg) */}
      <header className="lg:hidden sticky top-0 z-40 bg-white/95 dark:bg-[#111723]/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 py-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-commerce-orange" />
            <span className="text-base font-extrabold text-slate-900 dark:text-white">
              Affiliate Factory CRM
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setStation("start")}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[10px] font-bold"
              title="Abrir painel Hoje"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  topSemaphore.waState === "connected"
                    ? "bg-emerald-500"
                    : topSemaphore.waState === "qr_ready"
                    ? "bg-amber-500"
                    : "bg-slate-400"
                }`}
              />
              <span>
                {topSemaphore.sentToday} hoje • {topSemaphore.pendingTotal} na fila
              </span>
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Alternar tema"
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
        <nav className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = station === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setStation(item.id)}
                className={`shrink-0 py-2 px-2.5 rounded-xl text-[10px] font-bold flex flex-col items-center gap-1 border min-w-[72px] ${
                  active
                    ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white"
                    : "bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="truncate w-full text-center">{item.title}</span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* ÁREA DE TRABALHO PRINCIPAL */}
      <div className="flex-1 flex flex-col min-w-0 lg:overflow-hidden">
        {/* Topbar Fina de CRM */}
        <div className="hidden lg:flex min-h-14 py-2 shrink-0 border-b border-[var(--border)] bg-[var(--sidebar)]/90 backdrop-blur px-6 flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
              {activeNav.title}
            </h2>
            <span className="text-xs text-slate-400">•</span>
            <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {activeNav.subtitle}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setStation("start")}
              className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11px] font-bold hover:border-orange-500 transition cursor-pointer"
              title="Semáforo rápido — clique para abrir Hoje"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  topSemaphore.waState === "connected"
                    ? "bg-emerald-500"
                    : topSemaphore.waState === "qr_ready"
                    ? "bg-amber-500"
                    : "bg-slate-400"
                }`}
              />
              <span>
                {topSemaphore.waState === "connected"
                  ? "WhatsApp 24h"
                  : topSemaphore.waState === "qr_ready"
                  ? "Aguardando QR"
                  : "Extensão manual"}
              </span>
              <span className="text-slate-400">|</span>
              <span className="font-mono tabular-nums">
                {topSemaphore.sentToday} hoje • {topSemaphore.pendingTotal} na fila
              </span>
              {topSemaphore.bridgeOpen > 0 && (
                <>
                  <span className="text-slate-400">|</span>
                  <span className="text-sky-500">Ponte: {topSemaphore.bridgeOpen}</span>
                </>
              )}
            </button>
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 overflow-hidden">
              <a
                href="/ofertas"
                target="_blank"
                rel="noopener noreferrer"
                className="press-feedback inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1.5 text-slate-700 dark:text-slate-200 hover:text-commerce-orange"
                title="Abrir Vitrine Pública de Achadinhos (/ofertas)"
              >
                <ShoppingBag className="w-3.5 h-3.5 text-commerce-orange" />
                Vitrine /ofertas
              </a>
              <button
                type="button"
                onClick={() =>
                  copyToClipboard(
                    "vitrine_url",
                    typeof window !== "undefined"
                      ? `${window.location.origin}/ofertas`
                      : "/ofertas"
                  )
                }
                title="Copiar link da sua vitrine pública"
                className="px-2 py-1.5 border-l border-slate-200 dark:border-slate-700 text-slate-500 hover:text-commerce-orange transition"
              >
                {copiedField === "vitrine_url" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <span className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono tabular-nums">
              {products.length} produtos • {creatives.length} vídeos
            </span>
            {station === "ideas" && (
              <button
                type="button"
                onClick={() => setShowAdvisorDrawer(true)}
                className="press-feedback inline-flex items-center gap-1.5 bg-commerce-orange hover:bg-orange-700 text-white font-bold px-3.5 py-1.5 rounded-xl text-xs"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Consultar Conselheiro IA
              </button>
            )}
            {station === "evaluate" && (
              <button
                type="button"
                onClick={() => setShowNewProductForm(true)}
                className="press-feedback inline-flex items-center gap-1.5 bg-commerce-orange hover:bg-orange-700 text-white font-bold px-3.5 py-1.5 rounded-xl text-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                Novo produto
              </button>
            )}
          </div>
        </div>

        {/* Tratamento Humanizado de Erro de Conexão */}
        {connectionError && (
          <div className="px-4 lg:px-6 pt-4 shrink-0">
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="space-y-0.5">
                <h2 className="text-sm font-bold text-amber-900 dark:text-amber-200">
                  Conexão com o motor de inteligência pausada
                </h2>
                <p className="text-xs text-amber-800 dark:text-amber-300">
                  {connectionError}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void refreshWorkspace()}
                className="press-feedback shrink-0 bg-amber-700 hover:bg-amber-800 text-white font-semibold px-3.5 py-2 rounded-xl text-xs flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Tentar novamente
              </button>
            </div>
          </div>
        )}

        {/* Conteúdo Principal */}
        <main className="sidebar-scroll flex-1 min-h-0 min-w-0 w-full p-4 lg:p-6 overflow-y-auto overflow-x-hidden">
        {initialLoading ? (
          <div className="space-y-6">
            <DotMatrixLoader label="Carregando calendário sazonal, tendências e seus vídeos..." estimatedSeconds={6} />
            <div className="grid md:grid-cols-3 gap-4">
              <Skeleton className="h-36" />
              <Skeleton className="h-36" />
              <Skeleton className="h-36" />
            </div>
          </div>
        ) : (
          <>
            {station !== "start" && setupStatus && !setupStatus.can_start && (
              <div className="mb-5 bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs sm:text-sm text-amber-950 dark:text-amber-200">
                  <strong>Falta configurar:</strong>{" "}
                  {setupStatus.required_pending.join(", ")}. Sem isso você consegue testar o sistema, mas não terá o seu link para receber comissão.
                </p>
                <button
                  type="button"
                  onClick={() => setStation("start")}
                  className="press-feedback shrink-0 bg-amber-700 hover:bg-amber-800 text-white font-bold px-3.5 py-1.5 rounded-xl text-xs"
                >
                  Ver passo a passo
                </button>
              </div>
            )}

            {(station === "hot_offers" || station === "evaluate" || station === "ideas") && (
              <div className="mb-4 flex flex-wrap gap-2 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-2">
                {[
                  { id: "hot_offers" as const, label: "Ofertas em Alta" },
                  { id: "evaluate" as const, label: `Meus Produtos (${products.length})` },
                  { id: "ideas" as const, label: "Radar & Tendências" },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setStation(t.id)}
                    className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                      station === t.id
                        ? "bg-orange-600 text-white"
                        : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}

            {(station === "rules" || station === "templates" || station === "growth" || station === "analytics") && (
              <div className="mb-4 flex flex-wrap gap-2 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-2">
                {[
                  { id: "rules" as const, label: "Cofre de Chaves & Regras" },
                  { id: "templates" as const, label: "Templates & Bot" },
                  { id: "growth" as const, label: "Bio, Cupons & Grupos" },
                  { id: "analytics" as const, label: "Monitoramento" },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setStation(t.id)}
                    className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                      station === t.id
                        ? "bg-orange-600 text-white"
                        : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}

            {station === "start" && (
              <div className="space-y-5 max-w-5xl mx-auto">
                <HojeOverviewPanel
                  productsCount={products.length}
                  creativesCount={creatives.length}
                  onNavigate={(t) => setStation(t)}
                  onNotify={showNotice}
                />
                <details className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
                  <summary className="text-xs font-extrabold cursor-pointer">
                    Assistente Inicial de Conexões &amp; Chaves (opcional)
                  </summary>
                  <div className="mt-4">
                    <SetupGuide
                      status={setupStatus}
                      settings={settingsForm}
                      onSettingsChange={setSettingsForm}
                      onSave={persistSettings}
                      saving={savingSettings}
                      onVerify={handleVerifyKey}
                      onSetFlag={handleSetFlag}
                      onGoTo={setStation}
                    />
                  </div>
                </details>
              </div>
            )}

            {station === "ideas" && (
              <div className="space-y-6 animate-ease-out-enter">
                {/* Piloto Automático do Dia (Garimpo + Vídeos Modelo 1-Clique) */}
                <section className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-commerce-orange">
                        <Rocket className="w-3.5 h-3.5" />
                        Piloto Automático do Dia • Garimpo Inteligente
                      </div>
                      <h2 className="text-base font-extrabold text-slate-900 dark:text-white mt-0.5">
                        Produto Tendência + Vídeos Modelo Prontos p/ Shopee Vídeo
                      </h2>
                    </div>
                    <button
                      type="button"
                      disabled={loadingAutopilot}
                      onClick={() => {
                        setLoadingAutopilot(true);
                        void apiFetch<typeof dailyAutopilot>("/api/autopilot/daily-run?refresh=true", {
                          method: "POST",
                        }, 30000)
                          .then((res) => {
                            setDailyAutopilot(res);
                            showNotice("Novo produto tendência e referências carregados!");
                          })
                          .catch((err) => showNotice(extrairMensagemErro(err)))
                          .finally(() => setLoadingAutopilot(false));
                      }}
                      className="press-feedback inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 text-commerce-orange ${loadingAutopilot ? "animate-spin" : ""}`} />
                      {loadingAutopilot ? "Garimpando..." : "Buscar Outro Produto"}
                    </button>
                  </div>

                  {dailyAutopilot?.product ? (
                    <div className="grid lg:grid-cols-12 gap-4 items-start">
                      <div className="lg:col-span-5 bg-white dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex gap-3">
                        {dailyAutopilot.product.image_url && (
                          <img
                            src={dailyAutopilot.product.image_url}
                            alt={dailyAutopilot.product.title}
                            className="w-20 h-20 rounded-xl object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                          />
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span className="font-bold px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300">
                              {dailyAutopilot.product.category}
                            </span>
                            <span className="text-slate-500">{dailyAutopilot.product.source}</span>
                          </div>
                          <div className="text-xs font-extrabold text-slate-900 dark:text-white line-clamp-2">
                            {dailyAutopilot.product.title}
                          </div>
                          <div className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-400">
                            {formatarMoedaBRL(dailyAutopilot.product.price)} • {formatarNumeroPTBR(dailyAutopilot.product.commission_rate, 1)}% ({formatarMoedaBRL(dailyAutopilot.product.net_commission)} líq./venda)
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                            {dailyAutopilot.product.why}
                          </p>
                          <div className="pt-1 flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={Boolean(autopilotBusyLabel)}
                              onClick={async () => {
                                const ap = dailyAutopilot?.product;
                                if (!ap) return;
                                setAutopilotBusyLabel("Criando pacote Remotion...");
                                try {
                                  let prod = products.find(
                                    (p) => p.title.toLowerCase().slice(0, 40) === ap.title.toLowerCase().slice(0, 40)
                                  );
                                  if (!prod) {
                                    prod = await apiFetch<ProductItem>("/api/products", {
                                      method: "POST",
                                      body: JSON.stringify({
                                        title: ap.title,
                                        platform: "shopee",
                                        category: ap.category,
                                        original_url: ap.original_url,
                                        affiliate_url: ap.affiliate_url,
                                        price: ap.price,
                                        commission_rate: ap.commission_rate,
                                        image_url: ap.image_url,
                                        source_tag: "daily_autopilot",
                                      }),
                                    });
                                    setProducts((prev) => [prod!, ...prev]);
                                  }
                                  const created = await mediaWorkerFetch<CreativeJob>(
                                    "/api/creatives/generate",
                                    {
                                      method: "POST",
                                      body: JSON.stringify({
                                        product_id: prod.id,
                                        dm_keyword: "QUERO",
                                        use_ai_scene: false,
                                        render_video: true,
                                        voice_rate: selectedVoiceRate,
                                      }),
                                    },
                                    360000
                                  );
                                  setCreatives((prev) => [created, ...prev]);
                                  setSelectedCreative(created);
                                  setStation("publish");
                                  showNotice("Vídeo do Piloto Automático pronto para postar na Shopee Vídeo!");
                                } catch (err) {
                                  showNotice(extrairMensagemErro(err));
                                } finally {
                                  setAutopilotBusyLabel("");
                                }
                              }}
                              className="press-feedback bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-3 py-1.5 rounded-lg text-[11px] font-bold disabled:opacity-50"
                            >
                              {autopilotBusyLabel || "Gerar Vídeo Direto (Remotion)"}
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="lg:col-span-7 space-y-2">
                        <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                          Vídeos Modelo Sugeridos Automaticamente (1 Clique para Remixar com Voz + Legenda):
                        </div>
                        <div className="grid sm:grid-cols-3 gap-2.5">
                          {(dailyAutopilot.reference_videos || []).map((rv, rIdx) => (
                            <div
                              key={`${rv.video_url}-${rIdx}`}
                              className="bg-white dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 flex flex-col justify-between gap-2"
                            >
                              <div className="space-y-1.5">
                                {rv.image_url && (
                                  <a href={rv.video_url} target="_blank" rel="noopener noreferrer" className="block aspect-video rounded-lg overflow-hidden bg-slate-900">
                                    <img src={rv.image_url} alt={rv.title} className="w-full h-full object-cover" />
                                  </a>
                                )}
                                <div className="text-[11px] font-bold text-slate-800 dark:text-slate-200 line-clamp-2">
                                  {rv.title}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={Boolean(autopilotBusyLabel)}
                                onClick={async () => {
                                  const ap = dailyAutopilot?.product;
                                  if (!ap) return;
                                  setAutopilotBusyLabel(`Remixando ref. #${rIdx + 1}...`);
                                  try {
                                    let prod = products.find(
                                      (p) => p.title.toLowerCase().slice(0, 40) === ap.title.toLowerCase().slice(0, 40)
                                    );
                                    if (!prod) {
                                      prod = await apiFetch<ProductItem>("/api/products", {
                                        method: "POST",
                                        body: JSON.stringify({
                                          title: ap.title,
                                          platform: "shopee",
                                          category: ap.category,
                                          original_url: ap.original_url,
                                          affiliate_url: ap.affiliate_url,
                                          price: ap.price,
                                          commission_rate: ap.commission_rate,
                                          image_url: ap.image_url,
                                          source_tag: "daily_autopilot",
                                        }),
                                      });
                                      setProducts((prev) => [prod!, ...prev]);
                                    }
                                    const fd = new FormData();
                                    fd.append("product_id", String(prod.id));
                                    fd.append("dm_keyword", "QUERO");
                                    fd.append("video_url", rv.video_url);
                                    const ctrl = new AbortController();
                                    const tmr = window.setTimeout(() => ctrl.abort(), 360000);
                                    const resp = await fetch(`${MEDIA_WORKER_BASE}/api/creatives/remix-viral`, {
                                      method: "POST",
                                      headers: getAdminAuthHeaders(),
                                      body: fd,
                                      signal: ctrl.signal,
                                    });
                                    window.clearTimeout(tmr);
                                    if (!resp.ok) {
                                      const errJson = (await resp.json().catch(() => ({}))) as { detail?: string };
                                      throw new Error(errJson.detail || "Falha ao remixar referência.");
                                    }
                                    const created = (await resp.json()) as CreativeJob;
                                    setCreatives((prev) => [created, ...prev]);
                                    setSelectedCreative(created);
                                    setStation("publish");
                                    showNotice("Remix automático concluído! Vídeo pronto para postar na Shopee Vídeo.");
                                  } catch (err) {
                                    showNotice(extrairMensagemErro(err));
                                  } finally {
                                    setAutopilotBusyLabel("");
                                  }
                                }}
                                className="press-feedback w-full py-1.5 px-2 rounded-lg bg-commerce-orange hover:bg-orange-700 text-white text-[11px] font-bold disabled:opacity-50"
                              >
                                Remixar (1 Clique)
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-slate-500">Carregando sugestão automática de hoje...</div>
                  )}
                </section>

                {/* Navegação Limpa por Sub-abas em Radar & Ideias */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--card)] border border-[var(--border)] rounded-2xl p-2 shadow-sm">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: "hypes", label: "Radar de Hypes", count: radar?.cross_marketplace_hypes?.length || 0 },
                        { id: "seasonal", label: "Sazonal & Conselheiro", count: null },
                        { id: "trends", label: "Tendências & Mercado", count: null },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setIdeasSubTab(tab.id)}
                        className={`press-feedback px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
                          ideasSubTab === tab.id
                            ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-sm"
                            : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        }`}
                      >
                        <span>{tab.label}</span>
                        {tab.count !== null && tab.count > 0 && (
                          <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-commerce-orange/15 text-commerce-orange">
                            {tab.count}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 px-2 hidden sm:inline">
                    Alterne entre as visões sem poluir a tela
                  </span>
                </div>

                {ideasSubTab === "seasonal" && (
                  <>
                {/* Barra Resumo do Conselheiro (Gaveta lateral para manter tela limpa) */}
                <section className="bg-[var(--card)] border border-[var(--border)] rounded-2xl px-5 py-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="text-base font-extrabold text-slate-900 dark:text-white tracking-tight">
                      Conselheiro Estratégico &amp; Radar Sazonal
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      {advice
                        ? `Última análise pronta (${advice.verdict_score}/100) — clique ao lado para ver detalhes ou perguntar sobre outro nicho.`
                        : "Explore abaixo as tendências do momento ou abra o Conselheiro IA na gaveta lateral para validar qualquer produto."}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        openCopilotWithPrompt("Me traz 5 produtos ideais pra hoje")
                      }
                      className="press-feedback inline-flex items-center justify-center gap-2 bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold px-4 py-2 rounded-xl text-xs hover:opacity-90"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-commerce-orange" />
                      Pedir 5 produtos ao Copiloto
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAdvisorDrawer(true)}
                      className="press-feedback inline-flex items-center justify-center gap-2 bg-commerce-orange hover:bg-orange-700 text-white font-bold px-4 py-2 rounded-xl text-xs"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {advice ? "Ver análise / Consultar IA" : "Consultar Conselheiro IA"}
                    </button>
                  </div>
                </section>

                {/* Comparativo Sazonal: Hoje vs Daqui a 35 Dias */}
                {curWave && predWave && (
                  <section className="grid md:grid-cols-2 gap-5">
                    <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-5 sm:p-6">
                      <span className="text-xs font-bold text-slate-600 dark:text-slate-400">
                        Vendendo agora em {curWave.month_name} ({curWave.double_date})
                      </span>
                      <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-1">
                        {curWave.wave_title}
                      </h3>
                      <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                        {curWave.hook_angle}
                      </p>
                      <ul className="mt-4 space-y-2 text-sm text-slate-700 dark:text-slate-300">
                        {curWave.hot_niches.map((niche, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <span className="w-1.5 h-1.5 rounded-full bg-slate-400 mt-2 shrink-0" />
                            <span>{niche}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-5 sm:p-6">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        Antecipação (+35 dias: {predWave.month_name})
                      </span>
                      <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-1">
                        {predWave.wave_title}
                      </h3>
                      <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                        Plante vídeos destes itens hoje para seu perfil já estar posicionado quando a busca explodir.
                      </p>
                      <ul className="mt-4 space-y-2 text-sm text-slate-700 dark:text-slate-300">
                        {predWave.hot_niches.map((niche, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-2 shrink-0" />
                            <span>{niche}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </section>
                )}
                  </>
                )}

                {ideasSubTab === "hypes" && (
                  <>
                {/* Hypes Cross-Marketplace: TikTok Shop & Shorts -> Shopee */}
                {radar?.cross_marketplace_hypes &&
                  radar.cross_marketplace_hypes.length > 0 && (
                    <section className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                            <Flame className="w-4 h-4 text-commerce-orange" />
                            Radar de Hypes (TikTok Shop &amp; Shorts → Shopee)
                          </h3>
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                            Produtos em alta fora da Shopee para você buscar anúncios com Comissão Extra antes da concorrência.
                          </p>
                        </div>
                      </div>
                      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                        {radar.cross_marketplace_hypes.map((hype, idx) => (
                          <div
                            key={`${hype.title}-${idx}`}
                            className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between gap-3 bg-slate-50/60 dark:bg-slate-900/40"
                          >
                            <div className="space-y-2">
                              {hype.image_url && (
                                <a
                                  href={hype.video_url || hype.tiktok_search_url || hype.shopee_search_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="block relative aspect-video w-full overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-900 group"
                                >
                                  <img
                                    src={hype.image_url}
                                    alt={hype.title}
                                    className="w-full h-full object-cover group-hover:scale-105 transition"
                                  />
                                  <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded bg-black/75 text-white text-[10px] font-bold inline-flex items-center gap-1">
                                    <Video className="w-3 h-3 text-commerce-orange" />
                                    {hype.video_url ? "Ver Vídeo Modelo" : "Ver no TikTok"}
                                  </span>
                                </a>
                              )}
                              <div className="flex items-center justify-between gap-1.5 text-[10px]">
                                <span className="font-bold px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300">
                                  {hype.hype_source}
                                </span>
                                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                                  ~{hype.typical_commission_pct}% ({formatarMoedaBRL(hype.avg_price_brl)})
                                </span>
                              </div>
                              <h4 className="text-xs font-extrabold text-slate-900 dark:text-white line-clamp-2">
                                {hype.title}
                              </h4>
                              <p className="text-[11px] font-semibold text-commerce-orange truncate">
                                {hype.hype_velocity}
                              </p>
                            </div>
                            <div className="pt-1 flex items-center gap-2">
                              <a
                                href={hype.shopee_search_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-commerce-orange hover:bg-orange-700 text-white text-[11px] font-bold"
                              >
                                <ExternalLink className="w-3 h-3" />
                                Buscar na Shopee
                              </a>
                              <button
                                type="button"
                                onClick={() => setActiveHypeIndex(idx)}
                                className="press-feedback inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                              >
                                Detalhes
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                  </>
                )}

                {ideasSubTab === "trends" && (
                  <>
                {/* Vitrine Pronta de Produtos Virais da Gringa + Buscas Reais no Brasil */}
                <section className="grid lg:grid-cols-3 gap-5">
                  <div className="lg:col-span-2 bg-[var(--card)] border border-[var(--border)] rounded-2xl p-6">
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Produtos campeões lá fora prontos para anunciar no Brasil
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5 mb-4">
                      Itens de compra por impulso que plantam o Cookie de 7 dias na Shopee e têm ótimo apelo visual em vídeo.
                    </p>

                    <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
                      {(radar?.global_arbitrage_signals || []).map((sig, idx) => (
                        <div
                          key={idx}
                          className="hover-lift bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-3"
                        >
                          <div className="space-y-2.5">
                            <ChampionProductVisual
                              category={sig.category}
                              originTag={sig.origin_tag}
                            />
                            <div className="flex items-center justify-between text-xs font-semibold">
                              <span className="text-slate-500 dark:text-slate-400">
                                Comissão estimada
                              </span>
                              <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                                ~{sig.typical_commission_pct}% ({formatarMoedaBRL(sig.avg_price_brl)})
                              </span>
                            </div>
                            <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                              {sig.product_concept}
                            </h4>
                            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                              {sig.why_viral}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleImportViralSignal(sig)}
                            className="press-feedback w-full py-2 px-3 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white flex items-center justify-center gap-1.5"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Avaliar este produto
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-6">
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Termos em alta hoje no Brasil
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
                      Fonte pública oficial (Google Trends Brasil &amp; Mercado Livre).
                    </p>

                    <div className="space-y-2">
                      {(radar?.google_trends_br || []).length > 0 ? (
                        radar?.google_trends_br.map((item, idx) => (
                          <div
                            key={idx}
                            className="flex items-center justify-between bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 rounded-xl text-sm"
                          >
                            <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                              {item.keyword}
                            </span>
                            <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 ml-2 shrink-0">
                              {item.traffic}
                            </span>
                          </div>
                        ))
                      ) : (
                        <p className="text-sm text-slate-500 py-6 text-center">
                          Use as sugestões sazonais ao lado para escolher seu lote de hoje.
                        </p>
                      )}
                    </div>
                  </div>
                </section>

                {/* Buscas em Alta da Shopee com Filtro Automático de Segurança */}
                <section className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-6 space-y-4">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                        <TrendingUp className="w-4 h-4 text-commerce-orange" />
                        Buscas em Alta da Shopee (Filtro Inteligente de Nicho &amp; CPF)
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Cole a lista &quot;Buscas em alta&quot; do rodapé da Shopee (ou puxe tendências ao vivo). O sistema bloqueia itens +18/proibidos e ranqueia as melhores categorias para vídeo.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={loadingHotSearch}
                        onClick={() => void handleAnalyzeShopeeHotSearches(true)}
                        className="press-feedback px-3.5 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                      >
                        Puxar ao vivo
                      </button>
                      <button
                        type="button"
                        disabled={loadingHotSearch || !hotSearchRaw.trim()}
                        onClick={() => void handleAnalyzeShopeeHotSearches(false)}
                        className="press-feedback px-4 py-2 rounded-xl text-xs font-bold bg-commerce-orange hover:bg-orange-700 text-white disabled:opacity-45"
                      >
                        {loadingHotSearch ? "Filtrando..." : "Filtrar lista colada"}
                      </button>
                    </div>
                  </div>

                  <textarea
                    rows={3}
                    value={hotSearchRaw}
                    onChange={(e) => setHotSearchRaw(e.target.value)}
                    placeholder="Cole aqui os termos ou links de 'Buscas em alta' da Shopee (ex.: Ventilador, Presente de Natal, Caixinha Semi Joias...)"
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-xs text-slate-900 dark:text-white outline-none focus:border-commerce-orange"
                  />

                  {hotSearchResult && (
                    <div className="space-y-4 pt-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {hotSearchResult.top_categories.map((c) => (
                          <span
                            key={c.category}
                            className="text-xs font-bold px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200"
                          >
                            {c.category} ({c.count})
                          </span>
                        ))}
                        {hotSearchResult.blocked_items.length > 0 && (
                          <span className="text-xs font-bold px-3 py-1 rounded-full bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300">
                            {hotSearchResult.blocked_items.length} proibidos bloqueados (+18/restrito)
                          </span>
                        )}
                      </div>

                      <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                        {hotSearchResult.approved_items.slice(0, 12).map((item, idx) => (
                          <div
                            key={idx}
                            className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-col justify-between gap-2.5"
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2 text-[10px] font-bold">
                                <span className="text-commerce-orange truncate">
                                  {item.category}
                                </span>
                                <span className="font-mono text-slate-700 dark:text-slate-300">
                                  {item.video_score}/99
                                </span>
                              </div>
                              <div className="text-xs font-bold text-slate-900 dark:text-white mt-1 line-clamp-1">
                                {item.term}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                {item.vitrine_recommendation}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setProductForm((prev) => ({
                                  ...prev,
                                  title: item.term,
                                  category: item.category,
                                  original_url: item.search_url,
                                }));
                                setStation("evaluate");
                                setShowNewProductForm(true);
                              }}
                              className="w-full py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-[11px] font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                            >
                              + Avaliar termo
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>

                {/* Calendário Semanal Estratégico (Datas Comemorativas + Antecipação) */}
                {weeklyPlan && (
                  <section className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-6 space-y-4">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div>
                        <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                          <Calendar className="w-4 h-4 text-commerce-orange" />
                          Calendário Semanal Estratégico (Pico Atual vs Plantio Antecipado)
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Organização automática da semana combinando datas próximas (ex.: Natal com entrega a tempo) e tendências para plantar com antecedência.
                        </p>
                      </div>
                    </div>

                    {weeklyPlan.upcoming_dates.length > 0 && (
                      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        {weeklyPlan.upcoming_dates.map((m, idx) => (
                          <div
                            key={idx}
                            className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-1"
                          >
                            <div className="flex items-center justify-between text-[11px] font-bold">
                              <span className="text-commerce-orange font-mono inline-flex items-center gap-1">
                                <Flame className="w-3.5 h-3.5" />
                                Faltam {m.days_left}d
                              </span>
                              <span className="text-slate-500">{m.date}</span>
                            </div>
                            <div className="text-xs font-extrabold text-slate-900 dark:text-white">
                              {m.title}
                            </div>
                            <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                              {m.phase}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="grid sm:grid-cols-2 lg:grid-cols-7 gap-2.5">
                      {weeklyPlan.days.map((d, idx) => (
                        <div
                          key={idx}
                          className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-col justify-between gap-2.5"
                        >
                          <div className="space-y-2">
                            <WeeklyDayVisualHeader
                              dayLabel={d.day_label}
                              bestTime={d.best_time}
                              vitrineRule={d.vitrine_rule}
                              strategy={d.strategy}
                            />
                            <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                              {traduzirConstantePTBR(d.vitrine_rule)}
                            </div>
                            <div className="text-xs font-bold text-slate-800 dark:text-slate-200 line-clamp-2">
                              {d.recommended_term}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {d.recommended_angle} • {d.strategy}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setProductForm((prev) => ({
                                ...prev,
                                title: d.recommended_term,
                              }));
                              setStation("evaluate");
                              setShowNewProductForm(true);
                            }}
                            className="w-full py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-[10px] font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                          >
                            + Avaliar
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
                  </>
                )}
              </div>
            )}

            {station === "evaluate" && (
              <div className="space-y-5 animate-ease-out-enter">
                {pendingStudioSuggestionProduct && (
                  <div className="bg-orange-50 dark:bg-orange-950/35 border border-commerce-orange/40 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
                    <div className="space-y-1">
                      <div className="text-xs font-extrabold text-commerce-orange uppercase tracking-wide flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4" />
                        Próximo passo sugerido
                      </div>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">
                        &ldquo;{pendingStudioSuggestionProduct.title}&rdquo; ainda não possui vídeo. Deseja criar um vídeo ou remixar conteúdo com base neste produto?
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Você pode abrir a aba Estúdio &amp; Vídeos para escolher o formato ou gerar um vídeo 9:16 agora.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setPendingStudioSuggestionProduct(null);
                          setStation("publish");
                        }}
                        className="press-feedback px-3.5 py-2 rounded-xl bg-commerce-orange hover:bg-orange-700 text-white text-xs font-bold"
                      >
                        Sim, abrir Estúdio &amp; Vídeos
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const prod = pendingStudioSuggestionProduct;
                          setPendingStudioSuggestionProduct(null);
                          void openScriptPreviewForProduct(prod);
                        }}
                        className="press-feedback px-3 py-2 rounded-xl border border-commerce-orange/50 bg-white dark:bg-slate-900 text-commerce-orange text-xs font-bold"
                      >
                        Gerar vídeo agora
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingStudioSuggestionProduct(null)}
                        className="press-feedback px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-600 dark:text-slate-300"
                      >
                        Agora não
                      </button>
                    </div>
                  </div>
                )}
                {copilotPrefs && (
                  <div className="bg-[var(--card)] border border-[var(--border)] rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-sm">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                      <span className="font-extrabold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-commerce-orange" />
                        Diretriz do Copiloto:
                      </span>
                      <span>
                        Nichos: <strong>{copilotPrefs.preferred_niches.join(", ")}</strong>
                      </span>
                      <span>•</span>
                      <span>
                        Comissão ≥ <strong>{copilotPrefs.min_commission_pct}%</strong>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        openCopilotWithPrompt("Me traz 5 produtos ideais pra hoje")
                      }
                      className="press-feedback shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-orange-50 dark:bg-orange-950/40 text-commerce-orange border border-orange-200 dark:border-orange-900/50 text-xs font-bold hover:bg-orange-100"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Buscar 5 novos com Copiloto
                    </button>
                  </div>
                )}
                {/* Barra de Filtros CRM Limpa + Gaveta Retrátil */}
                <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-4 shadow-xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                      <div className="relative flex-1 min-w-[180px] max-w-xs">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={productSearch}
                          onChange={(e) => {
                            setProductSearch(sanitizarTextoLivre(e.target.value, 120));
                            setProductPage(1);
                          }}
                          placeholder="Buscar produto..."
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pl-8 pr-3 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-commerce-orange"
                        />
                      </div>

                      <select
                        value={productCategoryFilter}
                        onChange={(e) => {
                          setProductCategoryFilter(e.target.value);
                          setProductPage(1);
                        }}
                        className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-commerce-orange"
                      >
                        <option value="ALL">Todos os nichos ({products.length})</option>
                        {Array.from(new Set(products.map((p) => p.category).filter(Boolean))).map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>

                      {products.some((p) => p.needs_review) && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const res = await apiFetch<{ deleted: number }>("/api/products/cleanup-incomplete", {
                                method: "DELETE",
                              });
                              setProducts((prev) => prev.filter((p) => !p.needs_review));
                              showNotice(`${res.deleted} produto(s) genérico(s) incompleto(s) removido(s).`);
                            } catch (err: unknown) {
                              showNotice(extrairMensagemErro(err));
                            }
                          }}
                          className="px-3 py-1.5 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-800 text-xs font-bold cursor-pointer"
                        >
                          Limpar genéricos ({products.filter((p) => p.needs_review).length})
                        </button>
                      )}
                      <div className="inline-flex bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() => setProductViewMode("table")}
                          className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                            productViewMode === "table"
                              ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
                              : "text-slate-500"
                          }`}
                        >
                          Tabela
                        </button>
                        <button
                          type="button"
                          onClick={() => setProductViewMode("kanban")}
                          className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                            productViewMode === "kanban"
                              ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
                              : "text-slate-500"
                          }`}
                        >
                          Kanban
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setShowProductFilters((v) => !v)}
                          className={`press-feedback inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition ${
                            showProductFilters || selectedProfileId !== null
                              ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white"
                              : "bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                          }`}
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          Contas &amp; Roteiro
                        </button>

                        {showProductFilters && (
                          <>
                            <div
                              className="fixed inset-0 z-30"
                              onClick={() => setShowProductFilters(false)}
                            />
                            <div className="absolute right-0 top-full mt-2 w-[360px] max-w-[90vw] z-40 bg-white dark:bg-[#11141c] border border-slate-200 dark:border-slate-700 rounded-2xl p-4 shadow-2xl space-y-3.5">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-extrabold text-slate-900 dark:text-white">
                                  Contas &amp; Padrão do Roteiro
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setShowProductFilters(false)}
                                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1 rounded-lg"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>

                              <div className="space-y-1.5">
                                <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                                  Conta / Vitrine
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedProfileId(null)}
                                    className={`press-feedback px-2.5 py-1 rounded-lg text-xs font-bold border ${
                                      selectedProfileId === null
                                        ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white"
                                        : "bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800"
                                    }`}
                                  >
                                    Todas ({products.length})
                                  </button>
                                  {profiles.map((prof) => (
                                    <button
                                      key={prof.id}
                                      type="button"
                                      onClick={() => setSelectedProfileId(prof.id)}
                                      className={`press-feedback px-2.5 py-1 rounded-lg text-xs font-bold border flex items-center gap-1 ${
                                        selectedProfileId === prof.id
                                          ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white"
                                          : "bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800"
                                      }`}
                                    >
                                      <Layers className="w-3 h-3" />
                                      <span>{prof.name}</span>
                                    </button>
                                  ))}
                                </div>
                              </div>

                              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                                <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                                  Ângulo &amp; Locução
                                </label>
                                <select
                                  aria-label="Ângulo do roteiro"
                                  value={selectedAngle}
                                  onChange={(e) =>
                                    setSelectedAngle(
                                      e.target.value as "pain_solution" | "curiosity" | "direct_review"
                                    )
                                  }
                                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200"
                                >
                                  <option value="pain_solution">Ângulo: Dor &amp; Solução</option>
                                  <option value="curiosity">Ângulo: Achadinho Curioso</option>
                                  <option value="direct_review">Ângulo: Review Sincero</option>
                                </select>
                                <select
                                  aria-label="Velocidade da locução"
                                  value={selectedVoiceRate}
                                  onChange={(e) => {
                                    const rate = e.target.value as "+6%" | "+10%" | "+0%";
                                    setSelectedVoiceRate(rate);
                                    void syncCopilotPreferences({ preferred_voice_rate: rate });
                                  }}
                                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200"
                                >
                                  <option value="+6%">Voz: +6% Clara (35-45+)</option>
                                  <option value="+10%">Voz: +10% Dinâmica</option>
                                  <option value="+0%">Voz: Normal</option>
                                </select>
                              </div>
                            </div>
                          </>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setEditingProductId(null);
                          setShowNewProductForm(true);
                        }}
                        className="press-feedback shrink-0 inline-flex items-center gap-1.5 bg-commerce-orange hover:bg-orange-700 text-white font-bold px-3.5 py-2 rounded-xl text-xs"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Novo produto
                      </button>
                    </div>
                  </div>
                </div>

                {productViewMode === "kanban" ? (
                  <section className="grid lg:grid-cols-3 gap-5">
                    {(
                      [
                        {
                          key: "saved",
                          title: "1. Produto Salvo (Gerar Vídeo)",
                          badge: "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300",
                          filterFn: (p: ProductItem) =>
                            !creatives.some((c) => c.product_id === p.id),
                        },
                        {
                          key: "ready",
                          title: "2. Vídeo Pronto (Postar no App)",
                          badge: "bg-orange-100 dark:bg-orange-950/60 text-commerce-orange",
                          filterFn: (p: ProductItem) => {
                            const jobs = creatives.filter((c) => c.product_id === p.id);
                            return jobs.length > 0 && !jobs.some((j) => j.status === "published");
                          },
                        },
                        {
                          key: "published",
                          title: "3. Publicado ✓",
                          badge: "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300",
                          filterFn: (p: ProductItem) =>
                            creatives.some(
                              (c) => c.product_id === p.id && c.status === "published"
                            ),
                        },
                      ] as const
                    ).map((col) => {
                      const colProducts = products
                        .filter((p) =>
                          productCategoryFilter === "ALL" ? true : p.category === productCategoryFilter
                        )
                        .filter((p) =>
                          !productSearch.trim()
                            ? true
                            : p.title
                                .toLowerCase()
                                .includes(productSearch.trim().toLowerCase())
                        )
                        .filter(col.filterFn);
                      const visibleColProducts = colProducts.slice(0, kanbanColLimit);
                      return (
                        <div
                          key={col.key}
                          className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-4 flex flex-col gap-3 shadow-sm"
                        >
                          <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
                            <h3 className="text-xs font-extrabold text-slate-900 dark:text-white">
                              {col.title}
                            </h3>
                            <span className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-full ${col.badge}`}>
                              {colProducts.length}
                            </span>
                          </div>
                          <div className="space-y-2.5">
                            {colProducts.length === 0 ? (
                              <p className="text-xs text-slate-400 text-center py-6">
                                Nenhum item nesta etapa.
                              </p>
                            ) : (
                              <>
                              {visibleColProducts.map((prod) => {
                                const prodJob = creatives.find(
                                  (c) => c.product_id === prod.id
                                );
                                const netValue =
                                  prod.net_commission !== undefined
                                    ? prod.net_commission
                                    : prod.estimated_commission * 0.89;
                                return (
                                  <div
                                    key={prod.id}
                                    className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2.5"
                                  >
                                    <div className="flex items-center gap-2.5">
                                      {prod.image_url && (
                                        <img
                                          src={mediaUrl(prod.image_url)}
                                          alt={prod.title}
                                          className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-white shrink-0"
                                        />
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <div className="text-xs font-bold text-slate-900 dark:text-white line-clamp-1">
                                          {prod.title}
                                        </div>
                                        <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 font-bold">
                                          +{formatarMoedaBRL(netValue)} líq. • {prod.blue_ocean_score}/99
                                        </div>
                                      </div>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                      {prodJob ? (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setSelectedCreative(prodJob);
                                            setStation("publish");
                                          }}
                                          className="flex-1 text-center py-1.5 px-2.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold"
                                        >
                                          Abrir no Estúdio
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={
                                            prod.compliance_status === "blocked" ||
                                            generatingProductId === prod.id
                                          }
                                          onClick={() =>
                                            void openScriptPreviewForProduct(prod)
                                          }
                                          className="flex-1 text-center py-1.5 px-2.5 rounded-lg bg-commerce-orange text-white text-[11px] font-bold disabled:opacity-45"
                                        >
                                          {generatingProductId === prod.id
                                            ? "Criando..."
                                            : "Criar vídeo"}
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        disabled={prod.compliance_status === "blocked"}
                                        onClick={() => setRemixModalProduct(prod)}
                                        className="py-1.5 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200"
                                      >
                                        Remix
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                              {colProducts.length > visibleColProducts.length && (
                                <button
                                  type="button"
                                  onClick={() => setKanbanColLimit((l) => l + 10)}
                                  className="w-full py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                                >
                                  Mostrar mais (+{Math.min(10, colProducts.length - visibleColProducts.length)})
                                </button>
                              )}
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </section>
                ) : (
                /* Tabela CRM Densa de Produtos */
                <section className="bg-[var(--card)] border border-[var(--border)] rounded-2xl shadow-sm overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          <th className="py-3 px-4">Lote / Produto</th>
                          <th className="py-3 px-3">Canal &amp; Regra</th>
                          <th className="py-3 px-3">Preço / Líquido</th>
                          <th className="py-3 px-3">Score</th>
                          <th className="py-3 px-4 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                        {(() => {
                          const filteredProds = products
                            .filter((p) =>
                              productCategoryFilter === "ALL" ? true : p.category === productCategoryFilter
                            )
                            .filter((p) =>
                              !productSearch.trim()
                                ? true
                                : p.title
                                    .toLowerCase()
                                    .includes(productSearch.trim().toLowerCase()) ||
                                  p.category
                                    .toLowerCase()
                                    .includes(productSearch.trim().toLowerCase())
                            );
                          const totalPages = Math.max(1, Math.ceil(filteredProds.length / PRODUCTS_PER_PAGE));
                          const safePage = Math.min(productPage, totalPages);
                          const pageSlice = filteredProds.slice(
                            (safePage - 1) * PRODUCTS_PER_PAGE,
                            safePage * PRODUCTS_PER_PAGE
                          );
                          return pageSlice;
                        })().map((prod) => {
                            const isBlocked = prod.compliance_status === "blocked";
                            const isGenerating = generatingProductId === prod.id;
                            const isRemixing = remixingProductId === prod.id;
                            const netValue =
                              prod.net_commission !== undefined
                                ? prod.net_commission
                                : prod.estimated_commission * 0.89;
                            const safeOriginalUrl = urlSegura(prod.original_url);

                            return (
                              <tr
                                key={prod.id}
                                className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors"
                              >
                                <td className="py-3.5 px-4 max-w-md">
                                  <div className="flex items-center gap-3">
                                    <input
                                      type="checkbox"
                                      disabled={isBlocked || batchRunning}
                                      checked={selectedBatchIds.includes(prod.id)}
                                      onChange={(e) => {
                                        const checked = e.target.checked;
                                        setSelectedBatchIds((prev) =>
                                          checked
                                            ? [...prev, prod.id]
                                            : prev.filter((id) => id !== prod.id)
                                        );
                                      }}
                                      aria-label={`Selecionar ${prod.title} para lote`}
                                      className="w-4 h-4 rounded accent-orange-600 shrink-0"
                                    />
                                    {prod.image_url ? (
                                      <img
                                        src={mediaUrl(prod.image_url)}
                                        alt={prod.title}
                                        className="w-11 h-11 rounded-xl object-cover border border-slate-200 dark:border-slate-700 bg-white shrink-0"
                                      />
                                    ) : (
                                      <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                                        <Video className="w-4 h-4 text-slate-400" />
                                      </div>
                                    )}
                                    <div className="min-w-0">
                                      <div className="font-bold text-slate-900 dark:text-white line-clamp-1">
                                        {prod.title}
                                      </div>
                                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-xs">
                                        <span className="text-slate-500 dark:text-slate-400">
                                          {prod.category}
                                        </span>
                                        <span
                                          className={`font-bold px-1.5 py-0.5 rounded text-[10px] inline-flex items-center gap-1 ${
                                            isBlocked
                                              ? "bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300"
                                              : "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"
                                          }`}
                                        >
                                          {isBlocked ? (
                                            <ShieldAlert className="w-3 h-3" />
                                          ) : (
                                            <ShieldCheck className="w-3 h-3" />
                                          )}
                                          {isBlocked ? "Bloqueado" : "Liberado"}
                                        </span>
                                        {prod.needs_review && (
                                          <span className="font-bold px-1.5 py-0.5 rounded text-[10px] bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                            Revisão pendente
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                </td>

                                <td className="py-3.5 px-3 whitespace-nowrap">
                                  <div className="text-xs font-bold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                                    {prod.platform === "shopee" ? (
                                      <ShoppingBag className="w-3.5 h-3.5 text-commerce-orange" />
                                    ) : (
                                      <Package className="w-3.5 h-3.5 text-amber-500" />
                                    )}
                                    {formatPlatformBadgeLabel(prod.platform)}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5 mt-0.5">
                                    {prod.in_vitrine ? (
                                      <Layers className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                    ) : (
                                      <Flame className="w-3 h-3 text-amber-500" />
                                    )}
                                    <span>{prod.in_vitrine ? "Vitrine (80%)" : "Feed (20%)"}</span>
                                    {whatsappSentProductIds.has(prod.id) && (
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 text-[10px] font-bold">
                                        WhatsApp ✓
                                      </span>
                                    )}
                                  </div>
                                </td>

                                <td className="py-3.5 px-3 whitespace-nowrap font-mono tabular-nums">
                                  <div className="text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-1.5">
                                    {Boolean(prod.is_flash_sale) && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[10px] font-extrabold">
                                        ⚡ Relâmpago
                                      </span>
                                    )}
                                    {Boolean(prod.is_flash_sale) &&
                                      prod.normal_price &&
                                      prod.normal_price > prod.price && (
                                        <span className="line-through text-slate-400">
                                          {formatarMoedaBRL(prod.normal_price)}
                                        </span>
                                      )}
                                    <span>
                                      {formatarMoedaBRL(prod.price)} • {formatarNumeroPTBR(prod.commission_rate, 1)}%
                                    </span>
                                  </div>
                                  <div className="text-xs font-extrabold text-emerald-700 dark:text-emerald-400">
                                    +{formatarMoedaBRL(netValue)} líq.
                                  </div>
                                  <div className="flex flex-wrap gap-1 mt-1">
                                    {prod.price >= 10 && prod.price <= 49 && (
                                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                                        Ticket Isca
                                      </span>
                                    )}
                                    {prod.commission_rate >= 10 && (
                                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                                        Comissão Extra
                                      </span>
                                    )}
                                  </div>
                                </td>

                                <td className="py-3.5 px-3 whitespace-nowrap">
                                  <span className="font-mono tabular-nums text-xs font-extrabold px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 inline-flex items-center gap-1">
                                    <TrendingUp className="w-3 h-3 text-commerce-orange" />
                                    {prod.blue_ocean_score}/99
                                  </span>
                                </td>

                                <td className="py-3.5 px-4 whitespace-nowrap text-right">
                                  <div className="inline-flex items-center justify-end gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setWorkspaceProduct(prod)}
                                      title="Abrir Pacote Encapsulado do Produto"
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold hover:opacity-90"
                                    >
                                      <Package className="w-3 h-3 text-commerce-orange" />
                                      Pacote
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setStoryModalProduct(prod)}
                                      title="Gerar Story PNG 9:16 + Texto de Disparo para Grupos"
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-orange-200 dark:border-orange-900/50 bg-orange-50 dark:bg-orange-950/30 text-commerce-orange text-[11px] font-bold hover:bg-orange-100"
                                    >
                                      <Sparkles className="w-3 h-3" />
                                      Story
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => startEditProduct(prod)}
                                      title="Editar produto"
                                      className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteProduct(prod)}
                                      title="Excluir produto"
                                      className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-600"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                    {safeOriginalUrl && (
                                      <a
                                        href={safeOriginalUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        title="Abrir anúncio original"
                                        className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                                      >
                                        <ExternalLink className="w-3.5 h-3.5" />
                                      </a>
                                    )}

                                    <button
                                      type="button"
                                      disabled={isBlocked || isGenerating}
                                      onClick={() => setRemixModalProduct(prod)}
                                      className="press-feedback inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 disabled:opacity-40"
                                    >
                                      {isRemixing ? (
                                        <DotMatrixLoader
                                          label={
                                            remixProgress
                                              ? `${remixProgress.percent}%`
                                              : "..."
                                          }
                                          compact
                                        />
                                      ) : (
                                        <>
                                          <RefreshCw className="w-3.5 h-3.5 text-commerce-orange" />
                                          Remix Viral
                                        </>
                                      )}
                                    </button>

                                    <button
                                      type="button"
                                      disabled={isBlocked || isGenerating || isRemixing}
                                      onClick={() =>
                                        void openScriptPreviewForProduct(prod)
                                      }
                                      className="press-feedback bg-commerce-orange hover:bg-orange-700 disabled:opacity-45 text-white font-bold px-3.5 py-2 rounded-xl text-xs inline-flex items-center gap-1.5"
                                    >
                                      {isGenerating ? (
                                        <DotMatrixLoader
                                          label="Criando..."
                                          compact
                                        />
                                      ) : (
                                        <>
                                          <Video className="w-3.5 h-3.5" />
                                          Criar vídeo
                                        </>
                                      )}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>
                  {(() => {
                    const filteredCount = products
                      .filter((p) =>
                        productCategoryFilter === "ALL" ? true : p.category === productCategoryFilter
                      )
                      .filter((p) =>
                        !productSearch.trim()
                          ? true
                          : p.title.toLowerCase().includes(productSearch.trim().toLowerCase()) ||
                            p.category.toLowerCase().includes(productSearch.trim().toLowerCase())
                      ).length;
                    const totalPages = Math.max(1, Math.ceil(filteredCount / PRODUCTS_PER_PAGE));
                    const safePage = Math.min(productPage, totalPages);
                    return (
                      <div className="p-3 border-t border-slate-100 dark:border-white/[0.06]">
                        <PaginationBar
                          page={safePage}
                          pageSize={PRODUCTS_PER_PAGE}
                          totalItems={filteredCount}
                          onPageChange={setProductPage}
                          itemLabel="produtos"
                        />
                      </div>
                    );
                  })()}
                </section>
                )}
              </div>
            )}

            {/* =========================================================
                ESTAÃ‡ÃƒO 3: VÃDEO PRONTO & PASSO A PASSO DE PUBLICAÃ‡ÃƒO
               ========================================================= */}
            {station === "publish" && (
              <>
                <VideoDownloaderPanel
                  apiBase={API_BASE}
                  mediaBase={MEDIA_WORKER_BASE}
                  nicheProfileId={selectedProfileId || 1}
                  onNotify={showNotice}
                />
                <VideoDraftQueueCard
                  onNotify={showNotice}
                  onDraftApproved={() => void refreshWorkspace()}
                />
                <StudioGallery
                  creatives={creatives}
                  onSelectCreative={(job) => {
                    setSelectedCreative(job);
                    setStudioModalOpen(true);
                  }}
                  onRemoveCreative={(jobId) => void handleRemoveCreative(jobId)}
                  onNewProduct={() => setStation("evaluate")}
                  onAskCopilot={(prompt) => openCopilotWithPrompt(prompt)}
                  onSendToShopeeDraft={(job) => void handlePushToPhoneAdb(job.id)}
                  pushingJobId={pushingJobId}
                  androidHealth={androidHealth}
                  onRefreshAndroidHealth={() => void refreshAndroidHealth()}
                  androidFeedback={androidFeedback}
                  onDismissAndroidFeedback={() => setAndroidFeedback(null)}
                  pendingDraftSuggestionJob={pendingDraftSuggestionJob}
                  onDismissDraftSuggestion={() => setPendingDraftSuggestionJob(null)}
                />
                {studioModalOpen && selectedCreative && (
                  <StudioWorkspaceModal
                    creative={selectedCreative}
                    onClose={() => setStudioModalOpen(false)}
                    creatingVariation={creatingVariation}
                    onCreateVariation={(jobId) => void handleCreateVariation(jobId)}
                    onRemoveCreative={(jobId) => {
                      void handleRemoveCreative(jobId);
                      setStudioModalOpen(false);
                    }}
                    queuedFlowClips={queuedFlowClips}
                    onEnqueueFlowClips={enqueueFlowClips}
                    onMoveFlowClip={moveFlowClip}
                    onRemoveFlowClip={removeFlowClip}
                    onClearFlowClips={() => setQueuedFlowClips([])}
                    attachingVideo={attachingVideo}
                    onAttachBaseVideo={(jobId, files) => void handleAttachBaseVideo(jobId, files)}
                    pushingAdb={pushingAdb}
                    onPushToPhoneAdb={(jobId) => void handlePushToPhoneAdb(jobId)}
                    onSendLocalMp4ToShopee={(jobId, file) =>
                      void handleSendLocalMp4ToShopee(jobId, file)
                    }
                    onConfirmPublished={(jobId) => void handleConfirmPublished(jobId)}
                    viewsInput={viewsInput}
                    onViewsInputChange={setViewsInput}
                    salesInput={salesInput}
                    onSalesInputChange={setSalesInput}
                    savingMetrics={savingMetrics}
                    onSaveMetrics={(jobId) => void handleSaveCreativeMetrics(jobId)}
                    copiedField={copiedField}
                    onCopy={copyToClipboard}
                    formatSeoCaption={formatShopeeSeoCaption}
                  />
                )}
              </>
            )}
            {station === "hot_offers" && (
              <HotOffersDiscovery
                nicheProfileId={selectedProfileId || 1}
                savedProducts={products}
                onNotify={showNotice}
                onOpenStory={(p) => setStoryModalProduct(p)}
                onSavedProduct={() => void refreshWorkspace()}
              />
            )}
            {station === "templates" && (
              <TemplatesStudioSection onNotify={showNotice} />
            )}

            {station === "automation" && (
              <AutomationSection products={products} onNotify={showNotice} />
            )}

            {station === "growth" && (
              <GrowthSection onNotify={showNotice} />
            )}

            {station === "analytics" && (
              <MonitoringDashboard
                creatives={creatives}
                products={products}
                conversionReport={conversionReport}
                onRefresh={refreshWorkspace}
                onOpenStudio={(job) => {
                  setSelectedCreative(job);
                  setStudioModalOpen(true);
                  setStation("publish");
                }}
                onOpenPackage={(prod) => setWorkspaceProduct(prod)}
                onAskCopilot={(prompt) => openCopilotWithPrompt(prompt)}
                onNotify={showNotice}
              />
            )}

            {/* =========================================================
                ESTAÇÃO 4: REGRAS DO NEGÓCIO, SIMULADOR REALISTA & CONTAS
               ========================================================= */}
            {station === "rules" && (
              <div className="space-y-6 animate-ease-out-enter">
                {/* Sub-abas Limpas em Regras & Cofre */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--card)] border border-[var(--border)] rounded-2xl p-2 shadow-sm">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: "rules", label: "Diretrizes & 12 Regras" },
                        { id: "simulator", label: "Desempenho & Simulador" },
                        { id: "vault", label: "Cofre de Chaves & APIs" },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setRulesSubTab(tab.id)}
                        className={`press-feedback px-3.5 py-2 rounded-xl text-xs font-bold transition ${
                          rulesSubTab === tab.id
                            ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-sm"
                            : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {rulesSubTab === "rules" && copilotPrefs && (
                  <section className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-6 shadow-sm space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h2 className="text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                          <Sparkles className="w-5 h-5 text-commerce-orange" />
                          Memória &amp; Diretrizes do Copiloto (Sincronizado)
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Qualquer ajuste aqui ou no chat do Copiloto atualiza automaticamente todo o sistema.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCopilotOpen(true)}
                        className="press-feedback shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-commerce-orange text-white text-xs font-bold"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Abrir Copiloto
                      </button>
                    </div>

                    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                          Público-alvo
                        </label>
                        <input
                          type="text"
                          value={copilotPrefs.target_audience}
                          onChange={(e) =>
                            setCopilotPrefs({ ...copilotPrefs, target_audience: e.target.value })
                          }
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                          Comissão mínima (%)
                        </label>
                        <input
                          type="number"
                          min="1"
                          max="85"
                          value={copilotPrefs.min_commission_pct}
                          onChange={(e) =>
                            setCopilotPrefs({
                              ...copilotPrefs,
                              min_commission_pct: Number(e.target.value) || 10,
                            })
                          }
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-white"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                          Voz padrão do Copiloto
                        </label>
                        <select
                          value={copilotPrefs.preferred_voice_rate}
                          onChange={(e) =>
                            setCopilotPrefs({
                              ...copilotPrefs,
                              preferred_voice_rate: e.target.value,
                            })
                          }
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
                        >
                          <option value="+6%">+6% Clara (35-45+)</option>
                          <option value="+10%">+10% Dinâmica</option>
                          <option value="+0%">+0% Normal</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                          Nichos preferidos (vírgula)
                        </label>
                        <input
                          type="text"
                          value={copilotPrefs.preferred_niches.join(", ")}
                          onChange={(e) =>
                            setCopilotPrefs({
                              ...copilotPrefs,
                              preferred_niches: e.target.value
                                .split(",")
                                .map((s) => s.trim())
                                .filter(Boolean),
                            })
                          }
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={savingCopilotPrefs}
                        onClick={() => void syncCopilotPreferences(copilotPrefs)}
                        className="press-feedback inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {savingCopilotPrefs ? "Sincronizando..." : "Salvar & Sincronizar com Copiloto"}
                      </button>
                    </div>
                  </section>
                )}

                {/* Bloco 0: Relatório de Desempenho & Conversões Shopee */}
                {rulesSubTab === "simulator" && conversionReport && (
                  <section className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-6 shadow-sm space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h2 className="text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                          <TrendingUp className="w-5 h-5 text-commerce-orange" />
                          Relatório de Desempenho &amp; Comissões
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {conversionReport.status_message}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <a
                          href={`${API_BASE}/api/system/backup`}
                          download="affiliate-factory-backup.json"
                          className="press-feedback inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Backup (.json)
                        </a>
                        <span
                          className={`text-[11px] font-bold px-3 py-1 rounded-full shrink-0 ${
                            conversionReport.shopee_api_connected
                              ? "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"
                              : "bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300"
                          }`}
                        >
                          {conversionReport.shopee_api_connected
                            ? "API Shopee Conectada"
                            : "Aguardando API Shopee"}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5">
                        <div className="text-[11px] text-slate-500">Vídeos publicados</div>
                        <div className="font-mono tabular-nums text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">
                          {conversionReport.local_stats.published_videos}/{conversionReport.local_stats.total_videos}
                        </div>
                      </div>
                      <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5">
                        <div className="text-[11px] text-slate-500">Remixes virais IA</div>
                        <div className="font-mono tabular-nums text-xl font-extrabold text-commerce-orange mt-0.5">
                          {conversionReport.local_stats.remix_videos}
                        </div>
                      </div>
                      <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5">
                        <div className="text-[11px] text-slate-500">Comissão média líq.</div>
                        <div className="font-mono tabular-nums text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">
                          {formatarMoedaBRL(conversionReport.local_stats.avg_net_commission)}
                        </div>
                      </div>
                      <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 rounded-2xl p-3.5">
                        <div className="text-[11px] text-emerald-800 dark:text-emerald-300">Potencial mensal est.</div>
                        <div className="font-mono tabular-nums text-xl font-extrabold text-emerald-700 dark:text-emerald-400 mt-0.5">
                          {formatarMoedaBRL(conversionReport.local_stats.estimated_monthly_brl)}
                        </div>
                      </div>
                    </div>

                    {/* Relatórios por Dia, Mês e Ano (Publicados vs Rascunhos) */}
                    <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-extrabold text-slate-900 dark:text-white">
                            Relatórios por Período (Publicados vs. Rascunhos)
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Vídeos em &quot;Pronto para postar&quot; ficam em Rascunhos e só entram na meta quando publicados.
                          </p>
                        </div>
                        <div className="inline-flex bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-1 rounded-xl gap-1">
                          {(
                            [
                              { id: "day", label: "Por Dia" },
                              { id: "month", label: "Por Mês" },
                              { id: "year", label: "Por Ano" },
                            ] as const
                          ).map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => {
                                setReportPeriod(tab.id);
                                void apiFetch<{
                                  period: string;
                                  summary: { published: number; drafts: number; views: number; sales: number; est_commission: number };
                                  rows: Array<{ period_key: string; published: number; drafts: number; views: number; sales: number; est_commission: number }>;
                                }>(`/api/metrics/reports?period=${tab.id}`)
                                  .then((d) => setPeriodReport(d))
                                  .catch(() => null);
                              }}
                              className={`px-3 py-1 rounded-lg text-[11px] font-bold transition ${
                                reportPeriod === tab.id
                                  ? "bg-commerce-orange text-white"
                                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              }`}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {!periodReport ? (
                        <button
                          type="button"
                          onClick={() => {
                            void apiFetch<{
                              period: string;
                              summary: { published: number; drafts: number; views: number; sales: number; est_commission: number };
                              rows: Array<{ period_key: string; published: number; drafts: number; views: number; sales: number; est_commission: number }>;
                            }>(`/api/metrics/reports?period=${reportPeriod}`)
                              .then((d) => setPeriodReport(d))
                              .catch(() => null);
                          }}
                          className="text-xs font-bold text-commerce-orange hover:underline"
                        >
                          Carregar relatório detalhado →
                        </button>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                                <th className="py-2 pr-3">Período</th>
                                <th className="py-2 px-2">Publicados</th>
                                <th className="py-2 px-2">Rascunhos</th>
                                <th className="py-2 px-2">Views</th>
                                <th className="py-2 px-2">Vendas</th>
                                <th className="py-2 pl-2 text-right">Comissão Est.</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                              {periodReport.rows.map((r) => (
                                <tr key={r.period_key}>
                                  <td className="py-2 pr-3 font-mono font-bold text-slate-900 dark:text-white">
                                    {formatarDataPTBR(r.period_key)}
                                  </td>
                                  <td className="py-2 px-2 font-mono text-emerald-700 dark:text-emerald-400 font-bold">
                                    {formatarNumeroPTBR(r.published)}
                                  </td>
                                  <td className="py-2 px-2 font-mono text-amber-600 dark:text-amber-400">
                                    {formatarNumeroPTBR(r.drafts)}
                                  </td>
                                  <td className="py-2 px-2 font-mono">{formatarNumeroPTBR(r.views)}</td>
                                  <td className="py-2 px-2 font-mono font-bold">{formatarNumeroPTBR(r.sales)}</td>
                                  <td className="py-2 pl-2 font-mono text-right font-bold text-emerald-700 dark:text-emerald-400">
                                    {formatarMoedaBRL(r.est_commission)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {conversionReport.top_performers && conversionReport.top_performers.length > 0 && (
                      <div className="space-y-2 pt-2">
                        <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                          Top Vídeos do Seu Perfil (por Vendas e Views)
                        </div>
                        <div className="grid sm:grid-cols-3 gap-3">
                          {conversionReport.top_performers.map((tp) => (
                            <div
                              key={tp.id}
                              className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-1"
                            >
                              <div className="flex items-center justify-between text-[11px] font-bold">
                                <span className="text-commerce-orange truncate inline-flex items-center gap-1">
                                  <Tag className="w-3 h-3" />
                                  {tp.category}
                                </span>
                                <span className="font-mono text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
                                  <Eye className="w-3 h-3" />
                                  {tp.views_count} • {tp.sales_count} vendas
                                </span>
                              </div>
                              <div className="text-xs font-bold text-slate-900 dark:text-white line-clamp-1">
                                {tp.product_title}
                              </div>
                              <div className="text-[11px] text-slate-500 line-clamp-1">
                                {tp.hook}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {conversionReport.conversions.length > 0 && (
                      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-2xl">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 font-bold">
                            <tr>
                              <th className="py-2 px-3">Status</th>
                              <th className="py-2 px-3">Comissão Bruta</th>
                              <th className="py-2 px-3">Comissão Líquida</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {conversionReport.conversions.map((c, idx) => (
                              <tr key={idx}>
                                <td className="py-2 px-3 font-semibold">{c.conversionStatus || "—"}</td>
                                <td className="py-2 px-3 font-mono">{c.totalCommission ?? "—"}</td>
                                <td className="py-2 px-3 font-mono text-emerald-600 font-bold">{c.netCommission ?? "—"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                )}

                {/* Bloco 1: Simulador Realista de Renda Mensal */}
                {rulesSubTab === "simulator" && (
                <section className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-6 sm:p-8 shadow-sm">
                  <div className="flex items-center gap-2.5 mb-1">
                    <Calculator className="w-5 h-5 text-commerce-orange" />
                    <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      Simulador Realista de Ganhos Mensais
                    </h2>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mb-6">
                    Sem números ilusórios: este cálculo já considera que apenas cerca de 85% dos pedidos gerados são concluídos sem devolução e desconta os 11% de INSS retidos na conta Pessoa Física.
                  </p>

                  <div className="grid lg:grid-cols-12 gap-6 items-center">
                    <div className="lg:col-span-7 space-y-4">
                      <div>
                        <div className="flex justify-between text-sm font-bold mb-1">
                          <span>Vídeos publicados por dia</span>
                          <span className="font-mono tabular-nums text-commerce-orange">
                            {simParams.videos_per_day} vídeos/dia ({simParams.videos_per_day * 30}/mês)
                          </span>
                        </div>
                        <input
                          type="range"
                          min="1"
                          max="20"
                          value={simParams.videos_per_day}
                          onChange={(e) =>
                            void handleRunSimulation({
                              ...simParams,
                              videos_per_day: Number(e.target.value),
                            })
                          }
                          className="w-full accent-orange-600 cursor-pointer"
                        />
                      </div>

                      <div className="grid sm:grid-cols-3 gap-3 pt-2">
                        <div>
                          <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                            Ticket médio do produto (R$)
                          </label>
                          <input
                            type="number"
                            min="10"
                            step="5"
                            value={simParams.avg_product_price}
                            onChange={(e) =>
                              void handleRunSimulation({
                                ...simParams,
                                avg_product_price: Number(e.target.value) || 30,
                              })
                            }
                            className="w-full font-mono tabular-nums bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-sm"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                            Comissão média (%)
                          </label>
                          <input
                            type="number"
                            min="3"
                            max="40"
                            step="0.5"
                            value={simParams.avg_commission_pct}
                            onChange={(e) =>
                              void handleRunSimulation({
                                ...simParams,
                                avg_commission_pct: Number(e.target.value) || 12,
                              })
                            }
                            className="w-full font-mono tabular-nums bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-sm"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                            Tipo de cadastro
                          </label>
                          <select
                            value={simParams.account_type}
                            onChange={(e) =>
                              void handleRunSimulation({
                                ...simParams,
                                account_type: e.target.value,
                              })
                            }
                            className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-sm"
                          >
                            <option value="pf">CPF (Retém 11% INSS)</option>
                            <option value="pj">CNPJ / MEI</option>
                          </select>
                        </div>
                      </div>
                    </div>

                    {simResult && (
                      <div className="lg:col-span-5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
                        <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400">
                          <span>Pedidos entregues estimados ({simResult.completion_rate_pct}%):</span>
                          <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                            {simResult.completed_delivered_orders} pedidos
                          </span>
                        </div>
                        <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400">
                          <span>Comissão bruta acumulada:</span>
                          <span className="font-mono tabular-nums font-bold">
                            {formatarMoedaBRL(simResult.gross_commission_brl)}
                          </span>
                        </div>
                        <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400">
                          <span>Retenção INSS Pessoa Física:</span>
                          <span className="font-mono tabular-nums text-red-600 dark:text-red-400">
                            - {formatarMoedaBRL(simResult.inss_discount_brl)}
                          </span>
                        </div>
                        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-baseline justify-between">
                          <span className="text-sm font-bold text-slate-900 dark:text-white">
                            Valor líquido na conta:
                          </span>
                          <span className="font-mono tabular-nums text-2xl font-extrabold text-emerald-700 dark:text-emerald-400">
                            {simulatingIncome
                              ? "..."
                              : formatarMoedaBRL(simResult.net_payout_brl)}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 leading-relaxed">
                          {simResult.payout_schedule_note}
                        </p>
                      </div>
                    )}
                  </div>
                </section>
                )}

                {/* Bloco 2: As 12 Regras Canônicas de Negócio do Ecossistema */}
                {rulesSubTab === "rules" && (
                <section className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
                        Manual Vivo: As 12 Regras de Negócio do Ecossistema
                      </h2>
                      <p className="text-sm text-slate-600 dark:text-slate-400">
                        Todas as proteções que já rodam nos bastidores da plataforma para você ganhar com consistência.
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {pillars.map((pil) => (
                        <button
                          key={pil}
                          type="button"
                          onClick={() => setSelectedRulePillar(pil)}
                          className={`press-feedback px-3 py-1.5 rounded-xl text-xs font-bold border ${
                            selectedRulePillar === pil
                              ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white"
                              : "bg-white dark:bg-[#11141c] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800"
                          }`}
                        >
                          {pil}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {filteredRules.map((rule) => (
                      <div
                        key={rule.code}
                        className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-5 flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between text-xs font-bold">
                            <span className="font-mono text-commerce-orange">
                              {rule.code} • {rule.pillar}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md ${
                                rule.automated_in_system
                                  ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400"
                                  : "bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300"
                              }`}
                            >
                              {rule.automated_in_system
                                ? "Automático no sistema"
                                : "Ação no app"}
                            </span>
                          </div>
                          <BusinessRuleVisual
                            code={rule.code}
                            pillar={rule.pillar}
                          />
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                            {rule.title}
                          </h3>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            {rule.plain_summary}
                          </p>
                        </div>
                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-xs font-mono font-semibold text-slate-700 dark:text-slate-300">
                          Referência: {rule.metric_badge}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
                )}

                {/* Bloco 3: Cofre Local de Chaves Opcionais (Protegido por padrão) */}
                {rulesSubTab === "vault" && (
                <>
                <section className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-5 sm:p-6 shadow-sm space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                          Auto-Update Seguro da API (VM Hetzner)
                        </h2>
                        <span
                          className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                            autoUpdateStatus?.paused
                              ? "bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300"
                              : "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300"
                          }`}
                        >
                          {autoUpdateStatus?.paused ? "Pausado (Kill Switch)" : "Ativo (a cada 10 min)"}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Atualiza somente a API quando há commit novo e faz rollback automático se o /health falhar em até 2 min. Nunca reinicia o WhatsApp Worker.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const s = await apiFetch<typeof autoUpdateStatus>("/api/system/auto-update/status");
                            setAutoUpdateStatus(s);
                          } catch (err) {
                            showNotice(extrairMensagemErro(err));
                          }
                        }}
                        className="press-feedback px-3 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Atualizar status
                      </button>
                      <button
                        type="button"
                        disabled={togglingAutoUpdate}
                        onClick={async () => {
                          setTogglingAutoUpdate(true);
                          try {
                            const nextPaused = !(autoUpdateStatus?.paused ?? false);
                            const res = await apiFetch<typeof autoUpdateStatus>("/api/system/auto-update/toggle", {
                              method: "POST",
                              body: JSON.stringify({ paused: nextPaused }),
                            });
                            setAutoUpdateStatus(res);
                            showNotice(nextPaused ? "Auto-update pausado." : "Auto-update reativado.");
                          } catch (err) {
                            showNotice(extrairMensagemErro(err));
                          } finally {
                            setTogglingAutoUpdate(false);
                          }
                        }}
                        className={`press-feedback px-3.5 py-2 rounded-xl text-xs font-bold text-white transition disabled:opacity-50 ${
                          autoUpdateStatus?.paused
                            ? "bg-emerald-600 hover:bg-emerald-700"
                            : "bg-amber-600 hover:bg-amber-700"
                        }`}
                      >
                        {autoUpdateStatus?.paused ? "Reativar Auto-Update" : "Pausar Auto-Update"}
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                        Instalação única na VM (copiar e rodar uma vez como root):
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          copyToClipboard(
                            "auto_update_cmd",
                            autoUpdateStatus?.install_command ||
                              "sudo bash /opt/affiliate-factory-os/services/intelligence-api/install-auto-update.sh"
                          );
                          showNotice("Comando de instalação copiado!");
                        }}
                        className="text-[11px] font-bold text-commerce-orange hover:underline"
                      >
                        {copiedField === "auto_update_cmd" ? "Copiado ✓" : "Copiar comando"}
                      </button>
                    </div>
                    <code className="block text-[11px] font-mono text-slate-800 dark:text-slate-200 break-all">
                      {autoUpdateStatus?.install_command ||
                        "sudo bash /opt/affiliate-factory-os/services/intelligence-api/install-auto-update.sh"}
                    </code>
                  </div>

                  {autoUpdateStatus?.history && autoUpdateStatus.history.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                        Últimas execuções na VM
                      </div>
                      <div className="space-y-1.5 max-h-40 overflow-y-auto">
                        {autoUpdateStatus.history.slice(0, 5).map((ev, idx) => (
                          <div
                            key={`${ev.timestamp_utc}-${idx}`}
                            className="flex flex-wrap items-center justify-between gap-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2"
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  ev.outcome === "updated"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : ev.outcome === "rolled_back"
                                    ? "bg-rose-100 text-rose-800"
                                    : "bg-amber-100 text-amber-800"
                                }`}
                              >
                                {ev.outcome}
                              </span>
                              <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                                {ev.prev_commit} → {ev.target_commit}
                              </span>
                              <span className="text-slate-600 dark:text-slate-400">{ev.reason}</span>
                            </div>
                            <span className="text-[11px] text-slate-400 font-mono">
                              {ev.timestamp_utc.replace("T", " ").replace("Z", " UTC")}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>

                <section className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-6 sm:p-8 shadow-sm">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-2">
                    <div className="flex items-center gap-2.5">
                      <KeyRound className="w-5 h-5 text-slate-700 dark:text-slate-300" />
                      <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                        Chaves de Integração Opcionais (Cofre Local Seguro)
                      </h2>
                      <span
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 ${
                          editingKeys
                            ? "bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300"
                            : "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300"
                        }`}
                      >
                        <Lock className="w-3 h-3" />
                        {editingKeys ? "Em edição" : "Bloqueado (protegido)"}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setRevealKeys((prev) => !prev)}
                        className="press-feedback inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {revealKeys ? (
                          <>
                            <EyeOff className="w-3.5 h-3.5" />
                            Ocultar chaves
                          </>
                        ) : (
                          <>
                            <Eye className="w-3.5 h-3.5" />
                            Mostrar chaves
                          </>
                        )}
                      </button>

                      {!editingKeys && (
                        <button
                          type="button"
                          onClick={() => setEditingKeys(true)}
                          className="press-feedback inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-900 dark:bg-white text-white dark:text-slate-900"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Alterar chaves
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mb-5">
                    Suas chaves ficam ocultas e bloqueadas contra alteração acidental. Clique em <strong>Alterar chaves</strong> apenas quando precisar atualizar alguma credencial.
                  </p>

                  <form onSubmit={handleSaveSettings} className="space-y-4">
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Chave Gemini API (Google AI Studio)
                        </label>
                        <input
                          type={revealKeys ? "text" : "password"}
                          autoComplete="off"
                          disabled={!editingKeys}
                          value={settingsForm.gemini_api_key || ""}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              gemini_api_key: e.target.value,
                            })
                          }
                          placeholder="AIzaSy..."
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm disabled:opacity-70 disabled:cursor-not-allowed"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Shopee Affiliate App ID
                        </label>
                        <input
                          type={revealKeys ? "text" : "password"}
                          autoComplete="off"
                          disabled={!editingKeys}
                          value={settingsForm.shopee_app_id || ""}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              shopee_app_id: e.target.value,
                            })
                          }
                          placeholder="Seu AppId oficial"
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm disabled:opacity-70 disabled:cursor-not-allowed"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Shopee Affiliate App Secret
                        </label>
                        <input
                          type={revealKeys ? "text" : "password"}
                          autoComplete="off"
                          disabled={!editingKeys}
                          value={settingsForm.shopee_app_secret || ""}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              shopee_app_secret: e.target.value,
                            })
                          }
                          placeholder="Seu AppSecret oficial"
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm disabled:opacity-70 disabled:cursor-not-allowed"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Amazon Tracking ID (tag de associado)
                        </label>
                        <input
                          type="text"
                          autoComplete="off"
                          disabled={!editingKeys}
                          value={settingsForm.amazon_tag || ""}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              amazon_tag: e.target.value,
                            })
                          }
                          placeholder="Ex.: seunome-20"
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm disabled:opacity-70 disabled:cursor-not-allowed"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Mercado Livre Tag (matt_word)
                        </label>
                        <input
                          type="text"
                          autoComplete="off"
                          disabled={!editingKeys}
                          value={settingsForm.meli_affiliate_tag || ""}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              meli_affiliate_tag: e.target.value,
                            })
                          }
                          placeholder="Sua etiqueta de afiliado ML"
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm disabled:opacity-70 disabled:cursor-not-allowed"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Mercado Livre Access Token (MELI_ACCESS_TOKEN)
                        </label>
                        <input
                          type={revealKeys ? "text" : "password"}
                          autoComplete="off"
                          disabled={!editingKeys}
                          value={settingsForm.meli_access_token || ""}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              meli_access_token: e.target.value,
                            })
                          }
                          placeholder="APP_USR-... (ativa busca e preços ao vivo no ML)"
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm disabled:opacity-70 disabled:cursor-not-allowed"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Google Drive OAuth Client ID (armazenamento de vídeos)
                        </label>
                        <input
                          type={revealKeys ? "text" : "password"}
                          autoComplete="off"
                          disabled={!editingKeys}
                          value={settingsForm.google_drive_client_id || ""}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              google_drive_client_id: e.target.value,
                            })
                          }
                          placeholder="xxx.apps.googleusercontent.com"
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm disabled:opacity-70 disabled:cursor-not-allowed"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Google Drive OAuth Client Secret
                        </label>
                        <input
                          type={revealKeys ? "text" : "password"}
                          autoComplete="off"
                          disabled={!editingKeys}
                          value={settingsForm.google_drive_client_secret || ""}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              google_drive_client_secret: e.target.value,
                            })
                          }
                          placeholder="GOCSPX-..."
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm disabled:opacity-70 disabled:cursor-not-allowed"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Google Drive Refresh Token
                        </label>
                        <input
                          type={revealKeys ? "text" : "password"}
                          autoComplete="off"
                          disabled={!editingKeys}
                          value={settingsForm.google_drive_refresh_token || ""}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              google_drive_refresh_token: e.target.value,
                            })
                          }
                          placeholder="1//0..."
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm disabled:opacity-70 disabled:cursor-not-allowed"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Google Drive Folder ID (opcional — cria AffiliateFactory_Videos se vazio)
                        </label>
                        <input
                          type="text"
                          autoComplete="off"
                          disabled={!editingKeys}
                          value={settingsForm.google_drive_folder_id || ""}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              google_drive_folder_id: e.target.value,
                            })
                          }
                          placeholder="Deixe vazio para criar automático"
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm disabled:opacity-70 disabled:cursor-not-allowed"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Voz padrão dos vídeos (Português Brasil)
                        </label>
                        <select
                          disabled={!editingKeys}
                          value={settingsForm.default_voice}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              default_voice: e.target.value,
                            })
                          }
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm disabled:opacity-70 disabled:cursor-not-allowed"
                        >
                          <option value="pt-BR-FranciscaNeural">
                            Francisca — Feminina natural (Casa, Cozinha e Beleza)
                          </option>
                          <option value="pt-BR-AntonioNeural">
                            Antonio — Masculina dinâmica (Eletrônicos e Ferramentas)
                          </option>
                          <option value="pt-BR-ThalitaMultilingualNeural">
                            Thalita — Feminina jovem conversacional
                          </option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Meta diária de vídeos
                        </label>
                        <select
                          disabled={!editingKeys}
                          value={settingsForm.daily_goal_target || "3"}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              daily_goal_target: e.target.value,
                            })
                          }
                          className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm disabled:opacity-70 disabled:cursor-not-allowed"
                        >
                          <option value="3">3 vídeos / dia (Início consistente)</option>
                          <option value="5">5 vídeos / dia (Ritmo acelerado)</option>
                          <option value="10">10 vídeos / dia (Escala máxima)</option>
                        </select>
                      </div>
                    </div>

                    {editingKeys && (
                      <div className="pt-3 flex items-center justify-end gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingKeys(false);
                            setRevealKeys(false);
                            void refreshWorkspace();
                          }}
                          className="press-feedback px-4 py-2.5 rounded-xl text-sm font-bold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          disabled={savingSettings}
                          className="press-feedback bg-commerce-orange hover:bg-orange-700 text-white font-bold px-6 py-2.5 rounded-xl text-sm"
                        >
                          {savingSettings ? (
                            <DotMatrixLoader label="Salvando..." compact />
                          ) : (
                            "Salvar alterações"
                          )}
                        </button>
                      </div>
                    )}
                  </form>
                </section>

                {/* Bloco 4: Backup Seguro da Base (Exportar / Importar JSON sem chaves) */}
                <section className="bg-[var(--card)] border border-[var(--border)] rounded-2xl p-6 sm:p-8 shadow-sm space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                        <ShieldCheck className="w-5 h-5 text-emerald-600" />
                        Backup Seguro da Base (Exportar / Importar JSON)
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Leve seus produtos, templates, bio, cupons e rotinas do seu PC para o servidor online em 1 clique.{" "}
                        <strong>Nenhuma senha ou chave de API é incluída no arquivo.</strong>
                      </p>
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-12 gap-3 items-center">
                    <input
                      type="password"
                      value={backupTokenInput}
                      onChange={(e) => setBackupTokenInput(e.target.value)}
                      placeholder="Token de Segurança MCP (obrigatório na nuvem)"
                      className="sm:col-span-6 h-10 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 text-xs font-mono"
                    />
                    <button
                      type="button"
                      disabled={backupBusy}
                      onClick={() =>
                        void (async () => {
                          setBackupBusy(true);
                          try {
                            const headers: Record<string, string> = {};
                            if (backupTokenInput.trim()) {
                              headers.Authorization = `Bearer ${backupTokenInput.trim()}`;
                            }
                            const res = await fetch(`${API_BASE}/api/backup/export`, { headers });
                            if (!res.ok) {
                              const errData = (await res.json()) as { detail?: string };
                              throw new Error(errData.detail || "Falha ao exportar backup.");
                            }
                            const data = await res.json();
                            const blob = new Blob([JSON.stringify(data, null, 2)], {
                              type: "application/json",
                            });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement("a");
                            a.href = url;
                            a.download = `affiliate-factory-backup-${new Date().toISOString().slice(0, 10)}.json`;
                            a.click();
                            URL.revokeObjectURL(url);
                            showNotice("Backup exportado com segurança (sem senhas/chaves)!");
                          } catch (err: unknown) {
                            showNotice(extrairMensagemErro(err));
                          } finally {
                            setBackupBusy(false);
                          }
                        })()
                      }
                      className="sm:col-span-3 press-feedback h-10 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5 text-commerce-orange" />
                      Exportar Backup
                    </button>
                    <label className="sm:col-span-3 press-feedback cursor-pointer h-10 rounded-xl bg-commerce-orange hover:bg-orange-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5">
                      <Upload className="w-3.5 h-3.5" />
                      Importar Backup
                      <input
                        type="file"
                        accept="application/json,.json"
                        className="sr-only"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (!f) return;
                          void (async () => {
                            setBackupBusy(true);
                            try {
                              const text = await f.text();
                              const headers: Record<string, string> = {
                                "Content-Type": "application/json",
                              };
                              if (backupTokenInput.trim()) {
                                headers.Authorization = `Bearer ${backupTokenInput.trim()}`;
                              }
                              const res = await fetch(`${API_BASE}/api/backup/import`, {
                                method: "POST",
                                headers,
                                body: text,
                              });
                              if (!res.ok) {
                                const errData = (await res.json()) as { detail?: string };
                                throw new Error(errData.detail || "Falha ao importar backup.");
                              }
                              const resJson = (await res.json()) as {
                                imported?: { products?: number };
                              };
                              await refreshWorkspace();
                              showNotice(
                                `Backup restaurado! (${resJson.imported?.products || 0} novos produtos importados)`
                              );
                            } catch (err: unknown) {
                              showNotice(extrairMensagemErro(err));
                            } finally {
                              setBackupBusy(false);
                            }
                          })();
                        }}
                      />
                    </label>
                  </div>
                </section>
                </>
                )}
              </div>
            )}
          </>
        )}
      </main>
      </div>

      {/* =========================================================
          GAVETA LATERAL 1: CONSELHEIRO ESTRATÉGICO IA
         ========================================================= */}
      {showAdvisorDrawer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/45 backdrop-blur-[2px]">
          <div className="w-full max-w-2xl bg-white dark:bg-[#11141c] h-full overflow-y-auto p-6 shadow-2xl border-l border-slate-200 dark:border-slate-800 space-y-5 animate-ease-out-enter">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-commerce-orange" />
                  Conselheiro Estratégico de Produtos
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Valide qualquer nicho ou produto com sazonalidade, margem e regras de CPF.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAdvisorDrawer(false)}
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Simular mês de referência:
              </span>
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-slate-500" />
                <select
                  value={monthSim}
                  onChange={(e) => setMonthSim(e.target.value)}
                  className="bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200"
                >
                  <option value="">Mês atual (automático)</option>
                  {[
                    "Janeiro — Verão e Volta às Aulas",
                    "Fevereiro — Carnaval e Rotina",
                    "Março — Mês do Consumidor 3.3",
                    "Abril — Outono e Pré-Mães",
                    "Maio — Dia das Mães 5.5",
                    "Junho — Namorados e Inverno",
                    "Julho — Aniversário Shopee 7.7",
                    "Agosto — Dia dos Pais 8.8",
                    "Setembro — Super 9.9 Primavera",
                    "Outubro — Dia das Crianças 10.10",
                    "Novembro — 11.11 e Black Friday",
                    "Dezembro — Natal e Férias",
                  ].map((label, idx) => (
                    <option key={idx + 1} value={String(idx + 1)}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={ideaInput}
                onChange={(e) => setIdeaInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void consultAdvisor()}
                placeholder="Ex.: Vale a pena anunciar biquíni agora? Ou: organizadores..."
                className="flex-1 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 focus:border-commerce-orange rounded-xl px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none"
              />
              <button
                type="button"
                onClick={() => void consultAdvisor()}
                disabled={consultingAdvisor}
                className="press-feedback bg-commerce-orange hover:bg-orange-700 disabled:opacity-60 text-white font-bold px-5 py-2.5 rounded-xl text-sm shrink-0"
              >
                {consultingAdvisor ? (
                  <DotMatrixLoader label="Analisando..." compact />
                ) : (
                  "Analisar ideia"
                )}
              </button>
            </div>

            {advice && (
              <div className="space-y-4 pt-2">
                <div className="bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-4">
                  <p className="text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                    {advice.executive_summary}
                  </p>
                  <div className="shrink-0 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-center">
                    <div className="text-[10px] text-slate-500">Nota</div>
                    <div className="font-mono tabular-nums text-lg font-extrabold text-slate-900 dark:text-white">
                      {advice.verdict_score}/100
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  {advice.recommended_niches.map((item, idx) => (
                    <div
                      key={idx}
                      className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                          {item.vitrine_allocation}
                        </div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                          {item.niche}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                          {item.why_now}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setProductForm((prev) => ({
                            ...prev,
                            title: item.niche.replace(/^.*?:\s*/, ""),
                          }));
                          setShowAdvisorDrawer(false);
                          setStation("evaluate");
                          setShowNewProductForm(true);
                        }}
                        className="press-feedback shrink-0 text-xs font-bold bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-3 py-2 rounded-xl"
                      >
                        Avaliar
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =========================================================
          GAVETA LATERAL 2: CADASTRAR / TESTAR NOVO PRODUTO
         ========================================================= */}
      {showNewProductForm && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/45 backdrop-blur-[2px]">
          <div className="w-full max-w-2xl bg-white dark:bg-[#11141c] h-full overflow-y-auto p-6 shadow-2xl border-l border-slate-200 dark:border-slate-800 space-y-5 animate-ease-out-enter">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                  {editingProductId !== null ? "Editar Produto" : "Testar / Cadastrar Produto"}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Líquido estimado por venda (pós 11% INSS):{" "}
                  <strong className="text-emerald-600 dark:text-emerald-400 font-mono">
                    {formatarMoedaBRL(previewNetCommission)}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowNewProductForm(false);
                  setEditingProductId(null);
                }}
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="url"
                  value={inspectUrlInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setInspectUrlInput(val);
                    setProductForm((prev) => ({
                      ...prev,
                      affiliate_url: val,
                    }));
                  }}
                  placeholder="Cole seu Link de Afiliado (Shopee ou Mercado Livre)"
                  className="flex-1 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-commerce-orange"
                />
                <button
                  type="button"
                  onClick={() => void handleInspectLink()}
                  disabled={inspectingUrl}
                  className="press-feedback bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold px-4 py-2.5 rounded-xl text-xs flex items-center justify-center gap-1.5 shrink-0"
                >
                  <Search className="w-3.5 h-3.5" />
                  {inspectingUrl ? "Lendo..." : "Ler pelo link"}
                </button>
              </div>
              {productForm.image_url && (
                <div className="flex items-center gap-3">
                  <img
                    src={mediaUrl(productForm.image_url)}
                    alt="Prévia"
                    className="w-11 h-11 rounded-xl object-cover border border-slate-200 dark:border-slate-700 bg-white"
                  />
                  <span className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold">
                    ✓ Foto carregada
                  </span>
                </div>
              )}
            </div>

            <form onSubmit={handleSaveProduct} className="grid sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Nome exato do produto no anúncio
                </label>
                <input
                  type="text"
                  required
                  value={productForm.title}
                  onChange={(e) =>
                    setProductForm({ ...productForm, title: e.target.value })
                  }
                  placeholder="Ex.: Mini Seladora Portátil USB Cozinha"
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Conta / Vitrine
                </label>
                <select
                  value={productForm.niche_profile_id}
                  onChange={(e) =>
                    setProductForm({
                      ...productForm,
                      niche_profile_id: Number(e.target.value),
                    })
                  }
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Plataforma
                </label>
                <select
                  value={productForm.platform}
                  onChange={(e) =>
                    setProductForm({ ...productForm, platform: e.target.value })
                  }
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                >
                  <option value="shopee">Shopee Afiliados</option>
                  <option value="mercadolivre">Mercado Livre Afiliados</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Preço (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  value={productForm.price}
                  onChange={(e) =>
                    setProductForm({ ...productForm, price: Number(e.target.value) })
                  }
                  className="w-full font-mono tabular-nums bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Comissão (%)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="1"
                  max="85"
                  value={productForm.commission_rate}
                  onChange={(e) =>
                    setProductForm({
                      ...productForm,
                      commission_rate: Number(e.target.value),
                    })
                  }
                  className="w-full font-mono tabular-nums bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Foto do produto
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={productForm.image_url}
                    onChange={(e) =>
                      setProductForm({ ...productForm, image_url: e.target.value })
                    }
                    placeholder="https://... ou envie do PC"
                    className="flex-1 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                  />
                  <label className="press-feedback inline-flex items-center gap-1.5 cursor-pointer bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white font-semibold px-3.5 py-2.5 rounded-xl text-xs shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    {uploadingPhoto ? "Enviando..." : "Subir foto"}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      onChange={(e) => {
                        void handlePhotoUpload(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>
              </div>

              <div className="sm:col-span-2 pt-2 flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!productForm.has_ranking_video}
                    onChange={(e) =>
                      setProductForm({
                        ...productForm,
                        has_ranking_video: !e.target.checked,
                      })
                    }
                    className="w-4 h-4 rounded accent-orange-600"
                  />
                  <span>Anúncio sem vídeo no topo</span>
                </label>

                <button
                  type="submit"
                  className="press-feedback bg-commerce-orange hover:bg-orange-700 text-white font-bold px-5 py-2.5 rounded-xl text-sm flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  Salvar produto
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================
          GAVETA LATERAL 3: RECRIAR A PARTIR DE VÍDEO VIRAL
         ========================================================= */}
      {remixModalProduct && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/45 backdrop-blur-[2px]">
          <div className="w-full max-w-lg bg-white dark:bg-[#11141c] h-full overflow-y-auto p-6 shadow-2xl border-l border-slate-200 dark:border-slate-800 space-y-5 animate-ease-out-enter">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="min-w-0">
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 text-commerce-orange" />
                  Recriar a partir de Vídeo Viral
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {remixModalProduct.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRemixModalProduct(null)}
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
              <p>
                <strong>Como funciona:</strong> o sistema extrai o ritmo e gancho do vídeo viral, gera um <strong>roteiro inédito em PT-BR</strong>, cria uma <strong>cena nova mantendo seu produto 100% fiel</strong> e prepara o MP4 pronto para Shopee/ML/Reels.
              </p>
            </div>

            {remixingProductId === remixModalProduct.id && remixProgress && (
              <div className="bg-orange-50/70 dark:bg-orange-950/20 border border-orange-200 dark:border-orange-900/50 rounded-2xl p-4 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-800 dark:text-slate-200">
                  <DotMatrixLoader label={remixProgress.label} compact />
                  <span className="font-mono">{remixProgress.percent}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-commerce-orange transition-all duration-500"
                    style={{ width: `${remixProgress.percent}%` }}
                  />
                </div>
              </div>
            )}

            <div className="space-y-4">
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Opção 1: Colar link do vídeo (Instagram Reels, TikTok, Shorts ou .mp4)
                </label>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={viralUrlByProduct[remixModalProduct.id] || ""}
                    disabled={remixingProductId === remixModalProduct.id}
                    onChange={(e) => {
                      const val = e.target.value;
                      setViralUrlByProduct((prev) => ({
                        ...prev,
                        [remixModalProduct.id]: val,
                      }));
                    }}
                    placeholder="https://www.instagram.com/reel/..."
                    className="flex-1 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-white outline-none focus:border-commerce-orange"
                  />
                  <button
                    type="button"
                    disabled={
                      remixingProductId === remixModalProduct.id ||
                      !(viralUrlByProduct[remixModalProduct.id] || "").trim()
                    }
                    onClick={() =>
                      void handleRemixViralVideo(remixModalProduct.id, {
                        videoUrl: viralUrlByProduct[remixModalProduct.id],
                      })
                    }
                    className="press-feedback bg-slate-900 dark:bg-white text-white dark:text-slate-900 disabled:opacity-40 font-bold px-4 py-2.5 rounded-xl text-xs shrink-0"
                  >
                    Extrair e recriar
                  </button>
                </div>
              </div>

              <div className="relative flex py-1 items-center">
                <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                <span className="flex-shrink mx-3 text-[11px] font-bold text-slate-400 uppercase">
                  ou
                </span>
                <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Opção 2: Subir arquivo .mp4 salvo no computador (Shopee, etc.)
                </label>
                <label
                  className={`press-feedback w-full flex items-center justify-center gap-2 py-4 px-4 rounded-2xl border-2 border-dashed transition ${
                    remixingProductId === remixModalProduct.id
                      ? "opacity-45 pointer-events-none border-slate-200 dark:border-slate-800"
                      : "cursor-pointer border-slate-300 dark:border-slate-700 hover:border-commerce-orange bg-slate-50 dark:bg-slate-900/60"
                  }`}
                >
                  <input
                    type="file"
                    accept="video/*"
                    className="hidden"
                    disabled={remixingProductId === remixModalProduct.id}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) {
                        void handleRemixViralVideo(remixModalProduct.id, { file });
                      }
                    }}
                  />
                  <Upload className="w-4 h-4 text-commerce-orange" />
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    Selecionar arquivo .mp4 para recriar
                  </span>
                </label>
              </div>
            </div>
          </div>
        </div>
      )}

      <CopilotDrawer
        open={copilotOpen}
        onOpenChange={setCopilotOpen}
        queuedPrompt={queuedCopilotPrompt}
        onConsumeQueuedPrompt={() => setQueuedCopilotPrompt(null)}
        preferences={copilotPrefs}
        onPreferencesChange={(prefs) => {
          setCopilotPrefs(prefs);
          const vr = prefs.preferred_voice_rate;
          if (vr === "+6%" || vr === "+10%" || vr === "+0%") {
            setSelectedVoiceRate(vr);
          }
        }}
        onSystemUpdated={refreshWorkspace}
        onNavigateStudio={() => setStation("publish")}
      />

      {previewProduct && (
        <ScriptPreviewModal
          product={previewProduct}
          hook={previewHook}
          narrationScript={previewNarration}
          angle={selectedAngle}
          voiceRate={selectedVoiceRate}
          lessonsCount={previewLessonsCount}
          loadingPreview={loadingScriptPreview}
          generatingVideo={generatingProductId === previewProduct.id}
          onHookChange={setPreviewHook}
          onNarrationChange={setPreviewNarration}
          onAngleChange={(nextAngle) => {
            setSelectedAngle(nextAngle);
            void openScriptPreviewForProduct(previewProduct, "", nextAngle);
          }}
          onVoiceRateChange={setSelectedVoiceRate}
          onRegenerateWithFeedback={(fb) =>
            void openScriptPreviewForProduct(previewProduct, fb)
          }
          onApproveGenerate={(renderVideo) =>
            void handleCreateVideoFromProduct(previewProduct, {
              renderVideo,
              hookOverride: previewHook,
              narrationOverride: previewNarration,
            })
          }
          onClose={() => setPreviewProduct(null)}
        />
      )}

      {workspaceProduct && (
        <ProductWorkspaceModal
          product={workspaceProduct}
          creatives={creatives}
          generating={generatingProductId === workspaceProduct.id}
          pushingAdb={pushingAdb}
          onClose={() => setWorkspaceProduct(null)}
          onGenerateSafeVideo={() =>
            void openScriptPreviewForProduct(workspaceProduct)
          }
          onPushAdb={(creativeId) => void handlePushToPhoneAdb(creativeId)}
          onOpenStudio={(creative) => {
            setSelectedCreative(creative);
            setStudioModalOpen(true);
            setStation("publish");
          }}
          onAskCopilot={(prompt) => openCopilotWithPrompt(prompt)}
          onRegisterExternal={async (productId, views, sales) => {
            await apiFetch("/api/creatives/register-external", {
              method: "POST",
              body: JSON.stringify({
                product_id: productId,
                views_count: views,
                sales_count: sales,
              }),
            });
            await refreshWorkspace();
            showNotice("Produto registrado como Publicado Externamente no Monitoramento!");
          }}
          formatSeoCaption={formatShopeeSeoCaption}
        />
      )}

      {storyModalProduct && (
        <StoryDispatchModal
          product={storyModalProduct}
          onClose={() => setStoryModalProduct(null)}
          onNotify={showNotice}
        />
      )}

      {/* Card Flutuante: Detalhes Rápidos do Radar de Hypes */}
      {activeHypeIndex !== null && radar?.cross_marketplace_hypes?.[activeHypeIndex] && (() => {
        const hype = radar.cross_marketplace_hypes[activeHypeIndex];
        return (
          <div
            className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setActiveHypeIndex(null)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setActiveHypeIndex(null);
            }}
            tabIndex={-1}
          >
            <div
              className="bg-white dark:bg-[#11141c] border border-slate-200 dark:border-slate-700 rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="font-bold px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300">
                      {hype.hype_source}
                    </span>
                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                      ~{hype.typical_commission_pct}% ({formatarMoedaBRL(hype.avg_price_brl)})
                    </span>
                  </div>
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                    {hype.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveHypeIndex(null)}
                  className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="bg-orange-50/70 dark:bg-orange-950/20 border border-orange-200 dark:border-orange-900/50 rounded-2xl p-3.5 space-y-1.5">
                <div className="text-xs font-bold text-commerce-orange">
                  {hype.hype_velocity}
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {hype.why_it_works}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <a
                  href={hype.shopee_search_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-commerce-orange hover:bg-orange-700 text-white text-xs font-bold"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Buscar na Shopee
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setActiveHypeIndex(null);
                    openCopilotWithPrompt(`Quero montar o produto hype: ${hype.title}`);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold"
                >
                  <Sparkles className="w-3.5 h-3.5 text-commerce-orange" />
                  Montar com Copiloto
                </button>
                {hype.video_url && (
                  <a
                    href={hype.video_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-xs font-bold"
                  >
                    <Video className="w-3.5 h-3.5" />
                    Vídeo Modelo
                  </a>
                )}
                {hype.tiktok_search_url && (
                  <a
                    href={hype.tiktok_search_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    TikTok
                  </a>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Barra Flutuante de Ações em Lote (Produtos) */}
      {station === "evaluate" && selectedBatchIds.length > 0 && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 bg-slate-900 dark:bg-white text-white dark:text-slate-900 border border-slate-700 dark:border-slate-200 rounded-2xl px-4 py-2.5 shadow-2xl flex items-center gap-3 max-w-[94vw]">
          <span className="text-xs font-extrabold whitespace-nowrap">
            {selectedBatchIds.length} {selectedBatchIds.length === 1 ? "produto selecionado" : "produtos selecionados"}
          </span>
          <button
            type="button"
            disabled={batchRunning}
            onClick={() => void handleRunBatchQueue()}
            className="press-feedback inline-flex items-center gap-1.5 bg-commerce-orange hover:bg-orange-700 text-white font-bold px-3.5 py-1.5 rounded-xl text-xs disabled:opacity-50 whitespace-nowrap"
          >
            <Rocket className="w-3.5 h-3.5" />
            {batchRunning ? "Gerando..." : "Gerar Lote Agora"}
          </button>
          <button
            type="button"
            disabled={batchRunning}
            onClick={() => setSelectedBatchIds([])}
            className="text-xs font-semibold text-slate-300 dark:text-slate-600 hover:text-white dark:hover:text-slate-900 px-2 py-1"
          >
            Limpar
          </button>
        </div>
      )}

      {/* Card Flutuante de Progresso em Segundo Plano */}
      {(batchRunning || creatingVariation || attachingVideo || Boolean(autopilotBusyLabel)) && (
        <div className="fixed bottom-5 left-5 z-40 bg-white dark:bg-[#11141c] border border-orange-300 dark:border-orange-900/60 rounded-2xl px-4 py-3 shadow-2xl flex items-center gap-3 max-w-xs">
          <DotMatrixLoader
            label={
              batchStatusLabel ||
              autopilotBusyLabel ||
              (attachingVideo ? "Costurando clipes..." : "Gerando variação A/B...")
            }
            compact
          />
          {station !== "publish" && (
            <button
              type="button"
              onClick={() => setStation("publish")}
              className="shrink-0 text-[11px] font-bold text-commerce-orange hover:underline"
            >
              Estúdio
            </button>
          )}
        </div>
      )}
    </div>
  );
}
