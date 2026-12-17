const API = "https://affiliate-factory-api.onrender.com";

let activeUrl = "";

document.addEventListener("DOMContentLoaded", () => {
  const urlEl = document.getElementById("tabUrl");
  const statusEl = document.getElementById("status");
  const btnGen = document.getElementById("btnGenerate");
  const btnCopy = document.getElementById("btnCopy");
  const resultArea = document.getElementById("resultArea");
  const dispatchOut = document.getElementById("dispatchOut");
  const storyPreview = document.getElementById("storyPreview");

  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    activeUrl = tab && tab.url ? tab.url : "";
    urlEl.textContent = activeUrl || "Nenhuma URL detectada.";
  });

  btnGen.addEventListener("click", async () => {
    if (!activeUrl || !activeUrl.startsWith("http")) {
      statusEl.textContent = "Abra um produto da Shopee ou Mercado Livre.";
      return;
    }
    statusEl.textContent = "Lendo produto e gerando Story...";
    btnGen.disabled = true;
    try {
      const r1 = await fetch(`${API}/api/products/inspect-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: activeUrl, commission_rate: 12 }),
      });
      if (!r1.ok) throw new Error("Falha ao ler link.");
      const info = await r1.json();

      const r2 = await fetch(`${API}/api/products`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          niche_profile_id: 1,
          title: info.title || "Produto Capturado",
          platform: info.platform || "shopee",
          category: "Casa & Cozinha",
          original_url: info.original_url || activeUrl,
          affiliate_url: info.affiliate_url || activeUrl,
          price: info.price || 49.9,
          commission_rate: info.commission_rate || 12,
          image_url: info.image_url || "",
        }),
      });
      if (!r2.ok) throw new Error("Falha ao salvar produto.");
      const prod = await r2.json();

      const r3 = await fetch(`${API}/api/products/${prod.id}/story`, {
        method: "POST",
      });
      if (!r3.ok) throw new Error("Falha ao gerar Story.");
      const storyData = await r3.json();

      dispatchOut.value = storyData.dispatch_text || "";
      storyPreview.src = `${API}${storyData.story_url}`;
      resultArea.style.display = "block";
      statusEl.textContent = "Pronto! Produto salvo e Story gerado.";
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
