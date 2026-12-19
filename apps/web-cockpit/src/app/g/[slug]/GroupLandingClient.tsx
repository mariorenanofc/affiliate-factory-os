"use client";

import React, { useEffect, useState } from "react";
import Script from "next/script";
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Home,
  ShieldCheck,
  Sparkles,
  Utensils,
} from "lucide-react";
import { apiFetch, mediaUrl } from "../../../lib/api";
import { formatarMoedaBRL, urlSegura } from "../../../lib/sanitization";

interface RotatorResolveResponse {
  rotator_title: string;
  group_name: string;
  invite_url: string;
  current_members?: number;
}

interface PublicOfferPreview {
  id: number;
  title: string;
  price: number;
  image_url: string;
}

const DEFAULT_VIP_FALLBACK: RotatorResolveResponse = {
  rotator_title: "Achadinhos & Ofertas VIP",
  group_name: "Grupo VIP #01 - Achadinhos Shopee",
  invite_url: "https://chat.whatsapp.com/FxWaDI1o7R91bbYygA5ixU",
};

const META_PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID || "";

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
  }
}

export function GroupLandingClient({ slug }: { slug: string }) {
  const isVipSlug = slug === "ofertas-vip";

  const [target, setTarget] = useState<RotatorResolveResponse | null>(
    isVipSlug ? DEFAULT_VIP_FALLBACK : null
  );
  const [recentOffers, setRecentOffers] = useState<PublicOfferPreview[]>([]);
  const [error, setError] = useState<string>("");

  useEffect(() => {
    let active = true;
    const loadData = async () => {
      try {
        const [rotRes, offersRes] = await Promise.all([
          apiFetch<RotatorResolveResponse>(`/api/public/rotator/${slug}`),
          apiFetch<{ items?: PublicOfferPreview[] }>("/api/public/offers").catch(
            () => null
          ),
        ]);
        if (!active) return;
        setTarget(rotRes);
        if (offersRes?.items?.length) {
          setRecentOffers(
            offersRes.items
              .filter((it) => Boolean(it.image_url) && Number(it.price) > 0)
              .slice(0, 3)
          );
        }
      } catch {
        if (active && !isVipSlug) {
          setError("Nenhum grupo disponível neste link no momento.");
        }
      }
    };
    if (slug) void loadData();
    return () => {
      active = false;
    };
  }, [slug, isVipSlug]);

  const safeHref = urlSegura(target?.invite_url || "");

  const handleJoinClick = () => {
    try {
      if (typeof window !== "undefined" && typeof window.fbq === "function") {
        window.fbq("track", "Lead", { content_name: target?.group_name || slug });
      }
    } catch {
      // ignore pixel errors
    }
  };

  return (
    <main className="min-h-screen bg-[#09090b] text-slate-100 flex items-center justify-center p-3 sm:p-5 relative overflow-hidden">
      {META_PIXEL_ID && (
        <Script id="meta-pixel-init" strategy="afterInteractive">
          {`
            !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
            n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
            n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
            t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
            document,'script','https://connect.facebook.net/en_US/fbevents.js');
            fbq('init', '${META_PIXEL_ID}');
            fbq('track', 'PageView');
          `}
        </Script>
      )}

      <div className="pointer-events-none absolute -top-24 -left-24 w-72 h-72 rounded-full bg-orange-600/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -right-24 w-72 h-72 rounded-full bg-emerald-500/20 blur-3xl" />

      <div className="relative bg-[#111216] border border-orange-500/30 rounded-3xl max-w-md w-full overflow-hidden shadow-2xl">
        <div className="relative w-full aspect-[16/10] bg-black overflow-hidden border-b border-orange-500/20">
          <img
            src="/images/ofertas-vip-banner.jpg"
            alt="Achadinhos & Ofertas VIP"
            className="w-full h-full object-cover object-center"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#111216] via-transparent to-black/25" />
          <div className="absolute top-3 left-3 flex items-center gap-1.5">
            <span className="px-2.5 py-1 rounded-full bg-orange-600 text-white text-[10px] font-black uppercase tracking-wide shadow">
              Ofertas do Dia
            </span>
            <span className="px-2.5 py-1 rounded-full bg-emerald-600 text-white text-[10px] font-black uppercase tracking-wide shadow">
              VIP Grátis
            </span>
          </div>
        </div>

        <div className="p-5 sm:p-6 text-center space-y-4">
          {error ? (
            <p className="text-sm font-semibold text-rose-400">{error}</p>
          ) : target ? (
            <>
              <div className="space-y-1.5">
                <h1 className="text-xl font-black tracking-tight text-white">
                  <span className="text-orange-400">ACHADINHOS</span> &amp;{" "}
                  <span className="text-emerald-400">OFERTAS VIP</span>
                </h1>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Achadinhos selecionados de <strong>Casa &amp; Cozinha</strong>, quase tudo até R$ 100, direto no seu WhatsApp.
                </p>
              </div>

              <div className="flex items-center justify-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-orange-500/15 border border-orange-500/40 text-orange-300 text-[11px] font-bold">
                  <Home className="w-3.5 h-3.5" />
                  Casa
                </span>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold">
                  <Utensils className="w-3.5 h-3.5" />
                  Cozinha
                </span>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[11px] font-bold">
                  <Sparkles className="w-3.5 h-3.5" />
                  Até R$ 100
                </span>
              </div>

              {safeHref && (
                <a
                  href={safeHref}
                  onClick={handleJoinClick}
                  className="press-feedback w-full py-3.5 px-5 rounded-full bg-gradient-to-r from-emerald-600 to-green-500 hover:from-emerald-500 hover:to-green-400 text-white text-sm font-black tracking-wide inline-flex items-center justify-center gap-2 shadow-lg shadow-emerald-950/70 border border-emerald-300/30 transition"
                >
                  ENTRE NO GRUPO GRÁTIS
                  <ExternalLink className="w-4 h-4" />
                </a>
              )}

              <div className="text-[11px] text-slate-400">
                Vaga aberta em: <strong className="text-slate-200">{target.group_name}</strong>
                {target.current_members && target.current_members >= 20 ? (
                  <span> • Já somos {target.current_members} pessoas</span>
                ) : null}
              </div>

              <div className="bg-[#09090b] border border-slate-800 rounded-2xl p-3.5 text-left space-y-2 text-xs text-slate-300">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span><strong>100% gratuito e sem spam:</strong> você pode sair quando quiser.</span>
                </div>
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-orange-400 shrink-0" />
                  <span><strong>Horário comercial:</strong> ofertas selecionadas entre 08h e 22h.</span>
                </div>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
                  <span><strong>Grupo fechado:</strong> apenas administradores enviam promoções.</span>
                </div>
              </div>

              {recentOffers.length > 0 && (
                <div className="space-y-2 text-left pt-1">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                    Exemplos do que você recebe lá dentro
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {recentOffers.map((item) => (
                      <div
                        key={item.id}
                        className="bg-[#09090b] border border-slate-800 rounded-xl p-1.5 space-y-1"
                      >
                        <div className="aspect-square bg-white rounded-lg overflow-hidden flex items-center justify-center">
                          <img
                            src={mediaUrl(item.image_url)}
                            alt={item.title}
                            className="w-full h-full object-contain p-1"
                          />
                        </div>
                        <p className="text-[10px] text-slate-300 line-clamp-2 leading-tight">
                          {item.title}
                        </p>
                        <div className="text-[11px] font-black text-emerald-400">
                          {formatarMoedaBRL(item.price)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Grupo independente de curadoria de ofertas com links de afiliado. Não somos canal oficial da Shopee.
              </p>
            </>
          ) : (
            <p className="text-xs text-slate-400 py-4">Carregando grupo...</p>
          )}
        </div>
      </div>
    </main>
  );
}
