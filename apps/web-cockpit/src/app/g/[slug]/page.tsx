"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { CheckCircle2, Clock, ExternalLink, ShieldCheck, Users } from "lucide-react";
import { apiFetch } from "../../../lib/api";
import { urlSegura } from "../../../lib/sanitization";

interface RotatorResolveResponse {
  rotator_title: string;
  group_name: string;
  invite_url: string;
}

const DEFAULT_VIP_FALLBACK: RotatorResolveResponse = {
  rotator_title: "🔥 Achadinhos & Ofertas VIP | Shopee",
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
  const [error, setError] = useState<string>("");

  useEffect(() => {
    let active = true;
    const resolve = async () => {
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
      }
    };
    if (slug) void resolve();
    return () => {
      active = false;
    };
  }, [slug, isVipSlug]);

  const safeHref = urlSegura(target?.invite_url || "");

  return (
    <main className="min-h-screen bg-[#0b1120] text-slate-100 flex items-center justify-center p-4">
      <div className="bg-[#111827] border border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 mx-auto flex items-center justify-center">
          <Users className="w-7 h-7" />
        </div>

        {error ? (
          <p className="text-sm font-semibold text-rose-400">{error}</p>
        ) : target ? (
          <>
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-[11px] font-bold">
                100% Gratuito • Vagas Abertas
              </span>
              <h1 className="text-lg font-black text-white leading-snug">
                {target.rotator_title}
              </h1>
              <p className="text-xs text-slate-300 leading-relaxed">
                Receba achadinhos reais de casa, cozinha e utilidades (quase tudo até R$ 100) direto no seu WhatsApp.
              </p>
            </div>

            {safeHref && (
              <a
                href={safeHref}
                className="press-feedback w-full py-3.5 px-5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-emerald-950/50 transition"
              >
                Entrar no grupo grátis
                <ExternalLink className="w-4 h-4" />
              </a>
            )}

            <div className="bg-[#0b1120] border border-slate-800/90 rounded-2xl p-3.5 text-left space-y-2 text-xs text-slate-300">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span><strong>Gratuito e sem spam:</strong> você pode sair quando quiser.</span>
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

            <p className="text-[11px] text-slate-500 leading-relaxed pt-1">
              Grupo independente de curadoria de ofertas com links de afiliado. Não somos canal oficial da Shopee.
            </p>
          </>
        ) : (
          <p className="text-xs text-slate-400 py-4">Carregando grupo...</p>
        )}
      </div>
    </main>
  );
}
