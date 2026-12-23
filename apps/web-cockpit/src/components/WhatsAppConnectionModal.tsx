"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, QrCode, RefreshCw, ServerOff, Smartphone, X } from "lucide-react";
import { apiFetch } from "../lib/api";
import { extrairMensagemErro, formatarDataPTBR } from "../lib/sanitization";

export interface WaWorkerStatusData {
  configured: boolean;
  wa_worker_url_set: boolean;
  state: string;
  phone: string;
  qr_data_url: string;
  qr_generated_at?: string;
  qr_expires_at?: string;
  qr_age_seconds?: number | null;
  qr_sequence?: number;
  last_heartbeat: string;
  heartbeat_age_seconds?: number | null;
  data_source?: string;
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

const BACKOFF_STEPS_MS = [3000, 5000, 10000, 15000];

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
  const [backoffSec, setBackoffSec] = useState<number>(0);

  const inFlightRef = useRef<boolean>(false);
  const pollTimerRef = useRef<number | null>(null);
  const errorCountRef = useRef<number>(0);
  const lastStateRef = useRef<string>("");
  const lastErrorShownRef = useRef<string>("");
  const onStatusUpdatedRef = useRef(onStatusUpdated);
  onStatusUpdatedRef.current = onStatusUpdated;

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const fetchStatus = useCallback(
    async (isManual = false) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      if (isManual) setLoading(true);

      let nextDelayMs: number | null = null;
      try {
        const res = await apiFetch<WaWorkerStatusData>("/api/whatsapp-worker/status");
        errorCountRef.current = 0;
        lastErrorShownRef.current = "";
        setErrorMsg("");
        setBackoffSec(0);
        setStatus(res);

        // Só avisa o componente pai em transição relevante de estado (quebra loop de re-render)
        if (lastStateRef.current !== res.state) {
          lastStateRef.current = res.state;
          onStatusUpdatedRef.current?.(res);
        }

        if (res.state === "qr_ready" || res.state === "connecting") {
          nextDelayMs = 3000;
        }
      } catch (err: unknown) {
        const msg = extrairMensagemErro(err);
        const stepIdx = Math.min(errorCountRef.current, BACKOFF_STEPS_MS.length - 1);
        nextDelayMs = BACKOFF_STEPS_MS[stepIdx];
        errorCountRef.current += 1;
        setBackoffSec(Math.round(nextDelayMs / 1000));
        if (lastErrorShownRef.current !== msg) {
          lastErrorShownRef.current = msg;
          setErrorMsg(msg);
        }
      } finally {
        inFlightRef.current = false;
        setLoading(false);
      }

      if (nextDelayMs !== null) {
        clearPollTimer();
        pollTimerRef.current = window.setTimeout(() => {
          void fetchStatus(false);
        }, nextDelayMs);
      }
    },
    [clearPollTimer]
  );

  useEffect(() => {
    if (!open) {
      clearPollTimer();
      return;
    }
    void fetchStatus(true);
    return () => {
      clearPollTimer();
    };
  }, [open, fetchStatus, clearPollTimer]);

  if (!open) return null;

  const handleClose = () => {
    clearPollTimer();
    if (status) {
      onStatusUpdatedRef.current?.(status);
    }
    onClose();
  };

  const runAction = async (action: "reconnect" | "logout") => {
    if (busy) return;
    if (
      action === "logout" &&
      (status?.state === "connected" || status?.state === "qr_ready")
    ) {
      const confirmed = window.confirm(
        "Isso vai encerrar a sessão atual do WhatsApp e gerar um novo QR Code. Deseja continuar?"
      );
      if (!confirmed) return;
    }
    setBusy(true);
    clearPollTimer();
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
      await fetchStatus(true);
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  const qrAge = typeof status?.qr_age_seconds === "number" ? status.qr_age_seconds : null;
  const isQrExpired =
    status?.state === "qr_ready" &&
    ((qrAge !== null && qrAge >= 45) ||
      Boolean(status?.qr_expires_at && Date.parse(status.qr_expires_at) <= Date.now()));
  const hbAge =
    typeof status?.heartbeat_age_seconds === "number" ? status.heartbeat_age_seconds : null;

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
            onClick={handleClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/20 p-3 text-xs text-rose-400 flex items-center justify-between gap-2">
            <span>
              {errorMsg}
              {backoffSec > 0 ? ` (nova tentativa em ${backoffSec}s)` : ""}
            </span>
            <button
              type="button"
              onClick={() => {
                clearPollTimer();
                void fetchStatus(true);
              }}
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
                  {status.last_heartbeat
                    ? `${formatarDataPTBR(status.last_heartbeat)}${hbAge !== null ? ` (há ${hbAge}s)` : ""}`
                    : "Ainda não conectado"}
                </div>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  clearPollTimer();
                  void fetchStatus(true);
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Atualizar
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
                <div className="relative w-44 h-44 shrink-0">
                  <img
                    src={status.qr_data_url}
                    alt="QR Code WhatsApp"
                    className={`w-44 h-44 rounded-xl bg-white p-1.5 ${isQrExpired || errorMsg ? "opacity-30" : ""}`}
                  />
                  {isQrExpired && (
                    <div className="absolute inset-0 rounded-xl bg-black/75 flex items-center justify-center p-2 text-center text-[11px] font-extrabold text-amber-300">
                      QR expirado — gerando outro
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <div className="font-extrabold text-amber-400">
                    Escaneie agora no celular
                    {qrAge !== null ? ` (QR gerado há ${qrAge}s)` : ""}:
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
                  <li>Subir o serviço <code>services/whatsapp-worker</code> em uma VM sempre ligada.</li>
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
                  className="px-4 py-2 rounded-xl bg-orange-600 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <QrCode className="w-4 h-4" /> Gerar novo QR (encerra a sessão atual)
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction("reconnect")}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold cursor-pointer disabled:opacity-50"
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
