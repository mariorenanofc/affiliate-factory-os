"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Lock, ShieldCheck, ShoppingBag } from "lucide-react";
import { apiFetch } from "../lib/api";
import { extrairMensagemErro } from "../lib/sanitization";

interface AdminLockScreenProps {
  onUnlock: (token: string) => void;
}

export function AdminLockScreen({ onUnlock }: AdminLockScreenProps) {
  const [code, setCode] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) {
      setErrorMsg("Informe seu token de acesso (MCP_ACCESS_TOKEN).");
      return;
    }
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await apiFetch<{ ok: boolean }>("/api/admin/verify-access", {
        method: "POST",
        body: JSON.stringify({ code: code.trim() }),
      });
      if (res.ok) {
        onUnlock(code.trim());
      } else {
        setErrorMsg("Código inválido.");
      }
    } catch (err: unknown) {
      setErrorMsg(extrairMensagemErro(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#0b1120] text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#111827] border border-slate-800 rounded-2xl p-6 space-y-5 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-orange-600/20 border border-orange-500/40 flex items-center justify-center text-orange-400 shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-extrabold text-white">
              Área Restrita — Affiliate Factory
            </h1>
            <p className="text-xs text-slate-400">
              Painel administrativo protegido contra acesso de visitantes.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label
              htmlFor="admin-access-code"
              className="block text-xs font-bold text-slate-300 mb-1.5"
            >
              Token de Segurança (MCP_ACCESS_TOKEN)
            </label>
            <input
              id="admin-access-code"
              name="admin-access-code"
              type="password"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Cole seu token de acesso..."
              autoComplete="current-password"
              className="w-full bg-[#0b1120] border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-orange-500"
            />
          </div>

          {errorMsg && (
            <p className="text-xs font-semibold text-rose-400 bg-rose-950/40 border border-rose-800/60 rounded-xl px-3 py-2">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-xl bg-orange-600 hover:bg-orange-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition"
          >
            <ShieldCheck className="w-4 h-4" />
            {loading ? "Verificando..." : "Desbloquear Painel"}
          </button>
        </form>

        <div className="pt-3 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
          <span>É visitante procurando ofertas?</span>
          <Link
            href="/ofertas"
            className="inline-flex items-center gap-1 font-bold text-orange-400 hover:text-orange-300"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            Ver Vitrine
          </Link>
        </div>
      </div>
    </main>
  );
}
