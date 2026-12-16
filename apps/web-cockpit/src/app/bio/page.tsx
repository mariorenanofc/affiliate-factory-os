"use client";

import React, { useEffect, useState } from "react";
import { ExternalLink, ShoppingBag, Sparkles } from "lucide-react";
import type { BioLinkItem } from "../../types/domain";
import { apiFetch, mediaUrl } from "../../lib/api";
import { urlSegura } from "../../lib/sanitization";
import { DotMatrixLoader } from "../../components/DotMatrixLoader";

interface PublicBioResponse {
  avatar_url: string;
  bio_title: string;
  bio_description: string;
  links: BioLinkItem[];
}

export default function PublicBioPage() {
  const [data, setData] = useState<PublicBioResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await apiFetch<PublicBioResponse>("/api/public/bio");
        if (active) setData(res);
      } catch {
        if (active) setData(null);
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const handleTrackClick = (linkId: number) => {
    void apiFetch(`/api/public/bio/click/${linkId}`, { method: "POST" }).catch(() => {});
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <DotMatrixLoader label="Carregando página de links..." />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-orange-50/70 via-white to-slate-100 text-slate-900 py-10 px-4">
      <div className="max-w-md mx-auto space-y-6">
        {/* Cabeçalho do Perfil */}
        <div className="text-center space-y-3">
          {data?.avatar_url ? (
            <img
              src={mediaUrl(data.avatar_url)}
              alt={data.bio_title}
              className="w-24 h-24 rounded-full object-cover mx-auto border-4 border-white shadow-lg"
            />
          ) : (
            <div className="w-24 h-24 rounded-full bg-orange-600 text-white mx-auto flex items-center justify-center shadow-lg">
              <ShoppingBag className="w-10 h-10" />
            </div>
          )}
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 inline-flex items-center gap-1.5">
              {data?.bio_title || "Achadinhos & Ofertas"}
              <Sparkles className="w-4 h-4 text-orange-600" />
            </h1>
            {data?.bio_description && (
              <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                {data.bio_description}
              </p>
            )}
          </div>
        </div>

        {/* Botão Fixo da Vitrine */}
        <a
          href="/ofertas"
          className="press-feedback w-full py-3.5 px-5 rounded-2xl bg-orange-600 hover:bg-orange-700 text-white font-extrabold text-sm shadow-md flex items-center justify-between transition"
        >
          <span className="inline-flex items-center gap-2">
            <ShoppingBag className="w-4 h-4" />
            Ver Todas as Ofertas Selecionadas
          </span>
          <ExternalLink className="w-4 h-4" />
        </a>

        {/* Lista de Links Personalizados */}
        <div className="space-y-3">
          {(data?.links || []).map((item) => {
            const safeUrl = urlSegura(item.url);
            if (!safeUrl) return null;
            return (
              <a
                key={item.id}
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => handleTrackClick(item.id)}
                className="press-feedback hover-lift w-full py-3.5 px-5 rounded-2xl bg-white border border-slate-200 hover:border-orange-400 text-slate-900 font-bold text-sm shadow-xs flex items-center justify-between transition"
              >
                <span className="truncate">{item.label}</span>
                <ExternalLink className="w-4 h-4 text-orange-600 shrink-0" />
              </a>
            );
          })}
        </div>
      </div>
    </div>
  );
}
