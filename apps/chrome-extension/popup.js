const API = "https://affiliate-factory-api.onrender.com";

let activeUrl = "";
let activeTabId = null;
let loadedOffers = [];

function isDaytimeWindow() {
  const h = new Date().getHours();
  return h >= 8 && h < 22;
}

function getStorage(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function setStorage(obj) {
  return new Promise((resolve) => chrome.storage.local.set(obj, resolve));
}

async function getInstanceId() {
  const st = await getStorage(["extInstanceId"]);
  if (st.extInstanceId) return st.extInstanceId;
  const id = `ext-${Math.random().toString(36).slice(2, 10)}`;
  await setStorage({ extInstanceId: id });
  return id;
}

async function getOpenWhatsAppGroupTitle(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const hdr =
          document.querySelector('#main header span[dir="auto"][title]') ||
          document.querySelector('#main header [data-testid="conversation-info-header-chat-title"]') ||
          document.querySelector('#main header span[dir="auto"]');
        return (hdr?.getAttribute("title") || hdr?.textContent || "").trim();
      },
    });
    return results && results[0] ? String(results[0].result || "").trim() : "";
  } catch {
    return "";
  }
}

async function fetchSingleImageAsDataUrl(imageUrl) {
  if (!imageUrl) return "";
  try {
    const res = await fetch(imageUrl);
    if (!res.ok) return "";
    const blob = await res.blob();
    if (!blob.type.startsWith("image/")) return "";
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => resolve("");
      reader.readAsDataURL(blob);
    });
  } catch {
    return "";
  }
}

async function fetchImageAsDataUrl(imageUrl, fallbackUrl = "") {
  const candidates = [];
  if (imageUrl) candidates.push(imageUrl);
  if (fallbackUrl && fallbackUrl !== imageUrl) candidates.push(fallbackUrl);
  for (const cand of candidates) {
    const direct = await fetchSingleImageAsDataUrl(cand);
    if (direct) return direct;
    if (cand.startsWith("https://")) {
      const proxied = await fetchSingleImageAsDataUrl(
        `${API}/api/media/proxy?url=${encodeURIComponent(cand)}`
      );
      if (proxied) return proxied;
    }
  }
  return "";
}

async function injectWhatsAppText(tabId, text, imageDataUrl, autoSend, expectedGroup) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    args: [text, imageDataUrl, autoSend, expectedGroup || ""],
    func: async (msgText, imgData, shouldSend, targetGrp) => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const norm = (s) =>
        (s || "")
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, " ")
          .replace(/\s+/g, " ")
          .trim();

      const hdr =
        document.querySelector('#main header span[dir="auto"][title]') ||
        document.querySelector('#main header [data-testid="conversation-info-header-chat-title"]') ||
        document.querySelector('#main header span[dir="auto"]');
      const openTitle = (hdr?.getAttribute("title") || hdr?.textContent || "").trim();
      if (!openTitle) {
        return { ok: false, error: "Abra o grupo alvo no WhatsApp Web antes de enviar." };
      }
      if (targetGrp) {
        const nOpen = norm(openTitle);
        const nExp = norm(targetGrp);
        if (nExp && nOpen && !nOpen.includes(nExp) && !nExp.includes(nOpen)) {
          return {
            ok: false,
            error: `Grupo aberto ('${openTitle}') não corresponde ao destino ('${targetGrp}').`,
          };
        }
      }

      const box =
        document.querySelector('footer div[contenteditable="true"][data-tab="10"]') ||
        document.querySelector('footer div[contenteditable="true"]') ||
        document.querySelector('div[role="textbox"][contenteditable="true"]');
      if (!box) {
        return { ok: false, error: "Caixa de mensagem não encontrada no WhatsApp Web." };
      }

      const insertWithNewlines = (targetEl, txt) => {
        targetEl.focus();
        document.execCommand("selectAll", false, null);
        document.execCommand("delete", false, null);
        try {
          const dtText = new DataTransfer();
          dtText.setData("text/plain", txt);
          const pasteTextEvt = new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: dtText,
          });
          targetEl.dispatchEvent(pasteTextEvt);
          return;
        } catch {
          // fallback abaixo somente se ClipboardEvent lançar exceção
        }
        const lines = txt.split("\n");
        lines.forEach((line, idx) => {
          if (line) document.execCommand("insertText", false, line);
          if (idx < lines.length - 1) {
            targetEl.dispatchEvent(
              new KeyboardEvent("keydown", {
                key: "Enter",
                code: "Enter",
                keyCode: 13,
                which: 13,
                shiftKey: true,
                bubbles: true,
              })
            );
          }
        });
      };

      const findSendBtn = () =>
        document.querySelector('button[data-testid="media-editor-send-btn"]') ||
        document.querySelector('span[data-icon="send"]')?.closest("button") ||
        document.querySelector('button[data-testid="send"]') ||
        document.querySelector('div[aria-label="Enviar"][role="button"]') ||
        document.querySelector('button[aria-label="Enviar"]');

      const countOutMsgs = () => document.querySelectorAll(".message-out").length;
      const beforeCount = countOutMsgs();

      // Dedupe antes de reenviar: se a oferta (link ou trecho) já apareceu nos últimos balões, não duplica
      if (shouldSend) {
        const urlMatch = (msgText || "").match(/https?:\/\/[^\s]+/i);
        const dedupeNeedle = urlMatch
          ? urlMatch[0].toLowerCase()
          : norm((msgText || "").split("\n")[0] || "").slice(0, 24);
        if (dedupeNeedle) {
          const recentOuts = Array.from(document.querySelectorAll(".message-out")).slice(-20);
          const alreadyThere = recentOuts.some((el) => {
            const raw = (el?.innerText || "").toLowerCase();
            return urlMatch ? raw.includes(dedupeNeedle) : norm(raw).includes(dedupeNeedle);
          });
          if (alreadyThere) {
            return { ok: true, withImage: Boolean(imgData), confirmedDom: true, alreadySentDom: true };
          }
        }
      }

      let withImage = false;

      if (imgData && imgData.startsWith("data:")) {
        try {
          const [meta, b64] = imgData.split(",");
          const mimeMatch = /data:([^;]+);/.exec(meta);
          const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
          const bin = atob(b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const file = new File([bytes], "oferta.jpg", { type: mime });
          const dt = new DataTransfer();
          dt.items.add(file);

          box.focus();
          const pasteEvt = new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          });
          box.dispatchEvent(pasteEvt);

          // Aguarda o modal/preview de mídia carregar no WhatsApp Web (até 5s)
          let captionBox = null;
          for (let i = 0; i < 20; i++) {
            await sleep(250);
            const cBoxes = document.querySelectorAll('div[contenteditable="true"]');
            const cand =
              document.querySelector('div[aria-placeholder*="legenda" i]') ||
              document.querySelector('div[aria-label*="legenda" i]') ||
              (cBoxes.length > 1 ? cBoxes[cBoxes.length - 1] : null);
            const hasMediaBtn = Boolean(
              document.querySelector('button[data-testid="media-editor-send-btn"]') ||
                document.querySelector('span[data-icon="send"]')
            );
            if (cand && hasMediaBtn) {
              captionBox = cand;
              break;
            }
          }
          if (!captionBox) {
            return {
              ok: false,
              error: "Preview da imagem não carregou no WhatsApp Web (timeout 5s). Nada foi enviado.",
            };
          }
          insertWithNewlines(captionBox, msgText);
          withImage = true;
        } catch (err) {
          return {
            ok: false,
            error: `Falha ao anexar imagem no WhatsApp Web: ${err?.message || "erro"}`,
          };
        }
      } else {
        insertWithNewlines(box, msgText);
      }

      if (!shouldSend) {
        return { ok: true, withImage, confirmedDom: false };
      }

      await sleep(500);
      const sendBtn = findSendBtn();
      if (!sendBtn) {
        return { ok: false, error: "Botão Enviar não encontrado no WhatsApp Web." };
      }
      sendBtn.click();

      // Confirma novo balão enviado no DOM antes de retornar ok
      const snippet = norm(msgText.split("\n")[0] || "").slice(0, 24);
      for (let i = 0; i < 20; i++) {
        await sleep(250);
        const outs = document.querySelectorAll(".message-out");
        if (outs.length > beforeCount) {
          const lastText = norm(outs[outs.length - 1]?.innerText || "");
          if (!snippet || lastText.includes(snippet.slice(0, 12))) {
            return { ok: true, withImage, confirmedDom: true };
          }
        }
      }
      return {
        ok: false,
        error: "Envio não confirmado no DOM do WhatsApp Web após 5s.",
      };
    },
  });
  return results && results[0] ? results[0].result : { ok: false, error: "Falha ao acessar WhatsApp Web." };
}

document.addEventListener("DOMContentLoaded", () => {
  const urlEl = document.getElementById("tabUrl");
  const statusEl = document.getElementById("status");
  const modeBadge = document.getElementById("modeBadge");
  const tabCapture = document.getElementById("tabCapture");
  const tabWhatsapp = document.getElementById("tabWhatsapp");
  const panelCapture = document.getElementById("panelCapture");
  const panelWhatsapp = document.getElementById("panelWhatsapp");

  const btnGen = document.getElementById("btnGenerate");
  const btnCopy = document.getElementById("btnCopy");
  const chkFlashSale = document.getElementById("chkFlashSale");
  const flashFields = document.getElementById("flashFields");
  const normalPriceInput = document.getElementById("normalPriceInput");
  const flashDurationSelect = document.getElementById("flashDurationSelect");
  const resultArea = document.getElementById("resultArea");
  const dispatchOut = document.getElementById("dispatchOut");
  const storyPreview = document.getElementById("storyPreview");

  chkFlashSale.addEventListener("change", () => {
    flashFields.style.display = chkFlashSale.checked ? "grid" : "none";
  });

  const targetGroupInput = document.getElementById("targetGroupInput");
  const cooldownSelect = document.getElementById("cooldownSelect");
  const cooldownInfo = document.getElementById("cooldownInfo");
  const btnRefreshQueue = document.getElementById("btnRefreshQueue");
  const btnAutoSendNext = document.getElementById("btnAutoSendNext");
  const waQueueList = document.getElementById("waQueueList");
  let lastRemoteAntiban = null;

  getStorage(["waTargetGroup", "waCooldownMin"]).then((st) => {
    if (st.waTargetGroup && targetGroupInput) targetGroupInput.value = st.waTargetGroup;
    if (st.waCooldownMin) cooldownSelect.value = String(st.waCooldownMin);
  });

  if (targetGroupInput) {
    targetGroupInput.addEventListener("change", () => {
      void setStorage({ waTargetGroup: targetGroupInput.value.trim() || "Achadinhos & Ofertas VIP" });
    });
  }

  function switchTab(mode) {
    const isWa = mode === "whatsapp";
    tabCapture.classList.toggle("active", !isWa);
    tabWhatsapp.classList.toggle("active", isWa);
    panelCapture.style.display = isWa ? "none" : "block";
    panelWhatsapp.style.display = isWa ? "block" : "none";
    modeBadge.textContent = isWa ? "WhatsApp Web" : "Capturador";
    if (isWa) {
      void updateCooldownBanner();
      void loadReadyOffers();
    }
  }

  tabCapture.addEventListener("click", () => switchTab("capture"));
  tabWhatsapp.addEventListener("click", () => switchTab("whatsapp"));

  async function updateCooldownBanner(remoteAntiban) {
    if (remoteAntiban) lastRemoteAntiban = remoteAntiban;
    const st = await getStorage(["lastWaSentAt", "waCooldownMin"]);
    if (st.waCooldownMin) cooldownSelect.value = String(st.waCooldownMin);
    const minMs = Number(cooldownSelect.value || 45) * 60 * 1000;
    const last = Number(st.lastWaSentAt || 0);

    if (lastRemoteAntiban) {
      if (!lastRemoteAntiban.in_window) {
        cooldownInfo.textContent = "Pausado fora da janela segura (08h–22h BRT).";
        return { canAuto: false, waitMin: 0 };
      }
      if (!lastRemoteAntiban.cooldown_ok) {
        cooldownInfo.textContent = `Anti-Ban ativo: aguarde ${lastRemoteAntiban.wait_minutes} min (próximo: ${lastRemoteAntiban.next_allowed_sp.slice(11, 16)}).`;
        return { canAuto: false, waitMin: lastRemoteAntiban.wait_minutes };
      }
    }

    if (!isDaytimeWindow()) {
      cooldownInfo.textContent = "Pausado fora da janela segura (08h–22h).";
      return { canAuto: false, waitMin: 0 };
    }
    if (last && Date.now() - last < minMs) {
      const waitMin = Math.ceil((minMs - (Date.now() - last)) / 60000);
      cooldownInfo.textContent = `Aguarde ${waitMin} min para o próximo envio automático.`;
      return { canAuto: false, waitMin };
    }
    cooldownInfo.textContent = "Janela e intervalo (45 min) liberados para envio seguro.";
    return { canAuto: true, waitMin: 0 };
  }

  cooldownSelect.addEventListener("change", () => {
    void setStorage({ waCooldownMin: Number(cooldownSelect.value || 45) });
    void updateCooldownBanner();
  });

  async function getAuthHeaders(extra = {}) {
    const st = await getStorage(["mcpToken"]);
    const tok = String(st.mcpToken || "").trim();
    return tok ? { ...extra, "X-MCP-Token": tok } : { ...extra };
  }

  const adminTokenInput = document.getElementById("adminTokenInput");
  if (adminTokenInput) {
    void getStorage(["mcpToken"]).then((st) => {
      if (st.mcpToken) adminTokenInput.value = String(st.mcpToken);
    });
    adminTokenInput.addEventListener("change", () => {
      void setStorage({ mcpToken: adminTokenInput.value.trim() });
    });
  }

  async function reportDispatchFailure(dispatchId, instanceId, errorMessage) {
    if (!dispatchId) return;
    const headers = await getAuthHeaders({ "Content-Type": "application/json" });
    await fetch(`${API}/api/scheduler/${dispatchId}/fail`, {
      method: "POST",
      headers,
      body: JSON.stringify({ instance_id: instanceId, error_message: errorMessage }),
    }).catch(() => {});
  }

  async function sendOfferToGroup(offer, autoSend, allowNoImage = false) {
    if (!activeUrl.includes("web.whatsapp.com") || !activeTabId) {
      statusEl.textContent = "Abra web.whatsapp.com e entre no grupo primeiro.";
      return;
    }

    const expectedGroup =
      (offer.targetGroup || targetGroupInput?.value || "Achadinhos & Ofertas VIP").trim();
    const openGroupTitle = await getOpenWhatsAppGroupTitle(activeTabId);
    if (!openGroupTitle) {
      statusEl.textContent = "Abra o grupo alvo no WhatsApp Web antes de enviar.";
      return;
    }

    let forceEarly = false;
    if (autoSend && offer.dispatchId && offer.isDue === false) {
      const okEarly = window.confirm(
        `Este item está agendado para ${offer.scheduledSpLabel || "um horário futuro"}. Deseja antecipar o envio agora?`
      );
      if (!okEarly) {
        statusEl.textContent = "Envio antecipado cancelado. Item mantido na fila.";
        return;
      }
      forceEarly = true;
    }

    const instanceId = await getInstanceId();
    let claimed = false;
    let heartbeatTimer = null;
    try {

    if (autoSend) {
      if (offer.dispatchId) {
        statusEl.textContent = "Validando janela, anti-ban e travando item no servidor...";
        let claimRes;
        let claimJson = {};
        try {
          const claimHeaders = await getAuthHeaders({ "Content-Type": "application/json" });
          claimRes = await fetch(`${API}/api/scheduler/${offer.dispatchId}/claim`, {
            method: "POST",
            headers: claimHeaders,
            body: JSON.stringify({
              instance_id: instanceId,
              open_group_title: openGroupTitle,
              force_early: forceEarly,
              allow_no_image: allowNoImage,
            }),
          });
          claimJson = await claimRes.json().catch(() => ({}));
        } catch (netErr) {
          statusEl.textContent = `Falha de rede ao travar item no servidor: ${netErr?.message || netErr}. Tente novamente.`;
          void loadReadyOffers();
          return;
        }
        if (!claimRes.ok) {
          statusEl.textContent =
            claimJson.detail ||
            `Erro no servidor (HTTP ${claimRes.status}). Item NÃO marcado como enviado — tente novamente.`;
          void loadReadyOffers();
          return;
        }
        claimed = true;
        heartbeatTimer = window.setInterval(async () => {
          const hbHeaders = await getAuthHeaders({ "Content-Type": "application/json" });
          void fetch(`${API}/api/scheduler/${offer.dispatchId}/heartbeat`, {
            method: "POST",
            headers: hbHeaders,
            body: JSON.stringify({ instance_id: instanceId }),
          }).catch(() => {});
        }, 45000);
      } else {
        const check = await updateCooldownBanner();
        if (!check.canAuto) {
          statusEl.textContent = cooldownInfo.textContent;
          return;
        }
      }
    }

    let imgData = "";
    if (!allowNoImage) {
      if (!offer.imageUrl) {
        const msg = "Produto sem imagem (media_url). Use 'Enviar sem imagem' se desejar enviar só texto.";
        if (claimed) await reportDispatchFailure(offer.dispatchId, instanceId, msg);
        statusEl.textContent = msg;
        void loadReadyOffers();
        return;
      }
      statusEl.textContent = "Baixando foto do produto para envio seguro...";
      imgData = await fetchImageAsDataUrl(offer.imageUrl, offer.fallbackImageUrl || "");
      if (!imgData) {
        const msg = "Falha ao baixar imagem do produto. Nada foi enviado para evitar post sem foto.";
        if (claimed) await reportDispatchFailure(offer.dispatchId, instanceId, msg);
        statusEl.textContent = msg;
        void loadReadyOffers();
        return;
      }
    }

    statusEl.textContent = allowNoImage
      ? "Colando oferta sem imagem no grupo..."
      : "Anexando foto, aguardando preview e confirmando envio...";
    const res = await injectWhatsAppText(activeTabId, offer.text, imgData, autoSend, expectedGroup);
    if (!res || !res.ok) {
      const errMsg = res?.error || "Não foi possível enviar no WhatsApp Web.";
      if (claimed) await reportDispatchFailure(offer.dispatchId, instanceId, errMsg);
      statusEl.textContent = errMsg;
      void loadReadyOffers();
      return;
    }

    if (autoSend) {
      if (!res.confirmedDom) {
        const errMsg = "Envio não confirmado no DOM do WhatsApp Web.";
        if (claimed) await reportDispatchFailure(offer.dispatchId, instanceId, errMsg);
        statusEl.textContent = errMsg;
        void loadReadyOffers();
        return;
      }
      if (offer.dispatchId) {
        let markRes;
        let markJson = {};
        try {
          const markHeaders = await getAuthHeaders({ "Content-Type": "application/json" });
          markRes = await fetch(`${API}/api/scheduler/${offer.dispatchId}/mark-sent`, {
            method: "POST",
            headers: markHeaders,
            body: JSON.stringify({ instance_id: instanceId, confirmed_dom: true }),
          });
          markJson = await markRes.json().catch(() => ({}));
        } catch (netErr) {
          statusEl.textContent = `Erro de rede ao confirmar envio no servidor: ${netErr?.message || netErr}. Tente novamente.`;
          void loadReadyOffers();
          return;
        }
        if (!markRes.ok) {
          statusEl.textContent =
            markJson.detail ||
            `Erro do servidor ao confirmar envio (HTTP ${markRes.status}). O item NÃO foi marcado como enviado.`;
          void loadReadyOffers();
          return;
        }
      }
      await setStorage({ lastWaSentAt: Date.now() });
      if (offer.productId) {
        const st = await getStorage(["waSentProductIds"]);
        const sentIds = Array.isArray(st.waSentProductIds) ? st.waSentProductIds : [];
        if (!sentIds.includes(offer.productId)) {
          sentIds.push(offer.productId);
          await setStorage({ waSentProductIds: sentIds });
        }
        const prodHeaders = await getAuthHeaders();
        await fetch(`${API}/api/products/${offer.productId}/mark-whatsapp-sent`, {
          method: "POST",
          headers: prodHeaders,
        }).catch(() => {});
      }
      statusEl.textContent = res.withImage
        ? "Foto + legenda confirmadas no grupo! Item marcado como enviado."
        : "Oferta confirmada no grupo! Item marcado como enviado.";
      await loadReadyOffers();
    } else {
      statusEl.textContent = res.withImage
        ? "Foto + legenda inseridas no grupo! Confira e aperte Enviar."
        : "Oferta colada na caixa do grupo! Confira e aperte Enter.";
    }
    } finally {
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
    }
  }

  async function loadReadyOffers() {
    waQueueList.innerHTML = '<div class="box">Buscando ofertas prontas...</div>';
    try {
      const authHeaders = await getAuthHeaders();
      const [schedRes, prodRes] = await Promise.all([
        fetch(`${API}/api/scheduler`, { headers: authHeaders }),
        fetch(`${API}/api/products`, { headers: authHeaders }),
      ]);
      const schedData = schedRes.ok ? await schedRes.json() : { upcoming: [], sent: [], antiban: null };
      if (schedData.antiban) {
        await updateCooldownBanner(schedData.antiban);
      }
      const prodData = prodRes.ok ? await prodRes.json() : [];
      const prodList = Array.isArray(prodData) ? prodData : [];
      const prodById = new Map(prodList.map((p) => [p.id, p]));

      const st = await getStorage(["waSentProductIds"]);
      const localSentSet = new Set(Array.isArray(st.waSentProductIds) ? st.waSentProductIds : []);
      const remoteSentSet = new Set(
        (schedData.sent || [])
          .filter((s) => s.channel === "whatsapp_queue" && s.product_id)
          .map((s) => s.product_id)
      );
      const alreadyPublishedProductIds = new Set([...localSentSet, ...remoteSentSet]);

      const resolveImg = (raw) => {
        if (!raw) return "";
        if (raw.startsWith("http://") || raw.startsWith("https://")) return raw;
        return `${API}${raw.startsWith("/") ? raw : `/${raw}`}`;
      };

      const queueOffers = (schedData.upcoming || [])
        .filter((d) => d.payload_text && d.channel === "whatsapp_queue")
        .sort((a, b) => String(a.scheduled_for_utc || a.scheduled_for || "").localeCompare(String(b.scheduled_for_utc || b.scheduled_for || "")))
        .map((d) => {
          const prod = d.product_id ? prodById.get(d.product_id) : null;
          const prodImg = resolveImg(prod?.image_url || "");
          const rawMedia = resolveImg(d.media_url || "");
          const primaryImg = rawMedia && !rawMedia.includes("/media/") ? rawMedia : (prodImg || rawMedia);
          const spIso = String(d.scheduled_for_sp || "");
          const schedLabel = spIso.length >= 16 ? `${spIso.slice(8, 10)}/${spIso.slice(5, 7)} ${spIso.slice(11, 16)}` : "Agora";
          return {
            dispatchId: d.id,
            productId: d.product_id || null,
            imageUrl: primaryImg,
            fallbackImageUrl: prodImg,
            targetGroup: String(d.target_group || "").trim(),
            status: String(d.status || "pending"),
            isDue: d.is_due !== false,
            scheduledSpLabel: schedLabel,
            errorMessage: String(d.error_message || "").trim(),
            label: `#${d.id} • ${schedLabel} • ${d.target_group || "Grupo VIP"}`,
            text: String(d.payload_text || "").trim(),
          };
        });

      const productOffers = prodList
        .filter(
          (p) =>
            p.affiliate_url &&
            p.compliance_status !== "blocked" &&
            !alreadyPublishedProductIds.has(p.id)
        )
        .slice(0, 8)
        .map((p) => {
          const priceNum = Number(p.price || 0);
          const priceStr = priceNum.toFixed(2).replace(".", ",");
          const normNum = Number(p.normal_price || 0);
          const isFlash = Boolean(p.is_flash_sale) && (!p.flash_sale_ends_at || p.flash_sale_ends_at > new Date().toISOString());
          const normStr = normNum > priceNum ? normNum.toFixed(2).replace(".", ",") : "";
          const pct = normNum > priceNum ? Math.round((1 - priceNum / normNum) * 100) : 0;
          const header = isFlash ? "⚡ *OFERTA RELÂMPAGO!*\n\n" : "";
          const priceLine = isFlash && normStr
            ? `💸 De ~R$ ${normStr}~ por *R$ ${priceStr}*${pct > 0 ? ` (-${pct}%)` : ""}`
            : `💸 *Por R$ ${priceStr}*`;
          return {
            dispatchId: null,
            productId: p.id,
            imageUrl: resolveImg(p.image_url || ""),
            targetGroup: "",
            status: "pending",
            isDue: true,
            scheduledSpLabel: "Avulso",
            errorMessage: "",
            label: `${isFlash ? "⚡ " : ""}Produto #${p.id} • R$ ${priceStr}`,
            text: `${header}🔥 *${p.title}*\n\n${priceLine}\n\n👉 ${p.affiliate_url}\n\n_Promoção sujeita a alteração de preço e estoque._`,
          };
        });

      loadedOffers = queueOffers.length > 0 ? queueOffers : productOffers;

      if (loadedOffers.length === 0) {
        waQueueList.innerHTML = '<div class="box">Nenhuma oferta na fila ainda. Peça ao Muse ou cadastre produtos.</div>';
        return;
      }

      waQueueList.innerHTML = "";
      loadedOffers.forEach((offer) => {
        const card = document.createElement("div");
        card.className = "queue-item";
        const preview = offer.text.length > 130 ? `${offer.text.slice(0, 130)}...` : offer.text;
        const badgeCls =
          offer.status === "sending" ? "q-sending" : offer.status === "failed" ? "q-failed" : "q-pending";
        const thumbHtml = offer.imageUrl
          ? `<img class="queue-thumb" src="${offer.imageUrl}" alt="" />`
          : `<div class="queue-thumb" style="display:flex;align-items:center;justify-content:center;font-size:9px;color:#64748b;">Sem foto</div>`;
        card.innerHTML = `
          <div class="queue-head">
            ${thumbHtml}
            <div class="queue-meta">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
                <span style="font-weight:700;color:#fb923c;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${offer.label}</span>
                <span class="q-badge ${badgeCls}">${offer.status}</span>
              </div>
              <div style="margin-top:2px;color:#64748b;">${offer.isDue ? "Pronto para envio" : "Aguardando horário"}</div>
            </div>
          </div>
          ${offer.errorMessage ? `<div class="q-err"></div>` : ""}
          <p></p>
          <div class="queue-actions">
            <button class="wa-paste" type="button">Colar no Grupo</button>
            <button class="wa-btn" type="button">Enviar Agora</button>
          </div>
          ${(!offer.imageUrl || offer.errorMessage) ? `<button class="sec wa-noimg" type="button" style="margin-top:6px;padding:5px;font-size:10px;">Enviar sem imagem (forçar texto)</button>` : ""}
        `;
        if (offer.errorMessage) {
          card.querySelector(".q-err").textContent = offer.errorMessage;
        }
        card.querySelector("p").textContent = preview;
        card.querySelector(".wa-paste").addEventListener("click", () => void sendOfferToGroup(offer, false, false));
        card.querySelector(".wa-btn").addEventListener("click", () => void sendOfferToGroup(offer, true, false));
        const noImgBtn = card.querySelector(".wa-noimg");
        if (noImgBtn) {
          noImgBtn.addEventListener("click", () => void sendOfferToGroup(offer, true, true));
        }
        waQueueList.appendChild(card);
      });
    } catch {
      waQueueList.innerHTML = '<div class="box">Erro ao buscar ofertas na API do Render.</div>';
    }
  }

  btnRefreshQueue.addEventListener("click", () => void loadReadyOffers());

  btnAutoSendNext.addEventListener("click", async () => {
    const check = await updateCooldownBanner();
    if (!check.canAuto) {
      statusEl.textContent = cooldownInfo.textContent;
      return;
    }
    const nextDue = loadedOffers.find((o) => o.isDue && o.status === "pending");
    if (!nextDue) {
      statusEl.textContent = "Nenhuma oferta vencida (no horário) pronta para envio automático.";
      return;
    }
    await sendOfferToGroup(nextDue, true, false);
  });

  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    activeUrl = tab && tab.url ? tab.url : "";
    activeTabId = tab ? tab.id : null;
    urlEl.textContent = activeUrl || "Nenhuma URL detectada.";
    if (activeUrl.includes("web.whatsapp.com")) {
      switchTab("whatsapp");
    } else if (activeUrl.startsWith("http") && activeTabId) {
      // Auto-detecta Oferta Relâmpago + preço riscado na página aberta
      chrome.scripting
        .executeScript({
          target: { tabId: activeTabId },
          func: () => {
            const bodyText = (document.body?.innerText || "").toLowerCase();
            const hasFlash =
              bodyText.includes("oferta relâmpago") ||
              bodyText.includes("oferta relampago") ||
              bodyText.includes("flash sale") ||
              bodyText.includes("termina em");
            let strikePrice = "";
            const strikeEls = document.querySelectorAll("del, s, [class*='original'], [class*='old']");
            for (const el of strikeEls) {
              const m = (el.textContent || "").match(/R\$\s*([\d.]+,\d{2})/);
              if (m) {
                strikePrice = m[1].replace(/\./g, "").replace(",", ".");
                break;
              }
            }
            return { hasFlash, strikePrice };
          },
        })
        .then((res) => {
          const data = res && res[0] ? res[0].result : null;
          if (data && data.hasFlash) {
            chkFlashSale.checked = true;
            flashFields.style.display = "grid";
            if (data.strikePrice) normalPriceInput.value = data.strikePrice;
          }
        })
        .catch(() => {});
    }
  });

  btnGen.addEventListener("click", async () => {
    if (!activeUrl || !activeUrl.startsWith("http")) {
      statusEl.textContent = "Abra um produto (Shopee, Mercado Livre, Amazon, AliExpress ou TikTok).";
      return;
    }
    statusEl.textContent = "Lendo produto da página e gerando Story...";
    btnGen.disabled = true;
    try {
      // 1. Extrai título, preço real, preço riscado e foto direto do DOM da aba aberta (imune a bloqueio 403 no servidor)
      let domData = { title: "", price: 0, normalPrice: 0, imageUrl: "" };
      if (activeTabId) {
        try {
          const domRes = await chrome.scripting.executeScript({
            target: { tabId: activeTabId },
            func: () => {
              const pickText = (sel) => (document.querySelector(sel)?.textContent || "").trim();
              const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute("content") || "";
              const h1Title =
                pickText("h1.ui-pdp-title") ||
                pickText("#productTitle") ||
                pickText('h1[data-testid="heading-product-title"]') ||
                pickText("h1");
              const title = (h1Title || ogTitle.split("|")[0] || document.title || "").trim();

              const ogImg = document.querySelector('meta[property="og:image"]')?.getAttribute("content") || "";
              const mlImg = document.querySelector(".ui-pdp-gallery__figure img")?.getAttribute("src") || "";
              const amzImg =
                document.querySelector("#landingImage")?.getAttribute("data-old-hires") ||
                document.querySelector("#landingImage")?.getAttribute("src") ||
                "";
              const firstImg = Array.from(document.querySelectorAll("img"))
                .map((im) => im.getAttribute("src") || "")
                .find((s) => s.startsWith("http") && !s.includes("sprite") && !s.includes("logo"));
              const imageUrl = mlImg || amzImg || ogImg || firstImg || "";

              const parsePrice = (raw) => {
                if (!raw) return 0;
                const clean = String(raw).replace(/[^\d.,]/g, "").trim();
                if (!clean) return 0;
                if (clean.includes(",") && clean.includes(".")) {
                  return parseFloat(clean.replace(/\./g, "").replace(",", ".")) || 0;
                }
                if (clean.includes(",")) {
                  return parseFloat(clean.replace(",", ".")) || 0;
                }
                return parseFloat(clean) || 0;
              };

              // 1) Mercado Livre price selector
              let price = 0;
              const mlMainFrac = document.querySelector(".ui-pdp-price__second-line .andes-money-amount__fraction")?.textContent;
              const mlMainCents = document.querySelector(".ui-pdp-price__second-line .andes-money-amount__cents")?.textContent;
              if (mlMainFrac) {
                price = parsePrice(`${mlMainFrac},${mlMainCents || "00"}`);
              }
              // 2) Amazon price selector
              if (!price) {
                const amzOff =
                  pickText("#corePriceDisplay_desktop_feature_div .a-price .a-offscreen") ||
                  pickText("#corePrice_feature_div .a-price .a-offscreen") ||
                  pickText(".a-price .a-offscreen");
                price = parsePrice(amzOff);
              }
              // 3) Magalu price selector
              if (!price) {
                price = parsePrice(pickText('[data-testid="price-value"]'));
              }
              // 4) JSON-LD schema.org Product price (AliExpress, TikTok, lojas gerais)
              if (!price) {
                const ldNodes = document.querySelectorAll('script[type="application/ld+json"]');
                for (const s of ldNodes) {
                  try {
                    const obj = JSON.parse(s.textContent || "{}");
                    const list = Array.isArray(obj) ? obj : [obj];
                    for (const item of list) {
                      const p = item?.offers?.price || item?.offers?.[0]?.price || item?.offers?.lowPrice;
                      if (p) {
                        price = parsePrice(p);
                        if (price > 0) break;
                      }
                    }
                  } catch {
                    // ignore invalid JSON-LD
                  }
                  if (price > 0) break;
                }
              }
              // 5) Meta tags e fallback
              if (!price) {
                const metaPrice =
                  document.querySelector('meta[itemprop="price"]')?.getAttribute("content") ||
                  document.querySelector('meta[property="product:price:amount"]')?.getAttribute("content") ||
                  "";
                price = parsePrice(metaPrice);
              }
              if (!price) {
                const bodyM = (document.body?.innerText || "").match(/R\$\s*([\d.]+,\d{2})/);
                if (bodyM) price = parsePrice(bodyM[1]);
              }

              let normalPrice = 0;
              const mlOrigFrac = document.querySelector(".ui-pdp-price__original-value .andes-money-amount__fraction")?.textContent;
              const mlOrigCents = document.querySelector(".ui-pdp-price__original-value .andes-money-amount__cents")?.textContent;
              if (mlOrigFrac) {
                normalPrice = parsePrice(`${mlOrigFrac},${mlOrigCents || "00"}`);
              }
              if (!normalPrice) {
                const amzOrig = pickText(".basisPrice .a-offscreen") || pickText('[data-testid="price-original"]');
                normalPrice = parsePrice(amzOrig);
              }
              return { title, price, normalPrice, imageUrl };
            },
          });
          if (domRes && domRes[0] && domRes[0].result) {
            domData = domRes[0].result;
          }
        } catch {
          // segue com inspect-url
        }
      }

      // 1b. Se estiver no Mercado Livre, tenta clicar em "Compartilhar" na barra de Afiliados para capturar o link curto https://meli.la/...
      let mlShortAffiliateUrl = "";
      if (activeTabId && activeUrl.includes("mercadolivre.com")) {
        try {
          const mlRes = await chrome.scripting.executeScript({
            target: { tabId: activeTabId },
            func: () =>
              new Promise((resolve) => {
                const findMeliUrl = () => {
                  const fields = document.querySelectorAll('[role="dialog"] textarea, [role="dialog"] input, textarea');
                  for (const el of fields) {
                    const m = String(el.value || el.textContent || "").match(/https:\/\/(?:meli\.la|mercadolivre\.com\/sec)\/[A-Za-z0-9_-]+/);
                    if (m) return m[0];
                  }
                  return "";
                };

                const existing = findMeliUrl();
                if (existing) {
                  resolve(existing);
                  return;
                }

                const nav = document.querySelector('nav[aria-label*="Afiliado" i]') || document;
                const btns = Array.from(nav.querySelectorAll("button"));
                const shareBtn = btns.find((b) => (b.textContent || "").trim().toLowerCase() === "compartilhar");
                if (!shareBtn) {
                  resolve("");
                  return;
                }
                shareBtn.click();

                let tries = 0;
                const timer = setInterval(() => {
                  tries += 1;
                  const found = findMeliUrl();
                  if (found || tries >= 12) {
                    clearInterval(timer);
                    const closeBtn = document.querySelector('[role="dialog"] button[aria-label="close" i], [role="dialog"] button');
                    if (found && closeBtn && (closeBtn.getAttribute("aria-label") || "").toLowerCase().includes("close")) {
                      closeBtn.click();
                    }
                    resolve(found);
                  }
                }, 150);
              }),
          });
          if (mlRes && mlRes[0] && mlRes[0].result) {
            mlShortAffiliateUrl = String(mlRes[0].result || "").trim();
          }
        } catch {
          // segue sem meli.la se a barra não estiver presente
        }
      }

      const r1 = await fetch(`${API}/api/products/inspect-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: activeUrl, commission_rate: 12 }),
      });
      const info = r1.ok ? await r1.json() : {};

      const isGenericTitle = !info.title || info.title === "Produto via Link" || info.title === "Produto Capturado";
      const finalTitle = (!isGenericTitle ? info.title : domData.title) || domData.title || "Produto Capturado";
      const finalPrice = (info.price && info.price !== 49.9 ? info.price : domData.price) || domData.price || info.price || 49.9;
      const finalImage = info.image_url || domData.imageUrl || "";

      const isFlash = chkFlashSale.checked;
      const normalPriceVal =
        parseFloat(String(normalPriceInput.value || "").replace(",", ".")) || domData.normalPrice || 0;
      const hours = Number(flashDurationSelect.value || 4);
      const endsAtIso = isFlash
        ? new Date(Date.now() + hours * 3600 * 1000).toISOString()
        : "";

      const r2 = await fetch(`${API}/api/products`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          niche_profile_id: 1,
          title: finalTitle,
          platform: info.platform || (activeUrl.includes("mercadolivre") ? "mercadolivre" : "shopee"),
          category: "Casa & Cozinha",
          original_url: info.original_url || activeUrl,
          affiliate_url: mlShortAffiliateUrl || info.affiliate_url || activeUrl,
          price: finalPrice,
          normal_price: isFlash && Number.isFinite(normalPriceVal) && normalPriceVal > 0 ? normalPriceVal : null,
          flash_sale_ends_at: endsAtIso,
          is_flash_sale: isFlash,
          commission_rate: info.commission_rate || 12,
          image_url: finalImage,
        }),
      });
      if (!r2.ok) throw new Error("Falha ao salvar produto.");
      const prod = await r2.json();

      const r3 = await fetch(`${API}/api/products/${prod.id}/story`, {
        method: "POST",
      });
      if (!r3.ok) throw new Error("Falha ao gerar Story.");
      const storyData = await r3.json();

      let txt = storyData.dispatch_text || "";
      if (isFlash && txt && !txt.includes("RELÂMPAGO")) {
        txt = `⚡ *OFERTA RELÂMPAGO!*\n${txt}`;
      }
      dispatchOut.value = txt;
      storyPreview.src = `${API}${storyData.story_url}`;
      resultArea.style.display = "block";
      statusEl.textContent = `Pronto! Produto (${info.platform || "loja"}) salvo e Story gerado.`;
    } catch (err) {
      statusEl.textContent =
        err && err.message ? err.message : "Erro ao conectar com a API do Affiliate Factory.";
    } finally {
      btnGen.disabled = false;
    }
  });

  btnCopy.addEventListener("click", async () => {
    await navigator.clipboard.writeText(dispatchOut.value);
    statusEl.textContent = "Texto copiado!";
  });
});
