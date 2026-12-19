"use client";

import { useEffect } from "react";

interface RedirectToOfferProps {
  affiliateUrl: string;
  title: string;
  priceText: string;
  imageUrl: string;
}

export function RedirectToOffer({
  affiliateUrl,
  title,
  priceText,
  imageUrl,
}: RedirectToOfferProps) {
  useEffect(() => {
    if (affiliateUrl) {
      const t = setTimeout(() => {
        window.location.replace(affiliateUrl);
      }, 150);
      return () => clearTimeout(t);
    }
  }, [affiliateUrl]);

  return (
    <main className="min-h-screen bg-[#0b1120] text-slate-100 flex items-center justify-center p-4">
      <div className="max-w-sm w-full bg-[#111827] border border-slate-800 rounded-2xl p-5 text-center space-y-4 shadow-xl">
        {imageUrl && (
          <img
            src={imageUrl}
            alt={title}
            className="w-40 h-40 object-cover rounded-xl mx-auto border border-slate-700"
          />
        )}
        <div className="space-y-1">
          <div className="text-xs font-bold uppercase tracking-wide text-orange-400">
            Oferta Verificada
          </div>
          <h1 className="text-sm font-extrabold text-white line-clamp-2">{title}</h1>
          {priceText && (
            <div className="text-lg font-black text-emerald-400">{priceText}</div>
          )}
        </div>
        {affiliateUrl ? (
          <a
            href={affiliateUrl}
            className="block w-full py-2.5 px-4 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold transition"
          >
            Redirecionando para a oferta... (Clique aqui se não abrir)
          </a>
        ) : (
          <p className="text-xs text-slate-400">Oferta indisponível no momento.</p>
        )}
      </div>
    </main>
  );
}
