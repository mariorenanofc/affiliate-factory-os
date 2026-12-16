"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Check, Copy, ExternalLink, Ticket } from "lucide-react";
import type { CouponItem } from "../../../types/domain";
import { apiFetch } from "../../../lib/api";
import { urlSegura } from "../../../lib/sanitization";
import { DotMatrixLoader } from "../../../components/DotMatrixLoader";

export default function PublicCouponPage() {
  const params = useParams<{ id: string }>();
  const [coupon, setCoupon] = useState<CouponItem | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [copied, setCopied] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await apiFetch<{ item: CouponItem }>(
          `/api/public/coupons/${params.id}`
        );
        if (active) setCoupon(res.item);
      } catch {
        if (active) setCoupon(null);
      } finally {
        if (active) setLoading(false);
      }
    };
    if (params?.id) void load();
    return () => {
      active = false;
    };
  }, [params?.id]);

  const handleCopy = async () => {
    if (!coupon) return;
    try {
      await navigator.clipboard.writeText(coupon.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // ignore
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <DotMatrixLoader label="Carregando cupom..." />
      </div>
    );
  }

  if (!coupon) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-sm w-full text-center space-y-3">
          <p className="text-sm font-bold text-slate-700">Cupom não encontrado ou expirado.</p>
          <a
            href="/ofertas"
            className="inline-block px-4 py-2 rounded-xl bg-orange-600 text-white text-xs font-bold"
          >
            Ver ofertas disponíveis
          </a>
        </div>
      </div>
    );
  }

  const safeTarget = urlSegura(coupon.coupon_url) || "/ofertas";

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-3xl max-w-md w-full p-6 shadow-xl space-y-5 text-center">
        <div className="w-14 h-14 rounded-2xl bg-orange-100 text-orange-600 mx-auto flex items-center justify-center">
          <Ticket className="w-7 h-7" />
        </div>
        <div className="space-y-1">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-orange-600">
            {coupon.store_key === "shopee" ? "Shopee" : coupon.store_key}
          </span>
          <h1 className="text-lg font-extrabold text-slate-900">{coupon.title}</h1>
          {coupon.description && (
            <p className="text-xs text-slate-500 leading-relaxed">{coupon.description}</p>
          )}
        </div>

        <div className="bg-orange-50 border-2 border-dashed border-orange-300 rounded-2xl p-4 space-y-2">
          <div className="text-[11px] font-bold text-orange-700">
            1. Copie o código antes de ir para a loja:
          </div>
          <div className="flex items-center justify-center gap-2">
            <span className="font-mono text-xl font-black tracking-wider text-slate-900">
              {coupon.code}
            </span>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="press-feedback inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  Copiado
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copiar
                </>
              )}
            </button>
          </div>
        </div>

        <a
          href={safeTarget}
          target="_blank"
          rel="noopener noreferrer"
          className="press-feedback w-full py-3.5 px-5 rounded-2xl bg-orange-600 hover:bg-orange-700 text-white font-extrabold text-sm inline-flex items-center justify-center gap-2"
        >
          2. Ir para a Loja Usar Cupom
          <ExternalLink className="w-4 h-4" />
        </a>
      </div>
    </div>
  );
}
