---
name: find-skills
description: Discover, evaluate, and install agent skills from the open skills ecosystem (skills.sh registry and GitHub) using npx skills find/add.
---

# 🔍 find-skills (Vercel Labs)

Agent skill para busca, curadoria, validação de segurança e instalação automatizada de capacidades modulares (Agent Skills) a partir do ecossistema aberto do [skills.sh](https://skills.sh) e de repositórios GitHub, mantido pela **Vercel Labs**.

---

## 🎯 1. Finalidade e Casos de Uso

Utilize esta skill sempre que:
- O usuário solicitar uma nova capacidade que ainda não existe no projeto (ex.: integração com novo serviço, manipulação de novos formatos de arquivo, novos frameworks de teste).
- O agente precisar descobrir como outros desenvolvedores ou agentes resolveram um problema específico.
- For necessário pesquisar e instalar skills recomendadas pela comunidade mantendo conformidade com a governança do repositório.

### Gatilhos de Ativação:
- `"procurar skill de ..."`
- `"instalar skill ..."`
- `"buscar no skills.sh"`
- `"pesquisar capacidades de agente para ..."`
- `"skills find ..."`
- `"adicionar nova skill ao projeto"`

---

## 🛠️ 2. Comandos CLI e Fluxo de Uso

O pacote oficial da Vercel Labs é operado via `npx skills`:

### A. Pesquisa de Skills
```bash
# Buscar skills por palavras-chave
npx skills find <termo_ou_categoria>

# Exemplo: buscar skills para PostgreSQL
npx skills find postgres

# Exemplo: buscar skills de deploy ou nuvem
npx skills find deploy
```

### B. Avaliação e Inspeção
Antes de instalar, inspecione a skill, sua autoria e conteúdo:
```bash
# Ver detalhes de uma skill no repositório ou catálogo
npx skills info <pacote_ou_autor/skill>
```

### C. Instalação de Skills
```bash
# Instalar uma skill de um repositório GitHub
npx skills add <proprietario/repositorio> --skill <nome-da-skill>

# Exemplo: instalar skill específica da Vercel Labs
npx skills add vercel-labs/skills --skill find-skills
```

---

## 🛡️ 3. Protocolo de Segurança e Vetting Mandatório

Nenhuma skill externa pode ser instalada e executada sem passar pela seguinte lista de verificação de segurança:

1. **Inspeção de Código Estático:**
   - O `SKILL.md` ou os scripts executáveis da skill contêm chamadas de rede suspeitas, exfiltração de variáveis de ambiente (`.env`) ou comandos destrutivos?
   - A skill respeita as permissões do sandbox local?

2. **Zero Trust & Menor Privilégio:**
   - Skills nunca devem ter acesso irrestrito a credenciais de produção ou chaves do Firebase/Vercel sem validação explícita do desenvolvedor.

3. **Compatibilidade com o Ecossistema do Projeto:**
   - A skill deve ser gravada obrigatoriamente dentro de `.agents/skills/<nome-da-skill>/`.
   - O arquivo principal DEVE ser `SKILL.md` com frontmatter YAML válido (`name` e `description`).

---

## 📋 4. Checklist de Governança Pós-Instalação

Ao instalar ou criar uma nova skill via `find-skills`, o agente DEVE executar o protocolo de governança do ID Tech LMS:

1. **Salvar em Diretório Padronizado:** `.agents/skills/<nome-da-skill>/SKILL.md`.
2. **Atualizar o Catálogo Central:** Adicionar a linha da nova skill na tabela correspondente em [`.agents/README.md`](../../README.md).
3. **Atualizar Diretrizes em `AGENTS.md`:** Caso a skill introduza regras operacionais ou novos limites técnicos.
4. **Registrar no Bastão Multi-IA:** Adicionar a entrada correspondente no histórico de `AI_COLLABORATION.md`.
5. **Checagem de Compilação:** Executar `npx tsc --noEmit` para garantir 0 erros de tipos TypeScript.
