"use client";

import React, { useEffect, useState } from "react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  MessageCircle,
  Sparkles,
  X,
} from "lucide-react";
import type { ProductItem } from "../types/domain";
import { apiFetch, mediaUrl } from "../lib/api";
import { extrairMensagemErro, formatarMoedaBRL } from "../lib/sanitization";
import { DotMatrixLoader } from "./DotMatrixLoader";

interface StoryAssetResponse {
  ok: boolean;
  story_url: string;
  dispatch_text: string;
}

interface StoryDispatchModalProps {
  product: ProductItem;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

export function StoryDispatchModal({
  product,
  onClose,
  onNotify,
}: StoryDispatchModalProps) {
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [storyUrl, setStoryUrl] = useState<string>("");
  const [dispatchText, setDispatchText] = useState<string>("");
  const [copied, setCopied] = useState<boolean>(false);

  const generateStory = async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await apiFetch<StoryAssetResponse>(
        `/api/products/${product.id}/story`,
        { method: "POST" }
      );
      setStoryUrl(res.story_url);
      setDispatchText(res.dispatch_text);
    } catch (err: unknown) {
      setErrorMsg(extrairMensagemErro(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void generateStory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.id]);

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(dispatchText);
      setCopied(true);
      onNotify?.("Texto de disparo copiado!");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify?.("Não foi possível copiar automaticamente.");
    }
  };

  const whatsappShareUrl = `https://wa.me/?text=${encodeURIComponent(dispatchText)}`;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl max-w-4xl w-full max-h-[92vh] overflow-hidden shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-commerce-orange">
              <Sparkles className="w-3.5 h-3.5" />
              Story PNG + Texto de Disparo (Estilo Divulgador)
            </span>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white truncate mt-0.5">
              {product.title} • {formatarMoedaBRL(product.price)}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white"
            aria-label="Fechar modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center">
              <DotMatrixLoader label="Gerando arte Story 9:16 + texto de disparo..." />
            </div>
          ) : errorMsg ? (
            <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-2xl p-4 text-center space-y-3">
              <p className="text-xs text-rose-700 dark:text-rose-300 font-semibold">
                {errorMsg}
              </p>
              <button
                type="button"
                onClick={() => void generateStory()}
                className="press-feedback px-4 py-2 rounded-xl bg-commerce-orange text-white text-xs font-bold"
              >
                Tentar novamente
              </button>
            </div>
          ) : (
            <div className="grid md:grid-cols-12 gap-6 items-start">
              {/* Preview Story 9:16 */}
              <div className="md:col-span-5 flex flex-col items-center gap-3">
                <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 shadow-lg bg-slate-950 w-[230px]">
                  {storyUrl && (
                    <img
                      src={mediaUrl(storyUrl)}
                      alt={`Story ${product.title}`}
                      className="w-full h-auto block"
                    />
                  )}
                </div>
                {storyUrl && (
                  <a
                    href={mediaUrl(storyUrl)}
                    download={`story_${product.id}.png`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="press-feedback w-full max-w-[230px] inline-flex items-center justify-center gap-1.5 bg-commerce-orange hover:bg-orange-700 text-white font-bold px-4 py-2.5 rounded-xl text-xs"
                  >
                    <Download className="w-4 h-4" />
                    Baixar Story PNG (9:16)
                  </a>
                )}
              </div>

              {/* Texto de Disparo + Ações */}
              <div className="md:col-span-7 space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-extrabold text-slate-900 dark:text-white">
                      Texto pronto para Grupos (WhatsApp &amp; Telegram)
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleCopyText()}
                      className="press-feedback inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-slate-200"
                    >
                      {copied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          Copiado
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copiar texto
                        </>
                      )}
                    </button>
                  </div>
                  <textarea
                    rows={7}
                    value={dispatchText}
                    onChange={(e) => setDispatchText(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-3.5 text-xs text-slate-800 dark:text-slate-200 leading-relaxed outline-none focus:border-commerce-orange"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <a
                    href={whatsappShareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="press-feedback flex-1 min-w-[180px] inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-4 py-2.5 rounded-xl text-xs"
                  >
                    <MessageCircle className="w-4 h-4" />
                    Enviar no WhatsApp
                  </a>
                  <a
                    href="/ofertas"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="press-feedback inline-flex items-center justify-center gap-1.5 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-bold px-4 py-2.5 rounded-xl text-xs"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-commerce-orange" />
                    Ver na Vitrine (/ofertas)
                  </a>
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  💡 <strong>Dica:</strong> poste a imagem PNG nos Stories do Instagram usando o sticker de <strong>Link</strong> com o seu link de afiliado Shopee, e encaminhe o texto acima nos seus grupos de ofertas.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
