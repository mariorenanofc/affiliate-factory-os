"use client";

import React, { useEffect, useState } from "react";
import { ExternalLink, Search, ShoppingBag, Sparkles, Tag } from "lucide-react";
import { apiFetch, mediaUrl } from "../../lib/api";
import {
  formatarMoedaBRL,
  sanitizarTextoLivre,
  urlSegura,
} from "../../lib/sanitization";
import { DotMatrixLoader } from "../../components/DotMatrixLoader";

interface PublicOfferItem {
  id: number;
  title: string;
  platform: string;
  category: string;
  price: number;
  image_url: string;
  affiliate_url: string;
  created_at: string;
}

interface PublicOffersResponse {
  items: PublicOfferItem[];
  categories: string[];
}

interface PublicBanner {
  id: number;
  title: string;
  image_url: string;
  target_url: string;
}

interface PublicPost {
  id: number;
  title: string;
  description: string;
  content: string;
}

export default function PublicOffersPage() {
  const [items, setItems] = useState<PublicOfferItem[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [banners, setBanners] = useState<PublicBanner[]>([]);
  const [posts, setPosts] = useState<PublicPost[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    const loadOffers = async () => {
      setLoading(true);
      try {
        const [res, extras] = await Promise.all([
          apiFetch<PublicOffersResponse>("/api/public/offers"),
          apiFetch<{ banners: PublicBanner[]; posts: PublicPost[] }>("/api/public/site-extras").catch(() => ({
            banners: [],
            posts: [],
          })),
        ]);
        if (active) {
          setItems(res.items || []);
          setCategories(res.categories || []);
          setBanners(extras.banners || []);
          setPosts(extras.posts || []);
        }
      } catch {
        if (active) {
          setItems([]);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };
    void loadOffers();
    return () => {
      active = false;
    };
  }, []);

  const filtered = items.filter((item) => {
    if (selectedCategory !== "ALL" && item.category !== selectedCategory) return false;
    const q = searchQuery.trim().toLowerCase();
    if (q && !item.title.toLowerCase().includes(q) && !item.category.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Cabeçalho Público (Vitrine / Link na Bio) */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-orange-600 text-white flex items-center justify-center shadow-sm">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900 flex items-center gap-1.5">
                Achadinhos &amp; Ofertas Selecionadas
                <Sparkles className="w-4 h-4 text-orange-600" />
              </h1>
              <p className="text-xs text-slate-500">
                Links oficiais verificados com entrega garantida pela loja
              </p>
            </div>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(sanitizarTextoLivre(e.target.value, 80))}
              placeholder="Buscar achadinho..."
              className="w-full bg-slate-100 border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs font-medium text-slate-900 outline-none focus:border-orange-500"
            />
          </div>
        </div>

        {/* Categorias */}
        {categories.length > 0 && (
          <div className="max-w-5xl mx-auto px-4 pb-3 flex items-center gap-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => setSelectedCategory("ALL")}
              className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-bold transition ${
                selectedCategory === "ALL"
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              Todas ({items.length})
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-bold transition ${
                  selectedCategory === cat
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Grade de Ofertas */}
      <main className="max-w-5xl mx-auto px-4 py-6 space-y-8">
        {banners.length > 0 && (
          <div className="grid sm:grid-cols-2 gap-3">
            {banners.map((bn) => {
              const safeDest = urlSegura(bn.target_url);
              const imgEl = (
                <img
                  src={mediaUrl(bn.image_url)}
                  alt={bn.title}
                  className="w-full h-36 sm:h-44 object-cover rounded-2xl border border-slate-200 shadow-xs"
                />
              );
              return safeDest ? (
                <a key={bn.id} href={safeDest} target="_blank" rel="noopener noreferrer">
                  {imgEl}
                </a>
              ) : (
                <div key={bn.id}>{imgEl}</div>
              );
            })}
          </div>
        )}
        {loading ? (
          <div className="py-16 flex justify-center">
            <DotMatrixLoader label="Carregando achadinhos atualizados..." />
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-3xl p-8 text-center text-sm text-slate-500">
            Nenhuma oferta encontrada no momento.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
            {filtered.map((item) => {
              const safeHref = urlSegura(item.affiliate_url);
              return (
                <div
                  key={item.id}
                  className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-col justify-between gap-3 shadow-xs hover:shadow-md transition"
                >
                  <div className="space-y-2">
                    <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-slate-100 border border-slate-100">
                      {item.image_url ? (
                        <img
                          src={mediaUrl(item.image_url)}
                          alt={item.title}
                          onError={(e) => {
                            e.currentTarget.style.display = "none";
                          }}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-300">
                          <Tag className="w-8 h-8" />
                        </div>
                      )}
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/75 text-white text-[10px] font-bold">
                        {item.platform === "shopee" ? "Shopee" : "Mercado Livre"}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <span className="text-[10px] font-bold text-orange-600 uppercase tracking-wide">
                        {item.category}
                      </span>
                      <h2 className="text-xs font-bold text-slate-900 line-clamp-2 leading-snug">
                        {item.title}
                      </h2>
                      <div className="text-sm font-extrabold text-slate-950 font-mono">
                        {formatarMoedaBRL(item.price)}
                      </div>
                    </div>
                  </div>

                  {safeHref ? (
                    <a
                      href={safeHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full py-2 px-3 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                    >
                      Ver Oferta
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  ) : (
                    <span className="w-full py-2 px-3 rounded-xl bg-slate-100 text-slate-400 text-xs font-bold text-center">
                      Link pendente
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {posts.length > 0 && (
          <section className="space-y-3 pt-4 border-t border-slate-200">
            <h2 className="text-base font-extrabold text-slate-900">
              Resenhas &amp; Dicas de Compra
            </h2>
            <div className="grid sm:grid-cols-2 gap-4">
              {posts.map((ps) => (
                <article
                  key={ps.id}
                  className="bg-white border border-slate-200 rounded-2xl p-4 space-y-1.5 shadow-xs"
                >
                  <h3 className="text-sm font-extrabold text-slate-900">{ps.title}</h3>
                  {ps.description && (
                    <p className="text-xs font-semibold text-orange-600">{ps.description}</p>
                  )}
                  <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">
                    {ps.content}
                  </p>
                </article>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
