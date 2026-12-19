/**
 * Utilitários estritos de segurança, sanitização Anti-XSS e mensagens humanizadas em português
 * Conforme diretrizes mandatórias de AGENTS.md (Zero Any Policy).
 */

export function sanitizarTextoLivre(entrada: string, limite = 320): string {
  if (!entrada) return "";
  return entrada
    .replace(/<[^>]*>/g, "")
    .replace(/javascript:|data:|vbscript:/gi, "")
    .replace(/\$\{[^}]*\}|\{\{[^}]*\}\}|\b\d+\s*\*\s*\{[^}]*\}/g, "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limite);
}

export function sanitizarNumeroSeguro(
  valor: unknown,
  min = 0,
  max = 1000000,
  casasDecimais = 2
): number {
  const num = typeof valor === "number" ? valor : Number(String(valor ?? "").replace(",", "."));
  if (!Number.isFinite(num)) return min;
  const clamped = Math.min(max, Math.max(min, num));
  const fator = 10 ** casasDecimais;
  return Math.round(clamped * fator) / fator;
}

export function urlSegura(urlBruta?: string): string {
  if (!urlBruta) return "";
  const limpa = urlBruta.trim();
  if (limpa.startsWith("/media/")) return limpa;
  try {
    const parsed = new URL(limpa);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    return "";
  }
  return "";
}

export function extrairMensagemErro(erro: unknown): string {
  if (erro instanceof Error && erro.message) {
    if (
      erro.message.includes("Failed to fetch") ||
      erro.message.includes("NetworkError")
    ) {
      const apiEnv =
        process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_API_BASE || "";
      const isLocal =
        !apiEnv || apiEnv.includes("127.0.0.1") || apiEnv.includes("localhost");
      return isLocal
        ? "Não foi possível conectar ao motor local na porta 8000. Verifique se o serviço Python está ativo e clique em Tentar novamente."
        : "O servidor da API (Render) está acordando ou reiniciando. Aguarde ~15 segundos e clique em Tentar novamente.";
    }
    return erro.message;
  }
  return "Ocorreu uma instabilidade inesperada ao processar sua solicitação. Tente novamente em instantes.";
}

export function formatarMoedaBRL(valor: number): string {
  const safe = Number.isFinite(valor) ? valor : 0;
  return safe.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatarNumeroPTBR(valor: number, casasDecimais = 0): string {
  const safe = Number.isFinite(valor) ? valor : 0;
  return safe.toLocaleString("pt-BR", {
    minimumFractionDigits: casasDecimais,
    maximumFractionDigits: casasDecimais,
  });
}

export function formatarDataPTBR(raw?: string | null, incluirHora = false): string {
  if (!raw) return "—";
  const texto = String(raw).trim();
  if (!texto) return "—";
  if (/^\d{4}$/.test(texto)) return texto;
  const matchMes = texto.match(/^(\d{4})-(\d{2})$/);
  if (matchMes) return `${matchMes[2]}/${matchMes[1]}`;
  const matchDia = texto.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (matchDia) return `${matchDia[3]}/${matchDia[2]}/${matchDia[1]}`;
  const dt = new Date(texto);
  if (Number.isNaN(dt.getTime())) return texto;
  return incluirHora
    ? dt.toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : dt.toLocaleDateString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
}

const DICIONARIO_CONSTANTES_PTBR: Record<string, string> = {
  always_in_vitrine: "Sempre na Vitrine (80%)",
  random_20_no_vitrine: "Fora da Vitrine (20% Estratégico)",
  studio_lifestyle: "Estúdio Lifestyle",
  product_only_flatlay: "Flat-Lay (Somente Produto)",
  remotion_or_ffmpeg: "Motor Local FFmpeg",
  ffmpeg_3shot_studio: "Estúdio 5 Cortes FFmpeg",
  hybrid_flow_ffmpeg: "Fluxo Híbrido (Clipes Reais)",
  omni_viral_remix: "Remix Viral IA",
  opensource_whisper_ollama_remix: "Remix Open Source",
  external_published: "Publicado Externamente",
  ready: "Pronto p/ Postar (Rascunho)",
  published: "Publicado",
  approved: "Aprovado",
  blocked: "Bloqueado",
  review: "Em Revisão",
  shopee: "Shopee",
  mercadolivre: "Mercado Livre",
  pf_autonomo: "Pessoa Física (Autônomo)",
  mei_pj: "MEI / Pessoa Jurídica",
};

export function traduzirConstantePTBR(valor?: string | null): string {
  if (!valor) return "—";
  const chave = String(valor).trim();
  return DICIONARIO_CONSTANTES_PTBR[chave] || chave;
}
