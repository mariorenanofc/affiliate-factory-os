import type { Metadata } from "next";
import { RedirectToOffer } from "./RedirectToOffer";

export const dynamic = "force-dynamic";

interface ProductRecord {
  id: number;
  title: string;
  price: number;
  platform: string;
  affiliate_url: string;
  original_url: string;
  image_url?: string;
}

function getServerApiBase(): string {
  return (
    process.env.NEXT_API_BASE ||
    process.env.NEXT_PUBLIC_API_BASE ||
    process.env.NEXT_PUBLIC_API_URL ||
    "https://affiliate-factory-api.onrender.com"
  ).replace(/\/+$/, "");
}

function resolveImageUrl(raw: string | undefined, apiBase: string): string {
  if (!raw) return "";
  if (raw.startsWith("http://") || raw.startsWith("https://")) return raw;
  return `${apiBase}${raw.startsWith("/") ? raw : `/${raw}`}`;
}

async function fetchProductById(id: string): Promise<ProductRecord | null> {
  const apiBase = getServerApiBase();
  try {
    const res = await fetch(`${apiBase}/api/products`, {
      cache: "no-store",
    });
    if (!res.ok) return null;
    const list = (await res.json()) as ProductRecord[];
    if (!Array.isArray(list)) return null;
    return list.find((p) => String(p.id) === String(id)) || null;
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const prod = await fetchProductById(id);
  if (!prod) {
    return {
      title: "Achadinhos & Ofertas VIP | Affiliate Factory",
      description: "Confira esta oferta selecionada com desconto.",
    };
  }

  const priceNum = Number(prod.price || 0);
  const priceText =
    priceNum > 0 ? `Por R$ ${priceNum.toFixed(2).replace(".", ",")}` : "Oferta Imperdível";
  const ogTitle = `🔥 ${prod.title} — ${priceText}`;
  const ogDesc = `Aproveite antes que acabe! Toque para abrir na loja oficial (${
    prod.platform === "mercadolivre" ? "Mercado Livre" : "Shopee"
  }).`;
  const imgUrl = resolveImageUrl(prod.image_url, getServerApiBase());

  return {
    title: ogTitle,
    description: ogDesc,
    openGraph: {
      title: ogTitle,
      description: ogDesc,
      type: "website",
      images: imgUrl ? [{ url: imgUrl, width: 800, height: 800, alt: prod.title }] : [],
    },
    twitter: {
      card: imgUrl ? "summary_large_image" : "summary",
      title: ogTitle,
      description: ogDesc,
      images: imgUrl ? [imgUrl] : [],
    },
  };
}

export default async function OfferBridgePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const prod = await fetchProductById(id);
  const apiBase = getServerApiBase();
  const targetUrl = prod?.affiliate_url || prod?.original_url || "https://affiliatefactory.vercel.app/ofertas";
  const priceNum = Number(prod?.price || 0);
  const priceText =
    priceNum > 0 ? `Por R$ ${priceNum.toFixed(2).replace(".", ",")}` : "";
  const imgUrl = resolveImageUrl(prod?.image_url, apiBase);

  return (
    <RedirectToOffer
      affiliateUrl={targetUrl}
      title={prod?.title || "Oferta Selecionada"}
      priceText={priceText}
      imageUrl={imgUrl}
    />
  );
}
