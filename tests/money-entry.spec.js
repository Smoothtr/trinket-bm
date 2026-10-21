const { test, expect } = require("@playwright/test");

async function openForm(page) {
  await page.goto("/");
  await page.locator('.nav-item[data-view="orders"]').click();
  await page.locator('[data-action="new-order"]').first().click();
  await page.locator('[data-action="set-product-mode"][data-mode="custom"]').first().click();
  return page.locator("#orderForm");
}

test("Enter chốt các ô tiền, định dạng số và không gửi form hoặc tự lưu deal", async ({ page }) => {
  const writes = [];
  page.on("request", request => {
    if (request.url().includes("/api/") && ["POST", "PATCH", "PUT", "DELETE"].includes(request.method())) writes.push(request.url());
  });
  const form = await openForm(page);
  await form.evaluate(element => {
    window.moneyFormSubmits = 0;
    element.addEventListener("submit", event => { event.preventDefault(); window.moneyFormSubmits += 1; });
  });
  for (const [selector, raw, formatted] of [
    ['[data-field="unit_cost"]', "5500000", "5.500.000"],
    ['[data-field="unit_price"]', "7000000", "7.000.000"],
    ['[name="price_adjustment"]', "-250000", "−250.000"],
    ['[name="deposit_amount"]', "500000", "500.000"],
    ['.source-line-row [data-field="cost"]', "100000", "100.000"],
  ]) {
    const input = form.locator(selector).first();
    await input.fill(raw);
    await input.press("Enter");
    await expect(input).toHaveValue(formatted);
    await expect(input).not.toBeFocused();
    await expect(form).toBeVisible();
  }
  expect(await page.evaluate(() => window.moneyFormSubmits)).toBe(0);
  expect(writes).toEqual([]);
});

test("Enter xác nhận bộ gõ không chốt sớm hoặc thay đổi số đang nhập", async ({ page }) => {
  const form = await openForm(page);
  const cost = form.locator('[data-field="unit_cost"]');
  await cost.fill("5500000");
  for (const properties of [{ isComposing: true }, { keyCode: 229 }]) {
    const prevented = await cost.evaluate((input, properties) => {
      const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...properties });
      input.dispatchEvent(event);
      return event.defaultPrevented;
    }, properties);
    expect(prevented).toBe(false);
    await expect(cost).toBeFocused();
    await expect(cost).toHaveValue("5500000");
  }
  await cost.press("Enter");
  await expect(cost).toHaveValue("5.500.000");
});

test("gõ số tiền và số âm bằng từng phím giữ đúng số, chỉ thêm dấu phân cách khi rời ô", async ({ page }) => {
  const form = await openForm(page);
  const cost = form.locator('[data-field="unit_cost"]');
  await cost.fill("");
  await cost.pressSequentially("5500000");
  await expect(cost).toHaveValue("5500000");
  await expect(form.locator('[data-pricing-output="item_cost"]')).toContainText("5.500.000");
  await cost.press("Tab");
  await expect(cost).toHaveValue("5.500.000");

  const adjustment = form.locator('[name="price_adjustment"]');
  await adjustment.fill("");
  await adjustment.pressSequentially("-250000");
  await expect(adjustment).toHaveValue("-250000");
  await adjustment.press("Tab");
  await expect(adjustment).toHaveValue("−250.000");
});

test("sửa ở giữa, xóa và dán số tiền không nhảy con trỏ hoặc đổi chữ số", async ({ page }) => {
  const form = await openForm(page);
  const cost = form.locator('[data-field="unit_cost"]');
  await cost.fill("1234567");
  await cost.press("Tab");
  await cost.focus();
  await expect(cost).toHaveValue("1.234.567");
  await cost.press("Home");
  await cost.press("ArrowRight");
  await cost.press("ArrowRight");
  await cost.press("ArrowRight");
  await cost.press("Delete");
  await cost.pressSequentially("9");
  await expect(cost).toHaveValue("1.294.567");
  await cost.press("End");
  await cost.press("Backspace");
  await expect(cost).toHaveValue("1.294.56");
  await cost.press("Tab");
  await expect(cost).toHaveValue("129.456");
  await cost.fill("5.500.000 đ");
  await cost.press("Tab");
  await expect(cost).toHaveValue("5.500.000");
});

test("bộ gõ đang ghép ký tự không bị ghi đè giá trị hay vùng chọn", async ({ page }) => {
  const form = await openForm(page);
  const cost = form.locator('[data-field="unit_cost"]');
  await cost.fill("");
  const observed = await cost.evaluate(input => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.value = "5500000";
    input.setSelectionRange(2, 7);
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertCompositionText", data: "5500000", isComposing: true }));
    const result = { value: input.value, start: input.selectionStart, end: input.selectionEnd };
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "5500000" }));
    return result;
  });
  expect(observed).toEqual({ value: "5500000", start: 2, end: 7 });
  await cost.press("Tab");
  await expect(cost).toHaveValue("5.500.000");
});

test("giá vốn và chiết khấu gõ từng phím được lưu đúng vào deal", async ({ page, request }) => {
  const data = await (await request.get("/api/bootstrap")).json();
  const customer = data.customers[0];
  let createdId;
  try {
    const form = await openForm(page);
    await form.locator('[name="customer_phone"]').fill(customer.phone);
    await page.getByRole("option", { name: new RegExp(customer.full_name) }).first().click();
    await form.locator('[data-field="unit_cost"]').fill("");
    await form.locator('[data-field="unit_cost"]').pressSequentially("5500000");
    await form.locator('[data-field="unit_price"]').fill("7000000");
    await form.locator('[name="price_adjustment"]').fill("");
    await form.locator('[name="price_adjustment"]').pressSequentially("-250000");
    page.on("dialog", dialog => dialog.accept());
    const savedResponse = page.waitForResponse(response => response.url().endsWith("/api/orders") && response.request().method() === "POST");
    await page.locator('[data-action="save-order"]').click();
    const response = await savedResponse;
    expect(response.status()).toBe(201);
    const order = await response.json();
    createdId = order.id;
    expect(order.items[0].unit_cost).toBe(5500000);
    expect(order.price_adjustment).toBe(-250000);
    expect(order.invoice_total).toBe(6750000);
  } finally {
    if (createdId) await request.delete(`/api/orders/${createdId}`);
  }
});
