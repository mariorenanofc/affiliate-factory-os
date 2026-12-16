---
name: agent-browser
description: Fast, token-efficient browser automation using Chrome DevTools Protocol (CDP) accessibility-tree snapshots and interactive refs (@e1, @e2) via Vercel Labs agent-browser.
---

# 🌐 agent-browser (Vercel Labs)

Skill de automação web ultrarrápida e econômica em tokens desenvolvida pela **Vercel Labs** especificamente para agentes de inteligência artificial.

Diferente de ferramentas tradicionais que extraem o HTML bruto (gastando dezenas de milhares de tokens desnecessários com scripts, estilos e tags repetitivas), o `agent-browser` conecta-se diretamente ao navegador via **Chrome DevTools Protocol (CDP)** e gera representações compactas da **Árvore de Acessibilidade (Accessibility Tree)**, atribuindo identificadores interativos unificados (`@e1`, `@e2`, `@e3`) a cada elemento acionável.

---

## 🎯 1. Casos de Uso e Gatilhos de Ativação

Utilize esta skill sempre que:
- Precisar inspecionar, navegar ou testar páginas locais (`localhost:PORT`) ou em produção (`idtecheduc.vercel.app`) com consumo mínimo de tokens de contexto.
- For necessário preencher formulários complexos, clicar em botões, testar fluxos de login e validar estados dinâmicos (telas do Tutor, Portal do Aluno, validação de certificados).
- Precisar capturar screenshots pontuais para validação visual de layout e responsividade.
- Quiser evitar a sobrecarga de tokens causada pelo dump de HTML bruto no contexto do agente.

### Gatilhos de Ativação:
- `"abrir navegador e testar ..."`
- `"navegar até localhost:..."`
- `"testar fluxo de login via browser"`
- `"verificar se o botão X está clicável"`
- `"tirar screenshot da página ..."`
- `"agent-browser open ..."`
- `"inspecionar acessibilidade da tela"`

---

## ⚡ 2. Arquitetura e Vantagens Técnicas

```text
┌────────────────────────────────────────────────────────┐
│                   AI Coding Agent                      │
│   Recebe snapshot semântico: "@e1 [Button: Entrar]"    │
│   Envia comando conciso: "agent-browser click @e1"     │
└───────────────────────────┬────────────────────────────┘
                            │ CLI Commands
┌───────────────────────────▼────────────────────────────┐
│              agent-browser Daemon (Node.js)            │
└───────────────────────────┬────────────────────────────┘
                            │ Chrome DevTools Protocol (CDP)
┌───────────────────────────▼────────────────────────────┐
│            Google Chrome / Headless Chromium           │
│   Renderização Real | Execução JS | Árvore a11y        │
└────────────────────────────────────────────────────────┘
```

### Por que usar a Árvore de Acessibilidade?
1. **Redução de 90%+ nos tokens:** O HTML puro de uma tela moderna possui ~50.000 caracteres; o snapshot semântico estruturado consome menos de 2.000 tokens.
2. **Identificadores Diretos (`@eN`):** Não há necessidade de construir seletores CSS frágeis como `div > main > div:nth-child(2) > button`. O agente atua diretamente em referências como `@e4`.
3. **Fidelidade Real de Interação:** O clique dispara eventos reais de mouse (`pointerdown`, `mousedown`, `click`), acionando frameworks reativos (React, Tailwind, Radix UI).

---

## 🛠️ 3. Comandos CLI Principais

O `agent-browser` opera como uma CLI persistente ou invocada por comando:

### A. Abrir URL e Navegação
```bash
# Abrir uma URL (local ou remota)
npx agent-browser open http://localhost:5173

# Ou com viewport mobile específico (ex: iPhone 15 / 393px)
npx agent-browser open http://localhost:5173 --viewport 393x852
```

### B. Captura da Árvore Interativa (Snapshot com Refs)
```bash
# Gera o snapshot textual conciso contendo referências interativas (@e1, @e2, etc.)
npx agent-browser snapshot -i
```
*Exemplo de saída:*
```text
- heading "Painel do Tutor" [level: 1]
- button "Presença Rápida" [@e1]
- textbox "Código da Turma" [@e2] [focused]
- link "Ver Entregas Pendentes" [@e3]
```

### C. Ações Diretas nos Elementos
```bash
# Clicar em um elemento referenciado
npx agent-browser click @e1

# Digitar texto em um input
npx agent-browser fill @e2 "TURMA-2026-A"

# Pressionar tecla especial (Enter, Escape, Tab)
npx agent-browser press Enter

# Rolar a página (scroll down / up)
npx agent-browser scroll down 400
```

### D. Inspeção Visual (Screenshots)
```bash
# Capturar tela inteira ou viewport visível
npx agent-browser screenshot ./public/evidence-test.png

# Capturar com viewport mobile
npx agent-browser screenshot ./public/mobile-view.png --full-page
```

### E. Encerramento
```bash
# Fechar a sessão do navegador
npx agent-browser close
```

---

## 🔒 4. Boas Práticas no ID Tech LMS

1. **Validação de Formulários com React Hook Form / Zod:**
   - Sempre utilize `snapshot -i` após clicar ou preencher campos para confirmar se mensagens de erro (`aria-invalid="true"`) ou toasts surgiram na tela.
2. **Sessão e Autenticação:**
   - Para fluxos protegidos do Tutor (`/tutor`), autentique-se primeiro na tela de login `/tutor/login` e confira se os cookies/tokens foram armazenados.
3. **Respeito às Regras de Segurança:**
   - Nunca capture ou exponha senhas ou dados pessoais de alunos em relatórios ou logs públicos.
