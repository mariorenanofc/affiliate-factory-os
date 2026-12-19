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

async function fetchImageAsDataUrl(imageUrl) {
  if (!imageUrl) return "";
  try {
    const res = await fetch(imageUrl);
    if (!res.ok) return "";
    const blob = await res.blob();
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

async function injectWhatsAppText(tabId, text, imageDataUrl, autoSend) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    args: [text, imageDataUrl, autoSend],
    func: (msgText, imgData, shouldSend) => {
      const box =
        document.querySelector('footer div[contenteditable="true"][data-tab="10"]') ||
        document.querySelector('footer div[contenteditable="true"]') ||
        document.querySelector('div[role="textbox"][contenteditable="true"]');
      if (!box) {
        return { ok: false, error: "Abra um grupo no WhatsApp Web antes de enviar." };
      }

      const insertWithNewlines = (targetEl, text) => {
        targetEl.focus();
        document.execCommand("selectAll", false, null);
        document.execCommand("delete", false, null);

        // WhatsApp Web (Lexical) preserva quebras de linha via ClipboardEvent('paste') text/plain
        try {
          const dtText = new DataTransfer();
          dtText.setData("text/plain", text);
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

        const lines = text.split("\n");
        lines.forEach((line, idx) => {
          if (line) {
            document.execCommand("insertText", false, line);
          }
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

      const clickSend = () => {
        const sendBtn =
          document.querySelector('span[data-icon="send"]')?.closest("button") ||
          document.querySelector('button[data-testid="send"]') ||
          document.querySelector('div[aria-label="Enviar"][role="button"]') ||
          document.querySelector('button[aria-label="Enviar"]');
        if (sendBtn) sendBtn.click();
      };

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

          setTimeout(() => {
            const captionBoxes = document.querySelectorAll('div[contenteditable="true"]');
            const captionBox =
              document.querySelector('div[aria-placeholder*="legenda" i]') ||
              document.querySelector('div[aria-label*="legenda" i]') ||
              captionBoxes[captionBoxes.length - 1];
            if (captionBox) {
              insertWithNewlines(captionBox, msgText);
            }
            if (shouldSend) {
              setTimeout(clickSend, 600);
            }
          }, 950);
          return { ok: true, withImage: true };
        } catch {
          // Fallback para texto se o navegador bloquear ClipboardEvent sintético
        }
      }

      insertWithNewlines(box, msgText);

      if (shouldSend) {
        setTimeout(clickSend, 800);
      }
      return { ok: true, withImage: false };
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

  const cooldownSelect = document.getElementById("cooldownSelect");
  const cooldownInfo = document.getElementById("cooldownInfo");
  const btnRefreshQueue = document.getElementById("btnRefreshQueue");
  const btnAutoSendNext = document.getElementById("btnAutoSendNext");
  const waQueueList = document.getElementById("waQueueList");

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

  async function updateCooldownBanner() {
    const st = await getStorage(["lastWaSentAt", "waCooldownMin"]);
    if (st.waCooldownMin) cooldownSelect.value = String(st.waCooldownMin);
    const minMs = Number(cooldownSelect.value || 45) * 60 * 1000;
    const last = Number(st.lastWaSentAt || 0);
    if (!isDaytimeWindow()) {
      cooldownInfo.textContent = "Pausado fora da janela segura (08h–22h).";
      return { canAuto: false, waitMin: 0 };
    }
    if (last && Date.now() - last < minMs) {
      const waitMin = Math.ceil((minMs - (Date.now() - last)) / 60000);
      cooldownInfo.textContent = `Aguarde ${waitMin} min para o próximo envio automático.`;
      return { canAuto: false, waitMin };
    }
    cooldownInfo.textContent = "Janela e intervalo liberados para envio seguro.";
    return { canAuto: true, waitMin: 0 };
  }

  cooldownSelect.addEventListener("change", () => {
    void setStorage({ waCooldownMin: Number(cooldownSelect.value || 45) });
    void updateCooldownBanner();
  });

  async function sendOfferToGroup(offer, autoSend) {
    if (!activeUrl.includes("web.whatsapp.com") || !activeTabId) {
      statusEl.textContent = "Abra web.whatsapp.com e entre no grupo primeiro.";
      return;
    }
    statusEl.textContent = offer.imageUrl
      ? "Preparando foto do produto + legenda com link oficial..."
      : "Colando oferta no grupo...";
    const imgData = await fetchImageAsDataUrl(offer.imageUrl);
    const res = await injectWhatsAppText(activeTabId, offer.text, imgData, autoSend);
    if (!res || !res.ok) {
      statusEl.textContent = res?.error || "Não foi possível escrever no WhatsApp Web.";
      return;
    }
    if (autoSend) {
      await setStorage({ lastWaSentAt: Date.now() });
      if (offer.dispatchId) {
        await fetch(`${API}/api/scheduler/${offer.dispatchId}/mark-sent`, { method: "POST" }).catch(() => {});
      }
      if (offer.productId) {
        const st = await getStorage(["waSentProductIds"]);
        const sentIds = Array.isArray(st.waSentProductIds) ? st.waSentProductIds : [];
        if (!sentIds.includes(offer.productId)) {
          sentIds.push(offer.productId);
          await setStorage({ waSentProductIds: sentIds });
        }
        await fetch(`${API}/api/products/${offer.productId}/mark-whatsapp-sent`, { method: "POST" }).catch(() => {});
      }
      statusEl.textContent = res.withImage
        ? "Foto + legenda com link oficial enviados! Produto marcado como publicado."
        : "Oferta enviada no grupo! Produto marcado como publicado.";
      void updateCooldownBanner();
      void loadReadyOffers();
    } else {
      statusEl.textContent = res.withImage
        ? "Foto + legenda inseridas no grupo! Confira e aperte Enviar."
        : "Oferta colada na caixa do grupo! Confira e aperte Enter.";
    }
  }

  async function loadReadyOffers() {
    waQueueList.innerHTML = '<div class="box">Buscando ofertas prontas...</div>';
    try {
      const [schedRes, prodRes] = await Promise.all([
        fetch(`${API}/api/scheduler`),
        fetch(`${API}/api/products`),
      ]);
      const schedData = schedRes.ok ? await schedRes.json() : { upcoming: [], sent: [] };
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
        .filter((d) => d.payload_text)
        .map((d) => {
          const prod = d.product_id ? prodById.get(d.product_id) : null;
          return {
            dispatchId: d.id,
            productId: d.product_id || null,
            imageUrl: resolveImg(d.media_url || prod?.image_url || ""),
            label: `Fila #${d.id} (${d.channel === "whatsapp_queue" ? "WhatsApp" : "Agendado"})`,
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
        const preview = offer.text.length > 150 ? `${offer.text.slice(0, 150)}...` : offer.text;
        card.innerHTML = `
          <div style="font-size:10px;font-weight:700;color:#fb923c;margin-bottom:4px;">${offer.label}</div>
          <p></p>
          <div class="queue-actions">
            <button class="wa-paste" type="button">Colar no Grupo</button>
            <button class="wa-btn" type="button">Enviar Agora</button>
          </div>
        `;
        card.querySelector("p").textContent = preview;
        card.querySelector(".wa-paste").addEventListener("click", () => void sendOfferToGroup(offer, false));
        card.querySelector(".wa-btn").addEventListener("click", () => void sendOfferToGroup(offer, true));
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
    if (!loadedOffers.length) {
      statusEl.textContent = "Nenhuma oferta pronta para enviar.";
      return;
    }
    await sendOfferToGroup(loadedOffers[0], true);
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
