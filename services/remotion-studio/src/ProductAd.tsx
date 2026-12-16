import React from "react";
import {
  AbsoluteFill,
  Audio,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

export type CaptionPhrase = {
  text: string;
  start: number;
  end: number;
};

export type ProductAdProps = {
  productTitle: string;
  nicheLabel: string;
  hook: string;
  priceLabel: string;
  ratingLabel: string;
  ctaLabel: string;
  imageDataUrl: string;
  audioUrl: string;
  captions: CaptionPhrase[];
  cutTimesSec: number[];
  durationSec: number;
  accentColor: string;
};

export const ProductAd: React.FC<ProductAdProps> = ({
  productTitle,
  nicheLabel,
  hook,
  priceLabel,
  ratingLabel,
  ctaLabel,
  imageDataUrl,
  audioUrl,
  captions,
  cutTimesSec,
  durationSec,
  accentColor = "#f97316",
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const t = frame / fps;

  // Calcula em qual cena (0..3) estamos com base nas batidas detectadas pelo Librosa
  const cuts = cutTimesSec.length > 0 ? cutTimesSec : [3.0, 6.2, 9.6];
  let sceneIdx = 0;
  for (let i = 0; i < cuts.length; i++) {
    if (t >= cuts[i]) sceneIdx = i + 1;
  }
  const sceneStartSec = sceneIdx === 0 ? 0 : cuts[sceneIdx - 1];
  const sceneLocalFrames = Math.max(0, Math.round((t - sceneStartSec) * fps));

  // Motion Design Skill: entradas com física spring + easing suave por cena
  const scenePunch = spring({
    frame: sceneLocalFrames,
    fps,
    config: { damping: 14, stiffness: 170, mass: 0.7 },
  });

  const hookEntrance = spring({
    frame,
    fps,
    config: { damping: 13, stiffness: 160 },
  });

  const badgeEntrance = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 15, stiffness: 150 },
  });

  // Coreografia de câmera variada por cena (Zoom-in / Sweep / Detalhe / Pull-back)
  const sceneProgress = Math.min(1, sceneLocalFrames / (fps * 3.2));
  let scale = 1.0;
  let translateX = 0;
  let translateY = 0;
  let rotateDeg = 0;

  if (sceneIdx === 0) {
    scale = interpolate(sceneProgress, [0, 1], [0.96, 1.08]);
    translateY = interpolate(scenePunch, [0, 1], [40, 0]);
  } else if (sceneIdx === 1) {
    scale = interpolate(sceneProgress, [0, 1], [1.14, 1.24]);
    translateX = interpolate(sceneProgress, [0, 1], [-36, 36]);
    rotateDeg = interpolate(sceneProgress, [0, 1], [-1.2, 1.2]);
  } else if (sceneIdx === 2) {
    scale = interpolate(sceneProgress, [0, 1], [1.22, 1.06]);
    translateY = interpolate(sceneProgress, [0, 1], [-28, 24]);
  } else {
    scale = interpolate(sceneProgress, [0, 1], [1.08, 1.0]);
    translateX = 0;
    translateY = interpolate(sceneProgress, [0, 1], [14, -8]);
  }

  const activeCaption = captions.find((c) => t >= c.start && t <= c.end);
  const progressPct = Math.min(100, (frame / Math.max(1, durationInFrames)) * 100);
  const isCtaWindow = t >= Math.max(0, durationSec - 3.6);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: "#0b1120",
        fontFamily: "Inter, Segoe UI, Arial, sans-serif",
        overflow: "hidden",
      }}
    >
      {audioUrl ? (
        <Audio
          src={
            audioUrl.startsWith("http") || audioUrl.startsWith("data:")
              ? audioUrl
              : staticFile(audioUrl)
          }
        />
      ) : null}

      {/* Fundo atmosférico sutil com gradiente da marca */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 50% 42%, ${accentColor}30 0%, #0f172a 58%, #020617 100%)`,
        }}
      />

      {/* Barra de progresso no topo */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          height: 12,
          width: `${progressPct}%`,
          backgroundColor: accentColor,
          zIndex: 40,
        }}
      />

      {/* Card central do Produto com Motion Design (spring + câmera por batida) */}
      <AbsoluteFill
        style={{
          justifyContent: "center",
          alignItems: "center",
          paddingTop: 140,
          paddingBottom: 220,
        }}
      >
        <div
          style={{
            width: 860,
            height: 980,
            borderRadius: 44,
            backgroundColor: "#ffffff",
            boxShadow: "0 30px 90px rgba(0,0,0,0.55)",
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            overflow: "hidden",
            border: `4px solid rgba(255,255,255,0.9)`,
            transform: `translate(${translateX}px, ${translateY}px) scale(${scale}) rotate(${rotateDeg}deg)`,
          }}
        >
          {imageDataUrl ? (
            <Img
              src={imageDataUrl}
              style={{
                width: "92%",
                height: "92%",
                objectFit: "contain",
              }}
            />
          ) : (
            <div style={{ fontSize: 44, fontWeight: 800, color: "#0f172a", padding: 40, textAlign: "center" }}>
              {productTitle}
            </div>
          )}
        </div>
      </AbsoluteFill>

      {/* Safe-Zone Topo: Nicho + Gancho dos primeiros 3.5s */}
      <div
        style={{
          position: "absolute",
          top: 90,
          left: 64,
          right: 64,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 16,
          zIndex: 25,
          transform: `translateY(${interpolate(hookEntrance, [0, 1], [-30, 0])}px)`,
          opacity: interpolate(hookEntrance, [0, 1], [0, 1]),
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            transform: `scale(${badgeEntrance})`,
          }}
        >
          <span
            style={{
              backgroundColor: accentColor,
              color: "#ffffff",
              padding: "10px 24px",
              borderRadius: 999,
              fontSize: 28,
              fontWeight: 800,
              letterSpacing: 0.4,
            }}
          >
            {nicheLabel.toUpperCase()}
          </span>
          <span
            style={{
              backgroundColor: "rgba(15,23,42,0.88)",
              color: "#fde047",
              border: "2px solid rgba(250,204,21,0.5)",
              padding: "10px 22px",
              borderRadius: 999,
              fontSize: 28,
              fontWeight: 800,
            }}
          >
            {ratingLabel}
          </span>
        </div>

        <div
          style={{
            backgroundColor: "rgba(15,23,42,0.92)",
            color: "#ffffff",
            border: `2px solid ${accentColor}`,
            padding: "22px 32px",
            borderRadius: 24,
            fontSize: 42,
            fontWeight: 900,
            lineHeight: 1.2,
            textAlign: "center",
            boxShadow: "0 12px 35px rgba(0,0,0,0.45)",
          }}
        >
          {hook}
        </div>
      </div>

      {/* Selo lateral de oferta / preço (Safe-Zone esquerda) */}
      <div
        style={{
          position: "absolute",
          left: 64,
          bottom: 520,
          backgroundColor: "#16a34a",
          color: "#ffffff",
          padding: "14px 26px",
          borderRadius: 18,
          fontSize: 32,
          fontWeight: 900,
          boxShadow: "0 10px 28px rgba(0,0,0,0.4)",
          transform: `scale(${badgeEntrance})`,
          zIndex: 25,
        }}
      >
        {priceLabel}
      </div>

      {/* Legendas Dinâmicas na Safe-Zone (acima da UI do Shopee Vídeo / Reels) */}
      {activeCaption ? (
        <div
          style={{
            position: "absolute",
            left: 80,
            right: 130,
            bottom: 340,
            display: "flex",
            justifyContent: "center",
            zIndex: 30,
          }}
        >
          <div
            style={{
              backgroundColor: "rgba(10,15,28,0.88)",
              color: "#facc15",
              padding: "18px 30px",
              borderRadius: 22,
              fontSize: 48,
              fontWeight: 900,
              textAlign: "center",
              lineHeight: 1.18,
              textTransform: "uppercase",
              textShadow: "0 4px 12px rgba(0,0,0,0.8)",
              border: "2px solid rgba(255,255,255,0.16)",
            }}
          >
            {activeCaption.text}
          </div>
        </div>
      ) : null}

      {/* CTA animado nos segundos finais */}
      {isCtaWindow ? (
        <div
          style={{
            position: "absolute",
            left: 80,
            right: 120,
            bottom: 220,
            display: "flex",
            justifyContent: "center",
            zIndex: 35,
          }}
        >
          <div
            style={{
              backgroundColor: accentColor,
              color: "#ffffff",
              padding: "18px 34px",
              borderRadius: 999,
              fontSize: 34,
              fontWeight: 900,
              boxShadow: "0 12px 32px rgba(249,115,22,0.45)",
            }}
          >
            {ctaLabel}
          </div>
        </div>
      ) : null}
    </AbsoluteFill>
  );
};
