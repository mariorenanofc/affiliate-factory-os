---
name: grill-me
description: Interactively interview and stress-test the developer or user on technical design decisions, architecture, edge cases, security, and trade-offs before writing code.
---

# 🧠 grill-me (Matt Pocock Design Interview)

Skill agêntica inspirada na metodologia de entrevista técnica de **Matt Pocock**. Seu objetivo é submeter planos técnicos, decisões de arquitetura e propostas de novas telas a uma **sabatina rigorosa e construtiva ("grilling")** antes que qualquer linha de código seja escrita.

A maior causa de retrabalho em projetos de software é a execução precipitada de especificações ambíguas. O `grill-me` atua como um revisor técnico sênior implacável que antecipa falhas, inconsistências e trade-offs ocultos.

---

## 🎯 1. Casos de Uso e Gatilhos de Ativação

Utilize esta skill sempre que:
- O usuário ou tutor apresentar uma ideia ampla ou um novo requisito complexo (ex.: calendário acadêmico, novo módulo de pagamentos, chat em tempo real, sistema de turmas híbridas).
- For necessário alinhar decisões de design com impacto estrutural no banco de dados (`firestore.rules`, schemas Zod) ou no fluxo do usuário.
- O usuário explicitamente pedir para ser questionado, desafiado ou entrevistado antes de implementar uma feature.

### Gatilhos de Ativação:
- `"faça um grill-me"`
- `"/grill-me"`
- `"me questione sobre essa arquitetura"`
- `"quais são os furos dessa ideia?"`
- `"analise os riscos antes de codar"`
- `"faça perguntas difíceis sobre essa funcionalidade"`

---

## ⚔️ 2. A Matriz dos 5 Pilares de Sabatina

O agente deve interrogar o plano abordando os seguintes pilares:

```text
┌────────────────────────────────────────────────────────┐
│               1. Arquitetura & Integridade             │
│   Onde os dados vivem? Há risco de estado duplicado?   │
├────────────────────────────────────────────────────────┤
│               2. Segurança & Zero Trust                │
│   Quem tem permissão? Regras no Firestore? Anti-XSS?   │
├────────────────────────────────────────────────────────┤
│               3. UX Cognitiva & 14 Leis                │
│   Hick, Fitts, Doherty? Qual é o estado vazio e erro? │
├────────────────────────────────────────────────────────┤
│            4. Performance & Redes Híbridas             │
│   WebSocket (efêmero) vs Firestore (persistente)?      │
├────────────────────────────────────────────────────────┤
│             5. Casos de Borda & Resiliência            │
│   O que acontece se a internet cair ou o form falhar?  │
└────────────────────────────────────────────────────────┘
```

---

## 🗣️ 3. Protocolo de Condução da Entrevista

Ao ativar o `grill-me`, o agente **NÃO deve apenas dizer "ótima ideia!"**. Ele deve seguir este protocolo:

1. **Rodadas Focadas (1 a 3 perguntas por turno):**
   - Não sobrecarregue o usuário com 15 perguntas de uma vez (Lei de Miller).
   - Apresente de 2 a 3 questões pontuais, priorizando as decisões mais arriscadas.
   - Utilize a ferramenta `ask_question` quando houver alternativas claras de implementação, colocando a recomendação técnica no topo com `(Recomendado)`.

2. **Categorias de Provocação:**
   - **Trade-offs Explícitos:** *"Se escolhermos a Opção A, ganhamos velocidade mas perdemos offline-first. Você aceita esse compromisso?"*
   - **Cenários Adversos:** *"O que acontece se um aluno tentar marcar presença usando o link de outra turma enquanto a aula ainda não começou?"*
   - **Persistência e Cache:** *"Se o tutor alterar a data e a rede falhar antes do Firestore responder, como a UI se comporta?"*
   - **Segurança e LGPD:** *"Esse campo de justificativa de falta armazena atestados médicos? Se sim, trata-se de dado sensível (Art. 11 LGPD) e exige base legal específica."*

3. **Check de Fechamento (Alignment Brief):**
   - Ao concluir a sabatina e receber as respostas do usuário, o agente sintetiza as decisões em um resumo conciso de alinhamento com:
     - Escopo fechado e acordado
     - Estrutura de dados definida
     - Casos de borda mapeados
     - Checklist de validação

---

## 📋 4. Exemplo Prático de Sabatina no LMS

**Contexto:** Planejamento do Calendário Acadêmico Oficial.

```text
[Grill-Me Agent]:
"Analisando o plano do Calendário Acadêmico. Antes de criarmos as tabelas, preciso sabatinar 3 pontos críticos:

1. [Integridade & Feriados]: Quando um feriado cair no dia da aula da Turma A (ex.: Segunda-feira), o sistema deve:
   (A) Empurrar todas as semanas subsequentes para frente automaticamente?
   (B) Manter as semanas fixas e agendar uma aula de reposição avulsa?
   (C) Pular o conteúdo daquela semana?

2. [Permissão de Edição]: O tutor pode alterar o cronograma de uma turma que já iniciou e tem presenças registradas, ou isso exige bloqueio para não corromper o cálculo de 75% de frequência?

3. [LGPD / Justificativas]: O calendário terá marcação de faltas abonadas com upload de atestado? Se sim, precisamos de criptografia e política de retenção diferenciada."
```
