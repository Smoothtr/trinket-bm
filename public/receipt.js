(async function loadReceipt() {
  try {
    const params = new URLSearchParams(window.location.search);
    const orderId = params.get("order");
    if (!orderId || !/^[A-Za-z0-9_-]+$/.test(orderId)) throw new Error("Mã deal không hợp lệ.");
    const lang = params.get("lang") === "en" ? "en" : "vi";
    const headers = await window.TrinketFirebase.authHeaders();
    const response = await fetch(`/api/receipts/${encodeURIComponent(orderId)}?lang=${lang}`, { headers, cache: "no-store" });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || "Không tải được hóa đơn. Vui lòng thử lại.");
    }
    const receipt = new DOMParser().parseFromString(await response.text(), "text/html");
    if (!receipt.querySelector(".sheet") || !receipt.title) throw new Error("Nội dung hóa đơn không hợp lệ.");
    // Keep a normal same-origin page and its title: blob URLs lose the PDF filename in some browsers.
    document.documentElement.lang = lang;
    document.head.replaceChildren(...receipt.head.childNodes);
    document.body.replaceChildren(...receipt.body.childNodes);
  } catch (error) {
    document.getElementById("receiptStatus").textContent = error.message;
  }
})();
