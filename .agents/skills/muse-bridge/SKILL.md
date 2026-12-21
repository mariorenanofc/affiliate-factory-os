---
name: muse-bridge
description: Fluxo da Ponte Muse <-> Agente Desenvolvedor via API/CLI do Affiliate Factory OS. Use no inicio de sessoes de desenvolvimento para consultar tarefas abertas e registrar duvidas, commits e pedidos de validacao.
---

# Ponte Muse <-> Agente Desenvolvedor

Quando trabalhar no `affiliate-factory-os` com `MCP_ACCESS_TOKEN` configurado no ambiente:

1. **Consultar tarefas pendentes no início da sessão:**
   ```bash
   python scripts/agent_bridge.py list --status open,questions,adjustments
   ```
2. **Tirar dúvida antes de construir (se faltar critério de aceite ou houver ambiguidade):**
   ```bash
   python scripts/agent_bridge.py comment <task_id> "Dúvida: ..."
   python scripts/agent_bridge.py status <task_id> questions
   ```
3. **Iniciar construção (só quando `acceptance_criteria` estiver preenchido):**
   ```bash
   python scripts/agent_bridge.py status <task_id> building
   ```
4. **Entregar para validação do Muse:**
   ```bash
   python scripts/agent_bridge.py comment <task_id> "Implementado e testado localmente: ..."
   python scripts/agent_bridge.py status <task_id> to_validate --commit <sha>
   ```
5. **Se houver bloqueio externo (ex.: VM, credencial do dono):**
   ```bash
   python scripts/agent_bridge.py status <task_id> blocked --reason "Motivo objetivo do bloqueio"
   ```

Regras:
- Nunca trafegar senhas, chaves ou tokens nas mensagens da ponte.
- Nunca aprovar gasto, escopo novo ou ação externa pela ponte — peça autorização ao dono.
