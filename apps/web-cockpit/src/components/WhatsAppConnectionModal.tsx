"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, QrCode, RefreshCw, ServerOff, Smartphone, X } from "lucide-react";
import { apiFetch } from "../lib/api";
import { extrairMensagemErro, formatarDataPTBR } from "../lib/sanitization";

export interface WaWorkerStatusData {
  configured: boolean;
  wa_worker_url_set: boolean;
  state: string;
  phone: string;
  qr_data_url: string;
  last_heartbeat: string;
  last_error: string;
  alert: string;
  groups: Array<{ jid: string; subject: string; participants: number }>;
}

interface WhatsAppConnectionModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (msg: string) => void;
  onStatusUpdated?: (st: WaWorkerStatusData) => void;
}

export function WhatsAppConnectionModal({
  open,
  onClose,
  onNotify,
  onStatusUpdated,
}: WhatsAppConnectionModalProps) {
  const [status, setStatus] = useState<WaWorkerStatusData | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");

  const fetchStatus = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await apiFetch<WaWorkerStatusData>("/api/whatsapp-worker/status");
      setStatus(res);
      onStatusUpdated?.(res);
    } catch (err: unknown) {
      setErrorMsg(extrairMensagemErro(err));
    } finally {
      setLoading(false);
    }
  }, [onStatusUpdated]);

  useEffect(() => {
    if (!open) return;
    void fetchStatus();
  }, [open, fetchStatus]);

  // Atualiza automaticamente a cada 3s enquanto aguarda leitura do QR Code
  useEffect(() => {
    if (!open || status?.state !== "qr_ready") return;
    const timer = window.setInterval(() => {
      void fetchStatus();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [open, status?.state, fetchStatus]);

  if (!open) return null;

  const runAction = async (action: "reconnect" | "logout") => {
    setBusy(true);
    try {
      await apiFetch("/api/whatsapp-worker/action", {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      onNotify(
        action === "logout"
          ? "Novo QR Code solicitado. Aguarde alguns segundos..."
          : "Reconexão iniciada."
      );
      await fetchStatus();
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-orange-500" />
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              Conectar WhatsApp do Grupo
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/20 p-3 text-xs text-rose-400 flex items-center justify-between gap-2">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => void fetchStatus()}
              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold cursor-pointer shrink-0"
            >
              Tentar novamente
            </button>
          </div>
        )}

        {loading && !status ? (
          <div className="text-xs text-slate-500 py-4">Verificando conexão do WhatsApp...</div>
        ) : status ? (
          <div className="space-y-4 text-xs">
            {/* Status visível */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[11px] text-slate-500">Estado da instância no servidor</div>
                <div className="text-sm font-extrabold flex items-center gap-1.5 mt-0.5">
                  {status.state === "connected" ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                      <span className="text-emerald-500">Conectado ({status.phone || "Business"})</span>
                    </>
                  ) : status.state === "qr_ready" ? (
                    <>
                      <QrCode className="w-4 h-4 text-amber-500" />
                      <span className="text-amber-500">Aguardando pareamento por QR Code</span>
                    </>
                  ) : !status.wa_worker_url_set ? (
                    <>
                      <ServerOff className="w-4 h-4 text-slate-400" />
                      <span>Modo Manual pela Extensão Chrome (servidor 24h ainda não ativado)</span>
                    </>
                  ) : (
                    <span className="text-rose-400">Desconectado</span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Último sinal (heartbeat):{" "}
                  {status.last_heartbeat ? formatarDataPTBR(status.last_heartbeat) : "Ainda não conectado"}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void fetchStatus()}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Atualizar
              </button>
            </div>

            {status.alert && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/20 p-3 text-rose-400 font-semibold">
                {status.alert}
              </div>
            )}

            {/* Caso A: QR Code pronto para parear */}
            {status.state === "qr_ready" && status.qr_data_url && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-950/10 p-4 flex flex-col sm:flex-row items-center gap-4">
                <img
                  src={status.qr_data_url}
                  alt="QR Code WhatsApp"
                  className="w-44 h-44 rounded-xl bg-white p-1.5 shrink-0"
                />
                <div className="space-y-1.5">
                  <div className="font-extrabold text-amber-400">
                    Escaneie agora no celular:
                  </div>
                  <p>1. Abra seu <strong>WhatsApp Business dedicado</strong>.</p>
                  <p>2. Toque em <strong>Aparelhos conectados → Conectar aparelho</strong>.</p>
                  <p>3. Aponte a câmera para este QR Code. Esta tela confirma automaticamente assim que parear.</p>
                </div>
              </div>
            )}

            {/* Caso B: VM ainda não provisionada (WA_WORKER_URL ausente) */}
            {!status.wa_worker_url_set && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3.5 space-y-2">
                <div className="font-extrabold text-slate-900 dark:text-white">
                  Modo atual: Postagem manual pela Extensão Chrome no seu PC
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  Enquanto o servidor 24h não estiver ligado, você já pode publicar normalmente pela extensão Chrome no WhatsApp Web aberto no PC.
                </p>
                <div className="font-bold text-orange-500 pt-1">
                  O que falta para liberar o QR Code e rodar 24h sem PC ligado:
                </div>
                <ol className="list-decimal pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                  <li>Subir o serviço <code>services/whatsapp-worker</code> em uma VM sempre ligada (ex.: Oracle Cloud Grátis ou VPS ~US$ 4/mês).</li>
                  <li>Adicionar <code>WA_WORKER_URL</code> e <code>WA_WORKER_SECRET</code> no <code>.env</code> do servidor da API.</li>
                </ol>
              </div>
            )}

            {/* Botões de ação quando o Worker está provisionado */}
            {status.wa_worker_url_set && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction("logout")}
                  className="px-4 py-2 rounded-xl bg-orange-600 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <QrCode className="w-4 h-4" /> Conectar por QR Code
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction("reconnect")}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold cursor-pointer"
                >
                  Reconectar / Testar
                </button>
              </div>
            )}

            <div className="text-[11px] text-slate-500 border-t border-slate-200 dark:border-slate-800 pt-2.5">
              Aviso: automação não oficial (Baileys) reduz risco com travas anti-ban (45 min, 08h–22h), mas não elimina. Use número WhatsApp Business dedicado e ADM reserva.
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
