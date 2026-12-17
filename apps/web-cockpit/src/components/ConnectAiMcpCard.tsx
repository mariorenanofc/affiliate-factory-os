"use client";

import React, { useState } from "react";
import {
  Bot,
  Check,
  Chrome,
  Copy,
  ExternalLink,
  KeyRound,
  MessageSquare,
  Sparkles,
} from "lucide-react";
import { API_BASE, apiFetch } from "../lib/api";
import { extrairMensagemErro } from "../lib/sanitization";
import { SectionCard } from "./ui/UiPrimitives";

interface ConnectAiMcpCardProps {
  tokenPreview: string;
  freshToken: string;
  onTokenRotated: (token: string, preview: string) => void;
  onNotify: (msg: string) => void;
}

export function ConnectAiMcpCard({
  tokenPreview,
  freshToken,
  onTokenRotated,
  onNotify,
}: ConnectAiMcpCardProps) {
  const [aiApp, setAiApp] = useState<"claude" | "chatgpt" | "muse">("muse");
  const [copiedUrl, setCopiedUrl] = useState<boolean>(false);
  const [rotating, setRotating] = useState<boolean>(false);

  const fullMcpUrl = freshToken
    ? `${API_BASE}/mcp?token=${freshToken}`
    : `${API_BASE}/mcp`;

  const handleCopyAddress = async () => {
    try {
      await navigator.clipboard.writeText(fullMcpUrl);
      setCopiedUrl(true);
      onNotify(
        freshToken
          ? "Endereço MCP completo (com token) copiado!"
          : "Endereço MCP copiado! Se usar na nuvem, gere o Token abaixo."
      );
      window.setTimeout(() => setCopiedUrl(false), 2200);
    } catch {
      onNotify("Não foi possível copiar automaticamente.");
    }
  };

  const handleGenerateTokenUrl = async () => {
    setRotating(true);
    try {
      const res = await apiFetch<{ token: string; token_preview: string }>(
        "/api/mcp/rotate-token",
        { method: "POST" }
      );
      onTokenRotated(res.token, res.token_preview);
      await navigator.clipboard.writeText(`${API_BASE}/mcp?token=${res.token}`);
      setCopiedUrl(true);
      onNotify("Token gerado e URL completa copiada para colar na sua IA!");
      window.setTimeout(() => setCopiedUrl(false), 2500);
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setRotating(false);
    }
  };

  return (
    <div className="space-y-5">
      <SectionCard className="space-y-5">
        <div className="space-y-1">
          <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-commerce-orange" />
            Conectar IA Externa (Claude, ChatGPT ou Muse)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Conecte uma vez e peça em português: a IA busca ofertas na sua Shopee API, gera Stories/Textos e agenda envios usando seus links.
          </p>
        </div>

        {/* Abas dos 3 Assistentes */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
          {(
            [
              { id: "muse", label: "Muse (Meta)", icon: Bot },
              { id: "claude", label: "Claude", icon: Sparkles },
              { id: "chatgpt", label: "ChatGPT", icon: MessageSquare },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = aiApp === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setAiApp(tab.id)}
                className={`press-feedback px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition ${
                  active
                    ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-sm"
                    : "bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800"
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? "text-commerce-orange" : ""}`} />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="grid lg:grid-cols-12 gap-5 items-start">
          {/* Passos 1, 2, 3 */}
          <div className="lg:col-span-7 space-y-4">
            {/* Passo 1 */}
            <div className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-commerce-orange text-white text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                1
              </span>
              <div className="flex-1 min-w-0 space-y-2">
                <div className="text-xs font-extrabold text-slate-900 dark:text-white">
                  Copie o endereço do conector MCP
                </div>
                <div className="flex flex-wrap items-center gap-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-2">
                  <code className="flex-1 min-w-0 text-[11px] font-mono text-commerce-orange truncate px-1.5">
                    {fullMcpUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyAddress()}
                    className="press-feedback shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-commerce-orange hover:bg-orange-700 text-white text-xs font-bold"
                  >
                    {copiedUrl ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Copiado
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copiar endereço
                      </>
                    )}
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <KeyRound className="w-3 h-3 text-emerald-600" />
                    Token atual:{" "}
                    <strong className="font-mono text-slate-700 dark:text-slate-300">
                      {freshToken ? "Pronto na URL acima ✓" : tokenPreview || "Ativo"}
                    </strong>
                  </span>
                  <button
                    type="button"
                    disabled={rotating}
                    onClick={() => void handleGenerateTokenUrl()}
                    className="font-bold text-commerce-orange hover:underline disabled:opacity-50"
                  >
                    {rotating ? "Gerando..." : "Gerar novo Token e copiar URL completa"}
                  </button>
                </div>
              </div>
            </div>

            {/* Passo 2 */}
            <div className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-commerce-orange text-white text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                2
              </span>
              <div className="flex-1 space-y-2 text-xs text-slate-700 dark:text-slate-300">
                <div className="font-extrabold text-slate-900 dark:text-white">
                  {aiApp === "muse"
                    ? "Adicione o conector no Muse (Meta)"
                    : aiApp === "claude"
                    ? "Adicione o conector no Claude"
                    : "Adicione o conector no ChatGPT"}
                </div>

                {aiApp === "muse" && (
                  <ul className="space-y-1 list-disc pl-4 text-xs">
                    <li>
                      No chat do Muse, escreva: <strong>quero adicionar um custom connector</strong>
                    </li>
                    <li>Quando ele perguntar qual serviço, cole o endereço copiado no Passo 1.</li>
                    <li>Confirme a conexão e comece a pedir ofertas ou agendamentos!</li>
                  </ul>
                )}

                {aiApp === "claude" && (
                  <div className="space-y-2">
                    <ul className="space-y-1 list-disc pl-4 text-xs">
                      <li>Clique em <strong>Adicionar conector personalizado</strong>.</li>
                      <li>Dê o nome <strong>Affiliate Factory OS</strong> e cole o endereço do Passo 1.</li>
                      <li>Clique em <strong>Adicionar</strong> e depois em <strong>Conectar</strong>.</li>
                    </ul>
                    <a
                      href="https://claude.ai/settings/connectors"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="press-feedback inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold"
                    >
                      Abrir conectores do Claude
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}

                {aiApp === "chatgpt" && (
                  <ul className="space-y-1 list-disc pl-4 text-xs">
                    <li>
                      No app do ChatGPT, abra <strong>Settings → Plugins → MCPs</strong>.
                    </li>
                    <li>
                      Clique em <strong>Add → Add MCP server</strong>, escolha tipo <strong>Streamable HTTP</strong> e cole o endereço do Passo 1.
                    </li>
                    <li>Salve e clique em <strong>Authenticate / Connect</strong>.</li>
                  </ul>
                )}
              </div>
            </div>

            {/* Passo 3 */}
            <div className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-commerce-orange text-white text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                3
              </span>
              <div className="space-y-1 text-xs">
                <div className="font-extrabold text-slate-900 dark:text-white">
                  Peça em português o que quiser automatizar
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  Ferramentas prontas: <code>search_hot_offers</code>,{" "}
                  <code>generate_promotion</code>, <code>schedule_dispatch</code> e{" "}
                  <code>get_reports_summary</code>.
                </p>
              </div>
            </div>
          </div>

          {/* Cartão Visual Contextual à Direita */}
          <div className="lg:col-span-5 bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col items-center text-center space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-orange-100 dark:bg-orange-950/60 text-commerce-orange flex items-center justify-center">
              {aiApp === "muse" ? (
                <Bot className="w-7 h-7" />
              ) : aiApp === "claude" ? (
                <Sparkles className="w-7 h-7" />
              ) : (
                <MessageSquare className="w-7 h-7" />
              )}
            </div>
            <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-4 py-3 shadow-xs text-xs space-y-1 w-full">
              <div className="text-[11px] font-bold text-slate-500">
                {aiApp === "muse"
                  ? "Escreva no Muse:"
                  : aiApp === "claude"
                  ? "Exemplo de pedido no Claude:"
                  : "Exemplo de pedido no ChatGPT:"}
              </div>
              <div className="font-extrabold text-commerce-orange">
                {aiApp === "muse"
                  ? '"quero adicionar um custom connector"'
                  : '"Busque 3 ofertas da Shopee até R$ 100 e agende para hoje"'}
              </div>
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              {aiApp === "muse"
                ? "O Muse conecta direto pela própria conversa, sem tela complexa de configurações."
                : "Depois de conectado, basta colar links ou pedir pesquisas de produtos na conversa."}
            </p>
          </div>
        </div>
      </SectionCard>

      {/* Extensão do Chrome */}
      <SectionCard className="space-y-3">
        <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
          <Chrome className="w-4 h-4 text-commerce-orange" />
          Extensão do Chrome (Capturador 1-Clique)
        </h3>
        <p className="text-xs text-slate-600 dark:text-slate-300">
          Capture qualquer produto direto da aba da Shopee ou Mercado Livre sem sair da loja. Pasta da extensão:{" "}
          <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
            affiliate-factory-os/apps/chrome-extension
          </code>
        </p>
        <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1 list-decimal pl-4">
          <li>Abra <code>chrome://extensions</code> no Google Chrome e ative <strong>Modo do desenvolvedor</strong>.</li>
          <li>Clique em <strong>Carregar sem compactação</strong> e selecione a pasta <code>apps/chrome-extension</code>.</li>
        </ol>
      </SectionCard>
    </div>
  );
}
