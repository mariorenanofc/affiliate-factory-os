import React from "react";
import { Composition } from "remotion";
import { ProductAd, type ProductAdProps } from "./ProductAd";

const defaultProps: ProductAdProps = {
  productTitle: "Produto Destaque Shopee",
  nicheLabel: "Utilidades",
  hook: "Olha como esse item facilita sua rotina!",
  priceLabel: "Oferta Ativa",
  ratingLabel: "5.0 ★ Validado",
  ctaLabel: "Toca na sacolinha laranja 👇",
  imageDataUrl: "",
  audioUrl: "",
  captions: [],
  cutTimesSec: [2.8, 5.6, 8.4],
  durationSec: 14,
  accentColor: "#f97316",
};

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="ProductAd"
      component={ProductAd}
      durationInFrames={420}
      fps={30}
      width={1080}
      height={1920}
      defaultProps={defaultProps}
      calculateMetadata={({ props }) => {
        const dur = Math.max(10, Math.min(45, Number(props.durationSec || 14)));
        return {
          durationInFrames: Math.ceil(dur * 30),
          fps: 30,
          width: 1080,
          height: 1920,
        };
      }}
    />
  );
};
