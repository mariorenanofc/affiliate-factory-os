(() => {
  try {
    const version = chrome.runtime.getManifest().version || "1.2.0";
    document.documentElement.setAttribute("data-af-ext-version", version);
    window.dispatchEvent(
      new CustomEvent("af-extension-detected", { detail: { version } })
    );
  } catch {
    // ignore
  }
})();
