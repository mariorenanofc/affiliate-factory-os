"use client";

import React from "react";
import { Player } from "@remotion/player";
import {
  ProductPromoVertical,
  CaptionPhrase,
} from "../remotion/ProductPromoVertical";

interface RemotionPreviewProps {
  productTitle: string;
  hook: string;
  cutoutUrl?: string;
  sceneUrl?: string;
  audioUrl?: string;
  captions: CaptionPhrase[];
  durationSec: number;
  dmKeyword?: string;
  showSafeZoneGuides: boolean;
}

export const RemotionPreview: React.FC<RemotionPreviewProps> = ({
  productTitle,
  hook,
  cutoutUrl,
  sceneUrl,
  audioUrl,
  captions,
  durationSec,
  dmKeyword = "QUERO",
  showSafeZoneGuides,
}) => {
  const fps = 30;
  const durationInFrames = Math.max(300, Math.round((durationSec || 12) * fps));

  return (
    <div className="rounded-2xl overflow-hidden border border-gray-800 shadow-2xl bg-black mx-auto" style={{ width: 288, height: 512 }}>
      <Player
        component={ProductPromoVertical}
        inputProps={{
          productTitle,
          hook,
          cutoutUrl,
          sceneUrl,
          audioUrl,
          captions,
          dmKeyword,
          showSafeZoneGuides,
          accentColor: "#f97316",
        }}
        durationInFrames={durationInFrames}
        compositionWidth={1080}
        compositionHeight={1920}
        fps={fps}
        style={{ width: 288, height: 512 }}
        controls
        loop
      />
    </div>
  );
};
