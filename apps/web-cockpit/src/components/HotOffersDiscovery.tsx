"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Car,
  Copy,
  ExternalLink,
  Hammer,
  Headphones,
  Home,
  PawPrint,
  RefreshCw,
  Search,
  Shirt,
  ShoppingBag,
  Sparkles,
  SprayCan,
  Wand2,
  X,
} from "lucide-react";
import { apiFetch, getSwrCache, setSwrCache } from "../lib/api";
import {
  extrairMensagemErro,
  formatarMoedaBRL,
  sanitizarTextoLivre,
  urlSegura,
} from "../lib/sanitization";
import type { ProductItem } from "../types/domain";
import { DotMatrixLoader } from "./DotMatrixLoader";
import { PaginationBar, SectionCard } from "./ui/UiPrimitives";

interface ShopeeDiscoverOffer {
  title: string;
  platform: string;
  price: number;
  commission_rate: number;
  estimated_commission: number;
  sales_count: number;
  image_url: string;
  original_url: string;
  affiliate_url: string;
  blue_ocean_score: number;
  compliance_status: string;
  source: string;
}

interface ShopeeDiscoverResponse {
  live_api: boolean;
  message?: string;
  offers: ShopeeDiscoverOffer[];
}

interface HotOffersDiscoveryProps {
  nicheProfileId: number;
  savedProducts: ProductItem[];
  onNotify: (msg: string) => void;
  onOpenStory: (product: ProductItem) => void;
  onSavedProduct: () => void;
}

type StoreFilter = "todas" | "shopee" | "mercadolivre";
type SortMode = "relevancia" | "menor_preco" | "maior_comissao";

interface CategoryTile {
  id: string;
  label: string;
  keyword: string;
  circleClass: string;
  icon: React.ComponentType<{ className?: string }>;
}

const DEFAULT_KEYWORD = "organizador";

const QUICK_SUGGESTIONS: string[] = [
  "Organizador",
  "Air Fryer",
  "Lavadora",
  "Perfume",
  "Fone Bluetooth",
  "Garrafa Térmica",
];

const VISUAL_CATEGORIES: CategoryTile[] = [
  {
    id: "casa",
    label: "Casa & Cozinha",
    keyword: "organizador",
    circleClass: "bg-cyan-500/15 text-cyan-400 border-cyan-500/30",
    icon: Home,
  },
  {
    id: "limpeza",
    label: "Limpeza",
    keyword: "mop",
    circleClass: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    icon: SprayCan,
  },
  {
    id: "beleza",
    label: "Beleza",
    keyword: "perfume",
    circleClass: "bg-pink-500/15 text-pink-400 border-pink-500/30",
    icon: Sparkles,
  },
  {
    id: "ferramentas",
    label: "Ferramentas",
    keyword: "parafusadeira",
    circleClass: "bg-amber-500/15 text-amber-400 border-amber-500/30",
    icon: Hammer,
  },
  {
    id: "eletronicos",
    label: "Eletrônicos",
    keyword: "fone",
    circleClass: "bg-indigo-500/15 text-indigo-400 border-indigo-500/30",
    icon: Headphones,
  },
  {
    id: "automotivo",
    label: "Automotivo",
    keyword: "automotivo",
    circleClass: "bg-sky-500/15 text-sky-400 border-sky-500/30",
    icon: Car,
  },
  {
    id: "pet",
    label: "Pet",
    keyword: "pet",
    circleClass: "bg-orange-500/15 text-orange-400 border-orange-500/30",
    icon: PawPrint,
  },
  {
    id: "moda",
    label: "Moda",
    keyword: "bolsa",
    circleClass: "bg-violet-500/15 text-violet-400 border-violet-500/30",
    icon: Shirt,
  },
];

function storeLabel(platform: string): string {
  const norm = platform.toLowerCase();
  if (norm.includes("mercado") || norm === "meli") return "Mercado Livre";
  return "Shopee";
}

function storeBadgeClass(platform: string): string {
  const norm = platform.toLowerCase();
  if (norm.includes("mercado") || norm === "meli") {
    return "bg-amber-400 text-slate-950 border-amber-500/40";
  }
  return "bg-commerce-orange text-white border-orange-600/40";
}

export function HotOffersDiscovery({
  nicheProfileId,
  savedProducts,
  onNotify,
  onOpenStory,
  onSavedProduct,
}: HotOffersDiscoveryProps) {
  const [searchInput, setSearchInput] = useState("");
  const [activeKeyword, setActiveKeyword] = useState(DEFAULT_KEYWORD);
  const [activeCategoryLabel, setActiveCategoryLabel] = useState<string | null>(null);
  const [storeFilter, setStoreFilter] = useState<StoreFilter>("todas");
  const [sortMode, setSortMode] = useState<SortMode>("relevancia");

  const [offers, setOffers] = useState<ShopeeDiscoverOffer[]>([]);
  const [liveApi, setLiveApi] = useState<boolean>(true);
  const [apiMessage, setApiMessage] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [savingTitle, setSavingTitle] = useState<string | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [page, setPage] = useState<number>(1);
  const pageSize = 8;

  const loadOffers = useCallback(
    async (keyword: string, categoryLabel: string | null = null) => {
      const cleanKw = sanitizarTextoLivre(keyword, 80) || DEFAULT_KEYWORD;
      const endpoint = `/api/products/shopee-discover?keyword=${encodeURIComponent(cleanKw)}`;
      setActiveKeyword(cleanKw);
      setActiveCategoryLabel(categoryLabel);
      setPage(1);

      const cached = getSwrCache<ShopeeDiscoverResponse>(endpoint);
      if (cached) {
        setOffers(Array.isArray(cached.offers) ? cached.offers : []);
        setLiveApi(Boolean(cached.live_api));
        setApiMessage(cached.message || "");
        setLoading(false);
      } else {
        setLoading(true);
      }

      try {
        const res = await apiFetch<ShopeeDiscoverResponse>(endpoint);
        setSwrCache(endpoint, res);
        setOffers(Array.isArray(res.offers) ? res.offers : []);
        setLiveApi(Boolean(res.live_api));
        setApiMessage(res.message || "");
      } catch (err) {
        if (!cached) {
          onNotify(extrairMensagemErro(err));
          setOffers([]);
        }
      } finally {
        setLoading(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    void loadOffers(DEFAULT_KEYWORD, null);
  }, [loadOffers]);

  const combinedOffers = useMemo<ShopeeDiscoverOffer[]>(() => {
    const savedAsOffers: ShopeeDiscoverOffer[] = savedProducts
      .filter((p) => p.compliance_status !== "blocked")
      .map((p) => ({
        title: p.title,
        platform: p.platform,
        price: p.price,
        commission_rate: p.commission_rate,
        estimated_commission: p.estimated_commission,
        sales_count: p.sales_count,
        image_url: p.image_url,
        original_url: p.original_url,
        affiliate_url: p.affiliate_url || p.original_url,
        blue_ocean_score: p.blue_ocean_score,
        compliance_status: p.compliance_status,
        source: "crm_salvo",
      }));

    if (storeFilter === "mercadolivre") {
      return savedAsOffers.filter((o) => o.platform.toLowerCase().includes("mercado"));
    }
    if (storeFilter === "shopee") {
      return offers.filter((o) => !o.platform.toLowerCase().includes("mercado"));
    }

    const meliExtras = savedAsOffers.filter((o) =>
      o.platform.toLowerCase().includes("mercado")
    );
    return [...offers, ...meliExtras];
  }, [offers, savedProducts, storeFilter]);

  const displayedOffers = useMemo(() => {
    const list = [...combinedOffers];
    if (sortMode === "menor_preco") {
      list.sort((a, b) => a.price - b.price);
    } else if (sortMode === "maior_comissao") {
      list.sort((a, b) => b.commission_rate - a.commission_rate);
    } else {
      list.sort((a, b) => b.blue_ocean_score - a.blue_ocean_score);
    }
    return list;
  }, [combinedOffers, sortMode]);

  const paginatedOffers = useMemo(() => {
    const start = (page - 1) * pageSize;
    return displayedOffers.slice(start, start + pageSize);
  }, [displayedOffers, page]);

  async function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = sanitizarTextoLivre(searchInput, 80);
    await loadOffers(q || DEFAULT_KEYWORD, null);
  }

  function handleResetFilters() {
    setSearchInput("");
    setStoreFilter("todas");
    setSortMode("relevancia");
    void loadOffers(DEFAULT_KEYWORD, null);
  }

  async function handleSaveAndStory(offer: ShopeeDiscoverOffer) {
    setSavingTitle(offer.title);
    try {
      const existing = savedProducts.find(
        (p) =>
          p.title.toLowerCase() === offer.title.toLowerCase() ||
          (offer.original_url && p.original_url === offer.original_url)
      );
      if (existing) {
        onOpenStory(existing);
        return;
      }

      const created = await apiFetch<ProductItem>("/api/products", {
        method: "POST",
        body: JSON.stringify({
          niche_profile_id: nicheProfileId || 1,
          title: offer.title,
          platform: offer.platform || "shopee",
          category: activeCategoryLabel || "Ofertas em Alta",
          original_url: offer.original_url,
          affiliate_url: offer.affiliate_url || offer.original_url,
          price: offer.price,
          commission_rate: offer.commission_rate,
          image_url: offer.image_url,
        }),
      });
      onNotify(`"${created.title}" salvo no CRM! Abrindo gerador de Story.`);
      onSavedProduct();
      onOpenStory(created);
    } catch (err) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setSavingTitle(null);
    }
  }

  function handleCopyOffer(offer: ShopeeDiscoverOffer) {
    const link = offer.affiliate_url || offer.original_url;
    const msg = `${offer.title}\nPor ${formatarMoedaBRL(offer.price)}\n${link}`;
    void navigator.clipboard.writeText(msg);
    onNotify("Oferta e link copiados para a área de transferência!");
  }

  return (
    <div className="space-y-6">
      {/* 1. HERO DE DESCOBERTA */}
      <SectionCard className="text-center py-7 px-4 sm:px-8 space-y-4">
        <div className="space-y-1.5 max-w-2xl mx-auto">
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Está sem ideias para divulgar?
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Encontre produtos campeões da{" "}
            <span className="font-semibold text-commerce-orange">Shopee</span> e do{" "}
            <span className="font-semibold text-amber-500">Mercado Livre</span>{" "}
            prontos para gerar Story, copiar oferta ou salvar no CRM.
          </p>
        </div>

        <form
          onSubmit={(e) => void handleSearchSubmit(e)}
          className="max-w-xl mx-auto flex items-center gap-2"
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Ex: air fryer, organizador, fone bluetooth..."
              className="w-full rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-10 pr-4 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-commerce-orange focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="press-feedback rounded-full bg-commerce-orange px-5 py-2.5 text-xs font-bold text-white hover:bg-orange-600 transition-colors disabled:opacity-50 shadow-sm"
          >
            Buscar
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
            Sugestões:
          </span>
          {QUICK_SUGGESTIONS.map((chip) => {
            const isSelected = activeKeyword.toLowerCase() === chip.toLowerCase();
            return (
              <button
                key={chip}
                type="button"
                onClick={() => {
                  setSearchInput(chip);
                  void loadOffers(chip, null);
                }}
                className={`rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${
                  isSelected
                    ? "border-commerce-orange bg-commerce-orange/15 text-commerce-orange"
                    : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-commerce-orange/50 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {chip}
              </button>
            );
          })}
        </div>
      </SectionCard>

      {/* 2. CATEGORIAS VISUAIS EM ALTA */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Categorias em alta
          </h3>
          <button
            type="button"
            onClick={() => void loadOffers(activeKeyword, activeCategoryLabel)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-commerce-orange hover:underline"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Atualizar vitrine
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
          {VISUAL_CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const selected = activeCategoryLabel === cat.label;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setSearchInput(cat.keyword);
                  void loadOffers(cat.keyword, cat.label);
                }}
                className={`group flex flex-col items-center gap-2 rounded-2xl border p-3 transition-all ${
                  selected
                    ? "border-commerce-orange bg-commerce-orange/10 shadow-sm"
                    : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 hover:border-commerce-orange/50 hover:-translate-y-0.5"
                }`}
              >
                <div
                  className={`w-12 h-12 rounded-full border flex items-center justify-center transition-transform group-hover:scale-105 ${cat.circleClass}`}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 text-center leading-tight">
                  {cat.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. LOJAS COM OFERTAS & BARRA DE FILTROS */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 mr-1">
            Lojas:
          </span>
          {(
            [
              { id: "todas", label: "Todas as lojas" },
              { id: "shopee", label: "Shopee" },
              { id: "mercadolivre", label: "Mercado Livre" },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setStoreFilter(pill.id)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors border ${
                storeFilter === pill.id
                  ? "bg-commerce-orange text-white border-commerce-orange shadow-sm"
                  : "bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-commerce-orange/40 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {pill.label}
            </button>
          ))}

          {(activeCategoryLabel || (activeKeyword && activeKeyword !== DEFAULT_KEYWORD)) && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-commerce-orange/15 border border-commerce-orange/30 px-2.5 py-1 text-[11px] font-semibold text-commerce-orange">
              {activeCategoryLabel || activeKeyword}
              <button
                type="button"
                onClick={handleResetFilters}
                aria-label="Limpar filtro"
                className="hover:opacity-75"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <label
            htmlFor="hot-offers-sort"
            className="text-xs text-slate-500 dark:text-slate-400"
          >
            Ordenar:
          </label>
          <select
            id="hot-offers-sort"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-900 dark:text-white focus:border-commerce-orange focus:outline-none"
          >
            <option value="relevancia">Maior pontuação</option>
            <option value="maior_comissao">Maior comissão (%)</option>
            <option value="menor_preco">Menor preço</option>
          </select>
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 ml-1">
            {displayedOffers.length} ofertas
          </span>
        </div>
      </div>

      {!liveApi && apiMessage && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-400">
          {apiMessage}
        </div>
      )}

      {/* 4. GRADE VISUAL DE PRODUTOS */}
      {loading ? (
        <div className="flex flex-col items-center justify-center py-14 gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60">
          <DotMatrixLoader />
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Garimpando ofertas em alta para &ldquo;{activeKeyword}&rdquo;...
          </p>
        </div>
      ) : displayedOffers.length === 0 ? (
        <SectionCard className="text-center py-12 space-y-3">
          <ShoppingBag className="w-8 h-8 text-slate-400 mx-auto opacity-60" />
          <p className="text-sm font-medium text-slate-900 dark:text-white">
            Nenhuma oferta encontrada para &ldquo;{activeKeyword}&rdquo;.
          </p>
          <button
            type="button"
            onClick={handleResetFilters}
            className="press-feedback rounded-xl bg-commerce-orange px-4 py-2 text-xs font-bold text-white hover:bg-orange-600 transition-colors"
          >
            Ver ofertas em alta
          </button>
        </SectionCard>
      ) : (
        <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {paginatedOffers.map((offer, idx) => {
            const safeOpenUrl = urlSegura(offer.affiliate_url || offer.original_url);
            const safeImgUrl = urlSegura(offer.image_url);
            const isBroken = Boolean(brokenImages[offer.title + idx]);
            const isSaving = savingTitle === offer.title;

            return (
              <div
                key={`${offer.title}-${idx}`}
                className="group flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 overflow-hidden transition-all hover:border-commerce-orange/50 hover:shadow-md"
              >
                {/* Imagem limpa com badge de loja */}
                <div className="relative aspect-[4/3] w-full bg-white overflow-hidden flex items-center justify-center p-2">
                  {safeImgUrl && !isBroken ? (
                    <img
                      src={safeImgUrl}
                      alt={offer.title}
                      loading="lazy"
                      onError={() =>
                        setBrokenImages((prev) => ({
                          ...prev,
                          [offer.title + idx]: true,
                        }))
                      }
                      className="h-full w-full object-contain transition-transform duration-300 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center text-slate-400 gap-1">
                      <ShoppingBag className="w-8 h-8 opacity-40" />
                      <span className="text-[10px]">Sem prévia</span>
                    </div>
                  )}

                  <span
                    className={`absolute top-2.5 left-2.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold shadow-sm ${storeBadgeClass(
                      offer.platform
                    )}`}
                  >
                    {storeLabel(offer.platform)}
                  </span>

                  <span className="absolute bottom-2.5 left-2.5 rounded-full bg-emerald-600/95 px-2.5 py-0.5 text-[10px] font-bold text-white shadow-sm">
                    {offer.commission_rate.toFixed(0)}% com.
                  </span>
                </div>

                {/* Corpo enxuto */}
                <div className="flex flex-1 flex-col justify-between p-3.5 gap-3">
                  <div className="space-y-1.5">
                    <h4
                      title={offer.title}
                      className="text-xs font-semibold text-slate-900 dark:text-white line-clamp-2 leading-snug min-h-[2.25rem]"
                    >
                      {offer.title}
                    </h4>

                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-base font-bold text-slate-900 dark:text-white">
                        {formatarMoedaBRL(offer.price)}
                      </span>
                      <span className="text-[11px] font-semibold text-emerald-500">
                        +{formatarMoedaBRL(offer.estimated_commission)}/venda
                      </span>
                    </div>
                  </div>

                  {/* Ações diretas */}
                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    {safeOpenUrl ? (
                      <a
                        href={safeOpenUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-1 rounded-xl bg-commerce-orange px-2.5 py-2 text-[11px] font-bold text-white hover:bg-orange-600 transition-colors"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Abrir na loja
                      </a>
                    ) : (
                      <button
                        type="button"
                        disabled
                        className="inline-flex items-center justify-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 px-2.5 py-2 text-[11px] text-slate-400 opacity-50"
                      >
                        Sem link
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleCopyOffer(offer)}
                      className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 text-[11px] font-semibold text-slate-800 dark:text-slate-200 hover:border-commerce-orange/50 transition-colors"
                    >
                      <Copy className="w-3 h-3" />
                      Copiar
                    </button>

                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void handleSaveAndStory(offer)}
                      className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 transition-colors disabled:opacity-50"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      {isSaving ? "Salvando..." : "Salvar & Gerar Story"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <PaginationBar
          page={page}
          pageSize={pageSize}
          totalItems={displayedOffers.length}
          onPageChange={setPage}
          itemLabel="ofertas"
        />
        </div>
      )}
    </div>
  );
}
