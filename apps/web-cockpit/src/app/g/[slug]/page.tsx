import type { Metadata } from "next";
import { GroupLandingClient } from "./GroupLandingClient";

export async function generateMetadata(): Promise<Metadata> {
  const title = "Achadinhos & Ofertas VIP — Grupo gratuito no WhatsApp";
  const description =
    "Receba achadinhos selecionados de casa, cozinha e utilidades (quase tudo até R$ 100) direto no seu WhatsApp. 100% gratuito e sem spam.";
  const ogImage = "https://affiliatefactory.vercel.app/images/ofertas-vip-banner.jpg";

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      images: [{ url: ogImage, width: 1024, height: 1024, alt: title }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImage],
    },
  };
}

export default async function PublicGroupRotatorPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const metaPixelId = (
    process.env.NEXT_META_PIXEL_ID ||
    process.env.META_PIXEL_ID ||
    ""
  ).trim();
  return <GroupLandingClient slug={slug} metaPixelId={metaPixelId} />;
}
