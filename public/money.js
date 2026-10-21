(function exposeMoneyUtility(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TrinketMoney = api;
})(typeof window !== "undefined" ? window : globalThis, function createMoneyUtility() {
  const integerFormatter = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 });

  function parseMoneyInput(value) {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "number") return Number.isFinite(value) ? Math.round(value) : null;
    const raw = String(value).trim();
    if (!raw) return null;
    const negative = raw.startsWith("-") || raw.startsWith("−");
    const digits = raw.replace(/\D/g, "");
    if (!digits) return null;
    const amount = Number(digits);
    if (!Number.isSafeInteger(amount)) return null;
    return negative ? -amount : amount;
  }

  function formatMoneyInput(value) {
    const amount = parseMoneyInput(value);
    if (amount === null) return "";
    return integerFormatter.format(amount).replace(/^-/, "−");
  }

  function updateMoneyValue(input) {
    const parsed = parseMoneyInput(input.value);
    input.dataset.moneyValue = parsed === null ? "" : String(parsed);
    return parsed;
  }

  function formatMoneyInputElement(input) {
    // Never replace native input/composition text or move the caret while typing.
    if (document.activeElement !== input) input.value = formatMoneyInput(input.value);
    return updateMoneyValue(input);
  }

  function bindMoneyInput(input) {
    if (!input || input.dataset.moneyBound === "true") return input;
    input.dataset.moneyBound = "true";
    input.addEventListener("input", () => updateMoneyValue(input));
    input.addEventListener("keydown", (event) => {
      // Enter may be confirming an IME composition; let the keyboard finish first.
      if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      input.blur();
    });
    input.addEventListener("blur", () => formatMoneyInputElement(input));
    formatMoneyInputElement(input);
    return input;
  }

  function bindMoneyInputs(root = document) {
    root.querySelectorAll("[data-money-input]").forEach(bindMoneyInput);
  }

  function readMoneyInput(input, fallback = 0) {
    const amount = parseMoneyInput(input?.value);
    return amount === null ? fallback : amount;
  }

  function setMoneyInputValue(input, value) {
    if (!input) return;
    const parsedValue = parseMoneyInput(value);
    const formatted = document.activeElement === input
      ? (parsedValue === null ? "" : String(parsedValue)) : formatMoneyInput(value);
    input.value = formatted;
    const parsed = parseMoneyInput(formatted);
    input.dataset.moneyValue = parsed === null ? "" : String(parsed);
  }

  return {
    bindMoneyInput,
    bindMoneyInputs,
    formatMoneyInput,
    formatMoneyInputElement,
    parseMoneyInput,
    readMoneyInput,
    setMoneyInputValue,
  };
});
