const { test, expect } = require("@playwright/test");

test("hóa đơn VN/EN mở trang có tên theo mã deal để lưu PDF, không dùng blob", async ({ page, request }) => {
  const data = await (await request.get("/api/bootstrap")).json();
  const order = data.orders[0];
  await page.goto("/");
  await page.locator('.nav-item[data-view="orders"]').click();
  await page.locator(`[data-action="open-order"][data-order-id="${order.id}"]`).first().click();
  for (const [lang, label] of [["vi", "Hoa-don"], ["en", "Receipt"]]) {
    const popupPromise = page.waitForEvent("popup");
    await page.locator(`[data-action="print-receipt"][data-lang="${lang}"]`).click();
    const receipt = await popupPromise;
    const filename = `Trinket-${label}-${order.order_code}`;
    await expect(receipt).toHaveTitle(filename);
    expect(new URL(receipt.url()).pathname).toBe("/receipt.html");
    expect(new URL(receipt.url()).searchParams.get("order")).toBe(order.id);
    await expect(receipt.locator(".sheet")).toContainText(order.order_code);
    await expect(receipt.locator(".actions button")).toHaveAttribute("title", `${filename}.pdf`);
    if (lang === "vi") await receipt.screenshot({ path: "test-results/receipt-filename.png", fullPage: true });
    await receipt.evaluate(() => { window.print = () => { window.printCalled = true; }; });
    await receipt.locator(".actions button").click();
    expect(await receipt.evaluate(() => window.printCalled)).toBe(true);
    await receipt.emulateMedia({ media: "print" });
    await expect(receipt.locator(".actions")).toBeHidden();
    await receipt.close();
  }
});

test("trang in giữ cơ chế xác thực và báo lỗi khi phiên hết hạn", async ({ page }) => {
  await page.route("**/firebase-client.js", route => route.fulfill({
    contentType: "application/javascript",
    body: 'window.TrinketFirebase = { authHeaders: async () => ({ Authorization: "Bearer test-only" }) };',
  }));
  let authorization;
  await page.route("**/api/receipts/**", route => {
    authorization = route.request().headers().authorization;
    return route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "Phiên đăng nhập đã hết hạn." }) });
  });
  await page.goto("/receipt.html?order=ord_test&lang=vi");
  await expect(page.locator("#receiptStatus")).toHaveText("Phiên đăng nhập đã hết hạn.");
  expect(authorization).toBe("Bearer test-only");
  expect(page.url()).not.toContain("Bearer");
  await expect(page.locator(".sheet")).toHaveCount(0);
});

test("trang in hiển thị lỗi khi deal không còn tồn tại", async ({ page }) => {
  await page.goto("/receipt.html?order=ord_nonexistent&lang=vi");
  await expect(page.locator("#receiptStatus")).toHaveText("Order not found");
  await expect(page.locator(".sheet")).toHaveCount(0);
});
