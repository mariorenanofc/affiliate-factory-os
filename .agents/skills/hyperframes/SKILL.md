---
name: hyperframes
description: Programmatic agent-native framework to turn HTML, CSS, JavaScript, and GSAP motion code into deterministic MP4 videos, course explainer clips, and animated slides using HeyGen HyperFrames.
---

# 🎬 hyperframes (HeyGen)

Framework agêntico e programático criado pela **HeyGen** que transforma código web padrão (**HTML, CSS, JavaScript, SVG, Canvas e GSAP**) em **vídeos MP4 determinísticos de alta definição (1080p / 4K)**.

Permite que agentes de inteligência artificial escrevam código de animação frontend convencional e o compilem diretamente em vídeos com fidelidade quadro a quadro perfeita, eliminando a necessidade de editores manuais (Premiere, After Effects).

---

## 🎯 1. Casos de Uso no ID Tech LMS

Utilize esta skill sempre que:
- For necessário criar **vídeos curtos explicativos** para a introdução de cada semana do curso (Semanas 1 a 24).
- Precisar gerar **vinhetas animadas institucionais** para a ID Tech (intros de aula, encerramentos, transições de conteúdo).
- Quiser produzir **micro-animações para redes sociais** ou reels divulgando a grade curricular ou novos ciclos de turmas.
- For requisitado um **Certificado Animado em Vídeo** para os alunos celebrarem a formatura nas redes (Instagram, LinkedIn).
- Precisar sincronizar animações de slides com locução ou áudio em MP4.

### Gatilhos de Ativação:
- `"criar vídeo explicativo com código"`
- `"gerar animação em MP4"`
- `"renderizar vídeo a partir de HTML/CSS"`
- `"hyperframes render ..."`
- `"criar vinheta animada da ID Tech"`
- `"vídeo animado para a semana X"`

---

## ⚡ 2. Arquitetura de Renderização Determinística

Diferente de capturas de tela convencionais (que sofrem com oscilações de FPS da máquina), o HyperFrames substitui o relógio do navegador (`performance.now()`, `requestAnimationFrame`) por um relógio virtual determinístico:

```text
┌────────────────────────────────────────────────────────┐
│             Código Web (HTML + CSS + GSAP)            │
│   Timeline do GSAP vinculada ao relógio virtual        │
└───────────────────────────┬────────────────────────────┘
                            │
┌───────────────────────────▼────────────────────────────┐
│              HyperFrames Virtual Time Engine           │
│   Avança exatamente 1/30s ou 1/60s por quadro           │
└───────────────────────────┬────────────────────────────┘
                            │ Snapshot de cada frame
┌───────────────────────────▼────────────────────────────┐
│            Composição de Frames & Áudio (FFmpeg)        │
│   Renderiza MP4 final sem perda ou oscilação de FPS    │
└────────────────────────────────────────────────────────┘
```

---

## 🛠️ 3. Estrutura de um Projeto HyperFrames

Um projeto HyperFrames é composto por uma página web simples contendo a cena e a timeline:

### Exemplo de Estrutura:
```text
videos/
├── intro-aula-01/
│   ├── index.html        # Estrutura visual da cena (Tailwind / CSS)
│   ├── animation.js      # Timeline GSAP controlada
│   ├── assets/           # Logotipos, ícones e fontes da ID Tech
│   └── hyperframes.json  # Configurações de resolução, FPS e duração
```

### `hyperframes.json` (Configuração)
```json
{
  "width": 1920,
  "height": 1080,
  "fps": 60,
  "durationSeconds": 10,
  "output": "output/intro-aula-01.mp4"
}
```

### `animation.js` (Exemplo com GSAP)
```javascript
// A timeline do GSAP roda no relógio determinístico do HyperFrames
import { gsap } from "gsap";

const tl = gsap.timeline({ paused: true });

// Cena 1: Entrada do Logo ID Tech
tl.from("#idtech-logo", {
  duration: 1.2,
  opacity: 0,
  scale: 0.8,
  ease: "power3.out"
});

// Cena 2: Título da Semana e Ementa
tl.from("#lesson-title", {
  duration: 1.0,
  y: 40,
  opacity: 0,
  ease: "back.out(1.7)"
}, "-=0.4");

// Hook de controle do HyperFrames para renderização quadro a quadro
window.__seekFrame = (progress) => {
  tl.progress(progress);
};
```

---

## 🚀 4. Comandos de Renderização e Preview

```bash
# Preview local em tempo real no navegador
npx hyperframes dev ./videos/intro-aula-01

# Renderização do vídeo final em MP4 (Full HD 60fps)
npx hyperframes render ./videos/intro-aula-01 --output ./public/videos/intro-01.mp4

# Renderização com áudio de trilha sonora / narração
npx hyperframes render ./videos/intro-aula-01 --audio ./assets/voiceover.mp3 --output ./public/videos/intro-01-audio.mp4
```

---

## 🎨 5. Diretrizes de Design para Vídeos ID Tech

Ao gerar vídeos para a ID Tech LMS com o HyperFrames, siga rigorosamente a identidade visual institucional:
1. **Paleta de Cores:**
   - Azul Principal: `#0066FF` / `#0052CC`
   - Fundo Dark: `#0B0F19` / `#111827`
   - Ouro Notarial (para certificados): `#D4AF37` / `#B8860B`
   - Branco de Alto Contraste: `#FFFFFF`
2. **Tipografia:**
   - Títulos e Destaques: `Plus Jakarta Sans` ou `Inter` (Sans-serif geométrica limpa).
   - Certificados e Distinções: Fontes serifadas clássicas (`Playfair Display`, `Cinzel`).
3. **Motion Curves:**
   - Utilize transições elegantes com desaceleração elástica (`ease: "power3.out"`, `"expo.out"` ou `"back.out(1.5)"`).
