# Affiliate Factory — WhatsApp Worker 24h (Hetzner CX22)

Worker isolado em Node.js + Baileys com sessão persistente em disco (`session_data`), protegido por `WA_WORKER_SECRET` e HTTPS via Caddy (`<IP>.sslip.io` com Let's Encrypt automático).

> **Aviso de risco:** esta é uma automação não oficial do WhatsApp Web. Use **sempre um número WhatsApp Business dedicado** (nunca o pessoal), com **ADM reserva no grupo**, respeitando as travas de janela (`08h–22h America/Sao_Paulo`), espaçamento mínimo (`>= 45 min`), limite diário e kill switch global do painel.

---

## Subida rápida na Hetzner CX22 (Ubuntu 24.04) — 1 comando

1. Crie uma VPS **CX22** (2 vCPUs, 4 GB RAM, ~€3,79/mês) com **Ubuntu 24.04** e sua chave SSH.
2. Conecte via SSH na VM (`ssh root@SEU_IP`) e execute:

```bash
curl -fsSL https://raw.githubusercontent.com/mariorenanofc/affiliate-factory-os/main/services/whatsapp-worker/setup-hetzner.sh -o setup-hetzner.sh
sudo bash setup-hetzner.sh
```

O script instala e configura automaticamente:
- Node.js 22 + dependências do worker
- Serviço `systemd` (`whatsapp-worker.service`) rodando em `127.0.0.1:8090`
- **Caddy** com certificado HTTPS automático (`https://<IP>.sslip.io`) — sem trafegar segredo em HTTP claro
- Firewall `ufw` liberando apenas `22`, `80` e `443` (porta `8090` bloqueada externamente)
- Backup diário automático de `session_data` e `.env` em `/var/backups/whatsapp-worker/` (mantém 7 dias; opcionalmente sincronize com `rclone` para fora da VM)

3. Ao final, copie as 2 variáveis exibidas no terminal para o **Render (`affiliate-factory-api` → Environment)**:
   - `WA_WORKER_URL=https://<IP>.sslip.io`
   - `WA_WORKER_SECRET=<segredo gerado>`

4. No painel **Affiliate Factory → Hoje → WhatsApp do Grupo**, clique em **Conectar por QR Code** e escaneie com o celular do número Business dedicado.

---

## Comandos úteis de operação

- Ver logs em tempo real: `sudo journalctl -u whatsapp-worker -f`
- Reiniciar após atualização: `cd /opt/affiliate-factory-os && git pull && sudo systemctl restart whatsapp-worker`
- Healthcheck local: `curl -fsS http://127.0.0.1:8090/health`
- Rodar backup manual: `sudo /usr/local/bin/backup-whatsapp-worker.sh`
