import React from "react";
import { Composition } from "remotion";
import { ProductPromoVertical, ProductPromoProps } from "./ProductPromoVertical";

const defaultProps: ProductPromoProps = {
  productTitle: "Mini Seladora Portátil Recarregável USB 2 em 1",
  hook: "Por que ninguém falou antes sobre esse achado de cozinha?",
  captions: [
    { text: "OLHA A PRATICIDADE DESSE ACHADO", start: 0.2, end: 2.8 },
    { text: "FECHA QUALQUER PACOTE EM SEGUNDOS", start: 2.9, end: 6.2 },
    { text: "COMPACTO E RECARREGÁVEL VIA USB", start: 6.3, end: 9.2 },
    { text: "TOQUE NO PRODUTO NA TELA!", start: 9.3, end: 11.8 },
  ],
  dmKeyword: "QUERO",
  showSafeZoneGuides: false,
  accentColor: "#f97316",
};

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="ProductPromoVertical"
        component={ProductPromoVertical as unknown as React.FC<Record<string, unknown>>}
        durationInFrames={360}
        fps={30}
        width={1080}
        height={1920}
        defaultProps={defaultProps as unknown as Record<string, unknown>}
      />
    </>
  );
};
