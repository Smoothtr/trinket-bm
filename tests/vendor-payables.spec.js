const { test, expect } = require("@playwright/test");

const baseUrl = process.env.BASE_URL || "http://localhost:4173";

async function bootstrap(request) {
  return (await request.get(`${baseUrl}/api/bootstrap`)).json();
}

test("vendor payment API validates input and recalculates the vendor ledger", async ({ request }) => {
  const before = await bootstrap(request);
  const vendor = before.vendors.find((item) => before.vendor_ledgers[item.id].payable > 0);
  expect(vendor).toBeTruthy();
  const ledgerBefore = before.vendor_ledgers[vendor.id];
  expect(ledgerBefore.balance).toBe(ledgerBefore.payable - ledgerBefore.paid);

  const post = (data) => request.post(`${baseUrl}/api/vendor-payments`, { data });
  expect((await post({ vendor_id: "ven_missing", amount: 100_000 })).status()).toBe(404);
  expect((await post({ vendor_id: vendor.id, amount: 0 })).status()).toBe(400);
  expect((await post({ vendor_id: vendor.id, amount: -50_000 })).status()).toBe(400);
  expect((await post({ vendor_id: vendor.id, amount: 100_000, date: "2026-02-31" })).status()).toBe(400);
  expect((await post({ vendor_id: vendor.id, amount: 100_000, type: "khac" })).status()).toBe(400);

  const created = await post({ vendor_id: vendor.id, amount: 250_000, date: "2026-11-20", method: "Tiền mặt", note: "Trả đợt 1" });
  expect(created.status()).toBe(201);
  const payment = await created.json();
  expect(payment).toMatchObject({ vendor_id: vendor.id, type: "thanh_toan", amount: 250_000, date: "2026-11-20", method: "Tiền mặt" });

  let ledger = (await bootstrap(request)).vendor_ledgers[vendor.id];
  expect(ledger.paid).toBe(ledgerBefore.paid + 250_000);
  expect(ledger.balance).toBe(ledgerBefore.balance - 250_000);
  expect(ledger.entries.some((entry) => entry.payment_id === payment.id && entry.kind === "payment")).toBeTruthy();

  const patched = await request.patch(`${baseUrl}/api/vendor-payments/${payment.id}`, { data: { amount: 400_000 } });
  expect(patched.status()).toBe(200);
  expect(await patched.json()).toMatchObject({ amount: 400_000, date: "2026-11-20", note: "Trả đợt 1" });
  ledger = (await bootstrap(request)).vendor_ledgers[vendor.id];
  expect(ledger.balance).toBe(ledgerBefore.balance - 400_000);

  const blockedDelete = await request.delete(`${baseUrl}/api/vendors/${vendor.id}`);
  expect(blockedDelete.status()).toBe(409);

  expect((await request.delete(`${baseUrl}/api/vendor-payments/${payment.id}`)).ok()).toBeTruthy();
  expect((await request.delete(`${baseUrl}/api/vendor-payments/${payment.id}`)).status()).toBe(404);
  ledger = (await bootstrap(request)).vendor_ledgers[vendor.id];
  expect(ledger.balance).toBe(ledgerBefore.balance);
});

test("a vendor payment can be recorded from the vendors page and shows in the ledger", async ({ page, request }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const before = await bootstrap(request);
  const vendor = before.vendors.find((item) => before.vendor_ledgers[item.id].balance > 500_000);
  expect(vendor).toBeTruthy();
  const balanceBefore = before.vendor_ledgers[vendor.id].balance;

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator(".nav-item[data-view='vendors']").click();
  await expect(page.locator(".vendor-kpis")).toContainText("Còn nợ NCC");

  const row = page.locator(`.vendors-table tr[data-vendor-id='${vendor.id}']`);
  await expect(row).toBeVisible();
  await row.locator("[data-action='new-vendor-payment']").click();
  const form = page.locator("#vendorPaymentForm");
  await expect(form).toBeVisible();

  await form.locator("[name='amount']").fill("0");
  await page.locator("[data-action='save-vendor-payment']").click();
  await expect(form).toBeVisible();

  await form.locator("[name='amount']").fill("500000");
  await form.locator("[name='note']").fill("Test trả NCC");
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/vendor-payments") && response.request().method() === "POST");
  await page.locator("[data-action='save-vendor-payment']").click();
  expect((await saved).status()).toBe(201);

  const ledgerModal = page.locator(".vendor-ledger");
  await expect(ledgerModal).toBeVisible();
  await expect(ledgerModal).toContainText("Test trả NCC");
  const after = await bootstrap(request);
  expect(after.vendor_ledgers[vendor.id].balance).toBe(balanceBefore - 500_000);

  page.once("dialog", (dialog) => dialog.accept());
  const removed = page.waitForResponse((response) => response.url().includes("/api/vendor-payments/") && response.request().method() === "DELETE");
  await ledgerModal.locator("[data-action='delete-vendor-payment']").first().click();
  expect((await removed).ok()).toBeTruthy();
  await expect(ledgerModal).not.toContainText("Test trả NCC");
  expect((await bootstrap(request)).vendor_ledgers[vendor.id].balance).toBe(balanceBefore);

  await ledgerModal.locator(".modal-footer [data-action='close-modal']").click();
  await page.locator(".nav-item[data-view='finance']").click();
  await expect(page.locator(".payables-table")).toContainText(vendor.name);
  expect(errors).toEqual([]);
});
