"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { ExternalLink, Users } from "lucide-react";
import { apiFetch } from "../../../lib/api";
import { urlSegura } from "../../../lib/sanitization";
import { DotMatrixLoader } from "../../../components/DotMatrixLoader";

interface RotatorResolveResponse {
  rotator_title: string;
  group_name: string;
  invite_url: string;
}

export default function PublicGroupRotatorPage() {
  const params = useParams<{ slug: string }>();
  const [target, setTarget] = useState<RotatorResolveResponse | null>(null);
  const [error, setError] = useState<string>("");

  useEffect(() => {
    let active = true;
    const resolve = async () => {
      try {
        const res = await apiFetch<RotatorResolveResponse>(
          `/api/public/rotator/${params.slug}`
        );
        if (!active) return;
        setTarget(res);
        const safe = urlSegura(res.invite_url);
        if (safe && safe.startsWith("http")) {
          window.setTimeout(() => {
            window.location.href = safe;
          }, 1200);
        }
      } catch {
        if (active) setError("Nenhum grupo disponível neste link no momento.");
      }
    };
    if (params?.slug) void resolve();
    return () => {
      active = false;
    };
  }, [params?.slug]);

  const safeHref = urlSegura(target?.invite_url || "");

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-3xl max-w-sm w-full p-6 shadow-xl text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 mx-auto flex items-center justify-center">
          <Users className="w-6 h-6" />
        </div>
        {error ? (
          <p className="text-sm font-semibold text-rose-600">{error}</p>
        ) : target ? (
          <>
            <h1 className="text-base font-extrabold text-slate-900">
              {target.rotator_title}
            </h1>
            <p className="text-xs text-slate-600">
              Redirecionando você para a vaga livre em <strong>{target.group_name}</strong>...
            </p>
            {safeHref && (
              <a
                href={safeHref}
                className="press-feedback w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                Entrar no Grupo Agora
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </>
        ) : (
          <DotMatrixLoader label="Buscando vaga disponível nos grupos..." />
        )}
      </div>
    </div>
  );
}
