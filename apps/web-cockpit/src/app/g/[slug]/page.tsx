"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Home,
  ShieldCheck,
  Sparkles,
  Utensils,
} from "lucide-react";
import { apiFetch } from "../../../lib/api";
import { urlSegura } from "../../../lib/sanitization";

interface RotatorResolveResponse {
  rotator_title: string;
  group_name: string;
  invite_url: string;
}

const DEFAULT_VIP_FALLBACK: RotatorResolveResponse = {
  rotator_title: "Achadinhos & Ofertas VIP",
  group_name: "Grupo VIP #01 - Achadinhos Shopee",
  invite_url: "https://chat.whatsapp.com/FxWaDI1o7R91bbYygA5ixU",
};

export default function PublicGroupRotatorPage() {
  const params = useParams<{ slug: string }>();
  const slug = String(params?.slug || "ofertas-vip");
  const isVipSlug = slug === "ofertas-vip";

  const [target, setTarget] = useState<RotatorResolveResponse | null>(
    isVipSlug ? DEFAULT_VIP_FALLBACK : null
  );
  const [syncingGroup, setSyncingGroup] = useState<boolean>(true);
  const [error, setError] = useState<string>("");

  useEffect(() => {
    let active = true;
    const resolve = async () => {
      setSyncingGroup(true);
      try {
        const res = await apiFetch<RotatorResolveResponse>(
          `/api/public/rotator/${slug}`
        );
        if (!active) return;
        setTarget(res);
      } catch {
        if (active && !isVipSlug) {
          setError("Nenhum grupo disponível neste link no momento.");
        }
      } finally {
        if (active) setSyncingGroup(false);
      }
    };
    if (slug) void resolve();
    return () => {
      active = false;
    };
  }, [slug, isVipSlug]);

  const safeHref = urlSegura(target?.invite_url || "");

  return (
    <main className="min-h-screen bg-[#09090b] text-slate-100 flex items-center justify-center p-3 sm:p-5 relative overflow-hidden">
      {/* Brilho laranja e verde combinando com a arte do anúncio */}
      <div className="pointer-events-none absolute -top-24 -left-24 w-72 h-72 rounded-full bg-orange-600/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -right-24 w-72 h-72 rounded-full bg-emerald-500/20 blur-3xl" />

      <div className="relative bg-[#111216] border border-orange-500/30 rounded-3xl max-w-md w-full overflow-hidden shadow-2xl">
        {/* Arte oficial da campanha */}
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

              {/* Selos Casa & Cozinha iguais aos da arte */}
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
                  className="press-feedback w-full py-3.5 px-5 rounded-full bg-gradient-to-r from-emerald-600 to-green-500 hover:from-emerald-500 hover:to-green-400 text-white text-sm font-black tracking-wide inline-flex items-center justify-center gap-2 shadow-lg shadow-emerald-950/70 border border-emerald-300/30 transition"
                >
                  ENTRE NO GRUPO GRÁTIS
                  <ExternalLink className="w-4 h-4" />
                </a>
              )}

              <div className="text-[11px] text-slate-400">
                Vaga atual: <strong className="text-slate-200">{target.group_name}</strong>
                {syncingGroup ? " (atualizando...)" : ""}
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
