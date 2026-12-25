"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  Baby,
  Car,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Gamepad2,
  Hammer,
  Headphones,
  Home,
  Laptop,
  PawPrint,
  RefreshCw,
  Search,
  Shirt,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Utensils,
  Wand2,
  X,
  Zap,
} from "lucide-react";
import { apiFetch, getSwrCache, setSwrCache } from "../lib/api";
import {
  extrairMensagemErro,
  sanitizarTextoLivre,
  urlSegura,
} from "../lib/sanitization";
import type { ProductItem } from "../types/domain";
import { DotMatrixLoader } from "./DotMatrixLoader";

interface CatalogOfferItem {
  id: string;
  productId?: number;
  title: string;
  image: string;
  price: string;
  priceValue: number;
  priceFrom: string | null;
  discountPct: number;
  category: string;
  seller: string;
  link: string;
  isTrending: boolean;
  commissionRate: number;
  isRepeated14d?: boolean;
}

interface SpotlightGroup {
  slug: string;
  label: string;
  items: Array<{
    id: string;
    title: string;
    image: string;
    price: string;
  }>;
}

interface StoreMeta {
  slug: string;
  name: string;
  short: string;
  color: string;
}

interface CategoryMeta {
  slug: string;
  label: string;
  query: string;
}

interface CatalogResponse {
  data: CatalogOfferItem[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
  spotlights: SpotlightGroup[];
  categories: CategoryMeta[];
  stores: StoreMeta[];
  excludedRepeatedCount?: number;
  usedRepeatedFallback?: boolean;
}

interface HotOffersDiscoveryProps {
  nicheProfileId: number;
  savedProducts: ProductItem[];
  onNotify: (msg: string) => void;
  onOpenStory: (product: ProductItem) => void;
  onSavedProduct: () => void;
}

const SUGGESTION_CHIPS = [
  "iPhone",
  "Smart TV",
  "Tênis",
  "Perfume",
  "Maquiagem",
  "Fone de ouvido",
  "Air Fryer",
  "Organizador",
];

const TRENDING_CATEGORY_TILES = [
  { slug: "kitchen", label: "Cozinha", icon: Utensils, cls: "bg-orange-500/15 text-orange-400 border-orange-500/30" },
  { slug: "baby", label: "Bebês", icon: Baby, cls: "bg-pink-500/15 text-pink-400 border-pink-500/30" },
  { slug: "food", label: "Alimentos", icon: ShoppingBag, cls: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30" },
  { slug: "electronics", label: "Eletrônicos", icon: Headphones, cls: "bg-indigo-500/15 text-indigo-400 border-indigo-500/30" },
  { slug: "automotive", label: "Automotivo", icon: Car, cls: "bg-sky-500/15 text-sky-400 border-sky-500/30" },
  { slug: "toys", label: "Brinquedos", icon: Gamepad2, cls: "bg-violet-500/15 text-violet-400 border-violet-500/30" },
  { slug: "tools", label: "Ferramentas", icon: Hammer, cls: "bg-amber-500/15 text-amber-400 border-amber-500/30" },
  { slug: "computers", label: "Computadores", icon: Laptop, cls: "bg-cyan-500/15 text-cyan-400 border-cyan-500/30" },
  { slug: "pets", label: "Animais", icon: PawPrint, cls: "bg-lime-500/15 text-lime-400 border-lime-500/30" },
  { slug: "phones", label: "Celulares", icon: Smartphone, cls: "bg-blue-500/15 text-blue-400 border-blue-500/30" },
  { slug: "home", label: "Casa", icon: Home, cls: "bg-teal-500/15 text-teal-400 border-teal-500/30" },
  { slug: "fashion", label: "Moda", icon: Shirt, cls: "bg-rose-500/15 text-rose-400 border-rose-500/30" },
];

const CATEGORY_LABEL_MAP: Record<string, string> = {
  kitchen: "COZINHA",
  baby: "BEBÊS",
  food: "ALIMENTOS",
  electronics: "ELETRÔNICOS",
  automotive: "AUTOMOTIVO",
  toys: "BRINQUEDOS",
  tools: "FERRAMENTAS",
  computers: "COMPUTADORES",
  pets: "ANIMAIS",
  phones: "CELULARES",
  home: "CASA",
  beauty: "BELEZA",
  fashion: "MODA",
  sports: "ESPORTES",
  games: "GAMES",
  books: "LIVROS",
};

const STORE_DISPLAY_MAP: Record<string, { name: string; short: string; color: string }> = {
  mercadolivre: { name: "Mercado Livre", short: "ML", color: "#eab308" },
  shopee: { name: "Shopee", short: "S", color: "#ea580c" },
  amazon: { name: "Amazon", short: "a", color: "#2563eb" },
  tiktok: { name: "TikTok Shop", short: "TT", color: "#ec4899" },
  aliexpress: { name: "AliExpress", short: "AE", color: "#ef4444" },
  magalu: { name: "Magalu", short: "M", color: "#0284c7" },
  shein: { name: "Shein", short: "SH", color: "#1e293b" },
  netshoes: { name: "Netshoes", short: "N", color: "#7c3aed" },
  kabum: { name: "KaBuM!", short: "K", color: "#f97316" },
  boticario: { name: "O Boticário", short: "B", color: "#10b981" },
  natura: { name: "Natura", short: "Na", color: "#f59e0b" },
  nike: { name: "Nike", short: "Nk", color: "#334155" },
};

export function HotOffersDiscovery({
  nicheProfileId,
  savedProducts,
  onNotify,
  onOpenStory,
  onSavedProduct,
}: HotOffersDiscoveryProps) {
  const [viewMode, setViewMode] = useState<"home" | "grid">("home");
  const [searchInput, setSearchInput] = useState<string>("");
  const [activeSearch, setActiveSearch] = useState<string>("");
  const [selectedSeller, setSelectedSeller] = useState<string>("");
  const [selectedCategory, setSelectedCategory] = useState<string>("");
  const [sortBy, setSortBy] = useState<"default" | "price_asc" | "discount_desc">("default");
  const [page, setPage] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [catalog, setCatalog] = useState<CatalogResponse>(() => {
    const cached = getSwrCache<CatalogResponse>("offers_catalog_home");
    return (
      cached || {
        data: [],
        total: 0,
        page: 1,
        limit: 30,
        total_pages: 1,
        spotlights: [],
        categories: [],
        stores: Object.entries(STORE_DISPLAY_MAP).map(([slug, m]) => ({
          slug,
          ...m,
        })),
      }
    );
  });

  const fetchCatalog = useCallback(
    async (params: {
      page: number;
      search: string;
      seller: string;
      category: string;
      sortBy: string;
    }) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({
          page: String(params.page),
          limit: "30",
          search: params.search,
          seller: params.seller,
          category: params.category,
          sortBy: params.sortBy,
        });
        const res = await apiFetch<CatalogResponse>(`/api/offers/catalog?${qs.toString()}`);
        setCatalog(res);
        if (!params.search && !params.seller && !params.category && params.page === 1) {
          setSwrCache("offers_catalog_home", res);
        }
      } catch (err: unknown) {
        onNotify(extrairMensagemErro(err));
      } finally {
        setLoading(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    void fetchCatalog({
      page,
      search: activeSearch,
      seller: selectedSeller,
      category: selectedCategory,
      sortBy,
    });
  }, [fetchCatalog, page, activeSearch, selectedSeller, selectedCategory, sortBy]);

  const enterCatalog = (opts: { search?: string; seller?: string; category?: string }) => {
    setActiveSearch(opts.search ?? activeSearch);
    if (opts.search !== undefined) setSearchInput(opts.search);
    setSelectedSeller(opts.seller ?? "");
    setSelectedCategory(opts.category ?? "");
    setPage(1);
    setViewMode("grid");
  };

  const resetFilters = () => {
    setSearchInput("");
    setActiveSearch("");
    setSelectedSeller("");
    setSelectedCategory("");
    setSortBy("default");
    setPage(1);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = sanitizarTextoLivre(searchInput, 80);
    enterCatalog({
      search: clean,
      seller: selectedSeller,
      category: selectedCategory,
    });
  };

  const handleCopyOfferLink = async (item: CatalogOfferItem) => {
    const link = urlSegura(item.link);
    if (!link) {
      onNotify("Este item não possui link válido para copiar.");
      return;
    }
    try {
      await navigator.clipboard.writeText(link);
      setCopiedId(item.id);
      setTimeout(() => setCopiedId((p) => (p === item.id ? null : p)), 1800);
      onNotify("Link da oferta copiado!");
    } catch {
      onNotify("Não foi possível copiar o link.");
    }
  };

  const handleSaveAndOpenStory = async (item: CatalogOfferItem) => {
    setSavingId(item.id);
    try {
      const existing = item.productId
        ? savedProducts.find((p) => p.id === item.productId)
        : savedProducts.find(
            (p) => p.title.toLowerCase() === item.title.toLowerCase()
          );
      if (existing) {
        onOpenStory(existing);
        return;
      }

      const saved = await apiFetch<ProductItem>("/api/products", {
        method: "POST",
        body: JSON.stringify({
          niche_profile_id: nicheProfileId,
          title: item.title,
          platform: item.seller || "shopee",
          category: CATEGORY_LABEL_MAP[item.category] || "Casa & Cozinha",
          original_url: urlSegura(item.link),
          affiliate_url: urlSegura(item.link),
          price: item.priceValue || 49.9,
          commission_rate: item.commissionRate || 12,
          image_url: urlSegura(item.image),
          source_tag: "hot_offers_catalog",
        }),
      });
      onSavedProduct();
      onOpenStory(saved);
      onNotify("Produto salvo no CRM! Story e texto de disparo prontos.");
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setSavingId(null);
    }
  };

  const storesList = catalog.stores?.length
    ? catalog.stores
    : Object.entries(STORE_DISPLAY_MAP).map(([slug, m]) => ({ slug, ...m }));

  return (
    <div className="space-y-5 animate-ease-out-enter">
      {/* HEADER BAR */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {viewMode === "grid" && (
            <button
              type="button"
              onClick={() => setViewMode("home")}
              className="press-feedback inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-200"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Voltar
            </button>
          )}
          <div>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              Ofertas em Alta
              {viewMode === "grid" && (
                <span className="text-xs font-semibold text-slate-500">
                  Início
                  {selectedSeller
                    ? ` • ${STORE_DISPLAY_MAP[selectedSeller]?.name || selectedSeller}`
                    : ""}
                  {selectedCategory
                    ? ` • ${CATEGORY_LABEL_MAP[selectedCategory] || selectedCategory}`
                    : ""}
                  {!selectedSeller && !selectedCategory ? " • Todos os produtos" : ""}
                </span>
              )}
            </h2>
            {catalog && (catalog.excludedRepeatedCount ?? 0) > 0 && (
              <p className="text-[11px] font-medium text-slate-500 mt-0.5">
                {catalog.usedRepeatedFallback
                  ? "Último recurso: exibindo ofertas já apresentadas nos últimos 14 dias por falta de inéditas."
                  : `${catalog.excludedRepeatedCount} oferta(s) já publicada(s)/apresentada(s) nos últimos 14 dias foram ocultadas.`}
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() =>
            void fetchCatalog({
              page,
              search: activeSearch,
              seller: selectedSeller,
              category: selectedCategory,
              sortBy,
            })
          }
          className="press-feedback inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-200 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Atualizar
        </button>
      </div>

      {viewMode === "home" ? (
        <>
          {/* STATE A: SEARCH HERO */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-6 text-center space-y-4 shadow-xs">
            <div className="space-y-1.5 max-w-xl mx-auto">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-orange-500/10 text-commerce-orange text-[11px] font-bold">
                <Sparkles className="w-3.5 h-3.5" />
                Radar Visual Multi-Lojas
              </div>
              <h3 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white">
                Está sem ideias para divulgar?
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Encontre produtos da{" "}
                <button
                  type="button"
                  onClick={() => enterCatalog({ seller: "mercadolivre" })}
                  className="font-bold text-amber-500 hover:underline"
                >
                  Mercado Livre
                </button>
                ,{" "}
                <button
                  type="button"
                  onClick={() => enterCatalog({ seller: "shopee" })}
                  className="font-bold text-commerce-orange hover:underline"
                >
                  Shopee
                </button>
                ,{" "}
                <button
                  type="button"
                  onClick={() => enterCatalog({ seller: "amazon" })}
                  className="font-bold text-sky-500 hover:underline"
                >
                  Amazon
                </button>
                ,{" "}
                <button
                  type="button"
                  onClick={() => enterCatalog({ seller: "tiktok" })}
                  className="font-bold text-pink-500 hover:underline"
                >
                  TikTok Shop
                </button>{" "}
                e entre outras lojas.
              </p>
            </div>

            <form
              onSubmit={handleSearchSubmit}
              className="max-w-xl mx-auto flex items-center gap-2"
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(sanitizarTextoLivre(e.target.value, 80))}
                  placeholder="Ex: iPhone, perfume, air fryer..."
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-xs text-slate-900 dark:text-white outline-none focus:border-commerce-orange"
                />
              </div>
              <button
                type="submit"
                className="press-feedback px-4 py-2.5 rounded-xl bg-commerce-orange hover:bg-orange-700 text-white text-xs font-bold"
              >
                Buscar
              </button>
            </form>

            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <span className="text-[11px] font-bold text-slate-400 mr-1">Sugestões:</span>
              {SUGGESTION_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => enterCatalog({ search: chip })}
                  className="press-feedback px-2.5 py-1 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:border-commerce-orange text-[11px] font-semibold text-slate-700 dark:text-slate-300"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>

          {/* CATEGORIAS EM ALTA */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Categorias em alta
              </h4>
              <button
                type="button"
                onClick={() => enterCatalog({})}
                className="text-xs font-bold text-commerce-orange hover:underline inline-flex items-center gap-0.5"
              >
                Ver todas <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-12 gap-2.5">
              {TRENDING_CATEGORY_TILES.map((cat) => {
                const Icon = cat.icon;
                return (
                  <button
                    key={cat.slug}
                    type="button"
                    onClick={() => enterCatalog({ category: cat.slug })}
                    className="hover-lift bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 hover:border-commerce-orange rounded-2xl p-2.5 flex flex-col items-center gap-1.5 text-center transition"
                  >
                    <div
                      className={`w-10 h-10 rounded-xl border flex items-center justify-center ${cat.cls}`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 line-clamp-1">
                      {cat.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4-COLUMN CATEGORY SPOTLIGHT CARDS (Casa, Beleza, Moda, Esportes) */}
          {catalog.spotlights.length > 0 && (
            <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {catalog.spotlights.map((spot) => (
                <div
                  key={spot.slug}
                  className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-3.5 space-y-3 shadow-xs"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                      {spot.label}
                    </h4>
                    <button
                      type="button"
                      onClick={() => enterCatalog({ category: spot.slug })}
                      className="text-xs font-bold text-commerce-orange hover:underline inline-flex items-center gap-0.5"
                    >
                      Ver mais <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {spot.items.map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => enterCatalog({ category: spot.slug })}
                        className="group text-left bg-slate-50 dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-800 rounded-xl p-1.5 hover:border-commerce-orange transition"
                      >
                        <div className="aspect-square w-full bg-white rounded-lg overflow-hidden flex items-center justify-center mb-1.5">
                          <img
                            src={it.image}
                            alt={it.title}
                            className="w-full h-full object-contain p-1 group-hover:scale-105 transition"
                          />
                        </div>
                        <div className="text-[11px] font-extrabold text-slate-900 dark:text-white truncate">
                          {it.price}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* LOJAS COM OFERTAS */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Lojas com ofertas
              </h4>
              <button
                type="button"
                onClick={() => enterCatalog({})}
                className="text-xs font-bold text-commerce-orange hover:underline inline-flex items-center gap-0.5"
              >
                Ver todas <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-12 gap-2.5">
              {storesList.map((st) => (
                <button
                  key={st.slug}
                  type="button"
                  onClick={() => enterCatalog({ seller: st.slug })}
                  className="hover-lift bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 hover:border-commerce-orange rounded-2xl p-2.5 flex flex-col items-center gap-1.5 text-center transition"
                >
                  <div className="w-10 h-10 rounded-full bg-white border border-slate-200 dark:border-slate-700 flex items-center justify-center overflow-hidden shadow-xs p-1.5">
                    <img
                      src={`/logos/${st.slug}.png`}
                      alt={st.name}
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 line-clamp-1">
                    {st.name}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* BOTTOM CTA BANNER */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div>
              <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Todas as ofertas
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Explore todos os produtos com filtros avançados de loja, categoria e preço.
              </p>
            </div>
            <button
              type="button"
              onClick={() => enterCatalog({})}
              className="press-feedback shrink-0 px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold"
            >
              Ver todas
            </button>
          </div>
        </>
      ) : (
        /* STATE B: FULL CATALOG GRID */
        <>
          <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <form onSubmit={handleSearchSubmit} className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(sanitizarTextoLivre(e.target.value, 80))}
                  placeholder="Buscar produtos..."
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pl-8 pr-3 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-commerce-orange"
                />
              </form>

              <select
                aria-label="Filtrar por loja"
                value={selectedSeller}
                onChange={(e) => {
                  setSelectedSeller(e.target.value);
                  setPage(1);
                }}
                className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 outline-none focus:border-commerce-orange"
              >
                <option value="">Loja: Todas</option>
                {storesList.map((st) => (
                  <option key={st.slug} value={st.slug}>
                    {st.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrar por categoria"
                value={selectedCategory}
                onChange={(e) => {
                  setSelectedCategory(e.target.value);
                  setPage(1);
                }}
                className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 outline-none focus:border-commerce-orange"
              >
                <option value="">Categoria: Todas</option>
                {TRENDING_CATEGORY_TILES.map((cat) => (
                  <option key={cat.slug} value={cat.slug}>
                    {cat.label}
                  </option>
                ))}
                <option value="beauty">Beleza</option>
                <option value="sports">Esportes</option>
              </select>

              <select
                aria-label="Ordenar ofertas"
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as "default" | "price_asc" | "discount_desc");
                  setPage(1);
                }}
                className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 outline-none focus:border-commerce-orange"
              >
                <option value="default">Ordenar: Em alta</option>
                <option value="discount_desc">Maior desconto</option>
                <option value="price_asc">Menor preço</option>
              </select>

              <span className="text-xs font-mono text-slate-500">
                {catalog.total} resultados
              </span>

              {(activeSearch || selectedSeller || selectedCategory) && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 text-xs font-bold text-commerce-orange hover:underline"
                >
                  <X className="w-3.5 h-3.5" />
                  Limpar
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200 dark:border-slate-800">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mr-1">
                Sugestões
              </span>
              {SUGGESTION_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => enterCatalog({ search: chip })}
                  className="px-2.5 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:border-commerce-orange text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="py-12 flex justify-center">
              <DotMatrixLoader label="Buscando ofertas nas lojas..." />
            </div>
          ) : catalog.data.length === 0 ? (
            <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-8 text-center space-y-2">
              <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
                Nenhuma oferta encontrada para os filtros atuais.
              </p>
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-bold text-commerce-orange hover:underline"
              >
                Limpar filtros e ver todas
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
              {catalog.data.map((item) => {
                const stMeta = STORE_DISPLAY_MAP[item.seller] || {
                  name: item.seller || "Loja",
                  short: "L",
                  color: "#475569",
                };
                return (
                  <div
                    key={item.id}
                    className="hover-lift bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl overflow-hidden flex flex-col justify-between shadow-xs"
                  >
                    <div>
                      <div className="relative aspect-square bg-white flex items-center justify-center overflow-hidden">
                        {item.image ? (
                          <img
                            src={item.image}
                            alt={item.title}
                            className="w-full h-full object-contain p-2.5"
                          />
                        ) : (
                          <ShoppingBag className="w-10 h-10 text-slate-300" />
                        )}

                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-slate-900/85 text-white text-[10px] font-bold inline-flex items-center gap-1">
                          <img
                            src={`/logos/${item.seller}.png`}
                            alt={stMeta.name}
                            onError={(e) => {
                              e.currentTarget.style.display = "none";
                            }}
                            className="w-3.5 h-3.5 rounded-full bg-white object-contain p-0.5"
                          />
                          {stMeta.name}
                        </span>

                        {item.isTrending && (
                          <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-extrabold inline-flex items-center gap-0.5">
                            <Zap className="w-2.5 h-2.5" />
                            Em alta
                          </span>
                        )}

                        {item.isRepeated14d && (
                          <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-amber-600/95 text-white text-[10px] font-bold">
                            Repetido (&lt;14d)
                          </span>
                        )}

                        {item.discountPct > 0 && (
                          <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-black">
                            -{item.discountPct}%
                          </span>
                        )}
                      </div>

                      <div className="p-3 space-y-1.5">
                        <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                          {CATEGORY_LABEL_MAP[item.category] || "OFERTAS"}
                        </div>
                        <h4 className="text-xs font-bold text-slate-900 dark:text-white line-clamp-2 min-h-[2.25rem]">
                          {item.title}
                        </h4>
                        <div className="flex items-baseline gap-2">
                          <span className="text-sm font-black text-slate-900 dark:text-white">
                            {item.price}
                          </span>
                          {item.priceFrom && (
                            <span className="text-[11px] line-through text-slate-400">
                              {item.priceFrom}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="px-3 pb-3 grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={savingId === item.id}
                        onClick={() => void handleSaveAndOpenStory(item)}
                        className="press-feedback py-2 px-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 disabled:opacity-50"
                        title="Salva no CRM e gera Story + texto de disparo"
                      >
                        <Wand2 className="w-3 h-3" />
                        {savingId === item.id ? "Salvando..." : "Salvar & Story"}
                      </button>
                      <div className="grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          onClick={() => void handleCopyOfferLink(item)}
                          className="press-feedback py-2 px-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-bold inline-flex items-center justify-center gap-1"
                          title="Copiar link"
                        >
                          {copiedId === item.id ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                        <a
                          href={urlSegura(item.link)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="press-feedback py-2 px-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-bold inline-flex items-center justify-center"
                          title="Abrir na loja"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* PAGINATION */}
          <div className="flex items-center justify-between text-xs text-slate-500 pt-2">
            <span>
              Página {catalog.page} de {catalog.total_pages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40"
              >
                Anterior
              </button>
              <button
                type="button"
                disabled={page >= catalog.total_pages}
                onClick={() => setPage((p) => Math.min(catalog.total_pages, p + 1))}
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold disabled:opacity-40"
              >
                Próxima
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
