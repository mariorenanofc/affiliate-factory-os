import React from "react";
import {
  AbsoluteFill,
  Audio,
  Img,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

export interface CaptionPhrase {
  text: string;
  start: number;
  end: number;
}

export interface ProductPromoProps {
  productTitle: string;
  hook: string;
  cutoutUrl?: string;
  sceneUrl?: string;
  audioUrl?: string;
  captions: CaptionPhrase[];
  dmKeyword?: string;
  showSafeZoneGuides?: boolean;
  accentColor?: string;
}

export const ProductPromoVertical: React.FC<ProductPromoProps> = ({
  productTitle,
  hook,
  cutoutUrl,
  sceneUrl,
  audioUrl,
  captions = [],
  dmKeyword = "QUERO",
  showSafeZoneGuides = false,
  accentColor = "#f97316",
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const currentSec = frame / fps;

  // Animação suave contínua de câmera (Ken Burns + flutuação orgânica)
  const bgScale = interpolate(frame, [0, durationInFrames], [1.0, 1.1], {
    extrapolateRight: "clamp",
  });

  const productEntrance = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 90 },
  });

  const floatY = Math.sin(frame / 18) * 12;

  const hookOpacity = interpolate(frame, [0, 8, 92, 108], [0, 1, 1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const activeCaption = captions.find(
    (c) => currentSec >= c.start && currentSec <= c.end + 0.08
  );

  const ctaStartFrame = Math.max(0, durationInFrames - Math.round(fps * 2.8));
  const showEndCta = frame >= ctaStartFrame;
  const ctaScale = spring({
    frame: Math.max(0, frame - ctaStartFrame),
    fps,
    config: { damping: 12, stiffness: 120 },
  });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: "#0d121f",
        fontFamily: "Inter, Arial, sans-serif",
        overflow: "hidden",
      }}
    >
      {/* Camada 1: Cenário de Fundo 9:16 */}
      {sceneUrl ? (
        <AbsoluteFill style={{ transform: `scale(${bgScale})` }}>
          <Img
            src={sceneUrl}
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        </AbsoluteFill>
      ) : (
        <AbsoluteFill
          style={{
            background: `radial-gradient(circle at 50% 42%, ${accentColor}38 0%, #111827 52%, #070b14 100%)`,
            transform: `scale(${bgScale})`,
          }}
        />
      )}

      {/* Caso não haja sceneUrl composto, renderiza o recorte PNG fiel flutuando */}
      {!sceneUrl && cutoutUrl && (
        <div
          style={{
            position: "absolute",
            top: 390,
            left: 150,
            width: 780,
            height: 780,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            transform: `scale(${0.86 + productEntrance * 0.14}) translateY(${floatY}px)`,
            filter: "drop-shadow(0px 32px 40px rgba(0,0,0,0.65))",
          }}
        >
          <Img
            src={cutoutUrl}
            style={{
              maxWidth: "100%",
              maxHeight: "100%",
              objectFit: "contain",
            }}
          />
        </div>
      )}

      {/* Camada 2: Gancho de Retenção nos primeiros 3.5s (Topo Safe-Zone) */}
      {hook && hookOpacity > 0.02 && (
        <div
          style={{
            position: "absolute",
            top: 175,
            left: 90,
            right: 90,
            display: "flex",
            justifyContent: "center",
            opacity: hookOpacity,
          }}
        >
          <div
            style={{
              backgroundColor: "rgba(12, 16, 28, 0.88)",
              border: `3px solid ${accentColor}`,
              borderRadius: 28,
              padding: "22px 34px",
              boxShadow: "0 18px 40px rgba(0,0,0,0.5)",
              textAlign: "center",
            }}
          >
            <span
              style={{
                color: "#ffffff",
                fontSize: 44,
                fontWeight: 800,
                lineHeight: 1.22,
                letterSpacing: -0.5,
              }}
            >
              {hook}
            </span>
          </div>
        </div>
      )}

      {/* Camada 3: Legendas Dinâmicas Sincronizadas na SAFE ZONE (Shopee Vídeo + ML Clips) */}
      {activeCaption && (
        <div
          style={{
            position: "absolute",
            bottom: 430,
            left: 110,
            right: 175,
            display: "flex",
            justifyContent: "center",
            textAlign: "center",
          }}
        >
          <div
            style={{
              backgroundColor: "rgba(10, 12, 20, 0.78)",
              padding: "18px 30px",
              borderRadius: 22,
              borderBottom: `5px solid ${accentColor}`,
            }}
          >
            <span
              style={{
                color: "#ffffff",
                fontSize: 52,
                fontWeight: 900,
                textTransform: "uppercase",
                lineHeight: 1.18,
                textShadow: "0 4px 14px rgba(0,0,0,0.9)",
              }}
            >
              {activeCaption.text}
            </span>
          </div>
        </div>
      )}

      {/* Camada 4: CTA Final Neutro Aprovado em Múltiplos Canais */}
      {showEndCta && (
        <div
          style={{
            position: "absolute",
            bottom: 315,
            left: 110,
            right: 175,
            display: "flex",
            justifyContent: "center",
            transform: `scale(${ctaScale})`,
          }}
        >
          <div
            style={{
              background: `linear-gradient(90deg, ${accentColor}, #ec4899)`,
              padding: "16px 32px",
              borderRadius: 999,
              boxShadow: "0 12px 30px rgba(0,0,0,0.45)",
            }}
          >
            <span
              style={{
                color: "#fff",
                fontSize: 34,
                fontWeight: 800,
                letterSpacing: 0.4,
              }}
            >
              👇 Toque no produto ou comente {dmKeyword}
            </span>
          </div>
        </div>
      )}

      {/* Guias Visuais Opcionais de Auditoria de Safe-Zone (Apenas Preview no Cockpit!) */}
      {showSafeZoneGuides && (
        <>
          <div
            style={{
              position: "absolute",
              right: 0,
              top: 620,
              bottom: 280,
              width: 155,
              backgroundColor: "rgba(239, 68, 68, 0.22)",
              borderLeft: "2px dashed rgba(239, 68, 68, 0.8)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <span
              style={{
                color: "#fca5a5",
                fontSize: 22,
                fontWeight: 700,
                writingMode: "vertical-rl",
              }}
            >
              ZONA BOTÕES APP (LIVRE)
            </span>
          </div>
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              height: 280,
              backgroundColor: "rgba(239, 68, 68, 0.22)",
              borderTop: "2px dashed rgba(239, 68, 68, 0.8)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <span style={{ color: "#fca5a5", fontSize: 24, fontWeight: 700 }}>
              ZONA CARD DO PRODUTO / DESCRIÇÃO (LIVRE — {productTitle.slice(0, 26)}...)
            </span>
          </div>
        </>
      )}

      {/* Áudio Neural Sincronizado */}
      {audioUrl ? <Audio src={audioUrl} /> : null}
    </AbsoluteFill>
  );
};
