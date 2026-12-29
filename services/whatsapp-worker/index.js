"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const pino = require("pino");
const qrcode = require("qrcode");
const QRCode = qrcode;
let baileysMod = null;

async function loadBaileys() {
  if (!baileysMod) {
    baileysMod = await import("@whiskeysockets/baileys");
  }
  return baileysMod;
}

const PORT = Number(process.env.PORT || 8090);
const API_BASE = (process.env.API_BASE || "https://api.mariorenanofc.com.br").replace(/\/+$/, "");
const MEDIA_WORKER_BASE = (process.env.MEDIA_WORKER_BASE || API_BASE).replace(/\/+$/, "");
const MEDIA_WORKER_SECRET = (process.env.MEDIA_WORKER_SECRET || "").trim();
const WA_WORKER_SECRET = (process.env.WA_WORKER_SECRET || MEDIA_WORKER_SECRET || "").trim();
const SESSION_DIR = path.resolve(process.env.SESSION_DIR || "./session_data");
const INSTANCE_ID = process.env.WA_INSTANCE_ID || "wa-server-worker";
const POLL_INTERVAL_MS = Math.max(15000, Number(process.env.POLL_INTERVAL_MS || 30000));

let sock = null;
let connectionState = "disconnected"; // disconnected | qr_ready | connecting | connected
let lastQrDataUrl = "";
let qrGeneratedAt = "";
let qrExpiresAt = "";
let qrSequence = 0;
let lastError = "";
let connectedPhone = "";
let lastHeartbeatSentAt = "";
let reconnectAttempts = 0;
let processingQueue = false;
let socketStarting = false;
let qrHeartbeatTimer = null;
let groupsCache = [];
let groupsCachedAt = 0;
let lastGroupsAttemptAt = 0;
let refreshGroupsPromise = null;
const pendingMessageStatuses = new Map();
let baileysVersionStr = "unknown";
try {
  const bPkg = JSON.parse(
    fs.readFileSync(path.join(__dirname, "node_modules", "@whiskeysockets", "baileys", "package.json"), "utf8")
  );
  baileysVersionStr = String(bPkg.version || "unknown");
} catch {}

function safeEqual(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function normalizeText(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function refreshGroupsList(force = false) {
  if (!sock || connectionState !== "connected") return [];
  const now = Date.now();
  if (!force && groupsCache.length > 0 && now - groupsCachedAt < 300000) {
    return groupsCache;
  }
  if (force && groupsCache.length > 0 && now - lastGroupsAttemptAt < 30000) {
    return groupsCache;
  }
  if (refreshGroupsPromise) {
    return refreshGroupsPromise;
  }
  lastGroupsAttemptAt = now;
  refreshGroupsPromise = (async () => {
    try {
      const myNum = String(sock.user?.id || "").split(":")[0].split("@")[0];
      const myLid = String(sock.user?.lid || "").split(":")[0].split("@")[0];
      const all = await sock.groupFetchAllParticipating();
      groupsCache = Object.values(all || {}).map((g) => {
        const parts = Array.isArray(g.participants) ? g.participants : [];
        const me = parts.find((p) => {
          const pId = String(p.id || "").split(":")[0].split("@")[0];
          const pPhone = String(p.phoneNumber || "").split(":")[0].split("@")[0];
          return (myNum && (pId === myNum || pPhone === myNum)) || (myLid && pId === myLid);
        });
        const isAdmin = Boolean(me && (me.admin === "admin" || me.admin === "superadmin"));
        const announce = Boolean(g.announce);
        return {
          jid: g.id,
          subject: g.subject || "",
          participants: parts.length,
          is_admin: isAdmin,
          announce,
          member_found: Boolean(me),
        };
      });
      groupsCachedAt = Date.now();
      if (lastError.startsWith("Erro ao listar grupos:")) {
        lastError = "";
      }
    } catch (err) {
      if (!groupsCache.length || !String(err.message || "").includes("rate-overlimit")) {
        lastError = `Erro ao listar grupos: ${err.message}`;
      }
    } finally {
      refreshGroupsPromise = null;
    }
    return groupsCache;
  })();
  return refreshGroupsPromise;
}

async function findTargetGroupJid(targetGroupName) {
  if (!groupsCache.length) {
    await refreshGroupsList();
  }
  const needle = normalizeText(targetGroupName);
  if (!needle) return null;
  const match = groupsCache.find((g) => {
    const subj = normalizeText(g.subject);
    return subj && (subj.includes(needle) || needle.includes(subj));
  });
  return match ? match.jid : null;
}

function apiHeaders(extra = {}) {
  const h = { ...extra };
  if (WA_WORKER_SECRET) h["X-Worker-Token"] = WA_WORKER_SECRET;
  return h;
}

async function sendHeartbeatToBackend() {
  try {
    await fetch(`${API_BASE}/api/whatsapp-worker/heartbeat`, {
      method: "POST",
      headers: apiHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        instance_id: INSTANCE_ID,
        state: connectionState,
        phone: connectedPhone,
        qr_data_url: connectionState === "qr_ready" ? lastQrDataUrl : "",
        qr_generated_at: connectionState === "qr_ready" ? qrGeneratedAt : "",
        qr_expires_at: connectionState === "qr_ready" ? qrExpiresAt : "",
        qr_sequence: qrSequence,
        last_error: lastError,
        groups: groupsCache.slice(0, 20),
      }),
    });
    lastHeartbeatSentAt = new Date().toISOString();
  } catch {
    // silencioso; tenta novamente no próximo ciclo
  }
}

async function downloadImageBuffer(mediaUrl) {
  if (!mediaUrl) return null;
  const fullUrl = mediaUrl.startsWith("http")
    ? mediaUrl
    : `${mediaUrl.startsWith("/api/media/gdrive/") ? MEDIA_WORKER_BASE : API_BASE}${mediaUrl.startsWith("/") ? "" : "/"}${mediaUrl}`;
  const headers = {};
  if (MEDIA_WORKER_SECRET && fullUrl.startsWith(MEDIA_WORKER_BASE)) {
    headers["X-Worker-Token"] = MEDIA_WORKER_SECRET;
  }
  const res = await fetch(fullUrl, { headers, signal: AbortSignal.timeout(30000) });
  if (!res.ok) {
    throw new Error(`Falha ao baixar imagem (HTTP ${res.status})`);
  }
  const arr = await res.arrayBuffer();
  return Buffer.from(arr);
}

async function processDueQueueOnce() {
  if (processingQueue || connectionState !== "connected" || !sock) return;
  processingQueue = true;
  try {
    const schedRes = await fetch(`${API_BASE}/api/scheduler?due_only=true`, {
      headers: apiHeaders(),
      signal: AbortSignal.timeout(30000),
    });
    if (!schedRes.ok) {
      lastError = `Erro ao consultar fila (HTTP ${schedRes.status})`;
      console.error(`[whatsapp-worker] ${lastError}`);
      return;
    }
    const data = await schedRes.json();
    if (data.kill_switch) {
      lastError = "";
      return; // Kill switch global ativo: para imediatamente
    }
    if (data.antiban && !data.antiban.can_send_now) {
      lastError = "";
      return;
    }
    const dueItem = (data.upcoming || []).find(
      (i) => i.channel === "whatsapp_queue" && i.status === "pending" && i.is_due
    );
    if (!dueItem) {
      lastError = "";
      return;
    }

    console.log(`[whatsapp-worker] Item #${dueItem.id} elegivel para envio (jid=${dueItem.target_group_jid || "legacy"})`);
    const targetJidRaw = String(dueItem.target_group_jid || "").trim();
    const targetName = dueItem.target_group || "Achadinhos & Ofertas VIP";
    let groupJid = null;
    if (targetJidRaw && targetJidRaw.endsWith("@g.us")) {
      let freshGroups = await refreshGroupsList(false);
      let found = freshGroups.find((g) => g.jid === targetJidRaw);
      if (!found) {
        freshGroups = await refreshGroupsList(true);
        found = freshGroups.find((g) => g.jid === targetJidRaw);
      }
      if (!freshGroups.length) {
        lastError = "Lista de grupos ainda carregando; aguardando próximo ciclo.";
        console.warn(`[whatsapp-worker] ${lastError}`);
        return;
      }
      if (!found) {
        const msg = `Grupo alvo (${targetJidRaw}) não encontrado na conta conectada ou o número saiu do grupo.`;
        lastError = msg;
        console.error(`[whatsapp-worker] ${msg}`);
        await fetch(`${API_BASE}/api/scheduler/${dueItem.id}/fail`, {
          method: "POST",
          headers: apiHeaders({ "Content-Type": "application/json" }),
          signal: AbortSignal.timeout(10000),
          body: JSON.stringify({
            instance_id: INSTANCE_ID,
            error_message: msg,
          }),
        }).catch(() => {});
        return;
      }
      groupJid = found.jid;
    } else {
      groupJid = await findTargetGroupJid(targetName);
      if (!groupJid) {
        lastError = `Grupo legado '${targetName}' não encontrado na conta conectada.`;
        console.error(`[whatsapp-worker] ${lastError}`);
        return;
      }
    }

    // 1. Claim atômico no backend
    const claimRes = await fetch(`${API_BASE}/api/scheduler/${dueItem.id}/claim`, {
      method: "POST",
      headers: apiHeaders({ "Content-Type": "application/json" }),
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({
        instance_id: INSTANCE_ID,
        open_group_title: targetName,
        force_early: false,
        allow_no_image: false,
      }),
    });
    if (!claimRes.ok) {
      const claimErr = await claimRes.text().catch(() => "");
      lastError = `Claim #${dueItem.id} recusado (HTTP ${claimRes.status}): ${claimErr.slice(0, 160)}`;
      console.error(`[whatsapp-worker] ${lastError}`);
      if (claimRes.status === 422 || claimRes.status === 409) {
        await fetch(`${API_BASE}/api/scheduler/${dueItem.id}/fail`, {
          method: "POST",
          headers: apiHeaders({ "Content-Type": "application/json" }),
          signal: AbortSignal.timeout(10000),
          body: JSON.stringify({
            instance_id: INSTANCE_ID,
            error_message: lastError,
          }),
        }).catch(() => {});
      }
      return;
    }

    // 2. Baixa imagem obrigatória e envia via Baileys
    let hbTimer = null;
    let messageTransmitted = false;
    try {
      hbTimer = setInterval(() => {
        void fetch(`${API_BASE}/api/scheduler/${dueItem.id}/heartbeat`, {
          method: "POST",
          headers: apiHeaders({ "Content-Type": "application/json" }),
          signal: AbortSignal.timeout(10000),
          body: JSON.stringify({ instance_id: INSTANCE_ID }),
        }).catch(() => {});
      }, 45000);

      const imgBuf = await downloadImageBuffer(dueItem.media_url);
      if (!imgBuf) {
        throw new Error("Imagem obrigatória ausente para disparo no grupo.");
      }
      const targetMeta = groupsCache.find((g) => g.jid === groupJid);
      if (targetMeta && targetMeta.announce && targetMeta.member_found && !targetMeta.is_admin) {
        throw new Error(
          `Grupo '${targetMeta.subject}' permite apenas administradores enviarem mensagens e o número conectado (${connectedPhone || "worker"}) não é admin.`
        );
      }
      await sock.groupMetadata(groupJid).catch(() => null);
      const sentMsg = await sock.sendMessage(groupJid, {
        image: imgBuf,
        caption: dueItem.payload_text,
      });
      if (!sentMsg || !sentMsg.key || !sentMsg.key.id) {
        throw new Error("WhatsApp não retornou ID de confirmação da mensagem.");
      }
      messageTransmitted = true;
      // Aguarda confirmacao REAL de entrega (status >= 3 DELIVERY_ACK ou message-receipt.update)
      const msgId = sentMsg.key.id;
      const deadline = Date.now() + 12000;
      let finalStatus = pendingMessageStatuses.get(msgId);
      while (Date.now() < deadline) {
        finalStatus = pendingMessageStatuses.get(msgId);
        if (finalStatus === 0) {
          pendingMessageStatuses.delete(msgId);
          throw new Error(
            "WhatsApp rejeitou a entrega da mensagem no grupo (status ERROR — verifique se o número conectado é admin do grupo)."
          );
        }
        if (typeof finalStatus === "number" && finalStatus >= 3) {
          break;
        }
        await new Promise((r) => setTimeout(r, 350));
      }
      pendingMessageStatuses.delete(msgId);
      if (typeof finalStatus !== "number" || finalStatus < 3) {
        throw new Error(
          `Mensagem não recebeu confirmação de entrega aos membros em 12s (status=${finalStatus ?? "sem_ack"}; 1 tick / possível dessincronia de chaves Signal/LID na sessão).`
        );
      }
      console.log(`[whatsapp-worker] Item #${dueItem.id} entregue no grupo ${groupJid} (msg_id=${sentMsg.key.id}, ack=${finalStatus})`);

      // 3. Confirma envio com dono do claim e ID real da mensagem no WhatsApp
      const markRes = await fetch(`${API_BASE}/api/scheduler/${dueItem.id}/mark-sent`, {
        method: "POST",
        headers: apiHeaders({ "Content-Type": "application/json" }),
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({
          instance_id: INSTANCE_ID,
          confirmed_dom: true,
          wa_message_id: sentMsg.key.id,
          target_group_jid: groupJid,
        }),
      });
      if (!markRes.ok) {
        const errTxt = await markRes.text().catch(() => "");
        throw new Error(`Falha ao confirmar mark-sent (HTTP ${markRes.status}): ${errTxt.slice(0, 120)}`);
      }
      lastError = "";
    } catch (sendErr) {
      lastError = `Worker Baileys: ${sendErr.message}`;
      console.error(`[whatsapp-worker] Falha no item #${dueItem.id}: ${sendErr.message}`);
      await fetch(`${API_BASE}/api/scheduler/${dueItem.id}/fail`, {
        method: "POST",
        headers: apiHeaders({ "Content-Type": "application/json" }),
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          instance_id: INSTANCE_ID,
          error_message: lastError,
          permanent: messageTransmitted,
        }),
      }).catch(() => {});
    } finally {
      if (hbTimer) clearInterval(hbTimer);
    }
  } catch (err) {
    lastError = `Erro no loop de fila: ${err.message}`;
    console.error(`[whatsapp-worker] ${lastError}`);
  } finally {
    processingQueue = false;
  }
}

function closeCurrentSocket() {
  if (!sock) return;
  try {
    sock.ev.removeAllListeners();
  } catch {}
  try {
    if (sock.ws && typeof sock.ws.close === "function") {
      sock.ws.close();
    }
  } catch {}
  sock = null;
}

function stopQrHeartbeat() {
  if (qrHeartbeatTimer) {
    clearInterval(qrHeartbeatTimer);
    qrHeartbeatTimer = null;
  }
}

function startQrHeartbeat() {
  if (qrHeartbeatTimer) return;
  qrHeartbeatTimer = setInterval(() => {
    if (connectionState === "qr_ready") {
      void sendHeartbeatToBackend();
    } else {
      stopQrHeartbeat();
    }
  }, 12000);
}

async function startWhatsAppSocket() {
  if (socketStarting) return;
  socketStarting = true;
  try {
    closeCurrentSocket();
    fs.mkdirSync(SESSION_DIR, { recursive: true });
    connectionState = "connecting";
    const baileys = await loadBaileys();
    const makeWASocket = baileys.default || baileys.makeWASocket;
    const { DisconnectReason, fetchLatestBaileysVersion, useMultiFileAuthState } = baileys;
    const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);
    const { version } = await fetchLatestBaileysVersion();

    const nextSock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: "silent" }),
      printQRInTerminal: false,
      browser: ["Affiliate Factory OS", "Chrome", "1.4.2"],
    });
    sock = nextSock;

    nextSock.ev.on("creds.update", saveCreds);

    nextSock.ev.on("messages.update", (updates) => {
      if (sock !== nextSock || !Array.isArray(updates)) return;
      for (const u of updates) {
        const id = u?.key?.id;
        const st = u?.update?.status;
        if (id && typeof st === "number") {
          const prev = pendingMessageStatuses.get(id);
          if (st === 0 || typeof prev !== "number" || st > prev) {
            pendingMessageStatuses.set(id, st);
          }
        }
      }
    });

    nextSock.ev.on("message-receipt.update", (receipts) => {
      if (sock !== nextSock || !Array.isArray(receipts)) return;
      for (const r of receipts) {
        const id = r?.key?.id;
        if (!id) continue;
        if (r?.receipt?.type === "retry") {
          console.warn(`[whatsapp-worker] Receipt RETRY recebido para msg_id=${id} (falha de decriptacao em destinatario).`);
          continue;
        }
        if (r?.receipt?.receiptTimestamp || r?.receipt?.readTimestamp) {
          const prev = pendingMessageStatuses.get(id);
          if (prev !== 0 && (typeof prev !== "number" || prev < 3)) {
            pendingMessageStatuses.set(id, 3);
          }
        }
      }
    });

    nextSock.ev.on("connection.update", async (update) => {
      if (sock !== nextSock) return;
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        connectionState = "qr_ready";
        lastQrDataUrl = await QRCode.toDataURL(qr);
        qrGeneratedAt = new Date().toISOString();
        qrExpiresAt = new Date(Date.now() + 45000).toISOString();
        qrSequence += 1;
        lastError = "";
        startQrHeartbeat();
        void sendHeartbeatToBackend();
      }
      if (connection === "open") {
        connectionState = "connected";
        lastQrDataUrl = "";
        qrGeneratedAt = "";
        qrExpiresAt = "";
        lastError = "";
        reconnectAttempts = 0;
        stopQrHeartbeat();
        connectedPhone = (nextSock.user?.id || "").split(":")[0] || "";
        await refreshGroupsList();
        void sendHeartbeatToBackend();
      }
      if (connection === "close") {
        stopQrHeartbeat();
        const code = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = code === baileys.DisconnectReason.loggedOut;
        connectionState = "disconnected";
        connectedPhone = "";
        lastQrDataUrl = "";
        qrGeneratedAt = "";
        qrExpiresAt = "";
        lastError = loggedOut
          ? "Sessão desconectada (faça novo pareamento QR)."
          : `Conexão fechada (código ${code || "?"}).`;
        void sendHeartbeatToBackend();
        if (!loggedOut) {
          reconnectAttempts += 1;
          const delayMs = Math.min(120000, 5000 * Math.pow(2, Math.min(reconnectAttempts, 4)));
          setTimeout(() => void startWhatsAppSocket(), delayMs);
        }
      }
    });
  } finally {
    socketStarting = false;
  }
}

function startHttpServer() {
  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || "").split("?")[0];
    if (urlPath === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, state: connectionState, instance_id: INSTANCE_ID, baileys_version: baileysVersionStr }));
      return;
    }

    if (!WA_WORKER_SECRET) {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ detail: "WA_WORKER_SECRET não configurado (fail-closed)." }));
      return;
    }
    const token = req.headers["x-worker-token"] || "";
    if (!safeEqual(token, WA_WORKER_SECRET)) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ detail: "Não autorizado." }));
      return;
    }

    if (req.method === "GET" && urlPath === "/groups") {
      if (!sock || connectionState !== "connected") {
        res.writeHead(409, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: false,
            connected: false,
            detail: "WhatsApp desconectado. Pareie o QR Code antes de listar os grupos.",
            groups: [],
          })
        );
        return;
      }
      const groups = await refreshGroupsList(false);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, connected: true, groups }));
      return;
    }

    if (req.method === "GET" && urlPath === "/status") {
      const qrAgeSec =
        connectionState === "qr_ready" && qrGeneratedAt
          ? Math.max(0, Math.round((Date.now() - Date.parse(qrGeneratedAt)) / 1000))
          : null;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          instance_id: INSTANCE_ID,
          baileys_version: baileysVersionStr,
          state: connectionState,
          phone: connectedPhone,
          qr_data_url: connectionState === "qr_ready" ? lastQrDataUrl : "",
          qr_generated_at: connectionState === "qr_ready" ? qrGeneratedAt : "",
          qr_expires_at: connectionState === "qr_ready" ? qrExpiresAt : "",
          qr_age_seconds: qrAgeSec,
          qr_sequence: qrSequence,
          last_error: lastError,
          last_heartbeat_sent_at: lastHeartbeatSentAt,
          groups: groupsCache,
        })
      );
      return;
    }

    if (req.method === "POST" && urlPath === "/reconnect") {
      void startWhatsAppSocket();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, message: "Reconexão iniciada." }));
      return;
    }

    if (req.method === "POST" && urlPath === "/logout") {
      stopQrHeartbeat();
      try {
        if (sock) {
          await Promise.race([
            sock.logout().catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 4000)),
          ]);
        }
      } catch {}
      closeCurrentSocket();
      fs.rmSync(SESSION_DIR, { recursive: true, force: true });
      connectionState = "disconnected";
      lastQrDataUrl = "";
      qrGeneratedAt = "";
      qrExpiresAt = "";
      connectedPhone = "";
      void startWhatsAppSocket();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, message: "Sessão encerrada; novo QR será gerado." }));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ detail: "Rota não encontrada." }));
  });

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[whatsapp-worker] HTTP server listening on :${PORT}`);
  });
}

startHttpServer();
void startWhatsAppSocket();
setInterval(() => void sendHeartbeatToBackend(), 30000);
setInterval(() => void processDueQueueOnce(), POLL_INTERVAL_MS);
