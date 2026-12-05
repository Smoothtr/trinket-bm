const app = document.querySelector("#app");
const modalHost = document.querySelector("#modalHost");
const toastHost = document.querySelector("#toastHost");
const viewTitle = document.querySelector("#viewTitle");
const appShell = document.querySelector("#appShell");
const DEFAULT_ACCOUNT_PASSWORD = "Gg1234";
const BUSINESS_TIME_ZONE = "Asia/Ho_Chi_Minh";
const BUSINESS_TIME_OFFSET = "+07:00";
const AUTH_SESSION_HINT_KEY = "trinket.auth.session";
const UI_STATE_KEY = "trinket.ui.state";
const VALID_VIEWS = ["dashboard", "orders", "products", "customers", "vendors", "finance", "shipping", "settings"];
const VALID_PRODUCT_TABS = ["catalog", "attributes", "movements"];
const VALID_SETTINGS_TABS = ["permissions", "accounts", "audit"];
const VALID_ORDER_VIEWS = ["table", "kanban"];

function readUiState() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(UI_STATE_KEY) || "{}");
    return {
      view: VALID_VIEWS.includes(saved.view) ? saved.view : "dashboard",
      productTab: VALID_PRODUCT_TABS.includes(saved.productTab) ? saved.productTab : "catalog",
      settingsTab: VALID_SETTINGS_TABS.includes(saved.settingsTab) ? saved.settingsTab : "permissions",
      orderView: VALID_ORDER_VIEWS.includes(saved.orderView) ? saved.orderView : "table",
    };
  } catch (error) {
    return { view: "dashboard", productTab: "catalog", settingsTab: "permissions", orderView: "table" };
  }
}

const initialUiState = readUiState();

function setAuthSessionHint(active) {
  try {
    if (active) localStorage.setItem(AUTH_SESSION_HINT_KEY, "1");
    else localStorage.removeItem(AUTH_SESSION_HINT_KEY);
  } catch (error) {
    // The Firebase session remains authoritative when local storage is unavailable.
  }
}

function finishAuthBootstrap({ revealApp = false } = {}) {
  document.documentElement.classList.toggle("auth-pending", !revealApp);
  document.documentElement.classList.remove("auth-session-pending");
  appShell?.setAttribute("aria-hidden", revealApp ? "false" : "true");
}

function closeModal() {
  const orderForm = modalHost.querySelector(".order-editor-form");
  const productForm = modalHost.querySelector("#productForm");
  if (orderForm?.dataset.uploading === "true" || productForm?.dataset.uploading === "true") {
    toast("Đang tải ảnh lên, vui lòng chờ hoàn tất");
    return;
  }
  cleanupOrderImagePreviews(orderForm);
  cleanupCatalogProductImagePreview(productForm);
  modalHost.innerHTML = "";
}

function syncModalState() {
  const modal = modalHost.querySelector(".modal");
  document.body.classList.toggle("modal-open", Boolean(modal));
  if (!modal) return;
  const focusTarget = modal.querySelector("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])");
  window.setTimeout(() => focusTarget?.focus(), 0);
}

new MutationObserver(syncModalState).observe(modalHost, { childList: true });

const state = {
  data: null,
  session: null,
  view: initialUiState.view,
  search: "",
  period: "all",
  customDateRange: { from: "", to: "" },
  role: "admin",
  statusFilter: "all",
  quickFilter: "all",
  orderSort: { key: "date_order", dir: "desc" },
  orderView: initialUiState.orderView,
  productTab: initialUiState.productTab,
  settingsTab: initialUiState.settingsTab,
  vendorDebtFilter: "all",
  accountUsers: null,
  accountUsersLoading: false,
  accountUsersError: "",
  accountFilters: { q: "", role: "all", status: "all", page: 1, page_size: 10 },
  dragOrderId: null,
  selected: {
    orders: new Set(),
    products: new Set(),
    customers: new Set(),
    vendors: new Set(),
    shipments: new Set(),
  },
};

function persistUiState() {
  try {
    sessionStorage.setItem(UI_STATE_KEY, JSON.stringify({
      view: state.view,
      productTab: state.productTab,
      settingsTab: state.settingsTab,
      orderView: state.orderView,
    }));
  } catch (error) {
    // Navigation still works when session storage is unavailable.
  }
}

let goalEditorDraft = null;

const chartColors = ["#2F6C62", "#8F1D26", "#A97B22", "#5F72C7", "#3F7B53", "#7A4F91"];

const STATUS_ICONS = {
  tu_van: "message-circle",
  cho_coc: "circle-dollar-sign",
  dat_nguon: "package",
  san_xuat: "hammer",
  cho_giao: "package-check",
  dang_giao: "truck",
  hoan_tat: "check-circle",
  huy_hoan: "x-circle",
};

const STATUS_COLORS = {
  tu_van: "#5F72C7",
  cho_coc: "#A97B22",
  dat_nguon: "#2F6C62",
  san_xuat: "#7A4F91",
  cho_giao: "#287A59",
  dang_giao: "#2F73B8",
  hoan_tat: "#3F7B53",
  huy_hoan: "#B3261E",
};

const SHIPMENT_STATUSES = [
  { id: "pending_pickup", label: "Đang giao - Chờ lấy hàng" },
  { id: "picked_up", label: "Đang giao - Đã lấy hàng" },
  { id: "in_transit", label: "Đang giao - Vận chuyển" },
  { id: "delivering", label: "Đang giao - Đang phát" },
  { id: "delivered", label: "Đã giao / Hoàn tất" },
  { id: "failed", label: "Hoàn" },
  { id: "cancelled", label: "Hủy" },
];

const KPI_ICONS = {
  revenue: "trending-up",
  cost: "receipt",
  profit: "percent",
  receivable: "hourglass",
};

const ADDRESS_DATA = window.VIETNAM_ADDRESS_DATA || { legacy: [], current: [] };
const ADDRESS_COUNTS = {
  legacyDistricts: ADDRESS_DATA.legacy.reduce((total, province) => total + province[1].length, 0),
  legacyWards: ADDRESS_DATA.legacy.reduce(
    (total, province) => total + province[1].reduce((districtTotal, district) => districtTotal + district[1].length, 0),
    0,
  ),
  currentWards: ADDRESS_DATA.current.reduce((total, province) => total + province[1].length, 0),
};

const viewNames = {
  dashboard: "Dashboard",
  orders: "Deal",
  products: "Sản phẩm",
  customers: "Khách hàng",
  vendors: "Nguồn hàng",
  finance: "Tài chính",
  shipping: "Vận chuyển",
  settings: "Cấu hình",
};

const moneyFormatter = new Intl.NumberFormat("vi-VN", {
  style: "currency",
  currency: "VND",
  maximumFractionDigits: 0,
});

const numberFormatter = new Intl.NumberFormat("vi-VN");

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function normalizeAddressTerm(value, { stripType = false } = {}) {
  let normalized = String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  if (stripType) {
    normalized = normalized
      .replace(/^(tp\.?|thanh pho|tinh|quan|huyen|thi xa|phuong|xa|thi tran|dac khu)\s+/u, "")
      .trim();
  }
  return normalized;
}

function addressValue(values, preferred, fallback = "") {
  if (!values.length) return "";
  if (values.includes(preferred)) return preferred;
  const preferredKey = normalizeAddressTerm(preferred, { stripType: true });
  const normalizedMatch = preferredKey
    ? values.find((value) => normalizeAddressTerm(value, { stripType: true }) === preferredKey)
    : "";
  return normalizedMatch || (values.includes(fallback) ? fallback : values[0]);
}

function addressOptionTags(values, selected) {
  if (!values.length) return '<option value="">Không có địa chỉ phù hợp</option>';
  return values
    .map((value) => `<option value="${esc(value)}" ${value === selected ? "selected" : ""}>${esc(value)}</option>`)
    .join("");
}

function defaultAddressProvince(provinces) {
  const provinceNames = provinces.map((province) => province[0]);
  return addressValue(provinceNames, "Hồ Chí Minh");
}

function addressPickerSummary(mode) {
  if (mode === "current") {
    return `${fmtNumber(ADDRESS_DATA.current.length)} tỉnh/thành · ${fmtNumber(ADDRESS_COUNTS.currentWards)} phường/xã/đặc khu`;
  }
  return `${fmtNumber(ADDRESS_DATA.legacy.length)} tỉnh/thành · ${fmtNumber(ADDRESS_COUNTS.legacyDistricts)} quận/huyện · ${fmtNumber(ADDRESS_COUNTS.legacyWards)} phường/xã`;
}

function addressPickerTemplate({
  prefix = "customer_",
  idPrefix = "",
  value = {},
  initialMode = "",
  preserveValue = false,
} = {}) {
  const mode = initialMode || value.address_mode || (value.province && !value.district ? "current" : "legacy");
  const provinces = ADDRESS_DATA[mode] || [];
  const provinceNames = provinces.map((province) => province[0]);
  const province = preserveValue ? String(value.province || "") : addressValue(provinceNames, value.province, defaultAddressProvince(provinces));
  if (preserveValue && !provinceNames.includes(province)) provinceNames.unshift(province);
  const provinceEntry = provinces.find((entry) => entry[0] === province);
  const districtNames = mode === "legacy" ? (provinceEntry?.[1] || []).map((district) => district[0]) : [];
  const district = mode === "current" ? "" : preserveValue ? String(value.district || "") : addressValue(districtNames, value.district);
  if (preserveValue && mode === "legacy" && !districtNames.includes(district)) districtNames.unshift(district);
  const districtEntry = mode === "legacy" ? provinceEntry?.[1].find((entry) => entry[0] === district) : null;
  const wardNames = [...(mode === "current" ? provinceEntry?.[1] || [] : districtEntry?.[1] || [])];
  const ward = preserveValue ? String(value.ward || "") : addressValue(wardNames, value.ward);
  if (preserveValue && !wardNames.includes(ward)) wardNames.unshift(ward);
  const provinceId = `${idPrefix}provinceSelect`;
  const districtId = `${idPrefix}districtSelect`;
  const wardId = `${idPrefix}wardSelect`;
  const searchId = `${idPrefix}addressSearch`;
  const modeId = `${idPrefix}addressTwoLevel`;

  return `
    <section class="address-picker field full" data-address-picker data-address-mode="${mode}" ${preserveValue ? 'data-preserve-address="true"' : ""}>
      <div class="address-picker-header">
        <div>
          <h3>Địa chỉ hành chính</h3>
          <p class="small muted">Chọn cấu trúc phù hợp với địa chỉ nhận hàng.</p>
        </div>
        <label class="check-control address-mode-toggle" for="${modeId}">
          <input id="${modeId}" type="checkbox" data-address-mode-toggle ${mode === "current" ? "checked" : ""}>
          <span>Địa chỉ 2 cấp (mới)</span>
        </label>
      </div>
      <div class="field address-search-field">
        <label for="${searchId}">Tìm nhanh địa chỉ</label>
        <div class="address-search-control">
          <i data-lucide="search"></i>
          <input id="${searchId}" type="search" data-address-search autocomplete="off" placeholder="Nhập Hà, Hà Nam, Đống Đa, Bến Thành...">
        </div>
      </div>
      <div class="address-level-grid ${mode === "current" ? "is-two-level" : ""}" data-address-levels>
        <div class="field">
          <label for="${provinceId}">Tỉnh/TP</label>
          <select name="${prefix}province" id="${provinceId}" data-address-province ${preserveValue ? "" : "required"}>${addressOptionTags(provinceNames, province)}</select>
        </div>
        <div class="field" data-address-district-field ${mode === "current" ? "hidden" : ""}>
          <label for="${districtId}">Quận/Huyện</label>
          <select name="${prefix}district" id="${districtId}" data-address-district ${mode === "current" ? "disabled" : preserveValue ? "" : "required"}>${addressOptionTags(districtNames, district)}</select>
        </div>
        <div class="field">
          <label for="${wardId}">Phường/Xã/Đặc khu</label>
          <select name="${prefix}ward" id="${wardId}" data-address-ward ${preserveValue ? "" : "required"}>${addressOptionTags(wardNames, ward)}</select>
        </div>
      </div>
      <p class="address-picker-feedback small muted" data-address-feedback aria-live="polite">${addressPickerSummary(mode)}</p>
    </section>
  `;
}

function fmtMoney(value) {
  return moneyFormatter.format(Number(value || 0)).replace(/^-/, "−");
}

const ORDER_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_ORDER_IMAGE_SIZE = 5 * 1024 * 1024;

function createClientId(prefix) {
  const token = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID().replace(/-/g, "")
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return `${prefix}_${token}`;
}

function moneyInputValue(value) {
  return esc(window.TrinketMoney.formatMoneyInput(value));
}

function readMoneyField(input, fallback = 0) {
  return window.TrinketMoney.readMoneyInput(input, fallback);
}

function setMoneyField(input, value) {
  window.TrinketMoney.setMoneyInputValue(input, value);
}

function parseItemImage(value) {
  if (!value) return null;
  if (typeof value === "object") return value.storage_path ? value : null;
  try {
    const parsed = JSON.parse(value);
    return parsed?.storage_path ? parsed : null;
  } catch (error) {
    return null;
  }
}

function imageSizeLabel(size) {
  const bytes = Number(size || 0);
  if (!bytes) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} MB`;
  return `${Math.ceil(bytes / 1024).toLocaleString("vi-VN")} KB`;
}

function fmtShortMoney(value) {
  const amount = Number(value || 0);
  const abs = Math.abs(amount);
  let compact;
  if (abs >= 1_000_000_000) compact = `${(amount / 1_000_000_000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}tỷ`;
  else if (abs >= 1_000_000) compact = `${(amount / 1_000_000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}tr`;
  else if (abs >= 1_000) compact = `${(amount / 1_000).toLocaleString("vi-VN", { maximumFractionDigits: 0 })}k`;
  else compact = fmtNumber(amount);
  return compact.replace(/^-/, "−");
}

function fmtDeltaMoney(value) {
  const amount = Number(value || 0);
  if (!amount) return "0";
  return `${amount > 0 ? "+" : "-"}${fmtShortMoney(Math.abs(amount))}`;
}

function fmtNumber(value) {
  return numberFormatter.format(Number(value || 0));
}

function fmtPercent(value) {
  return `${Number(value || 0).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;
}

function moneyTone(value) {
  return Number(value || 0) < 0 ? "negative" : "";
}

function profitTone(value) {
  const amount = Number(value || 0);
  return amount < 0 ? "negative" : amount > 0 ? "positive" : "";
}

function businessTimeParts(value = new Date(), { includeTime = false } = {}) {
  const parsed = value instanceof Date ? value : new Date(value);
  const safeDate = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    ...(includeTime ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}),
  }).formatToParts(safeDate);
  return Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
}

function businessDateIso(value = new Date()) {
  const parts = businessTimeParts(value);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function businessDateTimeLocalValue(value = new Date()) {
  const parts = businessTimeParts(value, { includeTime: true });
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function businessDateTimeLocalToIso(value) {
  const raw = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return new Date().toISOString();
  return new Date(`${raw}:00${BUSINESS_TIME_OFFSET}`).toISOString();
}

function businessDayTimestamp(value, endOfDay = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return 0;
  return new Date(`${value}T${endOfDay ? "23:59:59" : "00:00:00"}${BUSINESS_TIME_OFFSET}`).getTime();
}

function fmtDate(value) {
  if (!value) return "-";
  const [year, month, day] = String(value).slice(0, 10).split("-");
  return year && month && day ? `${Number(day)}/${Number(month)}/${year}` : "-";
}

function formatDateInput(value) {
  if (!value) return "";
  const [year, month, day] = String(value).slice(0, 10).split("-");
  return year && month && day ? `${day}/${month}/${year}` : "";
}

function parseViDate(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const viMatch = raw.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  const year = Number(isoMatch?.[1] || viMatch?.[3]);
  const month = Number(isoMatch?.[2] || viMatch?.[2]);
  const day = Number(isoMatch?.[3] || viMatch?.[1]);
  if (!year || !month || !day) return "";
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function validateDateInput(input) {
  if (!input) return true;
  const raw = input.value.trim();
  const valid = !raw || Boolean(parseViDate(raw));
  input.setCustomValidity(valid ? "" : "Ngày không tồn tại. Vui lòng nhập đúng dd/mm/yyyy.");
  return valid;
}

function formIsValid(form) {
  form.querySelectorAll(".date-text").forEach(validateDateInput);
  return form.reportValidity();
}

function fmtDateTime(value) {
  if (!value) return "-";
  return new Date(value).toLocaleString("vi-VN", { timeZone: BUSINESS_TIME_ZONE });
}

function fmtMarketTime(value) {
  if (!value) return "-";
  if (/^\d{1,2}:\d{2}/.test(String(value))) return value;
  return fmtDateTime(value);
}

function marketDelta(value) {
  const amount = Number(value || 0);
  if (!amount) return `<span class="market-delta neutral">0</span>`;
  const tone = amount > 0 ? "up" : "down";
  return `<span class="market-delta ${tone}">${amount > 0 ? "▲" : "▼"} ${fmtShortMoney(Math.abs(amount))}</span>`;
}

function refreshIcons() {
  if (window.lucide) window.lucide.createIcons();
}

function statusLabel(id) {
  return state.data?.meta.order_statuses.find((status) => status.id === id)?.label || id;
}

function paymentLabel(id) {
  return state.data?.meta.payment_statuses.find((status) => status.id === id)?.label || id;
}

function optionTags(items, selected = "", blankLabel = "") {
  const options = blankLabel ? [`<option value="">${esc(blankLabel)}</option>`] : [];
  return options
    .concat(items.map((item) => {
      const value = typeof item === "object" ? item.id : item;
      const label = typeof item === "object" ? item.label : item;
      return `<option value="${esc(value)}" ${String(value) === String(selected) ? "selected" : ""}>${esc(label)}</option>`;
    }))
    .join("");
}

function canSeeFinancials() {
  return ["admin", "accounting"].includes(state.role);
}

function canSeeCosts() {
  return ["admin", "accounting", "ops"].includes(state.role);
}

function canEditCustomUnitCost() {
  return canSeeCosts() || state.role === "sale";
}

function canCreateOrders() {
  return ["admin", "sale"].includes(state.role);
}

function canEditOrders() {
  return ["admin", "sale"].includes(state.role);
}

function canUpdateOrderStatus() {
  return ["admin", "sale", "ops"].includes(state.role);
}

function canManageExpenses() {
  return ["admin", "accounting"].includes(state.role);
}

function canCreatePayments() {
  return ["admin", "accounting", "sale"].includes(state.role);
}

function canManagePayments() {
  return ["admin", "accounting"].includes(state.role);
}

function canManageVendorPayments() {
  return ["admin", "accounting"].includes(state.role);
}

function canManageCatalog() {
  return ["admin", "ops"].includes(state.role);
}

function canManageShipments() {
  return ["admin", "ops"].includes(state.role);
}

function canEditEntity(entity) {
  return {
    orders: canEditOrders(),
    products: canManageCatalog(),
    customers: ["admin", "sale"].includes(state.role),
    vendors: canManageCatalog(),
    shipments: canManageShipments(),
  }[entity] || false;
}

function canDeleteEntity(entity) {
  return {
    orders: state.role === "admin",
    products: canManageCatalog(),
    customers: state.role === "admin",
    vendors: canManageCatalog(),
    shipments: canManageShipments(),
  }[entity] || false;
}

async function api(path, options = {}) {
  const authHeaders = await window.TrinketFirebase.authHeaders();
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json", ...authHeaders, ...(options.headers || {}) },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: response.statusText }));
    throw Object.assign(new Error(error.error || response.statusText), { code: error.code, status: response.status });
  }
  return response.json();
}

async function authenticatedResource(path, { downloadName = "" } = {}) {
  const authHeaders = await window.TrinketFirebase.authHeaders();
  const response = await fetch(path, { headers: authHeaders });
  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: response.statusText }));
    throw new Error(error.error || response.statusText);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  if (downloadName) {
    const link = document.createElement("a");
    link.href = url;
    link.download = downloadName;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  window.open(url, "_blank", "noopener");
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function showLogin(message = "") {
  setAuthSessionHint(false);
  modalHost.innerHTML = `
    <div class="modal-backdrop auth-backdrop">
      <section class="modal auth-screen" role="dialog" aria-modal="true" aria-label="Đăng nhập Trinket" data-auth-lock="true">
        <div class="auth-brand-panel">
          <div class="auth-brand-lockup">
            <span class="auth-brand-logo"><img src="/trinket-logo.png" alt="Trinket"><small>Business Manager</small></span>
          </div>
          <div class="auth-brand-copy">
            <p class="eyebrow">Không gian làm việc nội bộ</p>
            <h1>Quản lý vận hành trang sức trong một nơi.</h1>
            <p>Theo dõi deal, sản phẩm, khách hàng và tài chính với dữ liệu được phân quyền cho từng nhân viên.</p>
          </div>
          <p class="auth-security-note"><i data-lucide="shield-check"></i><span>Hệ thống riêng tư · Firebase Authentication</span></p>
        </div>
        <div class="auth-form-panel">
          <div class="auth-form-header">
            <p class="eyebrow">Nội bộ Trinket</p>
            <h2>Chào mừng trở lại</h2>
            <p>Sử dụng tài khoản nhân viên đã được cấp quyền.</p>
          </div>
          <form id="authLoginForm" class="form-grid auth-form">
            <div class="field full"><label>Email</label><input name="email" type="email" autocomplete="username" required placeholder="ten@trinket.vn"></div>
            <div class="field full"><label>Mật khẩu</label><input name="password" type="password" autocomplete="current-password" required></div>
            ${message ? `<div class="field full auth-message">${esc(message)}</div>` : ""}
          </form>
          <div class="auth-actions">
            <button class="primary auth-submit" type="submit" form="authLoginForm"><i data-lucide="log-in"></i><span>Đăng nhập</span></button>
            <button class="auth-forgot" type="button" data-action="open-login-password-change"><i data-lucide="key-round"></i><span>Đổi mật khẩu</span></button>
          </div>
          <p class="auth-help">Tài khoản mới hoặc vừa được reset sử dụng mật khẩu mặc định do Admin / Chủ cung cấp. Nếu quên mật khẩu, vui lòng liên hệ Admin / Chủ.</p>
        </div>
      </section>
    </div>
  `;
  finishAuthBootstrap();
  refreshIcons();
}

function showRequiredPasswordChange(message = "") {
  modalHost.innerHTML = `
    <div class="modal-backdrop auth-backdrop">
      <section class="modal auth-screen" role="dialog" aria-modal="true" aria-label="Đổi mật khẩu bắt buộc" data-auth-lock="true">
        <div class="auth-brand-panel">
          <div class="auth-brand-lockup">
            <span class="auth-brand-logo"><img src="/trinket-logo.png" alt="Trinket"><small>Business Manager</small></span>
          </div>
          <div class="auth-brand-copy">
            <p class="eyebrow">Bảo vệ tài khoản</p>
            <h1>Tạo mật khẩu riêng trước khi bắt đầu.</h1>
            <p>Mật khẩu mặc định chỉ dùng cho lần đăng nhập đầu tiên hoặc sau khi Admin reset tài khoản.</p>
          </div>
          <p class="auth-security-note"><i data-lucide="shield-check"></i><span>Mật khẩu mới không được ghi vào hồ sơ hoặc Audit log</span></p>
        </div>
        <div class="auth-form-panel">
          <div class="auth-form-header">
            <p class="eyebrow">Bắt buộc đổi mật khẩu</p>
            <h2>Đặt mật khẩu mới</h2>
            <p>Dùng ít nhất 8 ký tự, gồm chữ hoa, chữ thường và chữ số.</p>
          </div>
          <form id="requiredPasswordChangeForm" class="form-grid auth-form">
            <div class="field full"><label>Mật khẩu mới</label><input name="password" type="password" autocomplete="new-password" minlength="8" required></div>
            <div class="field full"><label>Nhập lại mật khẩu mới</label><input name="password_confirm" type="password" autocomplete="new-password" minlength="8" required></div>
            ${message ? `<div class="field full auth-message">${esc(message)}</div>` : ""}
          </form>
          <div class="auth-actions">
            <button class="primary auth-submit" type="submit" form="requiredPasswordChangeForm"><i data-lucide="key-round"></i><span>Đổi mật khẩu</span></button>
            <button class="auth-forgot" type="button" data-action="logout"><span>Đăng xuất</span></button>
          </div>
        </div>
      </section>
    </div>
  `;
  finishAuthBootstrap();
  refreshIcons();
}

function showLoginPasswordChange(message = "", email = "") {
  modalHost.innerHTML = `
    <div class="modal-backdrop auth-backdrop">
      <section class="modal auth-screen" role="dialog" aria-modal="true" aria-label="Đổi mật khẩu tài khoản" data-auth-lock="true">
        <div class="auth-brand-panel">
          <div class="auth-brand-lockup">
            <span class="auth-brand-logo"><img src="/trinket-logo.png" alt="Trinket"><small>Business Manager</small></span>
          </div>
          <div class="auth-brand-copy">
            <p class="eyebrow">Bảo mật tài khoản</p>
            <h1>Đổi mật khẩu chủ động và an toàn.</h1>
            <p>Hệ thống sẽ xác thực mật khẩu hiện tại trước khi cập nhật mật khẩu mới.</p>
          </div>
          <p class="auth-security-note"><i data-lucide="shield-check"></i><span>Mật khẩu không được lưu vào hồ sơ hoặc Audit log</span></p>
        </div>
        <div class="auth-form-panel">
          <div class="auth-form-header">
            <p class="eyebrow">Tài khoản Trinket</p>
            <h2>Đổi mật khẩu</h2>
            <p>Mật khẩu mới cần ít nhất 8 ký tự, gồm chữ hoa, chữ thường và chữ số.</p>
          </div>
          <form id="loginPasswordChangeForm" class="form-grid auth-form">
            <div class="field full"><label>Email</label><input name="email" type="email" autocomplete="username" value="${esc(email)}" required></div>
            <div class="field full"><label>Mật khẩu hiện tại</label><input name="current_password" type="password" autocomplete="current-password" required></div>
            <div class="field full"><label>Mật khẩu mới</label><input name="password" type="password" autocomplete="new-password" minlength="8" required></div>
            <div class="field full"><label>Nhập lại mật khẩu mới</label><input name="password_confirm" type="password" autocomplete="new-password" minlength="8" required></div>
            ${message ? `<div class="field full auth-message">${esc(message)}</div>` : ""}
          </form>
          <div class="auth-actions">
            <button class="primary auth-submit" type="submit" form="loginPasswordChangeForm"><i data-lucide="key-round"></i><span>Cập nhật mật khẩu</span></button>
            <button class="auth-forgot" type="button" data-action="back-to-login"><i data-lucide="arrow-left"></i><span>Quay lại đăng nhập</span></button>
          </div>
        </div>
      </section>
    </div>
  `;
  refreshIcons();
}

function roleDisplayName(role) {
  return { admin: "Admin / Chủ", sale: "Sale", ops: "Vận hành / Kho", accounting: "Kế toán" }[role] || role;
}

function syncSessionChrome(session) {
  const user = session?.user || {};
  const fallbackName = String(user.email || "Trinket").split("@")[0];
  const displayName = String(user.displayName || fallbackName || "Trinket").trim();
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((part) => part[0])
    .join("")
    .toLocaleUpperCase("vi") || "TR";
  const accountName = document.querySelector("#sidebarAccountName");
  const accountRole = document.querySelector("#sidebarAccountRole");
  const avatar = document.querySelector("#sidebarAvatar");
  const logoutButton = document.querySelector("#logoutBtn");
  if (accountName) accountName.textContent = displayName;
  if (accountRole) accountRole.textContent = roleDisplayName(session?.role || state.role);
  if (avatar) avatar.textContent = initials;
  if (logoutButton) logoutButton.hidden = !session?.enabled;
}

async function enterAuthenticatedApp(session) {
  state.session = session;
  if (session.enabled && session.mustChangePassword) {
    setAuthSessionHint(true);
    showRequiredPasswordChange();
    return;
  }
  if (session.enabled && !["admin", "sale", "ops", "accounting"].includes(session.role)) {
    await window.TrinketFirebase.signOut();
    showLogin("Tài khoản chưa được cấp vai trò truy cập Trinket.");
    return;
  }
  if (session.enabled) {
    setAuthSessionHint(true);
    state.role = session.role;
    const roleFilter = document.querySelector("#roleFilter");
    roleFilter.value = session.role;
    roleFilter.disabled = true;
    roleFilter.title = `Vai trò đăng nhập: ${roleDisplayName(session.role)}`;
  } else {
    setAuthSessionHint(false);
  }
  syncSessionChrome(session);
  await loadData();
  render();
  closeModal();
  finishAuthBootstrap({ revealApp: true });
  refreshIcons();
}

async function loadData() {
  state.data = await api("/api/bootstrap");
  syncPeriodFilterOptions();
}

function toast(message, tone = "auto") {
  const node = document.createElement("div");
  const resolvedTone = tone === "auto"
    ? (/^(đã|tạo tài khoản thành công|sản phẩm đã)/i.test(String(message || "").trim()) ? "success" : "warning")
    : tone;
  const icon = resolvedTone === "error" ? "circle-alert" : resolvedTone === "warning" ? "triangle-alert" : "circle-check";
  node.className = `toast is-${resolvedTone}`;
  node.innerHTML = `<i data-lucide="${icon}" aria-hidden="true"></i><span>${esc(message)}</span>`;
  toastHost.appendChild(node);
  refreshIcons();
  setTimeout(() => node.remove(), 3200);
}

function shiftMonth(monthKey, offset) {
  const [year, month] = String(monthKey || "").split("-").map(Number);
  if (!year || !month) return businessDateIso().slice(0, 7);
  const date = new Date(Date.UTC(year, month - 1 + Number(offset || 0), 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function quarterFromMonth(monthKey) {
  const [year, month] = String(monthKey || "").split("-");
  return year && month ? `${year}-Q${Math.ceil(Number(month) / 3)}` : "";
}

function periodLabel(period = state.period) {
  if (period === "all") return "Toàn thời gian";
  if (period === "custom") {
    const from = formatDateInput(state.customDateRange.from);
    const to = formatDateInput(state.customDateRange.to);
    return from && to ? `${from} – ${to}` : "Tùy chỉnh";
  }
  if (/^\d{4}-Q[1-4]$/.test(period)) {
    const [year, quarter] = period.split("-Q");
    return `Quý ${quarter}/${year}`;
  }
  if (/^\d{4}-\d{2}$/.test(period)) {
    const [year, month] = period.split("-");
    return `Tháng ${month}/${year}`;
  }
  return period;
}

function availablePeriodMonths() {
  const currentMonth = businessDateIso().slice(0, 7);
  const dataMonths = [
    ...(state.data?.orders || []).map((order) => String(order.date_order || "").slice(0, 7)),
    ...(state.data?.expenses || []).map((expense) => String(expense.date || "").slice(0, 7)),
    ...(state.data?.settings?.goal_months || []),
  ].filter((month) => /^\d{4}-\d{2}$/.test(month)).sort().reverse();
  const selectedMonth = /^\d{4}-\d{2}$/.test(state.period) ? state.period : "";
  return [...new Set([currentMonth, shiftMonth(currentMonth, -1), selectedMonth, ...dataMonths].filter(Boolean))].slice(0, 12);
}

function syncPeriodFilterOptions() {
  const filter = document.querySelector("#periodFilter");
  if (!filter) return;
  const months = availablePeriodMonths();
  const quarters = [...new Set(months.map(quarterFromMonth).filter(Boolean))];
  filter.innerHTML = [
    `<option value="" disabled>Chọn nhanh kỳ khác…</option>`,
    `<option value="all">Toàn thời gian</option>`,
    `<optgroup label="Theo tháng">${months.map((month) => `<option value="${month}">${periodLabel(month)}</option>`).join("")}</optgroup>`,
    `<optgroup label="Theo quý">${quarters.map((quarter) => `<option value="${quarter}">${periodLabel(quarter)}</option>`).join("")}</optgroup>`,
  ].join("");
  syncPeriodControlState();
}

function syncPeriodControlState() {
  const filter = document.querySelector("#periodFilter");
  const trigger = document.querySelector("#customPeriodButton");
  const summary = document.querySelector("#periodCustomSummary");
  const isCustom = state.period === "custom";
  if (filter) filter.value = isCustom ? "" : state.period;
  if (trigger) trigger.classList.toggle("is-active", isCustom);
  if (summary) summary.textContent = isCustom ? periodLabel("custom") : "Chọn từ ngày đến ngày";
}

function openPeriodRangePopover() {
  const popover = document.querySelector("#periodRangePopover");
  const fromInput = document.querySelector("#periodDateFrom");
  const toInput = document.querySelector("#periodDateTo");
  const trigger = document.querySelector("#customPeriodButton");
  const today = businessDateIso();
  fromInput.value = state.customDateRange.from || `${today.slice(0, 7)}-01`;
  toInput.value = state.customDateRange.to || today;
  popover.hidden = false;
  trigger?.setAttribute("aria-expanded", "true");
  window.setTimeout(() => fromInput.focus(), 0);
}

function closePeriodRangePopover({ restoreFilter = false } = {}) {
  const popover = document.querySelector("#periodRangePopover");
  if (popover) popover.hidden = true;
  document.querySelector("#customPeriodButton")?.setAttribute("aria-expanded", "false");
  if (restoreFilter) syncPeriodControlState();
}

function applyPeriodRange() {
  const from = document.querySelector("#periodDateFrom")?.value || "";
  const to = document.querySelector("#periodDateTo")?.value || "";
  if (!from || !to) return toast("Vui lòng chọn đủ ngày bắt đầu và ngày kết thúc");
  if (from > to) return toast("Ngày bắt đầu phải trước hoặc bằng ngày kết thúc");
  state.customDateRange = { from, to };
  state.period = "custom";
  syncPeriodFilterOptions();
  closePeriodRangePopover();
  render();
}

function dateMatchesPeriod(dateValue, period = state.period, customRange = state.customDateRange) {
  if (period === "all") return true;
  if (!dateValue) return false;
  const date = String(dateValue).slice(0, 10);
  if (period === "custom") return Boolean(customRange.from && customRange.to && date >= customRange.from && date <= customRange.to);
  if (period.includes("-Q")) {
    const [year, quarterRaw] = period.split("-Q");
    const month = Number(date.slice(5, 7));
    const quarter = Math.ceil(month / 3);
    return date.startsWith(year) && String(quarter) === quarterRaw;
  }
  return date.startsWith(period);
}

function isInPeriod(dateValue) {
  return dateMatchesPeriod(dateValue);
}

function orderMatchesSearch(order) {
  const needle = state.search.trim().toLowerCase();
  if (!needle) return true;
  const haystack = [
    order.order_code,
    order.product_type,
    order.product_name,
    order.product_summary,
    ...(order.items || []).flatMap((item) => [item.product_id, item.product_name, item.note, item.specs?.stone]),
    order.customer?.full_name,
    order.customer?.phone,
    order.customer?.account,
    order.customer?.channel,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

function filteredOrders({ ignoreStatus = false } = {}) {
  return state.data.orders
    .filter((order) => isInPeriod(order.date_order))
    .filter(orderMatchesSearch)
    .filter((order) => ignoreStatus || state.statusFilter === "all" || order.status === state.statusFilter)
    .filter((order) => state.quickFilter === "all" || (state.quickFilter === "overdue" && order.overdue) || (state.quickFilter === "receivable" && order.balance_due > 0))
    .sort((a, b) => {
      const dir = state.orderSort.dir === "asc" ? 1 : -1;
      const key = state.orderSort.key;
      const av = a[key] ?? "";
      const bv = b[key] ?? "";
      if (typeof av === "number" || typeof bv === "number") return (Number(av || 0) - Number(bv || 0)) * dir;
      return String(av).localeCompare(String(bv)) * dir;
    });
}

function periodExpenses() {
  return state.data.expenses.filter((expense) => isInPeriod(expense.date));
}

function sum(list, getter) {
  return list.reduce((total, item) => total + Number(getter(item) || 0), 0);
}

function orderRevenue(order) {
  return Number(order?.net_revenue ?? order?.price ?? 0);
}

function orderInvoiceTotal(order) {
  return Number(order?.invoice_total ?? order?.price ?? 0);
}

function groupBy(list, keyGetter, valueGetter = () => 1) {
  return list.reduce((acc, item) => {
    const key = keyGetter(item) || "Khác";
    acc[key] = (acc[key] || 0) + Number(valueGetter(item) || 0);
    return acc;
  }, {});
}

function sortedEntries(record) {
  return Object.entries(record).sort((a, b) => b[1] - a[1]);
}

function receivableRows(orders = state.data.orders) {
  return orders
    .filter((order) => order.balance_due > 0 && order.status !== "huy_hoan")
    .map((order) => {
      const baseDate = order.payment_date || order.date_order;
      const age = baseDate ? Math.max(0, Math.floor((Date.now() - businessDayTimestamp(baseDate)) / 86400000)) : 0;
      return { ...order, debt_age: age };
    })
    .sort((a, b) => b.debt_age - a.debt_age);
}

function todoItems(baseOrders = state.data.orders.filter((order) => order.status !== "huy_hoan")) {
  const orders = baseOrders.filter((order) => order.status !== "huy_hoan");
  const orderIds = new Set(orders.map((order) => order.id));
  const staleShipments = state.data.shipments.filter((shipment) => {
    if (["delivered", "failed", "cancelled"].includes(shipment.status)) return false;
    if (!orderIds.has(shipment.order_id)) return false;
    const last = shipment.status_history?.at(-1)?.at || shipment.created_at;
    return Date.now() - new Date(last).getTime() > 36 * 60 * 60 * 1000;
  });
  return [
    ...orders.filter((order) => order.overdue).map((order) => ({
      tone: "danger",
      label: "Quá hạn",
      text: `${order.order_code} · ${order.customer?.full_name || ""}`,
      meta: `Due ${fmtDate(order.due_date)}`,
      icon: "triangle-alert",
      metaIcon: "calendar-clock",
      status: order.status,
      orderId: order.id,
    })),
    ...orders.filter((order) => order.payment_status === "chua_coc").map((order) => ({
      tone: "warning",
      label: "Chưa cọc",
      text: `${order.order_code} · ${order.product_name}`,
      meta: fmtMoney(orderInvoiceTotal(order)),
      icon: STATUS_ICONS[order.status],
      metaIcon: "circle-dollar-sign",
      status: order.status,
      orderId: order.id,
    })),
    ...receivableRows(orders).slice(0, 4).map((order) => ({
      tone: order.debt_age > 14 ? "danger" : "warning",
      label: "Công nợ",
      text: `${order.customer?.full_name || ""} còn ${fmtMoney(order.balance_due)}`,
      meta: `${order.debt_age} ngày`,
      icon: order.debt_age > 14 ? "triangle-alert" : STATUS_ICONS[order.status],
      metaIcon: "clock-3",
      status: order.status,
      orderId: order.id,
    })),
    ...staleShipments.map((shipment) => ({
      tone: "warning",
      label: "Vận đơn treo",
      text: shipment.tracking_code,
      meta: shipment.status_label,
      icon: "truck",
      metaIcon: "route",
      status: "dang_giao",
      orderId: shipment.order_id,
    })),
  ].slice(0, 8);
}

function searchSummary(count, label) {
  if (!state.search.trim()) return `<span class="tag result-count">${fmtNumber(count)} ${esc(label)}</span>`;
  return `<span class="tag result-count">Tìm "${esc(state.search.trim())}" · ${fmtNumber(count)} ${esc(label)}</span>`;
}

function searchNotice(count, label) {
  const keyword = state.search.trim();
  if (!keyword) return "";
  return `
    <div class="filter-notice">
      <span><strong>Đang lọc:</strong> “${esc(keyword)}” · ${fmtNumber(count)} ${esc(label)}</span>
      <button class="ghost" data-action="clear-search" aria-label="Xóa tìm kiếm"><i data-lucide="x"></i><span>Xóa</span></button>
    </div>
  `;
}

function emptyState(icon, title, detail = "", action = "") {
  return `
    <div class="empty compact">
      <i data-lucide="${esc(icon)}"></i>
      <strong>${esc(title)}</strong>
      ${detail ? `<span>${esc(detail)}</span>` : ""}
      ${action}
    </div>
  `;
}

function selectedIds(entity) {
  return [...(state.selected[entity] || new Set())];
}

function isSelected(entity, id) {
  return state.selected[entity]?.has(id);
}

function clearSelection(entity) {
  if (state.selected[entity]) state.selected[entity].clear();
}

function rowSelect(entity, id, label) {
  if (!canEditEntity(entity) && !canDeleteEntity(entity)) return "";
  return `<input class="row-select" type="checkbox" data-action="toggle-select" data-entity="${esc(entity)}" data-id="${esc(id)}" aria-label="Chọn ${esc(label)}" ${isSelected(entity, id) ? "checked" : ""}>`;
}

function selectAllBox(entity, ids) {
  if (!canEditEntity(entity) && !canDeleteEntity(entity)) return "";
  const selected = selectedIds(entity);
  const allVisibleSelected = ids.length > 0 && ids.every((id) => state.selected[entity]?.has(id));
  return `<input class="row-select" type="checkbox" data-action="toggle-select-all" data-entity="${esc(entity)}" data-ids="${esc(ids.join(","))}" aria-label="Chọn tất cả" ${allVisibleSelected ? "checked" : ""} ${ids.length ? "" : "disabled"}>`;
}

function rowActions(entity, id, label) {
  const edit = canEditEntity(entity);
  const remove = canDeleteEntity(entity);
  if (!edit && !remove) return "";
  return `
    <div class="row-actions">
      ${edit ? `<button class="ghost" data-action="edit-${esc(entity)}" data-id="${esc(id)}" aria-label="Sửa ${esc(label)}" title="Sửa"><i data-lucide="pen-line"></i></button>` : ""}
      ${remove ? `<button class="ghost danger-link" data-action="delete-${esc(entity)}" data-id="${esc(id)}" aria-label="Xóa ${esc(label)}" title="Xóa"><i data-lucide="trash-2"></i></button>` : ""}
    </div>
  `;
}

function bulkBar(entity, label) {
  const count = selectedIds(entity).length;
  const edit = canEditEntity(entity);
  const remove = canDeleteEntity(entity);
  if (!count || (!edit && !remove)) return "";
  return `
    <section class="bulk-bar">
      <span><strong>${fmtNumber(count)}</strong> ${esc(label)} đã chọn</span>
      <div class="toolbar-right">
        ${edit ? `<button class="button" data-action="bulk-edit" data-entity="${esc(entity)}"><i data-lucide="pen-line"></i><span>Sửa hàng loạt</span></button>` : ""}
        ${remove ? `<button class="danger" data-action="bulk-delete" data-entity="${esc(entity)}"><i data-lucide="trash-2"></i><span>Xóa hàng loạt</span></button>` : ""}
        <button class="ghost" data-action="clear-selection" data-entity="${esc(entity)}"><i data-lucide="x"></i><span>Bỏ chọn</span></button>
      </div>
    </section>
  `;
}

function kpiCard(label, value, note = "", tone = "", options = {}) {
  const icon = options.icon || "circle";
  const trend = options.trend;
  const trendText = trend?.label || "";
  const trendClass = trend?.sentiment || trend?.direction || (trend?.value >= 0 ? "up" : "down");
  const actionAttrs = options.action ? ` role="button" tabindex="0" data-action="${esc(options.action)}" ${options.view ? `data-view="${esc(options.view)}"` : ""} ${options.filter ? `data-filter="${esc(options.filter)}"` : ""}` : "";
  return `
    <article class="kpi-card ${options.action ? "is-clickable" : ""}"${actionAttrs}>
      <div class="kpi-top">
        <span>${esc(label)}</span>
        <i data-lucide="${esc(icon)}"></i>
      </div>
      <strong class="${tone}">${esc(value)}</strong>
      <em>${esc(note)}</em>
      ${trend ? `<small class="trend ${trendClass}">${esc(trendText)}</small>` : ""}
    </article>
  `;
}

function statusPill(status) {
  return `<span class="status-pill status-${esc(status)}"><i data-lucide="${esc(STATUS_ICONS[status] || "circle")}"></i>${esc(statusLabel(status))}</span>`;
}

function donutChart(entries) {
  const total = entries.reduce((value, [, amount]) => value + amount, 0);
  if (!total) return emptyState("pie-chart", "Chưa có dữ liệu trong kỳ", "Thử chọn kỳ khác hoặc tạo deal mới.");
  let cursor = 0;
  const stops = entries
    .map(([, amount], index) => {
      const start = cursor;
      const end = cursor + (amount / total) * 100;
      cursor = end;
      const color = chartColors[index % chartColors.length];
      return `${color} ${start}% ${end}%`;
    })
    .join(", ");
  return `
    <div class="donut-layout">
      <div class="donut" style="background: conic-gradient(${stops});"></div>
      <div class="legend">
        ${entries
          .map(([label, amount], index) => {
            const percent = Math.round((amount / total) * 1000) / 10;
            return `
              <div class="legend-row" title="${esc(label)}: ${fmtNumber(amount)} đơn · ${fmtPercent(percent)}">
                <span class="swatch" style="background:${chartColors[index % chartColors.length]}"></span>
                <span>${esc(label)}</span>
                <strong>${fmtNumber(amount)} · ${fmtPercent(percent)}</strong>
              </div>
            `;
          })
          .join("")}
      </div>
    </div>
  `;
}

function barChart(entries, formatter = fmtMoney) {
  const max = Math.max(1, ...entries.map(([, value]) => value));
  const total = entries.reduce((value, [, amount]) => value + amount, 0);
  if (!entries.length) return emptyState("bar-chart-3", "Chưa có dữ liệu trong kỳ", "Khi có dữ liệu, biểu đồ sẽ tự cập nhật.");
  return `
    <div class="bar-list">
      ${entries
        .map(([label, value], index) => {
          const width = Math.max(3, Math.round((value / max) * 100));
          const percent = total ? Math.round((value / total) * 1000) / 10 : 0;
          return `
            <div class="bar-row" title="${esc(label)}: ${esc(formatter(value))} · ${fmtPercent(percent)}">
              <span>${esc(label)}</span>
              <div class="bar-track"><div class="bar-fill" style="width:${width}%;background:${chartColors[index % chartColors.length]}"></div></div>
              <strong class="money">${esc(formatter(value))}<small>${fmtPercent(percent)}</small></strong>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function lineChart(series) {
  const compact = window.matchMedia("(max-width: 767px)").matches;
  const chartSeries = compact ? series.slice(-6) : series;
  const width = compact ? Math.max(420, chartSeries.length * 72) : Math.max(720, chartSeries.length * 90);
  const height = 240;
  const pad = 28;
  const scaleMax = Math.max(1, ...chartSeries.flatMap((point) => [point.revenue, point.profit, point.target || 0]));
  const xStep = chartSeries.length > 1 ? (width - pad * 2) / (chartSeries.length - 1) : 0;
  const points = (key) =>
    chartSeries
      .map((point, index) => {
        const x = pad + index * xStep;
        const y = height - pad - (point[key] / scaleMax) * (height - pad * 2);
        return `${x},${y}`;
      })
      .join(" ");
  const latestTarget = chartSeries.at(-1)?.target || 0;
  return `
    <div class="line-chart-scroll"><svg class="line-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Doanh thu và lợi nhuận theo tháng">
      ${[0, 0.25, 0.5, 0.75, 1]
        .map((ratio) => {
          const y = height - pad - ratio * (height - pad * 2);
          return `<line x1="${pad}" y1="${y}" x2="${width - pad}" y2="${y}" stroke="#F0EBE3" /><text x="4" y="${y + 4}" font-size="11" fill="#746F68">${fmtShortMoney(scaleMax * ratio)}</text>`;
        })
        .join("")}
      <line x1="${pad}" y1="${height - pad}" x2="${width - pad}" y2="${height - pad}" stroke="#E8E2DA" />
      <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${height - pad}" stroke="#E8E2DA" />
      <polyline points="${points("target")}" fill="none" stroke="#A97B22" stroke-width="1.5" stroke-dasharray="6 5" stroke-linecap="round" stroke-linejoin="round" />
      <polyline points="${points("revenue")}" fill="none" stroke="#2F6C62" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
      <polyline points="${points("profit")}" fill="none" stroke="#8F1D26" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
      ${chartSeries
        .map((point, index) => {
          const x = pad + index * xStep;
          const revenueY = height - pad - (point.revenue / scaleMax) * (height - pad * 2);
          return `<circle cx="${x}" cy="${revenueY}" r="3" fill="#2F6C62"><title>Doanh thu T${point.label}: ${fmtMoney(point.revenue)}</title></circle>`;
        })
        .join("")}
      ${chartSeries
        .map((point, index) => {
          const x = pad + index * xStep;
          return `<text x="${x}" y="${height - 6}" text-anchor="middle" font-size="11" fill="#746F68">T${esc(point.label)}</text>`;
        })
        .join("")}
    </svg></div>
    <div class="legend-row"><span class="swatch" style="background:#2F6C62"></span><span>Doanh thu</span><strong></strong></div>
    <div class="legend-row"><span class="swatch" style="background:#8F1D26"></span><span>Lợi nhuận</span><strong></strong></div>
    <div class="legend-row"><span class="swatch dashed" style="background:#A97B22"></span><span>Mục tiêu tự đặt</span><strong>${fmtMoney(latestTarget)}</strong></div>
  `;
}

function renderTodoPanel(orders) {
  const items = todoItems(orders);
  return `
    <article class="panel">
      <div class="panel-header">
        <h2>Việc cần làm</h2>
        <span class="tag">${items.length} mục</span>
      </div>
      <div class="panel-body">
        ${
          items.length
            ? items
                .map(
                  (item) => `
            <button class="todo-row ${esc(item.tone)}" data-action="open-order" data-order-id="${esc(item.orderId)}">
              <span class="todo-icon"><i data-lucide="${esc(item.icon || STATUS_ICONS[item.status] || "circle-alert")}"></i></span>
              <span><strong class="todo-label">${esc(item.label)}</strong><br><small>${esc(item.text)}</small></span>
              <em class="todo-meta"><i data-lucide="${esc(item.metaIcon || "info")}"></i>${esc(item.meta)}</em>
            </button>
          `,
                )
                .join("")
            : `<div class="empty compact">Không có cảnh báo trong kỳ này</div>`
        }
      </div>
    </article>
  `;
}

function renderReceivableList(rows) {
  if (!rows.length) return `<div class="empty compact">Không còn khoản phải thu</div>`;
  return rows
    .map(
      (order) => `
        <button class="metric-row action-row" data-action="open-order" data-order-id="${esc(order.id)}">
          <span><strong>${esc(order.customer?.full_name || "")}</strong><br><small>${esc(order.order_code)} · ${order.debt_age} ngày</small></span>
          <strong>${fmtMoney(order.balance_due)}</strong>
        </button>
      `,
    )
    .join("");
}

function pipelineChart(orders) {
  const entries = state.data.meta.order_statuses.map((status) => {
    const items = orders.filter((order) => order.status === status.id);
    return [status.label, sum(items, orderRevenue), items.length, status.id];
  });
  const max = Math.max(1, ...entries.map(([, value]) => value));
  return `
    <div class="bar-list compact-bars">
      ${entries
        .map(([label, value, count, status], index) => {
          const width = Math.max(3, Math.round((value / max) * 100));
          return `
            <button class="bar-row action-row" title="${esc(label)}: ${fmtMoney(value)} · ${count} deal" data-action="filter-status" data-status-id="${esc(status)}">
              <span>${statusPill(status)}</span>
              <div class="bar-track"><div class="bar-fill" style="width:${width}%;background:${chartColors[index % chartColors.length]}"></div></div>
              <strong class="money">${fmtShortMoney(value)}<small>${count} deal</small></strong>
            </button>
          `;
        })
        .join("")}
    </div>
  `;
}

function agingChart(rows) {
  const buckets = [
    ["0-7 ngày", (age) => age <= 7],
    ["8-15 ngày", (age) => age >= 8 && age <= 15],
    ["16-30 ngày", (age) => age >= 16 && age <= 30],
    [">30 ngày", (age) => age > 30],
  ].map(([label, test]) => [label, sum(rows.filter((order) => test(order.debt_age)), (order) => order.balance_due)]);
  return barChart(buckets, fmtShortMoney);
}

function marginChart(orders) {
  const byType = Object.entries(
    orders.reduce((acc, order) => {
      const key = order.product_type || "Khác";
      if (!acc[key]) acc[key] = { revenue: 0, profit: 0 };
      acc[key].revenue += orderRevenue(order);
      acc[key].profit += Number(order.profit || 0);
      return acc;
    }, {}),
  )
    .map(([label, item]) => [label, item.revenue, item.profit, item.revenue ? Math.round((item.profit / item.revenue) * 1000) / 10 : 0])
    .sort((a, b) => b[2] - a[2]);
  if (!byType.length) return emptyState("percent", "Chưa có dữ liệu biên lợi nhuận", "Hãy chọn kỳ khác hoặc tạo đơn mới.");
  const max = Math.max(1, ...byType.map(([, revenue]) => revenue));
  return `
    <div class="bar-list">
      ${byType
        .map(([label, revenue, profit, margin], index) => `
          <div class="bar-row" title="${esc(label)}: doanh thu ${fmtMoney(revenue)}, lãi ${fmtMoney(profit)}, biên ${fmtPercent(margin)}">
            <span>${esc(label)}</span>
            <div class="dual-bar">
              <div class="bar-track"><div class="bar-fill" style="width:${Math.max(3, Math.round((revenue / max) * 100))}%;background:#2f6c62"></div></div>
              <div class="bar-track slim"><div class="bar-fill" style="width:${Math.max(3, Math.round((Math.max(profit, 0) / max) * 100))}%;background:${chartColors[(index + 1) % chartColors.length]}"></div></div>
            </div>
            <strong class="money ${moneyTone(profit)}">${fmtPercent(margin)}<small>${fmtShortMoney(profit)}</small></strong>
          </div>
        `)
        .join("")}
    </div>
  `;
}

const GOAL_METRICS = [
  { id: "revenue", label: "Doanh thu", format: fmtMoney },
  { id: "profit", label: "Lợi nhuận", format: fmtMoney },
  { id: "orders", label: "Số deal", format: fmtNumber },
  { id: "aov", label: "Giá trị đơn TB", format: fmtMoney },
];

function goalMetric(metric) {
  return GOAL_METRICS.find((item) => item.id === metric) || GOAL_METRICS[0];
}

function goalActual(goal, orders) {
  const revenue = sum(orders, orderRevenue);
  if (goal.metric === "profit") return sum(orders, (order) => order.profit);
  if (goal.metric === "orders") return orders.length;
  if (goal.metric === "aov") return orders.length ? revenue / orders.length : 0;
  return revenue;
}

function goalMonthsInPeriod(months) {
  if (state.period === "all") return months;
  if (state.period === "custom") {
    const fromMonth = state.customDateRange.from.slice(0, 7);
    const toMonth = state.customDateRange.to.slice(0, 7);
    return months.filter((month) => fromMonth && toMonth && month >= fromMonth && month <= toMonth);
  }
  if (state.period.includes("-Q")) {
    const [year, quarterRaw] = state.period.split("-Q");
    const start = (Number(quarterRaw) - 1) * 3 + 1;
    return months.filter((month) => month.startsWith(`${year}-`) && Number(month.slice(5)) >= start && Number(month.slice(5)) < start + 3);
  }
  return months.filter((month) => month === state.period);
}

function goalTarget(goal, months) {
  const values = goalMonthsInPeriod(months).map((month) => Number(goal.targets?.[month] || 0));
  if (!values.length) return 0;
  const total = values.reduce((result, value) => result + value, 0);
  return goal.metric === "aov" ? total / values.length : total;
}

function renderGoalProgress(orders) {
  const settings = state.data.settings || {};
  const goals = settings.business_goals || [];
  const months = settings.goal_months || [];
  if (!goals.length) return "";
  return `
    <section class="panel goal-progress-panel">
      <div class="panel-header">
        <div><h2>Tiến độ mục tiêu</h2><p class="small muted">Theo kỳ đang chọn; số liệu thực tế lấy từ deal, mục tiêu do shop cấu hình.</p></div>
        ${state.role === "admin" ? `<button class="ghost" data-action="edit-revenue-targets" title="Cấu hình mục tiêu"><i data-lucide="settings-2"></i><span>Cấu hình</span></button>` : ""}
      </div>
      <div class="panel-body goal-progress-grid">
        ${goals.map((goal) => {
          const metric = goalMetric(goal.metric);
          const actual = goalActual(goal, orders);
          const target = goalTarget(goal, months);
          const progress = target > 0 ? Math.max(0, Math.round((actual / target) * 100)) : 0;
          return `<article class="goal-progress-item" style="--goal-color:${esc(goal.color || chartColors[0])}">
            <div class="goal-progress-heading"><span>${esc(goal.name)}</span><strong>${target ? `${fmtNumber(progress)}%` : "Chưa đặt"}</strong></div>
            <div class="goal-progress-values"><strong>${metric.format(actual)}</strong><span>/ ${target ? metric.format(target) : "-"}</span></div>
            <div class="goal-progress-track"><span style="width:${Math.min(progress, 100)}%"></span></div>
            <small>${esc(metric.label)}${progress > 100 ? ` · vượt ${fmtNumber(progress - 100)}%` : ""}</small>
          </article>`;
        }).join("")}
      </div>
    </section>
  `;
}

function renderDashboard() {
  const orders = filteredOrders({ ignoreStatus: true }).filter((order) => order.status !== "huy_hoan");
  const expenses = periodExpenses();
  const revenue = sum(orders, orderRevenue);
  const cogs = sum(orders, (order) => order.total_cost);
  const profit = revenue - cogs;
  const opEx = sum(expenses, (expense) => expense.amount);
  const netProfit = profit - opEx;
  const receivable = sum(orders, (order) => order.balance_due);
  const margin = revenue ? Math.round((profit / revenue) * 1000) / 10 : 0;
  const productCounts = sortedEntries(groupBy(orders, (order) => order.product_type));
  const revenueByType = sortedEntries(groupBy(orders, (order) => order.product_type, orderRevenue));
  const expenseByCategory = sortedEntries(groupBy(expenses, (expense) => expense.category, (expense) => expense.amount));
  const monthlySeries = buildMonthlySeries();
  const previous = previousMonthPeriod(state.period);
  const previousStats = previous ? periodStats(previous, { applySearch: true }) : null;
  const debtRows = receivableRows(orders);

  return `
    <div class="stack">
      ${searchNotice(orders.length, "deal trong dashboard")}
      <section class="kpi-grid">
        ${kpiCard("Tổng doanh thu", fmtMoney(revenue), `${fmtNumber(orders.length)} đơn trong kỳ`, "", { icon: KPI_ICONS.revenue, trend: previousStats && trendFor(revenue, previousStats.revenue, "positive"), action: "switch-view", view: "orders" })}
        ${canSeeCosts() ? kpiCard("Tổng chi phí", fmtMoney(cogs), "Giá vốn + phí ship", "", { icon: KPI_ICONS.cost, trend: previousStats && trendFor(cogs, previousStats.cogs, "risk"), action: "switch-view", view: "vendors" }) : kpiCard("Tổng chi phí", "Ẩn theo quyền", "Chọn Admin/Kế toán để xem", "", { icon: KPI_ICONS.cost })}
        ${canSeeFinancials() ? kpiCard("Lợi nhuận gộp", fmtMoney(profit), `Biên ${fmtPercent(margin)}`, profitTone(profit), { icon: KPI_ICONS.profit, trend: previousStats && trendFor(profit, previousStats.profit, "positive"), action: "switch-view", view: "finance" }) : kpiCard("Lợi nhuận gộp", "Ẩn theo quyền", "Trường nhạy cảm", "", { icon: KPI_ICONS.profit })}
        ${kpiCard("Tiền chờ thu", fmtMoney(receivable), `AOV ${fmtMoney(orders.length ? revenue / orders.length : 0)}`, "risk", { icon: KPI_ICONS.receivable, trend: previousStats && trendFor(receivable, previousStats.receivable, "risk"), action: "switch-view", view: "finance", filter: "receivable" })}
      </section>

      ${renderGoalProgress(orders)}

      <section class="grid-2">
        ${renderTodoPanel(orders)}
        <article class="panel">
          <div class="panel-header"><h2>Công nợ phải thu</h2><span class="tag">${fmtMoney(receivable)}</span></div>
          <div class="panel-body">${renderReceivableList(debtRows.slice(0, 5))}</div>
        </article>
      </section>

      <section class="grid-2">
        <article class="panel charts">
          <div class="panel-header"><h2>Đơn theo loại sản phẩm</h2><span class="tag">${esc(periodLabel())}</span></div>
          <div class="panel-body">${donutChart(productCounts)}</div>
        </article>
        <article class="panel charts">
          <div class="panel-header"><h2>Doanh thu theo loại sản phẩm</h2><span class="tag">VNĐ</span></div>
          <div class="panel-body">${barChart(revenueByType, fmtShortMoney)}</div>
        </article>
      </section>

      <section class="grid-2">
        <article class="panel charts">
          <div class="panel-header">
            <h2>Doanh thu theo tháng</h2>
            <div class="toolbar-right">
              <span class="tag">Mục tiêu tự đặt</span>
              ${state.role === "admin" ? `<button class="ghost" data-action="edit-revenue-targets" title="Sửa mục tiêu doanh thu"><i data-lucide="target"></i><span>Sửa mục tiêu</span></button>` : ""}
            </div>
          </div>
          <div class="panel-body">${lineChart(monthlySeries)}</div>
        </article>
        <article class="panel charts">
          <div class="panel-header"><h2>Chi phí theo nhóm</h2><span class="tag">Lãi/lỗ</span></div>
          <div class="panel-body">
            ${barChart(expenseByCategory, fmtMoney)}
            <div class="metric-row"><span>Lợi nhuận thuần</span><strong class="${netProfit < 0 ? "negative" : ""}">${canSeeFinancials() ? fmtMoney(netProfit) : "Ẩn theo quyền"}</strong></div>
            ${netProfit < 0 && canSeeFinancials() ? `<p class="small warning-text">Chi phí vận hành đang lớn hơn lãi gộp trong kỳ lọc, cần kiểm tra nhóm chi phí cao nhất.</p>` : ""}
          </div>
        </article>
      </section>

      <section class="grid-3">
        <article class="panel charts">
          <div class="panel-header"><h2>Phễu pipeline</h2><span class="tag">Deal + giá trị</span></div>
          <div class="panel-body">${pipelineChart(orders)}</div>
        </article>
        <article class="panel charts">
          <div class="panel-header"><h2>Tuổi nợ công nợ</h2><span class="tag">Tuổi nợ</span></div>
          <div class="panel-body">${agingChart(debtRows)}</div>
        </article>
        <article class="panel charts">
          <div class="panel-header"><h2>Biên lợi nhuận theo loại</h2><span class="tag">DT vs Lợi nhuận</span></div>
          <div class="panel-body">${canSeeFinancials() ? marginChart(orders) : emptyState("lock", "Ẩn theo quyền", "Chọn Admin/Kế toán để xem biên lợi nhuận.")}</div>
        </article>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h2>Bảng đơn trên dashboard</h2>
          <div class="toolbar-right">
            <a class="button" href="#" data-action="export-orders"><i data-lucide="download"></i><span>CSV</span></a>
          </div>
        </div>
        <div class="table-wrap">${ordersTable(orders.slice(0, 8))}</div>
      </section>
    </div>
  `;
}

function buildMonthlySeries() {
  const settings = state.data.settings || {};
  const months = settings.goal_months?.length ? settings.goal_months : ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"];
  const revenueGoal = (settings.business_goals || []).find((goal) => goal.metric === "revenue");
  const targets = revenueGoal?.targets || settings.monthly_revenue_targets || {};
  const defaultTarget = revenueGoal ? 0 : Number(settings.default_monthly_revenue_target || 0);
  return months.map((month) => {
    const monthOrders = state.data.orders.filter((order) => String(order.date_order).startsWith(month) && order.status !== "huy_hoan");
    return {
      month,
      label: `${month.slice(5)}/${month.slice(2, 4)}`,
      revenue: sum(monthOrders, orderRevenue),
      profit: sum(monthOrders, (order) => order.profit),
      target: Number(targets[month] ?? defaultTarget),
    };
  });
}

function previousMonthPeriod(period) {
  if (!/^\d{4}-\d{2}$/.test(period)) return null;
  return shiftMonth(period, -1);
}

function periodStats(period, options = {}) {
  const orders = state.data.orders
    .filter((order) => order.status !== "huy_hoan" && dateMatchesPeriod(order.date_order, period))
    .filter((order) => !options.applySearch || orderMatchesSearch(order));
  const expenses = state.data.expenses.filter((expense) => dateMatchesPeriod(expense.date, period));
  const revenue = sum(orders, orderRevenue);
  const cogs = sum(orders, (order) => order.total_cost);
  const profit = revenue - cogs;
  const receivable = sum(orders, (order) => order.balance_due);
  return { revenue, cogs, profit, receivable, expenses: sum(expenses, (expense) => expense.amount) };
}

function trendFor(current, previous, semantic = "positive") {
  if (previous === null || previous === undefined) return null;
  const diff = Number(current || 0) - Number(previous || 0);
  const direction = diff > 0 ? "up" : diff < 0 ? "down" : "flat";
  const isRiskMetric = semantic === "risk";
  const sentiment = direction === "flat" ? "flat" : isRiskMetric === (diff > 0) ? "bad" : "good";
  const arrow = direction === "up" ? "▲" : direction === "down" ? "▼" : "•";
  return { value: diff, direction, sentiment, label: `${arrow} ${fmtDeltaMoney(diff)} so kỳ trước` };
}

function sortHeader(label, key, className = "") {
  const active = state.orderSort.key === key;
  const icon = active ? (state.orderSort.dir === "asc" ? "arrow-up" : "arrow-down") : "chevrons-up-down";
  return `<th class="${className} ${active ? "is-sorted" : ""}"><button class="th-sort ${active ? "is-active" : ""}" data-action="sort-orders" data-sort-key="${esc(key)}" aria-sort="${active ? (state.orderSort.dir === "asc" ? "ascending" : "descending") : "none"}">${esc(label)} <i data-lucide="${icon}"></i></button></th>`;
}

function ordersTable(orders) {
  if (!orders.length) {
    const action = canCreateOrders()
      ? `<button class="button" data-action="new-order"><i data-lucide="plus"></i><span>Tạo deal</span></button>`
      : "";
    return emptyState("inbox", "Không có đơn phù hợp bộ lọc", "Thử đổi kỳ, trạng thái hoặc từ khóa tìm kiếm.", action);
  }
  const orderIds = orders.map((order) => order.id);
  return `
    <table class="orders-table">
      <thead>
        <tr>
          <th class="select-col">${selectAllBox("orders", orderIds)}</th>
          ${sortHeader("Mã đơn", "order_code")}
          <th>Khách</th>
          <th>Sản phẩm</th>
          <th>Trạng thái</th>
          ${sortHeader("Due date", "due_date")}
          ${sortHeader("Tổng thanh toán", "invoice_total", "money")}
          ${sortHeader("Đã thu", "paid_amount", "money")}
          ${sortHeader("Doanh thu", "price", "money")}
          ${sortHeader("Giá vốn", "total_cost", "money")}
          ${sortHeader("Lãi", "profit", "money")}
          ${sortHeader("Còn thu", "balance_due", "money")}
          <th>Thao tác</th>
        </tr>
      </thead>
      <tbody>
        ${orders
          .map(
            (order) => `
          <tr data-action="open-order" data-order-id="${esc(order.id)}">
            <td data-label="Chọn" class="select-col">${rowSelect("orders", order.id, order.order_code)}</td>
            <td data-label="Mã đơn" class="order-code-cell"><strong>${esc(order.order_code)}</strong><br><span class="small muted">${fmtDate(order.date_order)}</span></td>
            <td data-label="Khách">${esc(order.customer?.full_name || "")}<br><span class="small muted">${esc(order.customer?.phone || "")}</span></td>
            <td data-label="Sản phẩm">${esc(order.product_summary || order.product_name)}<br><span class="small muted">${fmtNumber(order.product_count || 1)} sản phẩm</span></td>
            <td data-label="Trạng thái">${statusPill(order.status)}</td>
            <td data-label="Due date" class="${order.overdue ? "overdue" : ""}">${fmtDate(order.due_date)}<br><span class="small muted">${order.days_since_order} ngày</span></td>
            <td data-label="Tổng thanh toán" class="money"><strong>${fmtMoney(orderInvoiceTotal(order))}</strong></td>
            <td data-label="Đã thu" class="money">${fmtMoney(order.paid_amount)}</td>
            <td data-label="Doanh thu" class="money">${fmtMoney(orderRevenue(order))}</td>
            <td data-label="Giá vốn" class="money">${canSeeCosts() ? (order.total_cost ? fmtMoney(order.total_cost) : `<span class="muted">—</span>`) : "Ẩn"}</td>
            <td data-label="Lãi" class="money ${moneyTone(order.profit)}">${canSeeFinancials() ? fmtMoney(order.profit) : "Ẩn"}</td>
            <td data-label="Còn thu" class="money">${fmtMoney(order.balance_due)}</td>
            <td data-label="Thao tác" class="table-actions">${rowActions("orders", order.id, order.order_code)}</td>
          </tr>`,
          )
          .join("")}
      </tbody>
    </table>
  `;
}

function renderOrders() {
  const orders = filteredOrders();
  const statusOptions = [
    `<option value="all">Tất cả trạng thái</option>`,
    ...state.data.meta.order_statuses.map((status) => `<option value="${esc(status.id)}" ${state.statusFilter === status.id ? "selected" : ""}>${esc(status.label)}</option>`),
  ].join("");

  return `
    <div class="stack">
      <section class="toolbar">
        <div class="toolbar-left">
          <div class="view-switcher" role="group" aria-label="Kiểu hiển thị Deal">
            <button class="button ${state.orderView === "table" ? "is-active" : ""}" data-action="set-order-view" data-mode="table"><i data-lucide="table-2"></i><span>Bảng</span></button>
            <button class="button ${state.orderView === "kanban" ? "is-active" : ""}" data-action="set-order-view" data-mode="kanban"><i data-lucide="columns-3"></i><span>Kanban</span></button>
          </div>
          <select id="statusFilter">${statusOptions}</select>
          <select id="quickFilter" aria-label="Lọc nhanh">
            <option value="all" ${state.quickFilter === "all" ? "selected" : ""}>Tất cả deal</option>
            <option value="overdue" ${state.quickFilter === "overdue" ? "selected" : ""}>Quá hạn</option>
            <option value="receivable" ${state.quickFilter === "receivable" ? "selected" : ""}>Còn thu</option>
          </select>
          ${searchSummary(orders.length, "deal")}
        </div>
        <div class="toolbar-right">
          <a class="button" href="#" data-action="export-orders"><i data-lucide="download"></i><span>Export CSV</span></a>
          ${canCreateOrders() ? `<button class="primary" data-action="new-order"><i data-lucide="plus"></i><span>Tạo deal</span></button>` : ""}
        </div>
      </section>
      ${bulkBar("orders", "deal")}
      ${
        state.orderView === "kanban"
          ? `<nav class="kanban-mobile-tabs" aria-label="Chuyển cột trạng thái">${state.data.meta.order_statuses.map((status) => `<button type="button" data-action="scroll-kanban-column" data-status-id="${esc(status.id)}"><span>${esc(status.label)}</span><strong>${orders.filter((order) => order.status === status.id).length}</strong></button>`).join("")}</nav><section class="kanban">${renderKanban(orders)}</section>`
          : `<section class="panel"><div class="table-wrap orders-table-scroll">${ordersTable(orders)}</div></section>`
      }
    </div>
  `;
}

function renderKanban(orders) {
  return state.data.meta.order_statuses
    .map((status) => {
      const items = orders.filter((order) => order.status === status.id);
      return `
        <div class="kanban-column" data-status-id="${esc(status.id)}" style="--status-color:${esc(STATUS_COLORS[status.id] || "#2f6c62")}">
          <div class="kanban-title">
            <span class="kanban-status"><i data-lucide="${esc(STATUS_ICONS[status.id] || "circle")}"></i>${esc(status.label)}</span>
            <span class="tag">${items.length}</span>
          </div>
          <div class="kanban-summary">Giá trị <strong>${fmtMoney(sum(items, orderInvoiceTotal))}</strong></div>
          ${items
            .map(
              (order) => `
            <article class="deal-card" draggable="${canUpdateOrderStatus() ? "true" : "false"}" data-action="open-order" data-order-id="${esc(order.id)}" style="--status-color:${esc(STATUS_COLORS[order.status] || "#2f6c62")}">
              <div class="deal-card-top">
                <strong>${esc(order.order_code)} · ${esc(order.product_summary || order.product_name)}</strong>
                <i class="drag-handle" data-lucide="grip-vertical" aria-hidden="true"></i>
              </div>
              <span class="muted">${esc(order.customer?.full_name || "")}</span>
              <span>${fmtMoney(orderInvoiceTotal(order))}${order.balance_due > 0 ? ` · Còn thu ${fmtMoney(order.balance_due)}` : ""}</span>
              <span class="muted">Phụ trách: ${esc(order.assignee || "Chưa gán")}</span>
              <span class="${order.overdue ? "overdue" : "muted"}">Due ${fmtDate(order.due_date)}</span>
              ${canUpdateOrderStatus() ? `<label class="mobile-card-status"><span>Chuyển trạng thái</span><select data-action="ignore-card-click" data-mobile-order-status="${esc(order.id)}" data-previous-status="${esc(order.status)}">${optionTags(state.data.meta.order_statuses, order.status)}</select></label>` : ""}
              <div class="deal-card-actions">
                ${canEditOrders() ? `<button class="ghost" data-action="edit-orders" data-id="${esc(order.id)}"><i data-lucide="pen-line"></i><span>Sửa</span></button>` : ""}
                ${state.role === "admin" ? `<button class="ghost danger-link" data-action="delete-orders" data-id="${esc(order.id)}"><i data-lucide="trash-2"></i><span>Xóa</span></button>` : ""}
              </div>
            </article>
          `,
            )
            .join("")}
        </div>
      `;
    })
    .join("");
}

function renderCustomers() {
  const customers = state.data.customers
    .filter((customer) => {
      const needle = state.search.trim().toLowerCase();
      if (!needle) return true;
      return [customer.full_name, customer.phone, customer.account, customer.channel].join(" ").toLowerCase().includes(needle);
    })
    .sort((a, b) => b.total_spend - a.total_spend);
  const customerIds = customers.map((customer) => customer.id);

  return `
    <div class="stack">
      <section class="kpi-grid">
        ${kpiCard("Tổng khách", fmtNumber(customers.length), "CRM cơ bản")}
        ${kpiCard("Khách VIP", fmtNumber(customers.filter((c) => c.segment === "VIP").length), "Theo tổng chi tiêu")}
        ${kpiCard("Khách quay lại", fmtNumber(customers.filter((c) => c.segment === "Quay lại").length), "Có hơn 1 đơn")}
        ${kpiCard("Top kênh", topChannel(customers), "Theo hồ sơ khách")}
      </section>
      ${bulkBar("customers", "khách")}
      <section class="panel">
        <div class="panel-header"><h2>Danh sách khách hàng</h2>${searchSummary(customers.length, "khách")}<span class="tag">Gợi ý trùng theo SĐT khi tạo deal</span></div>
        <div class="table-wrap">
          <table class="stack-table customers-table">
            <thead><tr><th class="select-col">${selectAllBox("customers", customerIds)}</th><th>Khách</th><th>Kênh</th><th>Địa chỉ</th><th>Phân khúc</th><th>Đơn</th><th class="money">Tổng chi tiêu</th><th>Lần mua gần nhất</th><th>Thao tác</th></tr></thead>
            <tbody>
              ${customers
                .map(
                  (customer) => `
                <tr data-action="open-customer" data-customer-id="${esc(customer.id)}">
                  <td data-label="Chọn" class="select-col">${rowSelect("customers", customer.id, customer.full_name)}</td>
                  <td data-label="Khách"><strong>${esc(customer.full_name)}</strong><br><span class="small muted">${esc(customer.phone)} · ${esc(customer.account || "-")}</span></td>
                  <td data-label="Kênh">${esc(customer.channel)}</td>
                  <td data-label="Địa chỉ" class="hide-sm">${esc([customer.ward, customer.district, customer.province].filter(Boolean).join(", "))}</td>
                  <td data-label="Phân khúc"><span class="tag">${esc(customer.segment)}</span></td>
                  <td data-label="Số đơn">${fmtNumber(customer.order_count)}</td>
                  <td data-label="Tổng chi tiêu" class="money">${fmtMoney(customer.total_spend)}</td>
                  <td data-label="Mua gần nhất" class="hide-sm">${fmtDate(customer.last_order_at)}</td>
                  <td data-label="Thao tác">${rowActions("customers", customer.id, customer.full_name)}</td>
                </tr>
              `,
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

function topChannel(customers) {
  const channels = sortedEntries(groupBy(customers, (customer) => customer.channel));
  return channels[0]?.[0] || "-";
}

function renderMarketPrices() {
  const market = state.data.market_prices;
  if (!market) {
    return `<div class="empty compact">Chưa có dữ liệu giá kim loại.</div>`;
  }
  const statusText = {
    live: "Vừa cập nhật",
    cached: "Đã lưu",
    partial: "Một phần",
    fallback: "Dự phòng",
  }[market.status] || market.status;
  const goldRows = (market.gold?.karats || [])
    .map(
      (item) => `
      <div class="market-row">
        <span><strong>${esc(item.code)}</strong><small>${esc(item.basis || item.source || "")}${item.adjusted && item.market_sell ? ` · gốc ${fmtMoney(item.market_sell)}` : ""}</small></span>
        <span class="market-value"><strong>${fmtMoney(item.sell)}</strong>${item.adjusted ? `<small class="manual-price-label">${esc(metalRuleSummary(item.price_rule))}</small>` : ""}</span>
      </div>
    `,
    )
    .join("");
  const silverRows = (market.silver?.purities || [])
    .map(
      (item) => `
      <div class="market-row">
        <span><strong>${esc(item.label)}</strong><small>${esc(item.basis || item.source || "")}${item.adjusted && item.market_sell ? ` · gốc ${fmtMoney(item.market_sell)}` : ""}</small></span>
        <span class="market-value"><strong>${fmtMoney(item.sell)}</strong>${item.adjusted ? `<small class="manual-price-label">${esc(metalRuleSummary(item.price_rule))}</small>` : ""}</span>
      </div>
    `,
    )
    .join("");
  const referenceRows = (market.gold?.references || [])
    .slice(0, 4)
    .map(
      (item) => `
      <div class="market-ref-row">
        <span>${esc(item.label)}</span>
        <strong>${fmtShortMoney(item.sell)}</strong>
        ${marketDelta(item.changeSell)}
      </div>
    `,
    )
    .join("");
  const silverRef = (market.silver?.references || [])[0];
  const marketUpdatedAt = market.sourceUpdatedAt || market.fetchedAt;
  return `
    <div class="market-price-card">
      <div class="market-toolbar">
        <div>
          <span class="tag">${esc(statusText)}</span>
          <p class="small muted">Nguồn: ${esc(market.sourceLabel || "N/A")} · ${marketUpdatedAt ? `cập nhật ${fmtMarketTime(marketUpdatedAt)}` : "chưa cập nhật thị trường"}. Giá chỉ đổi khi bấm Cập nhật thị trường.</p>
        </div>
        <div class="toolbar-right">
          ${state.role === "admin" ? `<button class="ghost" data-action="edit-metal-prices" title="Điều chỉnh giá nhập kim loại"><i data-lucide="pen-line"></i><span>Điều chỉnh giá</span></button>` : ""}
          <button class="ghost" data-action="refresh-market-prices" title="Cập nhật giá thị trường"><i data-lucide="refresh-cw"></i><span>Cập nhật thị trường</span></button>
        </div>
      </div>
      <div class="market-grid">
        <div>
          <h3>Giá vàng theo tuổi</h3>
          ${goldRows || `<p class="small muted">Chưa có giá vàng.</p>`}
        </div>
        <div>
          <h3>Giá bạc</h3>
          ${silverRows || `<p class="small muted">Chưa có giá bạc.</p>`}
          ${silverRef ? `<p class="small muted">Bạc 999 Phú Quý: mua ${fmtMoney(silverRef.buy)} · bán ${fmtMoney(silverRef.sell)}</p>` : ""}
        </div>
      </div>
      <div class="market-reference">
        <h3>Tham chiếu thị trường</h3>
        ${referenceRows || `<p class="small muted">Không có dữ liệu tham chiếu.</p>`}
      </div>
      ${(market.errors || []).length ? `<p class="small warning-text">Một số nguồn lỗi: ${esc(market.errors.join("; "))}. Hệ thống đang dùng dữ liệu gần nhất nếu có.</p>` : ""}
    </div>
  `;
}

const EMPTY_VENDOR_LEDGER = Object.freeze({
  payable: 0, paid: 0, balance: 0, pending: 0, order_count: 0, last_payment_date: "", entries: [], pending_lines: [],
});

function vendorLedger(vendorId) {
  return state.data.vendor_ledgers?.[vendorId] || EMPTY_VENDOR_LEDGER;
}

function vendorBalanceLabel(balance) {
  if (balance > 0) return `<span class="risk">${fmtMoney(balance)}</span>`;
  if (balance < 0) return `<span class="positive">Trả trước ${fmtMoney(-balance)}</span>`;
  return `<span class="muted">${fmtMoney(0)}</span>`;
}

function vendorPayButton(vendorId, label = "Thanh toán") {
  if (!canManageVendorPayments()) return "";
  return `<button class="button" data-action="new-vendor-payment" data-vendor-id="${esc(vendorId)}" title="Ghi nhận thanh toán cho NCC"><i data-lucide="hand-coins"></i><span>${esc(label)}</span></button>`;
}

function vendorsWithLedger() {
  return state.data.vendors.map((vendor) => ({ ...vendor, ledger: vendorLedger(vendor.id) }));
}

function renderVendors() {
  const needle = state.search.trim().toLowerCase();
  const showCosts = canSeeCosts();
  const allVendors = vendorsWithLedger();
  const owingVendors = allVendors.filter((vendor) => vendor.ledger.balance > 0);
  const debtOnly = showCosts && state.vendorDebtFilter === "owing";
  const vendorStats = allVendors
    .filter((vendor) => !needle || [vendor.name, vendor.type, vendor.contact, vendor.phone, vendor.note].join(" ").toLowerCase().includes(needle))
    .filter((vendor) => !debtOnly || vendor.ledger.balance > 0);
  const vendorIds = vendorStats.map((vendor) => vendor.id);
  const totalPayable = sum(allVendors, (vendor) => vendor.ledger.payable);
  const totalPaid = sum(allVendors, (vendor) => vendor.ledger.paid);
  const totalOwed = sum(owingVendors, (vendor) => vendor.ledger.balance);
  const totalPrepaid = sum(allVendors, (vendor) => Math.max(0, -vendor.ledger.balance));
  const totalPending = sum(allVendors, (vendor) => vendor.ledger.pending);
  const hidden = (label, icon) => kpiCard(label, "Ẩn theo quyền", "", "", { icon });
  const debtChart = owingVendors.length
    ? barChart([...owingVendors].sort((a, b) => b.ledger.balance - a.ledger.balance).map((vendor) => [vendor.name, vendor.ledger.balance]), fmtMoney)
    : emptyState("badge-check", "Không còn nợ NCC nào", "Mọi khoản phải trả đã được thanh toán.");

  return `
    <div class="stack">
      <section class="kpi-grid vendor-kpis">
        ${kpiCard("Nhà cung cấp", fmtNumber(allVendors.length), showCosts && owingVendors.length ? `${fmtNumber(owingVendors.length)} NCC đang còn nợ` : "Đang hợp tác", "", { icon: "gem" })}
        ${showCosts ? kpiCard("Phải trả NCC", fmtMoney(totalPayable), totalPending > 0 ? `Chưa gồm ${fmtMoney(totalPending)} deal chưa cọc` : "Từ các deal đã cọc", "", { icon: "receipt" }) : hidden("Phải trả NCC", "receipt")}
        ${showCosts ? kpiCard("Đã trả NCC", fmtMoney(totalPaid), "Tổng đã thanh toán", "", { icon: "hand-coins" }) : hidden("Đã trả NCC", "hand-coins")}
        ${showCosts ? kpiCard("Còn nợ NCC", fmtMoney(totalOwed), totalPrepaid > 0 ? `Đang trả trước ${fmtMoney(totalPrepaid)}` : "Còn phải trả", totalOwed > 0 ? "risk" : "", { icon: "clock-3" }) : hidden("Còn nợ NCC", "clock-3")}
      </section>
      <section class="grid-2">
        <article class="panel">
          <div class="panel-header"><h2>Còn nợ theo NCC</h2><span class="tag">Công nợ phải trả</span></div>
          <div class="panel-body">${showCosts ? debtChart : emptyState("lock", "Ẩn theo quyền", "Vai trò này không xem được công nợ NCC.")}</div>
        </article>
        <article class="panel">
          <div class="panel-header"><h2>Giá kim loại</h2><span class="tag">${state.data.market_prices?.adjustedPriceCount ? `${state.data.market_prices.adjustedPriceCount} quy tắc` : "Cập nhật thủ công"}</span></div>
          <div class="panel-body">${renderMarketPrices()}</div>
        </article>
      </section>
      ${bulkBar("vendors", "NCC")}
      <section class="panel">
        <div class="panel-header">
          <h2>Danh bạ nhà cung cấp</h2>
          ${searchSummary(vendorStats.length, "NCC")}
          <div class="toolbar-right">
            ${showCosts ? `<div class="product-tabs vendor-debt-filter">
              <button class="button ${debtOnly ? "" : "is-active"}" data-action="set-vendor-debt-filter" data-filter="all"><span>Tất cả</span></button>
              <button class="button ${debtOnly ? "is-active" : ""}" data-action="set-vendor-debt-filter" data-filter="owing"><span>Còn nợ (${fmtNumber(owingVendors.length)})</span></button>
            </div>` : ""}
            ${canManageCatalog() ? `<button class="button" data-action="new-vendor"><i data-lucide="plus"></i><span>Thêm NCC</span></button>` : ""}
          </div>
        </div>
        <div class="table-wrap">
          <table class="stack-table vendors-table">
            <thead><tr><th class="select-col">${selectAllBox("vendors", vendorIds)}</th><th>Tên</th><th>Loại</th><th>Liên hệ</th><th>Đơn</th><th class="money">Phải trả</th><th class="money">Đã trả</th><th class="money">Còn nợ</th><th>Thao tác</th></tr></thead>
            <tbody>
              ${vendorStats
                .map(
                  (vendor) => `
                <tr ${showCosts ? `data-action="open-vendor-ledger" data-vendor-id="${esc(vendor.id)}" title="Xem sổ công nợ"` : ""}>
                  <td data-label="Chọn" class="select-col">${rowSelect("vendors", vendor.id, vendor.name)}</td>
                  <td data-label="Nhà cung cấp"><strong>${esc(vendor.name)}</strong><br><span class="small muted">${esc(vendor.address)}</span>${vendor.note ? `<br><span class="small muted hide-sm">${esc(vendor.note)}</span>` : ""}</td>
                  <td data-label="Loại" class="hide-sm">${esc(vendor.type)}</td>
                  <td data-label="Liên hệ">${esc(vendor.contact)}<br><span class="small muted">${esc(vendor.phone)}</span></td>
                  <td data-label="Số đơn" class="hide-sm">${fmtNumber(vendor.ledger.order_count)}</td>
                  <td data-label="Phải trả" class="money">${showCosts ? `${fmtMoney(vendor.ledger.payable)}${vendor.ledger.pending > 0 ? `<br><span class="small muted">Dự kiến +${fmtMoney(vendor.ledger.pending)}</span>` : ""}` : "Ẩn"}</td>
                  <td data-label="Đã trả" class="money">${showCosts ? fmtMoney(vendor.ledger.paid) : "Ẩn"}</td>
                  <td data-label="Còn nợ" class="money vendor-balance">${showCosts ? vendorBalanceLabel(vendor.ledger.balance) : "Ẩn"}</td>
                  <td data-label="Thao tác"><div class="vendor-row-actions">${vendorPayButton(vendor.id)}${rowActions("vendors", vendor.id, vendor.name)}</div></td>
                </tr>
              `,
                )
                .join("") || `<tr><td colspan="9" class="muted">${debtOnly ? "Không có NCC nào đang còn nợ." : "Chưa có nhà cung cấp phù hợp."}</td></tr>`}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

function vendorLedgerRow(entry, vendorId, canPay) {
  const actions = canPay && entry.payment_id
    ? `<div class="row-actions always-visible"><button class="ghost" data-action="edit-vendor-payment" data-vendor-id="${esc(vendorId)}" data-payment-id="${esc(entry.payment_id)}" aria-label="Sửa giao dịch" title="Sửa giao dịch"><i data-lucide="pen-line"></i></button><button class="ghost danger-link" data-action="delete-vendor-payment" data-vendor-id="${esc(vendorId)}" data-payment-id="${esc(entry.payment_id)}" aria-label="Xóa giao dịch" title="Xóa giao dịch"><i data-lucide="trash-2"></i></button></div>`
    : "";
  const note = entry.note ? `<br><span class="small muted">${esc(entry.note)}</span>` : "";
  let label = "";
  let increase = "";
  let decrease = "";
  if (entry.kind === "charge") {
    const detail = [entry.order_status ? statusLabel(entry.order_status) : "", entry.status && entry.status !== "Dự kiến" ? entry.status : ""].filter(Boolean).join(" · ");
    label = `<button class="link-button" data-action="open-order" data-order-id="${esc(entry.order_id)}" title="Mở deal">${esc(entry.order_code || "Deal")}</button> · ${esc(entry.material || "Nguồn hàng")}<br><span class="small muted">${esc(detail)}</span>`;
    increase = fmtMoney(entry.amount);
  } else if (entry.kind === "opening") {
    label = `<strong>Nợ đầu kỳ</strong>${note}`;
    increase = fmtMoney(entry.amount);
  } else if (entry.kind === "refund") {
    label = `<strong>NCC hoàn tiền</strong> · ${esc(entry.method)}${note}`;
    decrease = fmtMoney(-entry.amount);
  } else {
    label = `<strong>Thanh toán</strong> · ${esc(entry.method)}${note}`;
    decrease = fmtMoney(entry.amount);
  }
  return `
    <tr class="ledger-${esc(entry.kind)}">
      <td data-label="Ngày">${fmtDate(entry.date)}</td>
      <td data-label="Nội dung">${label}</td>
      <td data-label="Phát sinh" class="money">${increase}</td>
      <td data-label="Đã trả" class="money">${decrease}</td>
      <td data-label="Còn nợ" class="money vendor-balance">${vendorBalanceLabel(entry.balance)}</td>
      <td data-label="Thao tác">${actions}</td>
    </tr>
  `;
}

function openVendorLedger(vendorId) {
  if (!canSeeCosts()) return toast("Bạn không có quyền xem công nợ NCC.");
  const vendor = state.data.vendors.find((item) => item.id === vendorId);
  if (!vendor) return;
  const ledger = vendorLedger(vendorId);
  const canPay = canManageVendorPayments();
  const rows = [...ledger.entries].reverse().map((entry) => vendorLedgerRow(entry, vendorId, canPay)).join("");
  const pendingRows = ledger.pending_lines
    .map((line) => `<tr><td data-label="Ngày">${fmtDate(line.date)}</td><td data-label="Nội dung"><button class="link-button" data-action="open-order" data-order-id="${esc(line.order_id)}" title="Mở deal">${esc(line.order_code || "Deal")}</button> · ${esc(line.material || "Nguồn hàng")}</td><td data-label="Dự kiến" class="money">${fmtMoney(line.amount)}</td></tr>`)
    .join("");
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal vendor-ledger" role="dialog" aria-modal="true" aria-label="Sổ công nợ nhà cung cấp">
        <div class="modal-header">
          <div><h2>Sổ công nợ · ${esc(vendor.name)}</h2><p class="muted small">${esc([vendor.type, vendor.contact, vendor.phone].filter(Boolean).join(" · "))}</p></div>
          <button class="ghost" data-action="close-modal" aria-label="Đóng" title="Đóng"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body stack">
          <div class="vendor-ledger-summary">
            <div><span>Phải trả</span><strong>${fmtMoney(ledger.payable)}</strong></div>
            <div><span>Đã trả</span><strong>${fmtMoney(ledger.paid)}</strong></div>
            <div><span>Còn nợ</span><strong class="vendor-balance">${vendorBalanceLabel(ledger.balance)}</strong></div>
          </div>
          ${vendor.note ? `<p class="small muted">Ghi chú NCC: ${esc(vendor.note)}</p>` : ""}
          <div class="table-wrap">
            <table class="stack-table vendor-ledger-table">
              <thead><tr><th>Ngày</th><th>Nội dung</th><th class="money">Phát sinh</th><th class="money">Đã trả</th><th class="money">Còn nợ</th><th>Thao tác</th></tr></thead>
              <tbody>${rows || `<tr><td colspan="6" class="muted">Chưa có phát sinh hay thanh toán nào với NCC này.</td></tr>`}</tbody>
            </table>
          </div>
          ${pendingRows ? `
          <div>
            <h3 class="section-title">Deal chưa cọc · chưa tính vào công nợ (${fmtMoney(ledger.pending)})</h3>
            <p class="small muted">Deal chưa cọc nên chưa tính nợ. Khi deal chuyển sang "Đã cọc / Đặt nguồn hàng", app tự tính vào công nợ.</p>
            <div class="table-wrap"><table class="stack-table"><thead><tr><th>Ngày deal</th><th>Nội dung</th><th class="money">Dự kiến</th></tr></thead><tbody>${pendingRows}</tbody></table></div>
          </div>` : ""}
        </div>
        <div class="modal-footer">
          <button class="button" data-action="close-modal">Đóng</button>
          ${canPay ? `<button class="primary" data-action="new-vendor-payment" data-vendor-id="${esc(vendorId)}"><i data-lucide="hand-coins"></i><span>Ghi nhận thanh toán</span></button>` : ""}
        </div>
      </section>
    </div>
  `;
  refreshIcons();
}

function openVendorPaymentForm(vendorId, paymentId = "") {
  if (!canManageVendorPayments()) return toast("Chỉ Admin và Kế toán được ghi nhận thanh toán NCC.");
  const vendor = state.data.vendors.find((item) => item.id === vendorId);
  if (!vendor) return;
  const payment = paymentId ? (state.data.vendor_payments || []).find((item) => item.id === paymentId) : null;
  if (paymentId && !payment) return;
  const ledger = vendorLedger(vendorId);
  const amount = payment ? payment.amount : Math.max(0, ledger.balance);
  const title = payment ? "Sửa giao dịch NCC" : "Ghi nhận thanh toán NCC";
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal modal-narrow" role="dialog" aria-modal="true" aria-label="${title}">
        <div class="modal-header">
          <div><h2>${title}</h2><p class="muted small">${esc(vendor.name)} · Còn nợ ${fmtMoney(Math.max(0, ledger.balance))}</p></div>
          <button class="ghost" data-action="close-modal" aria-label="Đóng" title="Đóng"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body">
          <form id="vendorPaymentForm" class="form-grid">
            <input type="hidden" name="vendor_id" value="${esc(vendorId)}"><input type="hidden" name="id" value="${esc(payment?.id || "")}">
            <div class="field"><label>Loại giao dịch</label><select name="type">${optionTags(state.data.meta.vendor_payment_types || [], payment?.type || "thanh_toan")}</select></div>
            <div class="field"><label>Ngày</label><input name="date" class="date-text" inputmode="numeric" pattern="\\d{1,2}/\\d{1,2}/\\d{4}" placeholder="dd/mm/yyyy" value="${formatDateInput(payment?.date || businessDateIso())}" required></div>
            <div class="field"><label>Số tiền</label><input name="amount" data-money-input inputmode="numeric" value="${moneyInputValue(amount)}" placeholder="0" required></div>
            <div class="field"><label>Hình thức</label><select name="method">${optionTags(state.data.meta.vendor_payment_methods || [], payment?.method || "Chuyển khoản")}</select></div>
            <div class="field full"><label>Ghi chú</label><input name="note" maxlength="500" value="${esc(payment?.note || "")}" placeholder="Ví dụ: trả đợt 1 tháng 12"></div>
          </form>
        </div>
        <div class="modal-footer">
          <button class="button" data-action="open-vendor-ledger" data-vendor-id="${esc(vendorId)}">Xem sổ công nợ</button>
          <button class="primary" data-action="save-vendor-payment"><i data-lucide="save"></i><span>Lưu</span></button>
        </div>
      </section>
    </div>
  `;
  window.TrinketMoney.bindMoneyInputs(modalHost);
  refreshIcons();
}

async function saveVendorPaymentFromForm() {
  if (!canManageVendorPayments()) return toast("Chỉ Admin và Kế toán được ghi nhận thanh toán NCC.");
  const form = document.querySelector("#vendorPaymentForm");
  if (!form) return;
  const data = new FormData(form);
  const amount = readMoneyField(form.elements.amount);
  const date = parseViDate(data.get("date"));
  form.elements.amount.setCustomValidity(amount > 0 ? "" : "Số tiền phải lớn hơn 0.");
  form.elements.date.setCustomValidity(date ? "" : "Ngày không hợp lệ, nhập theo dd/mm/yyyy.");
  if (!formIsValid(form)) return;
  const vendorId = data.get("vendor_id");
  const paymentId = data.get("id");
  const body = { type: data.get("type"), date, amount, method: data.get("method"), note: String(data.get("note") || "").trim() };
  if (paymentId) await api(`/api/vendor-payments/${paymentId}`, { method: "PATCH", body });
  else await api("/api/vendor-payments", { method: "POST", body: { ...body, vendor_id: vendorId } });
  await loadData();
  toast(paymentId ? "Đã cập nhật giao dịch NCC" : "Đã ghi nhận giao dịch NCC");
  render();
  openVendorLedger(vendorId);
}

async function deleteVendorPayment(vendorId, paymentId) {
  if (!canManageVendorPayments()) return toast("Chỉ Admin và Kế toán được xóa giao dịch NCC.");
  const payment = (state.data.vendor_payments || []).find((item) => item.id === paymentId);
  if (!payment || !window.confirm(`Xóa giao dịch ${fmtMoney(payment.amount)} ngày ${fmtDate(payment.date)}? Công nợ NCC sẽ được tính lại.`)) return;
  await api(`/api/vendor-payments/${paymentId}`, { method: "DELETE" });
  await loadData();
  toast("Đã xóa giao dịch NCC");
  render();
  openVendorLedger(vendorId);
}

function renderVendorPayablesPanel() {
  const rows = vendorsWithLedger()
    .filter((vendor) => vendor.ledger.balance !== 0)
    .sort((a, b) => b.ledger.balance - a.ledger.balance);
  const totalOwed = sum(rows, (vendor) => Math.max(0, vendor.ledger.balance));
  const paidInPeriod = sum(
    (state.data.vendor_payments || []).filter((payment) => payment.type !== "no_dau_ky" && isInPeriod(payment.date)),
    (payment) => (payment.type === "hoan_tien" ? -payment.amount : payment.amount),
  );
  return `
    <section class="panel">
      <div class="panel-header"><h2>Công nợ phải trả NCC</h2><span class="tag">Còn nợ ${fmtMoney(totalOwed)} · Đã trả trong kỳ ${fmtMoney(paidInPeriod)}</span></div>
      <div class="table-wrap">
        <table class="stack-table payables-table">
          <thead><tr><th>Nhà cung cấp</th><th class="money">Phải trả</th><th class="money">Đã trả</th><th class="money">Còn nợ</th><th>Trả gần nhất</th><th>Thao tác</th></tr></thead>
          <tbody>
            ${rows
              .map(
                (vendor) => `
              <tr data-action="open-vendor-ledger" data-vendor-id="${esc(vendor.id)}" title="Xem sổ công nợ">
                <td data-label="Nhà cung cấp"><strong>${esc(vendor.name)}</strong><br><span class="small muted">${esc(vendor.type || "")}</span></td>
                <td data-label="Phải trả" class="money">${fmtMoney(vendor.ledger.payable)}</td>
                <td data-label="Đã trả" class="money">${fmtMoney(vendor.ledger.paid)}</td>
                <td data-label="Còn nợ" class="money vendor-balance">${vendorBalanceLabel(vendor.ledger.balance)}</td>
                <td data-label="Trả gần nhất">${fmtDate(vendor.ledger.last_payment_date)}</td>
                <td data-label="Thao tác">${vendorPayButton(vendor.id)}</td>
              </tr>
            `,
              )
              .join("") || `<tr><td colspan="6" class="muted">Không còn khoản nào phải trả NCC.</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderFinance() {
  const orders = filteredOrders({ ignoreStatus: true }).filter((order) => order.status !== "huy_hoan");
  const expenses = periodExpenses();
  const revenue = sum(orders, orderRevenue);
  const cogs = sum(orders, (order) => order.total_cost);
  const gross = revenue - cogs;
  const opex = sum(expenses, (expense) => expense.amount);
  const net = gross - opex;
  const receivable = sum(orders, (order) => order.balance_due);
  const debts = receivableRows(orders);

  return `
    <div class="stack">
      <section class="kpi-grid">
        ${kpiCard("Doanh thu", fmtMoney(revenue), "Theo kỳ lọc", "", { icon: "banknote" })}
        ${canSeeCosts() ? kpiCard("Giá vốn", fmtMoney(cogs), "Nguồn hàng + ship", "", { icon: "receipt" }) : kpiCard("Giá vốn", "Ẩn theo quyền", "", "", { icon: "receipt" })}
        ${canSeeFinancials() ? kpiCard("Lợi nhuận thuần", fmtMoney(net), `Chi phí vận hành ${fmtMoney(opex)}`, profitTone(net), { icon: "piggy-bank" }) : kpiCard("Lợi nhuận thuần", "Ẩn theo quyền", "", "", { icon: "piggy-bank" })}
        ${kpiCard("Công nợ/COD treo", fmtMoney(receivable), "Còn phải thu", "risk", { icon: "clock-3" })}
      </section>
      <section class="grid-2">
        <article class="panel">
          <div class="panel-header"><h2>Lãi/lỗ theo kỳ</h2><span class="tag">${esc(periodLabel())}</span></div>
          <div class="panel-body">
            <div class="metric-row"><span>Doanh thu</span><strong>${fmtMoney(revenue)}</strong></div>
            <div class="metric-row"><span>Giá vốn</span><strong>${canSeeCosts() ? fmtMoney(cogs) : "Ẩn"}</strong></div>
            <div class="metric-row"><span>Lợi nhuận gộp</span><strong class="${profitTone(gross)}">${canSeeFinancials() ? fmtMoney(gross) : "Ẩn"}</strong></div>
            <div class="metric-row"><span>Chi phí vận hành</span><strong>${fmtMoney(opex)}</strong></div>
            <div class="metric-row"><span>Lợi nhuận thuần</span><strong class="${profitTone(net)}">${canSeeFinancials() ? fmtMoney(net) : "Ẩn"}</strong></div>
          </div>
        </article>
        ${canManageExpenses() ? `<article class="panel">
          <div class="panel-header"><h2>Thêm chi phí</h2><span class="tag">Chi phí</span></div>
          <div class="panel-body">
            <form id="expenseForm" class="form-grid">
              <div class="field"><label>Ngày</label><input name="date" class="date-text" inputmode="numeric" pattern="\\d{1,2}/\\d{1,2}/\\d{4}" placeholder="dd/mm/yyyy" value="${formatDateInput(businessDateIso())}"></div>
              <div class="field"><label>Nhóm</label><select name="category">${state.data.meta.expense_categories.map((item) => `<option>${esc(item)}</option>`).join("")}</select></div>
              <div class="field full"><label>Diễn giải</label><input name="description" placeholder="Ví dụ: Instagram ads tháng 6"></div>
              <div class="field"><label>Số tiền</label><input name="amount" type="number" step="1000" placeholder="0" required></div>
              <div class="field"><label>&nbsp;</label><button class="primary" type="submit"><i data-lucide="plus"></i><span>Ghi nhận</span></button></div>
            </form>
          </div>
        </article>` : `<article class="panel"><div class="panel-header"><h2>Chi phí</h2><span class="tag">Theo quyền</span></div><div class="panel-body">${emptyState("lock", "Không có quyền cập nhật", "Chỉ Admin và Kế toán được ghi nhận chi phí.")}</div></article>`}
      </section>
      <section class="panel">
        <div class="panel-header"><h2>Công nợ phải thu</h2><span class="tag">Tuổi nợ · ${fmtMoney(receivable)}</span></div>
        <div class="table-wrap">
          <table class="stack-table receivables-table">
            <thead><tr><th>Khách</th><th>Đơn</th><th>Trạng thái</th><th>Tuổi nợ</th><th class="money">Còn thu</th><th>Nhắc thu</th></tr></thead>
            <tbody>
              ${
                debts.length
                  ? debts
                      .map(
                        (order) => `
                  <tr data-action="open-order" data-order-id="${esc(order.id)}">
                    <td data-label="Khách"><strong>${esc(order.customer?.full_name || "")}</strong><br><span class="small muted">${esc(order.customer?.phone || "")}</span></td>
                    <td data-label="Deal">${esc(order.order_code)}<br><span class="small muted">${fmtDate(order.date_order)}</span></td>
                    <td data-label="Trạng thái">${statusPill(order.status)}</td>
                    <td data-label="Tuổi nợ" class="${order.debt_age > 14 ? "overdue" : ""}">${order.debt_age} ngày</td>
                    <td data-label="Còn thu" class="money risk">${fmtMoney(order.balance_due)}</td>
                    <td data-label="Nhắc thu"><button class="button" data-action="copy-reminder" data-order-id="${esc(order.id)}" title="Sao chép nội dung nhắc thu công nợ"><i data-lucide="message-circle"></i><span>Sao chép lời nhắc</span></button></td>
                  </tr>
                `,
                      )
                      .join("")
                  : `<tr><td colspan="6" class="muted">Không có công nợ trong kỳ lọc.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </section>
      ${canSeeCosts() ? renderVendorPayablesPanel() : ""}
      <section class="panel">
        <div class="panel-header"><h2>Chi phí vận hành</h2><span class="tag">${fmtMoney(opex)}</span></div>
        <div class="table-wrap">
          <table class="stack-table expenses-table">
            <thead><tr><th>Ngày</th><th>Nhóm</th><th>Diễn giải</th><th class="money">Số tiền</th><th>Thao tác</th></tr></thead>
            <tbody>${expenses
              .map(
                (expense) => `<tr class="expense-row"><td data-label="Ngày">${fmtDate(expense.date)}</td><td data-label="Nhóm">${esc(expense.category)}</td><td data-label="Diễn giải">${esc(expense.description)}</td><td data-label="Số tiền" class="money">${fmtMoney(expense.amount)}</td><td data-label="Thao tác">${canManageExpenses() ? `<div class="row-actions"><button class="ghost" data-action="edit-expense" data-expense-id="${esc(expense.id)}" aria-label="Sửa chi phí" title="Sửa chi phí"><i data-lucide="pen-line"></i></button><button class="ghost danger-link" data-action="delete-expense" data-expense-id="${esc(expense.id)}" aria-label="Xóa chi phí" title="Xóa chi phí"><i data-lucide="trash-2"></i></button></div>` : ""}</td></tr>`,
              )
              .join("") || `<tr><td colspan="5" class="muted">Chưa có chi phí trong kỳ lọc.</td></tr>`}</tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

function renderShipping() {
  const needle = state.search.trim().toLowerCase();
  const readyOrders = state.data.orders.filter((order) => order.status === "cho_giao" && !order.shipment);
  const shipments = state.data.shipments
    .map((shipment) => ({ ...shipment, order: state.data.orders.find((order) => order.id === shipment.order_id) }))
    .filter((shipment) => {
      if (!needle) return true;
      return [shipment.tracking_code, shipment.status_label, shipment.order?.order_code, shipment.order?.customer?.full_name, shipment.order?.customer?.phone]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(needle);
    })
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const shipmentIds = shipments.map((shipment) => shipment.id);
  const terminalShipmentStatuses = new Set(["delivered", "cancelled", "returned", "failed"]);
  const runningShipments = shipments.filter((shipment) => !terminalShipmentStatuses.has(shipment.status));
  const actualShippingCost = sum(shipments, (shipment) => shipment.fee);
  const codOutstanding = sum(runningShipments, (shipment) => shipment.cod_amount);

  return `
    <div class="stack">
      <section class="kpi-grid shipping-kpis">
        ${kpiCard("Vận đơn đang chạy", fmtNumber(runningShipments.length), "Đang trên đường", "", { icon: "truck" })}
        ${kpiCard("Đơn chờ giao", fmtNumber(readyOrders.length), "Đã xong sản xuất", readyOrders.length ? "warning" : "", { icon: "package-check" })}
        ${kpiCard("Phí vận chuyển thực tế", fmtMoney(actualShippingCost), "Kỳ hiện tại", "", { icon: "receipt" })}
        ${kpiCard("COD đang treo", fmtMoney(codOutstanding), "Chờ đối soát", codOutstanding > 0 ? "risk" : "", { icon: "hand-coins" })}
      </section>
      <section class="grid-2">
        <article class="panel">
          <div class="panel-header"><h2>Đơn chờ giao</h2><span class="tag">${readyOrders.length} đơn</span></div>
          <div class="panel-body">
            ${
              readyOrders.length
                ? readyOrders
                    .map(
                      (order) => `
              <div class="metric-row">
                <span><strong>${esc(order.order_code)}</strong><br><span class="small muted">${esc(order.customer?.full_name)} · ${esc(order.delivery?.province || "")}</span></span>
                ${canManageShipments() ? `<button class="primary" data-action="create-shipment" data-order-id="${esc(order.id)}"><i data-lucide="truck"></i><span>Tạo vận đơn</span></button>` : ""}
              </div>
            `,
                    )
                    .join("")
                : `<div class="empty">Không có đơn đang chờ giao</div>`
            }
          </div>
        </article>
        <article class="panel">
          <div class="panel-header"><h2>Viettel Post Adapter</h2><span class="tag">API demo</span></div>
          <div class="panel-body">
            <div class="metric-row"><span>Tính cước</span><strong>POST /api/shipments/quote</strong></div>
            <div class="metric-row"><span>Tạo vận đơn</span><strong>POST /api/shipments/create</strong></div>
            <div class="metric-row"><span>Webhook</span><strong>POST /api/viettelpost/webhook</strong></div>
            <div class="metric-row"><span>Tracking</span><strong>Có history theo mốc thời gian</strong></div>
          </div>
        </article>
      </section>
      ${bulkBar("shipments", "vận đơn")}
      <section class="panel">
        <div class="panel-header"><h2>Vận đơn</h2>${searchSummary(shipments.length, "vận đơn")}<span class="tag">Theo dõi tự động</span></div>
        <div class="table-wrap">
          <table class="stack-table shipments-table">
            <thead><tr><th class="select-col">${selectAllBox("shipments", shipmentIds)}</th><th>Mã vận đơn</th><th>Đơn</th><th>Khách</th><th>Trạng thái</th><th>Dự kiến giao</th><th class="money">Cước</th><th>Thao tác</th></tr></thead>
            <tbody>
              ${shipments
                .map(
                  (shipment) => `
                <tr>
                  <td data-label="Chọn" class="select-col">${rowSelect("shipments", shipment.id, shipment.tracking_code)}</td>
                  <td data-label="Mã vận đơn"><strong>${esc(shipment.tracking_code)}</strong><br><span class="small muted">${esc(shipment.service_code)}</span></td>
                  <td data-label="Deal">${esc(shipment.order?.order_code || "")}</td>
                  <td data-label="Khách">${esc(shipment.order?.customer?.full_name || "")}</td>
                  <td data-label="Trạng thái"><span class="tag">${esc(shipment.status_label || shipment.status)}</span></td>
                  <td data-label="Dự kiến giao">${fmtDate(shipment.expected_delivery)}</td>
                  <td data-label="Cước" class="money">${fmtMoney(shipment.fee)}</td>
                  <td data-label="Thao tác">
                    ${canManageShipments() ? `<div class="row-actions always-visible">
                      <button class="button" data-action="sync-shipment" data-shipment-id="${esc(shipment.id)}"><i data-lucide="refresh-cw"></i><span>Sync</span></button>
                      <button class="ghost" data-action="edit-shipments" data-id="${esc(shipment.id)}" aria-label="Sửa vận đơn" title="Sửa vận đơn"><i data-lucide="pen-line"></i></button>
                      <button class="ghost danger-link" data-action="delete-shipments" data-id="${esc(shipment.id)}" aria-label="Xóa vận đơn" title="Xóa vận đơn"><i data-lucide="trash-2"></i></button>
                    </div>` : ""}
                  </td>
                </tr>
              `,
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

function productStockTag(product) {
  if (!product.track_inventory) return `<span class="tag">Không theo dõi</span>`;
  if (product.stock_state === "out") return `<span class="tag stock-out">Hết hàng</span>`;
  if (product.stock_state === "low") return `<span class="tag stock-low">Sắp hết</span>`;
  return `<span class="tag stock-ok">Còn hàng</span>`;
}

function catalogProductThumbnail(product) {
  const image = parseItemImage(product.image);
  if (!image) {
    return `<span class="detail-product-thumbnail product-thumbnail-empty" aria-label="Sản phẩm chưa có ảnh"><i data-lucide="image"></i></span>`;
  }
  return `
    <button class="detail-product-thumbnail" type="button" data-action="open-product-image" disabled aria-label="Xem ảnh ${esc(product.name)}">
      <img data-storage-image="${esc(image.storage_path)}" alt="${esc(image.original_name || product.name)}">
      <span data-image-placeholder><i data-lucide="image"></i></span>
    </button>
  `;
}

function renderProductCatalog() {
  const needle = state.search.trim().toLowerCase();
  const products = (state.data.products || []).filter((product) => !needle || [product.sku, product.name, product.type, product.note].join(" ").toLowerCase().includes(needle));
  const productIds = products.map((product) => product.id);
  return `
    ${bulkBar("products", "sản phẩm")}
    <section class="panel">
      <div class="panel-header">
        <div><h2>Mẫu có sẵn</h2><p class="small muted">Danh mục duy nhất dùng trong Deal. Sửa tại đây chỉ áp dụng cho lần chọn tiếp theo.</p></div>
        ${canManageCatalog() ? `<button class="primary" data-action="new-product"><i data-lucide="plus"></i><span>Thêm sản phẩm</span></button>` : ""}
      </div>
      <div class="table-wrap">
        <table class="product-table stack-table">
          <thead><tr><th class="select-col">${selectAllBox("products", productIds)}</th><th>Sản phẩm</th><th>Loại / chất liệu</th><th class="money">Giá bán</th><th class="money">Giá vốn</th><th>Tồn kho</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
          <tbody>${products.map((product) => {
            const material = (state.data.settings?.material_catalog || []).find((item) => item.id === product.material_id);
            return `<tr>
              <td data-label="Chọn" class="select-col">${rowSelect("products", product.id, product.name)}</td>
              <td data-label="Sản phẩm"><div class="product-catalog-identity">${catalogProductThumbnail(product)}<span><strong>${esc(product.name)}</strong><br><span class="small muted">${esc(product.sku)}</span></span></div></td>
              <td data-label="Phân loại" class="hide-sm">${esc(product.type)}<br><span class="small muted">${esc(material?.name || "Chưa gán chất liệu")}</span></td>
              <td data-label="Giá bán" class="money">${fmtMoney(product.default_price)}</td>
              <td data-label="Giá vốn" class="money hide-sm">${canSeeCosts() ? fmtMoney(product.default_cost) : "Ẩn"}</td>
              <td data-label="Tồn kho">${product.track_inventory ? `<strong>${fmtNumber(product.available)}</strong> khả dụng<br><span class="small muted">Tồn ${fmtNumber(product.on_hand)} · Giữ ${fmtNumber(product.reserved)}</span>` : `<span class="muted">Không theo dõi</span>`}</td>
              <td data-label="Trạng thái">${productStockTag(product)}${product.status === "inactive" ? `<br><span class="small muted">Ngừng bán</span>` : ""}</td>
              <td data-label="Thao tác">${canManageCatalog() ? `<div class="row-actions always-visible"><button class="ghost" data-action="adjust-stock" data-product-id="${esc(product.id)}" title="Điều chỉnh tồn"><i data-lucide="package-plus"></i></button><button class="ghost" data-action="edit-product" data-product-id="${esc(product.id)}" title="Sửa sản phẩm"><i data-lucide="pen-line"></i></button><button class="ghost danger-link" data-action="delete-product" data-product-id="${esc(product.id)}" title="Xóa hoặc ngừng bán"><i data-lucide="archive"></i></button></div>` : ""}</td>
            </tr>`;
          }).join("") || `<tr><td colspan="8">${emptyState("package-open", "Chưa có sản phẩm", "Thêm mẫu có sẵn để Sale chọn khi tạo Deal.", canManageCatalog() ? `<button class="primary" data-action="new-product"><i data-lucide="plus"></i><span>Thêm sản phẩm</span></button>` : "")}</td></tr>`}</tbody>
        </table>
      </div>
    </section>
  `;
}

function renderProductAttributes() {
  const materials = state.data.settings?.material_catalog || [];
  return `
    <section class="panel">
      <div class="panel-header"><div><h2>Thuộc tính sản phẩm</h2><p class="small muted">Chất liệu được khai báo một lần và dùng cho cả mẫu có sẵn lẫn mẫu tùy chỉnh.</p></div>${canManageCatalog() ? `<button class="button" data-action="new-material"><i data-lucide="plus"></i><span>Thêm chất liệu</span></button>` : ""}</div>
      <div class="table-wrap"><table class="stack-table"><thead><tr><th>Chất liệu</th><th>Nhóm</th><th>Nguồn tham khảo</th><th>Đơn vị</th><th>Ghi chú</th><th>Thao tác</th></tr></thead><tbody>
        ${materials.map((material) => `<tr><td data-label="Chất liệu"><strong>${esc(material.name)}</strong></td><td data-label="Nhóm">${esc(material.group)}</td><td data-label="Nguồn giá">${material.market_key ? `<span class="tag">${esc(material.market_key)}</span>` : "Không liên kết"}</td><td data-label="Đơn vị">${material.default_unit === "chi" ? "chỉ" : "gram"}</td><td data-label="Ghi chú">${esc(material.note || "-")}</td><td data-label="Thao tác">${canManageCatalog() ? `<div class="row-actions always-visible"><button class="ghost" data-action="edit-material" data-material-id="${esc(material.id)}" title="Sửa chất liệu"><i data-lucide="pen-line"></i></button><button class="ghost danger-link" data-action="delete-material" data-material-id="${esc(material.id)}" title="Xóa chất liệu"><i data-lucide="trash-2"></i></button></div>` : ""}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">Chưa có chất liệu.</td></tr>`}
      </tbody></table></div>
    </section>`;
}

function renderInventoryMovements() {
  const movements = state.data.inventory_movements || [];
  return `<section class="panel"><div class="panel-header"><div><h2>Biến động tồn kho</h2><p class="small muted">Lịch sử nhập, xuất bán và điều chỉnh. Mọi thay đổi tồn đều có lý do.</p></div><span class="tag">${fmtNumber(movements.length)} giao dịch</span></div><div class="table-wrap"><table class="stack-table"><thead><tr><th>Thời gian</th><th>Sản phẩm</th><th>Loại</th><th>Số lượng</th><th>Lý do</th><th>Người thực hiện</th></tr></thead><tbody>${movements.map((movement) => `<tr><td data-label="Thời gian">${fmtDateTime(movement.created_at)}</td><td data-label="Sản phẩm"><strong>${esc(movement.product?.name || "-")}</strong><br><span class="small muted">${esc(movement.product?.sku || "")}</span></td><td data-label="Loại">${esc({ opening: "Tồn đầu kỳ", receipt: "Nhập kho", sale: "Xuất bán", adjustment: "Điều chỉnh" }[movement.type] || movement.type)}</td><td data-label="Số lượng" class="${movement.quantity < 0 ? "negative" : "positive"}"><strong>${movement.quantity > 0 ? "+" : ""}${fmtNumber(movement.quantity)}</strong></td><td data-label="Lý do">${esc(movement.reason)}</td><td data-label="Người thực hiện">${esc(movement.created_by)}</td></tr>`).join("") || `<tr><td colspan="6">${emptyState("history", "Chưa có biến động tồn", "Điều chỉnh tồn ở một sản phẩm để bắt đầu ghi nhận lịch sử.")}</td></tr>`}</tbody></table></div></section>`;
}

function renderProducts() {
  const products = state.data.products || [];
  const tracked = products.filter((product) => product.track_inventory);
  const lowStock = tracked.filter((product) => ["low", "out"].includes(product.stock_state));
  return `<div class="stack">
    <section class="kpi-grid product-kpis">
      ${kpiCard("Mẫu đang bán", fmtNumber(products.filter((product) => product.status === "active").length), `${fmtNumber(products.length)} mẫu trong danh mục`, "", { icon: "package-open" })}
      ${kpiCard("Có theo dõi tồn", fmtNumber(tracked.length), "Không bắt buộc với mẫu đặt làm", "", { icon: "boxes" })}
      ${kpiCard("Sắp hết / hết", fmtNumber(lowStock.length), "Theo ngưỡng từng sản phẩm", lowStock.length ? "negative" : "", { icon: "triangle-alert" })}
      ${kpiCard("Đang giữ", fmtNumber(sum(tracked, (product) => product.reserved)), "Deal đã cọc / đang xử lý", "", { icon: "package-check" })}
    </section>
    <section class="product-tabs" aria-label="Các khu vực quản lý sản phẩm">
      <button class="button ${state.productTab === "catalog" ? "is-active" : ""}" data-action="set-product-tab" data-tab="catalog"><i data-lucide="list"></i><span>Mẫu có sẵn</span></button>
      <button class="button ${state.productTab === "attributes" ? "is-active" : ""}" data-action="set-product-tab" data-tab="attributes"><i data-lucide="tags"></i><span>Thuộc tính</span></button>
      <button class="button ${state.productTab === "movements" ? "is-active" : ""}" data-action="set-product-tab" data-tab="movements"><i data-lucide="history"></i><span>Biến động tồn</span></button>
    </section>
    ${state.productTab === "attributes" ? renderProductAttributes() : state.productTab === "movements" ? renderInventoryMovements() : renderProductCatalog()}
  </div>`;
}

function accountRoleBadge(role) {
  return `<span class="account-badge role-${esc(role || "unknown")}">${esc(roleDisplayName(role) || "Chưa gán quyền")}</span>`;
}

function accountStatusBadge(status) {
  return status === "disabled"
    ? `<span class="account-badge status-disabled">Đã khóa</span>`
    : `<span class="account-badge status-active">Đang hoạt động</span>`;
}

function accountRoleOptions(selected = "") {
  return [
    { id: "admin", label: "Admin / Chủ" },
    { id: "sale", label: "Sale" },
    { id: "ops", label: "Vận hành / Kho" },
    { id: "accounting", label: "Kế toán" },
  ].map((role) => `<option value="${role.id}" ${role.id === selected ? "selected" : ""}>${role.label}</option>`).join("");
}

function auditActionLabel(action) {
  return {
    "user.create": "Tạo tài khoản",
    "user.update": "Cập nhật tài khoản",
    "user.role_change": "Đổi vai trò",
    "user.disable": "Khóa tài khoản",
    "user.enable": "Mở khóa tài khoản",
    "user.password_reset": "Reset mật khẩu mặc định",
    "user.password_changed": "Đổi mật khẩu",
    "user.delete": "Xóa tài khoản",
  }[action] || action;
}

function renderSettingsPermissions() {
  return `
    <section class="grid-2">
      <article class="panel">
        <div class="panel-header"><h2>Phân quyền</h2><span class="tag">RBAC</span></div>
        <div class="panel-body">
          <div class="metric-row"><span>Admin / Chủ</span><strong>Toàn quyền</strong></div>
          <div class="metric-row"><span>Sale</span><strong>Ẩn giá vốn & lợi nhuận</strong></div>
          <div class="metric-row"><span>Vận hành / Kho</span><strong>Xem nguồn hàng, tạo vận đơn</strong></div>
          <div class="metric-row"><span>Kế toán</span><strong>Thanh toán, lãi/lỗ, chi phí</strong></div>
        </div>
      </article>
      <article class="panel">
        <div class="panel-header"><h2>Thông tin cần cấu hình thật</h2><span class="tag">Viettel Post</span></div>
        <div class="panel-body">
          <div class="metric-row"><span>Token/API account</span><strong>Chưa cấu hình</strong></div>
          <div class="metric-row"><span>Kho gửi mặc định</span><strong>Chưa cấu hình</strong></div>
          <div class="metric-row"><span>Danh mục tỉnh/huyện/xã</span><strong>Cache định kỳ</strong></div>
          <div class="metric-row"><span>Queue/Cron tracking</span><strong>30-60 phút</strong></div>
        </div>
      </article>
    </section>
  `;
}

function renderAccountRows(users) {
  return users.map((user) => `
    <tr>
      <td data-label="Họ và tên"><strong>${esc(user.display_name || "Chưa cập nhật")}</strong>${user.must_change_password ? `<br><span class="small muted">Chờ đổi mật khẩu</span>` : ""}</td>
      <td data-label="Email">${esc(user.email)}</td>
      <td data-label="Vai trò">${accountRoleBadge(user.role)}</td>
      <td data-label="Trạng thái">${accountStatusBadge(user.status)}</td>
      <td data-label="Ngày tạo">${fmtDateTime(user.created_at)}</td>
      <td data-label="Thao tác">
        <div class="account-row-actions">
          <button class="ghost" data-action="edit-admin-user" data-user-id="${esc(user.uid)}" title="Chỉnh sửa thông tin và vai trò" aria-label="Chỉnh sửa ${esc(user.email)}"><i data-lucide="pencil"></i></button>
          ${user.status === "disabled"
            ? `<button class="ghost" data-action="enable-admin-user" data-user-id="${esc(user.uid)}" title="Mở khóa tài khoản" aria-label="Mở khóa ${esc(user.email)}"><i data-lucide="lock-open"></i></button>`
            : `<button class="ghost danger-soft" data-action="disable-admin-user" data-user-id="${esc(user.uid)}" title="${user.uid === state.session?.user?.uid ? "Không thể tự khóa tài khoản đang đăng nhập" : "Khóa tài khoản"}" aria-label="Khóa ${esc(user.email)}" ${user.uid === state.session?.user?.uid ? "disabled" : ""}><i data-lucide="lock-keyhole"></i></button>`}
          <button class="ghost" data-action="reset-admin-password" data-user-id="${esc(user.uid)}" title="Reset về mật khẩu mặc định ${DEFAULT_ACCOUNT_PASSWORD}" aria-label="Reset mật khẩu cho ${esc(user.email)}"><i data-lucide="key-round"></i></button>
          <button class="ghost danger-soft" data-action="delete-admin-user" data-user-id="${esc(user.uid)}" title="${user.uid === state.session?.user?.uid ? "Không thể tự xóa tài khoản đang đăng nhập" : "Xóa tài khoản"}" aria-label="Xóa ${esc(user.email)}" ${user.uid === state.session?.user?.uid ? "disabled" : ""}><i data-lucide="trash-2"></i></button>
        </div>
      </td>
    </tr>
  `).join("");
}

function renderSettingsAccounts() {
  if (state.role !== "admin") {
    return `<div class="empty"><i data-lucide="shield-x"></i><strong>Không có quyền truy cập</strong><span>Chỉ Admin / Chủ được quản lý tài khoản.</span></div>`;
  }
  const result = state.accountUsers;
  const filters = state.accountFilters;
  return `
    <section class="panel account-panel">
      <div class="panel-header">
        <div><h2>Quản lý tài khoản</h2><p class="muted small">Tạo nhân viên, gán vai trò và reset mật khẩu đăng nhập.</p></div>
        <button class="primary" data-action="new-admin-user"><i data-lucide="user-plus"></i><span>Tạo tài khoản</span></button>
      </div>
      <div class="panel-body account-toolbar">
        <form id="adminUserSearchForm" class="account-search">
          <label class="search"><i data-lucide="search"></i><input name="q" type="search" value="${esc(filters.q)}" placeholder="Tìm theo họ tên hoặc email"></label>
          <button class="button" type="submit">Tìm kiếm</button>
        </form>
        <div class="account-filters">
          <select id="adminUserRoleFilter" aria-label="Lọc vai trò">
            <option value="all">Tất cả vai trò</option>
            ${accountRoleOptions(filters.role)}
          </select>
          <select id="adminUserStatusFilter" aria-label="Lọc trạng thái">
            <option value="all" ${filters.status === "all" ? "selected" : ""}>Tất cả trạng thái</option>
            <option value="active" ${filters.status === "active" ? "selected" : ""}>Đang hoạt động</option>
            <option value="disabled" ${filters.status === "disabled" ? "selected" : ""}>Đã khóa</option>
          </select>
        </div>
      </div>
      ${state.accountUsersLoading ? `
        <div class="account-skeleton" aria-label="Đang tải tài khoản"><span></span><span></span><span></span><span></span></div>
      ` : state.accountUsersError ? `
        <div class="empty compact"><i data-lucide="triangle-alert"></i><strong>Không tải được danh sách tài khoản</strong><span>${esc(state.accountUsersError)}</span><button class="button" data-action="reload-admin-users">Thử lại</button></div>
      ` : !result?.users?.length ? `
        <div class="empty"><i data-lucide="users"></i><strong>Chưa có tài khoản phù hợp</strong><span>Thử thay đổi bộ lọc hoặc tạo tài khoản nhân viên đầu tiên.</span><button class="primary" data-action="new-admin-user">Tạo tài khoản</button></div>
      ` : `
        <div class="table-wrap">
          <table class="accounts-table">
            <thead><tr><th>Họ và tên</th><th>Email đăng nhập</th><th>Vai trò</th><th>Trạng thái</th><th>Ngày tạo</th><th>Thao tác</th></tr></thead>
            <tbody>${renderAccountRows(result.users)}</tbody>
          </table>
        </div>
        <div class="account-pagination">
          <span class="muted small">${fmtNumber(result.pagination.total)} tài khoản · Trang ${result.pagination.page}/${result.pagination.pages}</span>
          <div>
            <button class="button" data-action="admin-users-page" data-page="${result.pagination.page - 1}" ${result.pagination.page <= 1 ? "disabled" : ""}><i data-lucide="chevron-left"></i><span>Trước</span></button>
            <button class="button" data-action="admin-users-page" data-page="${result.pagination.page + 1}" ${result.pagination.page >= result.pagination.pages ? "disabled" : ""}><span>Sau</span><i data-lucide="chevron-right"></i></button>
          </div>
        </div>
      `}
    </section>
  `;
}

function renderSettingsAudit() {
  return `
    <section class="panel">
      <div class="panel-header"><h2>Audit log</h2><span class="tag">${state.data.audit_logs.length} bản ghi</span></div>
      <div class="table-wrap">
        <table class="stack-table audit-table">
          <thead><tr><th>Thời gian</th><th>User</th><th>Hành động</th><th>Entity</th><th>ID</th></tr></thead>
          <tbody>
            ${state.data.audit_logs
              .slice(0, 30)
              .map((log) => `<tr><td data-label="Thời gian">${fmtDateTime(log.created_at)}</td><td data-label="User">${esc(log.user)}</td><td data-label="Hành động">${esc(auditActionLabel(log.action))}</td><td data-label="Entity">${esc(log.entity)}</td><td data-label="ID">${esc(log.entity_id)}</td></tr>`)
              .join("") || `<tr><td colspan="5" class="muted">Chưa có thao tác phát sinh trong store hiện tại.</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderSettings() {
  if (state.role !== "admin" && state.settingsTab === "accounts") {
    state.settingsTab = "permissions";
    persistUiState();
  }
  return `
    <div class="stack">
      <section class="settings-tabs" aria-label="Các khu vực cấu hình">
        <button class="button ${state.settingsTab === "permissions" ? "is-active" : ""}" data-action="set-settings-tab" data-tab="permissions"><i data-lucide="shield-check"></i><span>Phân quyền</span></button>
        ${state.role === "admin" ? `<button class="button ${state.settingsTab === "accounts" ? "is-active" : ""}" data-action="set-settings-tab" data-tab="accounts"><i data-lucide="users"></i><span>Quản lý tài khoản</span></button>` : ""}
        <button class="button ${state.settingsTab === "audit" ? "is-active" : ""}" data-action="set-settings-tab" data-tab="audit"><i data-lucide="history"></i><span>Audit log</span></button>
      </section>
      ${state.settingsTab === "accounts"
        ? renderSettingsAccounts()
        : state.settingsTab === "audit" ? renderSettingsAudit() : renderSettingsPermissions()}
    </div>
  `;
}

async function loadAdminUsers({ page = state.accountFilters.page, showLoading = true } = {}) {
  if (state.role !== "admin") {
    state.accountUsers = null;
    state.accountUsersError = "Bạn không có quyền thực hiện thao tác này.";
    return;
  }
  state.accountFilters.page = Math.max(1, Number(page || 1));
  state.accountUsersError = "";
  if (showLoading) {
    state.accountUsersLoading = true;
    if (state.view === "settings" && state.settingsTab === "accounts") render();
  }
  try {
    const params = new URLSearchParams({
      q: state.accountFilters.q,
      role: state.accountFilters.role,
      status: state.accountFilters.status,
      page: String(state.accountFilters.page),
      page_size: String(state.accountFilters.page_size),
    });
    state.accountUsers = await api(`/api/admin/users?${params}`);
    state.accountFilters.page = state.accountUsers.pagination.page;
  } catch (error) {
    state.accountUsersError = error.message || "Không thể tải danh sách tài khoản.";
  } finally {
    state.accountUsersLoading = false;
    if (state.view === "settings" && state.settingsTab === "accounts") render();
  }
}

function openAdminUserEditor(userId = "") {
  const user = userId ? state.accountUsers?.users?.find((item) => item.uid === userId) : null;
  if (userId && !user) return toast("Không tìm thấy tài khoản.");
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal modal-narrow" role="dialog" aria-modal="true" aria-label="${user ? "Chỉnh sửa tài khoản" : "Tạo tài khoản"}">
        <div class="modal-header">
          <div>
            <p class="eyebrow">Quản lý tài khoản</p>
            <h2>${user ? "Chỉnh sửa tài khoản" : "Tạo tài khoản"}</h2>
            <p class="muted small">${user ? "Cập nhật hồ sơ, vai trò hoặc trạng thái đăng nhập." : `Mật khẩu mặc định là ${DEFAULT_ACCOUNT_PASSWORD}; nhân viên phải đổi ngay lần đăng nhập đầu tiên.`}</p>
          </div>
          <button class="ghost" data-action="close-modal" aria-label="Đóng"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body">
          <form id="adminUserForm" class="form-grid" data-user-id="${esc(user?.uid || "")}">
            <div class="field full"><label>Họ và tên *</label><input name="display_name" value="${esc(user?.display_name || "")}" autocomplete="name" required></div>
            <div class="field full"><label>Email đăng nhập *</label><input name="email" type="email" value="${esc(user?.email || "")}" autocomplete="email" required ${user ? "disabled" : ""}>${user ? `<span class="small muted">Email được khóa để tránh mất đồng bộ với Firebase Authentication.</span>` : ""}</div>
            <div class="field"><label>Số điện thoại</label><input name="phone" type="tel" value="${esc(user?.phone || "")}" autocomplete="tel"></div>
            <div class="field"><label>Vai trò *</label><select name="role" required>${accountRoleOptions(user?.role || "sale")}</select></div>
            <div class="field full"><label>Trạng thái</label><select name="status">
              <option value="active" ${user?.status !== "disabled" ? "selected" : ""}>Đang hoạt động</option>
              <option value="disabled" ${user?.status === "disabled" ? "selected" : ""}>Đã khóa</option>
            </select></div>
          </form>
          ${user ? `<p class="small muted account-form-note"><i data-lucide="info"></i><span>UID Firebase: ${esc(user.uid)}</span></p>` : `<p class="small muted account-form-note"><i data-lucide="key-round"></i><span>Mật khẩu mặc định: <strong>${DEFAULT_ACCOUNT_PASSWORD}</strong>. Hệ thống sẽ khóa màn hình nghiệp vụ cho tới khi nhân viên đổi mật khẩu.</span></p>`}
        </div>
        <div class="modal-footer">
          <button class="button" type="button" data-action="close-modal">Hủy</button>
          <button class="primary" type="submit" form="adminUserForm"><i data-lucide="${user ? "save" : "user-plus"}"></i><span>${user ? "Lưu thay đổi" : "Tạo tài khoản"}</span></button>
        </div>
      </section>
    </div>
  `;
  refreshIcons();
}

async function refreshAccountsAfterMutation() {
  await loadData();
  await loadAdminUsers({ showLoading: false });
}

async function saveAdminUserForm(form) {
  if (!form || !formIsValid(form)) return;
  const submitter = modalHost.querySelector('[type="submit"][form="adminUserForm"]');
  const values = new FormData(form);
  const userId = form.dataset.userId || "";
  const existing = userId ? state.accountUsers?.users?.find((item) => item.uid === userId) : null;
  const body = {
    display_name: String(values.get("display_name") || "").trim(),
    email: String(values.get("email") || "").trim().toLowerCase(),
    phone: String(values.get("phone") || "").trim(),
    role: String(values.get("role") || ""),
    status: String(values.get("status") || "active"),
  };
  if (existing?.role === "admin" && body.role !== "admin") {
    if (!window.confirm(`Bạn sắp hạ quyền Admin / Chủ của ${existing.email}. Quyền mới sẽ có hiệu lực ngay trên API và người dùng phải đăng nhập lại.`)) return;
  }
  if (existing?.status === "active" && body.status === "disabled") {
    const confirmed = window.confirm("Bạn có chắc chắn muốn khóa tài khoản này? Người dùng sẽ không thể tiếp tục đăng nhập nhưng dữ liệu và lịch sử làm việc vẫn được giữ lại.");
    if (!confirmed) return;
  }
  if (submitter) submitter.disabled = true;
  try {
    if (!existing) {
      const result = await api("/api/admin/users", { method: "POST", body });
      closeModal();
      await refreshAccountsAfterMutation();
      toast(result.warning || `Tạo tài khoản thành công. Mật khẩu mặc định: ${DEFAULT_ACCOUNT_PASSWORD}`);
      return;
    }
    const updateResult = await api(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: "PATCH",
      body: { display_name: body.display_name, phone: body.phone, role: body.role },
    });
    if (body.status !== existing.status) {
      await api(`/api/admin/users/${encodeURIComponent(userId)}/${body.status === "disabled" ? "disable" : "enable"}`, {
        method: "POST",
        body: {},
      });
    }
    closeModal();
    if (updateResult.self_role_changed) {
      await window.TrinketFirebase.signOut();
      state.data = null;
      state.session = null;
      showLogin("Vai trò của bạn đã thay đổi. Vui lòng đăng nhập lại.");
      return;
    }
    await refreshAccountsAfterMutation();
    toast(body.role !== existing.role ? "Đã cập nhật vai trò." : "Đã cập nhật tài khoản.");
  } finally {
    if (submitter?.isConnected) submitter.disabled = false;
  }
}

async function setAdminUserDisabled(userId, disabled) {
  const user = state.accountUsers?.users?.find((item) => item.uid === userId);
  if (!user) throw new Error("Không tìm thấy tài khoản.");
  if (disabled) {
    const confirmed = window.confirm("Bạn có chắc chắn muốn khóa tài khoản này? Người dùng sẽ không thể tiếp tục đăng nhập nhưng dữ liệu và lịch sử làm việc vẫn được giữ lại.");
    if (!confirmed) return;
  }
  await api(`/api/admin/users/${encodeURIComponent(userId)}/${disabled ? "disable" : "enable"}`, {
    method: "POST",
    body: {},
  });
  await refreshAccountsAfterMutation();
  toast(disabled ? "Đã khóa tài khoản." : "Đã mở khóa tài khoản.");
}

async function resetAdminPassword(userId) {
  const user = state.accountUsers?.users?.find((item) => item.uid === userId);
  if (!user) throw new Error("Không tìm thấy tài khoản.");
  const confirmed = window.confirm(`Reset mật khẩu của ${user.email} về ${DEFAULT_ACCOUNT_PASSWORD}? Mọi phiên đăng nhập hiện tại sẽ bị thu hồi và người dùng phải đổi mật khẩu khi đăng nhập lại.`);
  if (!confirmed) return;
  const result = await api(`/api/admin/users/${encodeURIComponent(userId)}/reset-password`, { method: "POST", body: {} });
  if (result.self_reset) {
    await window.TrinketFirebase.signOut();
    state.data = null;
    state.session = null;
    showLogin(`Mật khẩu đã được reset về ${DEFAULT_ACCOUNT_PASSWORD}. Hãy đăng nhập lại và đổi mật khẩu.`);
    return;
  }
  await refreshAccountsAfterMutation();
  toast(result.warning || `Đã reset mật khẩu về ${DEFAULT_ACCOUNT_PASSWORD}.`);
}

async function deleteAdminUser(userId) {
  const user = state.accountUsers?.users?.find((item) => item.uid === userId);
  if (!user) throw new Error("Không tìm thấy tài khoản.");
  if (user.uid === state.session?.user?.uid) throw new Error("Bạn không thể tự xóa tài khoản đang đăng nhập.");
  const confirmed = window.confirm(
    `Xóa vĩnh viễn tài khoản đăng nhập ${user.email}? Người dùng sẽ bị đăng xuất và không thể đăng nhập lại. Deal, dữ liệu nghiệp vụ và Audit log vẫn được giữ.`,
  );
  if (!confirmed) return;
  const result = await api(`/api/admin/users/${encodeURIComponent(userId)}`, { method: "DELETE" });
  await refreshAccountsAfterMutation();
  toast(result.warning || "Đã xóa tài khoản.");
}

function render() {
  if (!state.data) {
    app.innerHTML = `
      <div class="skeleton-page" aria-label="Đang tải dữ liệu">
        <div class="skeleton-row"><span></span><span></span><span></span><span></span></div>
        <div class="skeleton-panel"></div>
        <div class="skeleton-panel"></div>
      </div>
    `;
    return;
  }
  viewTitle.textContent = viewNames[state.view];
  const topbar = document.querySelector(".topbar");
  if (topbar) topbar.dataset.view = state.view;
  const globalSearch = document.querySelector("#globalSearch");
  if (globalSearch) {
    if (globalSearch.value !== state.search) globalSearch.value = state.search;
    const searchLabels = {
      orders: "Tìm mã deal, khách, SĐT...",
      products: "Tìm sản phẩm, SKU...",
      customers: "Tìm khách hàng, SĐT...",
      vendors: "Tìm nhà cung cấp...",
      shipping: "Tìm vận đơn, deal...",
    };
    globalSearch.placeholder = searchLabels[state.view] || "Tìm trong màn hình này...";
  }
  const periodControl = document.querySelector(".period-filter-control");
  if (periodControl) periodControl.hidden = !["dashboard", "orders", "finance"].includes(state.view);
  const newOrderButton = document.querySelector("#newOrderBtn");
  if (newOrderButton) newOrderButton.hidden = !canCreateOrders() || state.view !== "orders";
  document.querySelectorAll(".nav-item, .mobile-more-menu [data-view]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.view === state.view);
  });
  document.querySelector(".mobile-more-nav")?.classList.toggle("is-active", ["finance", "vendors", "shipping", "settings"].includes(state.view));

  const renderers = {
    dashboard: renderDashboard,
    orders: renderOrders,
    products: renderProducts,
    customers: renderCustomers,
    vendors: renderVendors,
    finance: renderFinance,
    shipping: renderShipping,
    settings: renderSettings,
  };
  app.innerHTML = renderers[state.view]();
  hydrateProductImages(app);
  refreshIcons();
}

function productCatalogOptions(selectedId = "") {
  return [
    `<option value="">Chọn sản phẩm</option>`,
    ...(state.data.products || []).filter((product) => product.status === "active" || product.id === selectedId).map((product) => `<option value="${esc(product.id)}" ${product.id === selectedId ? "selected" : ""}>${esc(product.name)} · ${esc(product.sku)}${product.track_inventory ? ` · còn ${fmtNumber(product.available)}` : ""}</option>`),
  ].join("");
}

function materialCatalogOptions(selectedId = "") {
  return [
    `<option value="">Chọn chất liệu</option>`,
    ...(state.data.settings?.material_catalog || []).map((material) => `<option value="${esc(material.id)}" ${material.id === selectedId ? "selected" : ""}>${esc(material.group)} · ${esc(material.name)}</option>`),
  ].join("");
}

function materialMarketRow(material) {
  if (!material?.market_key) return null;
  const [group, code] = material.market_key.split(":");
  const rows = group === "gold" ? state.data.market_prices?.gold?.karats : state.data.market_prices?.silver?.purities;
  return (rows || []).find((row) => String(row.code).toUpperCase() === String(code).toUpperCase()) || null;
}

function convertMaterialPrice(material, unit) {
  const marketRow = materialMarketRow(material);
  if (marketRow) {
    const marketPrice = Number(marketRow.sell || 0);
    if (material.market_key.startsWith("gold:")) return unit === "chi" ? marketPrice : marketPrice / 3.75;
    return unit === "chi" ? marketPrice / 10 : marketPrice / 37.5;
  }
  const defaultPrice = Number(material?.default_price || 0);
  if (!material || material.default_unit === unit) return defaultPrice;
  return material.default_unit === "chi" ? defaultPrice / 3.75 : defaultPrice * 3.75;
}

function syncMaterialPricingRow(row) {
  if (!row) return 0;
  const material = (state.data.settings?.material_catalog || []).find((item) => item.id === row.querySelector('[data-field="material_id"]')?.value);
  const mode = row.querySelector('[data-field="metal_mode"]')?.value || "none";
  const unitInput = row.querySelector('[data-field="metal_unit"]');
  const weightInput = row.querySelector('[data-field="metal_weight"]');
  const priceInput = row.querySelector('[data-field="metal_unit_price"]');
  const output = row.querySelector('[data-metal-output="material_cost"]');
  if (unitInput && !unitInput.value) unitInput.value = material?.default_unit || "g";
  if (priceInput && mode === "profile") priceInput.value = String(Math.round(convertMaterialPrice(material, unitInput?.value || "g")));
  if (priceInput) priceInput.readOnly = mode !== "manual";
  if (weightInput) weightInput.disabled = mode === "none";
  if (unitInput) unitInput.disabled = mode === "none";
  const quantity = Math.max(1, Number(row.querySelector('[data-field="quantity"]')?.value || 1));
  const cost = mode === "none" ? 0 : Math.round(Number(weightInput?.value || 0) * Number(priceInput?.value || 0) * quantity);
  if (output) {
    output.dataset.value = String(cost);
    output.textContent = fmtMoney(cost);
  }
  row.classList.toggle("metal-pricing-disabled", mode === "none");
  return cost;
}

function defaultOrderItem() {
  const product = state.data.products?.find((item) => item.status === "active");
  const material = (state.data.settings?.material_catalog || []).find((item) => item.id === product?.material_id);
  return {
    id: createClientId("itm"),
    product_mode: product ? "catalog" : "custom",
    product_id: product?.id || "",
    product_type: product?.type || "Other",
    product_name: product?.name || "",
    note: "",
    quantity: 1,
    unit_price: Number(product?.default_price || 0),
    unit_cost: canSeeCosts() ? Number(product?.default_cost || 0) : 0,
    size: product?.default_size || "",
    material_id: material?.id || "",
    metal_pricing: { mode: "none", unit: "g", weight: 0, unit_price: 0, material_cost: 0 },
    image: null,
    specs: { material: material?.name || "", stone: product?.default_stone || "", weight: "" },
  };
}

function orderItemImageEditor(image) {
  const storedImage = parseItemImage(image);
  const hasImage = Boolean(storedImage);
  return `
    <div class="field product-image-field">
      <label>Hình ảnh sản phẩm</label>
      <div class="product-image-editor ${hasImage ? "has-image" : ""}" data-image-editor>
        <button class="product-image-preview" type="button" data-action="open-product-image" ${hasImage ? "" : "disabled"} aria-label="Xem ảnh sản phẩm">
          ${hasImage ? `<img data-storage-image="${esc(storedImage.storage_path)}" alt="${esc(storedImage.original_name || "Ảnh sản phẩm")}"><span data-image-placeholder>Đang tải ảnh...</span>` : `<span data-image-placeholder><i data-lucide="image-plus"></i><small>Chưa có ảnh</small></span>`}
        </button>
        <div class="product-image-meta">
          <div class="product-image-actions">
            <input data-field="product_image_file" type="file" accept="image/jpeg,image/png,image/webp" hidden>
            <button class="button" type="button" data-action="choose-order-image"><i data-lucide="upload"></i><span>${hasImage ? "Thay ảnh" : "Tải ảnh lên"}</span></button>
            <button class="ghost danger-link" type="button" data-action="remove-order-image" ${hasImage ? "" : "hidden"}><i data-lucide="trash-2"></i><span>Xóa ảnh</span></button>
          </div>
          <span class="small muted" data-image-status>${hasImage ? `${esc(storedImage.original_name || "Ảnh sản phẩm")} · ${imageSizeLabel(storedImage.size)}` : "JPG, PNG hoặc WEBP · tối đa 5 MB"}</span>
          <progress data-image-progress max="100" value="0" hidden></progress>
        </div>
      </div>
    </div>
  `;
}

function catalogProductImageEditor(image) {
  const storedImage = parseItemImage(image);
  const hasImage = Boolean(storedImage);
  return `
    <div class="field full product-image-field">
      <label>Hình ảnh sản phẩm</label>
      <div class="product-image-editor ${hasImage ? "has-image" : ""}" data-image-editor>
        <button class="product-image-preview" type="button" data-action="open-product-image" ${hasImage ? "" : "disabled"} aria-label="Xem ảnh sản phẩm">
          ${hasImage ? `<img data-storage-image="${esc(storedImage.storage_path)}" alt="${esc(storedImage.original_name || "Ảnh sản phẩm")}"><span data-image-placeholder>Đang tải ảnh...</span>` : `<span data-image-placeholder><i data-lucide="image-plus"></i><small>Chưa có ảnh</small></span>`}
        </button>
        <div class="product-image-meta">
          <div class="product-image-actions">
            <input data-field="catalog_product_image_file" type="file" accept="image/jpeg,image/png,image/webp" hidden>
            <button class="button" type="button" data-action="choose-catalog-product-image"><i data-lucide="upload"></i><span>${hasImage ? "Thay ảnh" : "Tải ảnh lên"}</span></button>
            <button class="ghost danger-link" type="button" data-action="remove-catalog-product-image" ${hasImage ? "" : "hidden"}><i data-lucide="trash-2"></i><span>Xóa ảnh</span></button>
          </div>
          <span class="small muted" data-image-status>${hasImage ? `${esc(storedImage.original_name || "Ảnh sản phẩm")} · ${imageSizeLabel(storedImage.size)}` : "JPG, PNG hoặc WEBP · tối đa 5 MB"}</span>
          <progress data-image-progress max="100" value="0" hidden></progress>
        </div>
      </div>
    </div>
  `;
}

function productItemEditorRow(item, index) {
  const specs = item.specs || {};
  const productMode = item.product_mode === "custom" || !item.product_id ? "custom" : "catalog";
  const material = (state.data.settings?.material_catalog || []).find((entry) => entry.id === item.material_id)
    || (state.data.settings?.material_catalog || []).find((entry) => entry.name === specs.material);
  const catalogProduct = (state.data.products || []).find((entry) => entry.id === item.product_id);
  const metalPricing = item.metal_pricing || { mode: "none", unit: material?.default_unit || "g", weight: 0, unit_price: 0, material_cost: 0 };
  const itemId = item.id || createClientId("itm");
  const itemImage = parseItemImage(item.image);
  const unitCost = Number(item.unit_cost || 0);
  return `
    <article class="editor-item product-item-row mode-${productMode}" data-item-id="${esc(itemId)}" data-unit-cost="${unitCost}" data-image="${esc(itemImage ? JSON.stringify(itemImage) : "")}" data-metal-pricing="${esc(JSON.stringify(metalPricing))}" data-legacy-weight="${esc(specs.weight || "")}">
      <div class="editor-item-header">
        <strong>Sản phẩm ${index + 1}</strong>
        <button class="ghost danger-link icon-only" type="button" data-action="remove-order-item" title="Xóa sản phẩm" aria-label="Xóa sản phẩm"><i data-lucide="trash-2"></i></button>
      </div>
      <div class="product-mode-switch" role="group" aria-label="Loại sản phẩm trong Deal">
        <input type="hidden" data-field="product_mode" value="${productMode}">
        <button class="button ${productMode === "catalog" ? "is-active" : ""}" type="button" data-action="set-product-mode" data-mode="catalog"><i data-lucide="package-check"></i><span>Mẫu có sẵn</span></button>
        <button class="button ${productMode === "custom" ? "is-active" : ""}" type="button" data-action="set-product-mode" data-mode="custom"><i data-lucide="wand-sparkles"></i><span>Mẫu tùy chỉnh</span></button>
      </div>
      <div class="product-editor-grid">
        <div class="field product-id-field catalog-only"><label>Chọn sản phẩm</label><select data-field="product_id">${productCatalogOptions(item.product_id)}</select><span class="small muted" data-stock-note>${catalogProduct?.track_inventory ? `Khả dụng ${fmtNumber(catalogProduct.available)} sản phẩm` : "Không theo dõi tồn kho"}</span></div>
        <div class="field custom-only"><label>Loại sản phẩm</label><select data-field="product_type">${optionTags(state.data.meta.product_types, item.product_type || "Other")}</select></div>
        <div class="field product-name-field"><label>Tên / kiểu dáng</label><input data-field="product_name" value="${esc(item.product_name || "")}" required placeholder="Tên mẫu hoặc kiểu dáng" ${productMode === "catalog" ? "readonly" : ""}></div>
        <div class="field compact-field"><label>Số lượng</label><input data-field="quantity" type="number" min="1" step="1" value="${Number(item.quantity || 1)}"></div>
        <div class="field money-field"><label>Đơn giá</label><input data-field="unit_price" data-money-input inputmode="numeric" value="${moneyInputValue(item.unit_price || 0)}"></div>
      </div>
      <div class="product-spec-grid">
        <div class="field"><label>Chất liệu</label><select data-field="material_id">${materialCatalogOptions(material?.id || item.material_id || "")}</select></div>
        <div class="field"><label>Size</label><input data-field="size" value="${esc(item.size || "")}" placeholder="12 / 42cm"></div>
        <div class="field"><label>Đá / charm</label><input data-field="stone" value="${esc(specs.stone || "")}" placeholder="Zircon trắng, ngọc trai..."></div>
      </div>
      <div class="product-cost-media-grid">
        ${canEditCustomUnitCost() ? `<div class="field custom-only"><label>Giá vốn mẫu</label><input data-field="unit_cost" data-money-input inputmode="numeric" value="${moneyInputValue(unitCost)}" placeholder="0"></div>` : ""}
        ${orderItemImageEditor(itemImage)}
      </div>
      <div class="field"><label>Ghi chú yêu cầu sản phẩm</label><textarea data-field="note" rows="2" placeholder="Loại đá, màu, khắc tên, chỉnh thiết kế...">${esc(item.note || "")}</textarea></div>
    </article>
  `;
}

function sourceLineEditorRow(line = {}, index = 0) {
  const vendors = state.data.vendors.map((vendor) => ({ id: vendor.id, label: vendor.name }));
  const statuses = [...new Set(["Dự kiến", "Đã đặt", "Đã nhận", "Đang gia công", "Hoàn tất", line.status].filter(Boolean))];
  return `
    <div class="source-line source-line-row" data-line-id="${esc(line.id || "")}">
      <select data-field="vendor_id" aria-label="Nhà cung cấp">${optionTags(vendors, line.vendor_id, "Chọn NCC")}</select>
      <input data-field="material" value="${esc(line.material || "")}" placeholder="Vật liệu / dịch vụ ${index + 1}">
      <input data-field="cost" data-money-input inputmode="numeric" value="${moneyInputValue(line.cost || 0)}" placeholder="Chi phí">
      <select data-field="status" aria-label="Trạng thái nguồn hàng">${optionTags(statuses, line.status || "Dự kiến")}</select>
      <button class="ghost danger-link icon-only" type="button" data-action="remove-source-line" title="Xóa dòng chi phí" aria-label="Xóa dòng chi phí"><i data-lucide="trash-2"></i></button>
    </div>
  `;
}

function orderCommercialEditor(order = null) {
  const items = order?.items?.length ? order.items : [defaultOrderItem()];
  const sourceLines = order?.sourcing_lines?.length ? order.sourcing_lines : [{}];
  const profitRate = order ? Number(order.pricing?.profit_rate ?? 0) : 30;
  const pricingTaxRate = order ? Number(order.pricing?.tax_rate ?? 0) : 0;
  const itemSubtotal = items.reduce((total, item) => total + Number(item.unit_price || 0) * Number(item.quantity || 1), 0);
  const quoteV2 = Number(order?.quote?.version || 0) >= 2;
  const adjustment = quoteV2 ? Number(order.quote.adjustment || 0) : Number(order?.price || itemSubtotal) - itemSubtotal;
  const shippingPayer = quoteV2 ? order.quote.shipping_payer : "customer";
  const shippingFee = quoteV2
    ? Number(order.quote.shipping_fee_configured ?? order.quote.shipping_fee ?? 0)
    : Number(order?.shipping_cost || 0);
  const taxRate = quoteV2 ? Number(order.quote.tax_rate || 0) : 0;
  const taxInclusion = quoteV2 && order.quote.tax_inclusion === "inclusive" ? "inclusive" : "exclusive";
  const taxBase = quoteV2 && order.quote.tax_base === "products_shipping" ? "products_shipping" : "products";
  return `
    <section class="editor-section field full">
      <div class="editor-section-header">
        <div><h3 class="section-title"><span class="section-kicker" aria-hidden="true">03 · </span><span>Sản phẩm trong deal</span></h3><p class="small muted">Chọn mẫu có sẵn hoặc nhập một mẫu tùy chỉnh theo yêu cầu khách.</p></div>
        <button class="button" type="button" data-action="add-order-item"><i data-lucide="plus"></i><span>Thêm sản phẩm</span></button>
      </div>
      <div class="product-items-list">${items.map(productItemEditorRow).join("")}</div>
    </section>
    <section class="editor-section field full customer-quote-section">
      <div class="editor-section-header">
        <div><h3 class="section-title"><span class="section-kicker" aria-hidden="true">04 · </span><span>Báo giá khách</span></h3><p class="small muted">Giá báo khách được tự động cộng từ đơn giá sản phẩm và khoản điều chỉnh.</p></div>
        <span class="tag">Tự tính</span>
      </div>
      <div class="quote-grid">
        <div class="field"><label>Tổng đơn giá sản phẩm</label><output data-pricing-output="item_subtotal">${fmtMoney(itemSubtotal)}</output></div>
        <div class="field"><label>Điều chỉnh / chiết khấu</label><input name="price_adjustment" data-money-input data-allow-negative inputmode="numeric" value="${moneyInputValue(adjustment)}"><span class="small muted">Nhập số âm để giảm giá.</span></div>
        <div class="field quote-price"><label>Giá báo khách</label><output data-pricing-output="quote_price">${fmtMoney(order?.price ?? itemSubtotal + adjustment)}</output></div>
        <div class="field"><label>Người chịu phí ship</label><select name="shipping_payer"><option value="customer" ${shippingPayer === "customer" ? "selected" : ""}>Khách hàng</option><option value="shop" ${shippingPayer === "shop" ? "selected" : ""}>Shop hỗ trợ</option></select></div>
        <div class="field"><label>Phí ship thu khách</label><input name="shipping_fee" data-money-input inputmode="numeric" value="${moneyInputValue(shippingFee)}"><span class="small muted" data-shipping-fee-note>${shippingPayer === "shop" ? "Hóa đơn sẽ hiển thị miễn phí ship." : "Khoản cộng thêm trên hóa đơn."}</span></div>
        <div class="field tax-rate-field"><label>Thuế (%)</label><input name="tax_rate" type="number" min="0" max="100" step="0.1" value="${taxRate}"><div class="tax-presets" aria-label="Mức thuế nhanh">${[0, 5, 8, 10].map((rate) => `<button class="ghost" type="button" data-action="set-tax-rate" data-rate="${rate}">${rate}%</button>`).join("")}</div></div>
        <div class="field"><label>${taxInclusion === "inclusive" ? "Thuế đã gồm trong giá" : "Tiền thuế cộng thêm"}</label><output data-pricing-output="tax_amount">${fmtMoney(order?.tax_amount || 0)}</output></div>
        <div class="field quote-grand-total"><label>Tổng thanh toán</label><output data-pricing-output="invoice_total">${fmtMoney(order?.invoice_total ?? itemSubtotal + adjustment + shippingFee)}</output></div>
      </div>
      <details class="quote-options">
        <summary>Tùy chọn thuế và vận chuyển</summary>
        <div class="quote-options-grid">
          <div class="field"><label>Giá nhập</label><select name="tax_inclusion"><option value="exclusive" ${taxInclusion === "exclusive" ? "selected" : ""}>Chưa gồm thuế</option><option value="inclusive" ${taxInclusion === "inclusive" ? "selected" : ""}>Đã gồm thuế</option></select></div>
          <div class="field"><label>Thuế tính trên</label><select name="tax_base"><option value="products" ${taxBase === "products" ? "selected" : ""}>Chỉ giá sản phẩm</option><option value="products_shipping" ${taxBase === "products_shipping" ? "selected" : ""}>Giá sản phẩm + phí ship</option></select></div>
        </div>
        <p class="small muted" data-tax-formula></p>
      </details>
    </section>
    ${canSeeCosts() ? `<section class="editor-section field full">
      <div class="editor-section-header">
        <div><h3 class="section-title"><span class="section-kicker" aria-hidden="true">05 · </span><span>Nguồn hàng và chi phí đầu vào</span></h3><p class="small muted">Dùng cho mẫu tùy chỉnh hoặc phụ phí gia công, vật liệu và dịch vụ.</p></div>
        <button class="button" type="button" data-action="add-source-line"><i data-lucide="plus"></i><span>Thêm chi phí</span></button>
      </div>
      <div class="source-lines">${sourceLines.map(sourceLineEditorRow).join("")}</div>
    </section>
    <section class="editor-section field full pricing-engine">
      <div class="editor-section-header"><div><h3 class="section-title"><span class="section-kicker" aria-hidden="true">06 · </span><span>Giá vốn và lợi nhuận</span></h3><p class="small muted"><strong>Engine báo giá:</strong> Giá đề xuất = (giá vốn + lãi trên giá vốn) + thuế.</p></div><span class="tag">Nội bộ · Tự tính</span></div>
      <div class="pricing-grid">
        <div class="field"><label>Tổng giá vốn sản phẩm</label><output data-pricing-output="item_cost">${fmtMoney(order?.item_cost || 0)}</output></div>
        <div class="field"><label>Chi phí nguồn hàng</label><output data-pricing-output="source_cost">${fmtMoney(order?.source_cost || 0)}</output></div>
        ${Number(order?.material_cost || 0) > 0 ? `<div class="field"><label>Chi phí lịch sử Deal cũ</label><output data-pricing-output="legacy_cost">${fmtMoney(order.material_cost)}</output></div>` : ""}
        <div class="field"><label>Phí giao dự kiến</label><input name="shipping_cost" data-money-input inputmode="numeric" value="${moneyInputValue(order?.shipping_cost || 0)}"></div>
        <div class="field"><label>Lãi trên giá vốn (%)</label><input name="profit_rate" type="number" min="0" step="0.1" value="${profitRate}"></div>
        <div class="field"><label>Thuế (%)</label><input name="pricing_tax_rate" type="number" min="0" max="100" step="0.1" value="${pricingTaxRate}"></div>
        <div class="field"><label>Tiền lãi dự kiến</label><output data-pricing-output="profit_amount">${fmtMoney(order?.pricing?.profit_amount || 0)}</output></div>
        <div class="field"><label>Tiền thuế</label><output data-pricing-output="pricing_tax_amount">${fmtMoney(order?.pricing?.tax_amount || 0)}</output></div>
        <div class="field quote-output"><label>Giá đề xuất</label><output data-pricing-output="suggested_price">${fmtMoney(order?.pricing?.suggested_price || 0)}</output></div>
      </div>
      <div class="editor-section-actions"><span class="small muted">Giá đề xuất chỉ dùng nội bộ; áp dụng sẽ ghi chênh lệch vào “Điều chỉnh / chiết khấu”.</span><button class="button" type="button" data-action="apply-suggested-price"><i data-lucide="calculator"></i><span>Áp dụng giá đề xuất</span></button></div>
    </section>` : ""}
  `;
}

function orderFormTemplate(order = null) {
  const isEdit = Boolean(order);
  const orderId = order?.id || createClientId("ord");
  const orderCustomer = isEdit
    ? state.data.customers.find((customer) => customer.id === order.customer_id) || order.customer || {}
    : {};
  const statusOptions = optionTags(state.data.meta.order_statuses, order?.status || "tu_van");
  const delivery = order?.delivery || orderCustomer;
  const locked = Boolean(order?.shipment_id || order?.shipment || state.data.shipments?.some((shipment) => shipment.order_id === orderId));
  return `
    <form id="${isEdit ? "orderEditForm" : "orderForm"}" class="form-grid order-editor-form" data-delivery-locked="${locked}">
      <input type="hidden" name="id" value="${esc(orderId)}">
      <input type="hidden" name="customer_id" value="${esc(order?.customer_id || "")}">
      <section class="editor-section field full order-customer-section">
        <div class="editor-section-header"><div><h3 class="section-title"><span class="section-kicker" aria-hidden="true">01 · </span><span>Thông tin khách hàng</span></h3><p class="small muted">Nhập SĐT để tìm khách cũ hoặc tạo khách mới.</p></div></div>
        <div class="form-grid editor-section-grid">
          <div class="field full customer-lookup">
            <label for="orderCustomerPhone">Số điện thoại khách</label>
            <input id="orderCustomerPhone" name="customer_phone" type="tel" inputmode="tel" required autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="orderCustomerSuggestions" value="${esc(orderCustomer.phone || "")}" ${isEdit ? "readonly" : ""} placeholder="Nhập SĐT để tìm khách cũ…">
            <div id="orderCustomerSuggestions" class="customer-suggestions" role="listbox" aria-label="Khách hàng gợi ý" hidden></div>
            <p class="small muted customer-lookup-status" data-customer-lookup-status role="status"></p>
          </div>
          <div class="field full selected-customer" data-selected-customer ${isEdit ? "" : "hidden"}>
            <span class="tag">Khách đã có</span><strong data-selected-customer-name>${esc(orderCustomer.full_name || "")}</strong>
            <button type="button" class="button" data-change-customer ${locked ? "disabled" : ""}>Đổi khách</button>
            <span class="small muted">Tên, SĐT, kênh và account thuộc hồ sơ khách. Chỉnh các thông tin này tại mục Khách hàng.</span>
          </div>
          <div class="field"><label for="orderCustomerName">Tên khách</label><input id="orderCustomerName" name="customer_full_name" required value="${esc(orderCustomer.full_name || "")}" ${isEdit ? "readonly" : ""} placeholder="Nguyễn Minh Anh"></div>
          <div class="field"><label for="orderCustomerChannel">Kênh</label><select id="orderCustomerChannel" name="customer_channel" ${isEdit ? "disabled" : ""}>${optionTags(state.data.meta.channels, orderCustomer.channel || "")}</select></div>
          <div class="field full"><label for="orderCustomerAccount">Account</label><input id="orderCustomerAccount" name="customer_account" value="${esc(orderCustomer.account || "")}" ${isEdit ? "readonly" : ""} placeholder="@instagram"></div>
          <div class="field full" data-order-delivery-fields>${orderDeliveryFields(delivery, { locked })}</div>
          <label class="check-control field full update-customer-address" data-update-address-label ${isEdit && !locked ? "" : "hidden"}>
            <input type="checkbox" name="update_customer_address" ${locked ? "disabled" : ""}>
            <span>Cập nhật địa chỉ này vào hồ sơ khách</span>
          </label>
          <p class="small muted field full" data-delivery-scope role="status">${locked ? "Deal đã có vận đơn. Cần xử lý vận đơn trước khi đổi khách hoặc địa chỉ giao hàng." : "Địa chỉ này chỉ dùng cho deal đang tạo/sửa. Hồ sơ khách và các deal khác được giữ nguyên."}</p>
        </div>
      </section>
      <section class="editor-section field full order-schedule-section">
        <div class="editor-section-header"><div><h3 class="section-title"><span class="section-kicker" aria-hidden="true">02 · </span><span>Trạng thái · Phụ trách · Thời gian</span></h3><p class="small muted">Theo dõi người phụ trách và thời hạn hoàn tất deal.</p></div></div>
        <div class="form-grid editor-section-grid">
          <div class="field"><label>Trạng thái</label><select name="status">${statusOptions}</select></div>
          <div class="field"><label>Người phụ trách</label><input name="assignee" value="${esc(order?.assignee || "")}" placeholder="Linh"></div>
          <div class="field"><label>Ngày đặt</label><input name="date_order" class="date-text" inputmode="numeric" pattern="\\d{1,2}/\\d{1,2}/\\d{4}" placeholder="dd/mm/yyyy" value="${formatDateInput(order?.date_order || businessDateIso())}"></div>
          <div class="field"><label>Due date</label><input name="due_date" class="date-text" inputmode="numeric" pattern="\\d{1,2}/\\d{1,2}/\\d{4}" placeholder="dd/mm/yyyy" value="${formatDateInput(order?.due_date || "")}"></div>
        </div>
      </section>
      ${orderCommercialEditor(order)}
      <section class="editor-section field full payment-initial-section">
        <div class="editor-section-header"><div><h3 class="section-title"><span class="section-kicker" aria-hidden="true">07 · </span><span>Cọc và ghi chú</span></h3><p class="small muted">Thanh toán ban đầu và các yêu cầu cần lưu cùng deal.</p></div></div>
        ${isEdit ? "" : `
          <div class="payment-editor-grid">
            <div class="field"><label>Đặt cọc</label><input name="deposit_amount" data-money-input inputmode="numeric" placeholder="0"></div>
            <div class="field"><label>Phương thức cọc</label><select name="deposit_method"><option>Chuyển khoản</option><option>Tiền mặt</option><option>COD</option><option>Ví</option></select></div>
          </div>
        `}
        <div class="form-grid editor-notes-grid">
          <div class="field full"><label>Yêu cầu chung của deal</label><textarea name="request" placeholder="Gói quà, thời gian cần nhận...">${esc(order?.request || "")}</textarea></div>
          <div class="field full"><label>Ghi chú nội bộ</label><textarea name="note">${esc(order?.note || "")}</textarea></div>
        </div>
      </section>
    </form>
  `;
}

function orderDeliveryFields(delivery = {}, { locked = false } = {}) {
  const address = customerAddressSnapshot(delivery);
  return `<fieldset class="order-delivery-fields form-grid" ${locked ? "disabled" : ""}>
    <legend>Địa chỉ giao hàng của deal</legend>
    <div class="field full"><label for="orderDeliveryAddress">Địa chỉ giao hàng</label><input id="orderDeliveryAddress" name="customer_address" value="${esc(address.address)}" placeholder="Nhập đầy đủ số nhà, đường, phường/xã, tỉnh/thành phố…"></div>
    ${["province", "district", "ward", "address_mode"].map((key) => `<input type="hidden" name="customer_${key}" value="${esc(address[key])}">`).join("")}
  </fieldset>`;
}

function customerAddressSnapshot(customer = {}) {
  return Object.fromEntries(["address", "province", "district", "ward", "address_mode"].map((key) => [key,
    key === "address_mode" ? customer.address_mode || (customer.province && !customer.district ? "current" : "legacy") : String(customer[key] || ""),
  ]));
}

function collectOrderDelivery(form) {
  const fields = form.elements;
  const contact = form._deliveryContact;
  const mode = fields.customer_address_mode.value;
  return {
    full_name: contact?.full_name || fields.customer_full_name.value.trim(),
    phone: contact?.phone || fields.customer_phone.value.trim(),
    address: fields.customer_address.value.trim(),
    province: fields.customer_province.value,
    district: mode === "current" ? "" : fields.customer_district.value,
    ward: fields.customer_ward.value,
    address_mode: mode,
  };
}

function bindOrderCustomerFields(form, order = null) {
  const phone = form.elements.customer_phone;
  const customerId = form.elements.customer_id;
  const suggestions = form.querySelector("#orderCustomerSuggestions");
  const lookupStatus = form.querySelector("[data-customer-lookup-status]");
  const card = form.querySelector("[data-selected-customer]");
  const deliveryHost = form.querySelector("[data-order-delivery-fields]");
  const updateLabel = form.querySelector("[data-update-address-label]");
  const update = form.elements.update_customer_address;
  const selected = state.data.customers.find((item) => item.id === customerId.value);
  const locked = form.dataset.deliveryLocked === "true";
  form._customerBaseline = selected ? customerAddressSnapshot(selected) : null;
  form._deliveryContact = order?.delivery || selected || null;
  let matches = [];
  let active = -1;
  const hide = () => {
    suggestions.hidden = true;
    phone.setAttribute("aria-expanded", "false");
    phone.removeAttribute("aria-activedescendant");
    active = -1;
  };
  const refresh = () => {
    hide();
    if (customerId.value || locked) return;
    matches = window.TrinketCustomers.findCustomers(state.data.customers, phone.value);
    const enough = phone.value.replace(/\D/g, "").length >= 3;
    lookupStatus.textContent = !enough ? "Nhập ít nhất 3 chữ số để tìm khách cũ." : matches.length
      ? "Chọn đúng khách trong gợi ý. Nếu chưa thấy, nhập thêm số để thu hẹp kết quả."
      : "Chưa tìm thấy khách trùng số. Điền thông tin bên dưới để tạo khách mới.";
    suggestions.innerHTML = matches.map((customer, index) => `<button type="button" role="option" aria-selected="false" id="customerSuggestion${index}" data-customer-index="${index}"><strong>${esc(customer.full_name)} · ${esc(customer.phone)}</strong><span>${esc([customer.address, customer.ward, customer.province].filter(Boolean).join(", ") || "Chưa có địa chỉ")}</span></button>`).join("");
    suggestions.hidden = !matches.length;
    phone.setAttribute("aria-expanded", String(Boolean(matches.length)));
  };
  const updateScope = () => {
    if (!locked) form.querySelector("[data-delivery-scope]").textContent = update.checked
      ? "Khi lưu, địa chỉ này cũng trở thành địa chỉ mặc định của khách. Địa chỉ các deal trước được giữ nguyên."
      : "Địa chỉ này chỉ dùng cho deal đang tạo/sửa. Hồ sơ khách và các deal khác được giữ nguyên.";
  };
  const selectCustomer = (customer) => {
    if (form.dataset.deliveryDirty === "true" && !window.confirm("Bạn đã sửa địa chỉ giao hàng. Thay bằng địa chỉ mặc định của khách vừa chọn?")) return;
    customerId.value = customer.id;
    phone.value = customer.phone || "";
    phone.readOnly = true;
    form.elements.customer_full_name.value = customer.full_name || "";
    form.elements.customer_full_name.readOnly = true;
    form.elements.customer_channel.value = customer.channel || "Khác";
    form.elements.customer_channel.disabled = true;
    form.elements.customer_account.value = customer.account || "";
    form.elements.customer_account.readOnly = true;
    card.hidden = false;
    card.querySelector("[data-selected-customer-name]").textContent = customer.full_name;
    lookupStatus.textContent = "Deal sẽ liên kết với hồ sơ khách đã chọn, không tạo khách mới.";
    form._customerBaseline = customerAddressSnapshot(customer);
    form._deliveryContact = { full_name: customer.full_name, phone: customer.phone };
    deliveryHost.innerHTML = orderDeliveryFields(customer);
    form.dataset.deliveryDirty = "false";
    updateLabel.hidden = false;
    update.checked = false;
    updateScope();
    hide();
  };
  phone.addEventListener("input", refresh);
  phone.addEventListener("focus", refresh);
  phone.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { hide(); return; }
    if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key) || suggestions.hidden) return;
    event.preventDefault();
    if (event.key === "Enter") { if (active >= 0) selectCustomer(matches[active]); return; }
    active = event.key === "ArrowDown" ? (active + 1) % matches.length : (active <= 0 ? matches.length : active) - 1;
    suggestions.querySelectorAll("[role=option]").forEach((option, index) => option.setAttribute("aria-selected", String(index === active)));
    phone.setAttribute("aria-activedescendant", `customerSuggestion${active}`);
    suggestions.children[active].scrollIntoView({ block: "nearest" });
  });
  suggestions.addEventListener("click", (event) => {
    const option = event.target.closest("[data-customer-index]");
    if (option) selectCustomer(matches[Number(option.dataset.customerIndex)]);
  });
  phone.closest(".customer-lookup").addEventListener("focusout", (event) => {
    if (!phone.closest(".customer-lookup").contains(event.relatedTarget)) hide();
  });
  form.querySelector("[data-change-customer]").addEventListener("click", () => {
    if (locked) return;
    customerId.value = "";
    form._customerBaseline = null;
    form._deliveryContact = null;
    phone.readOnly = false;
    phone.value = "";
    for (const key of ["customer_full_name", "customer_account"]) {
      form.elements[key].readOnly = false;
      form.elements[key].value = "";
    }
    form.elements.customer_channel.disabled = false;
    card.hidden = true;
    updateLabel.hidden = true;
    update.checked = false;
    updateScope();
    phone.focus();
    refresh();
  });
  deliveryHost.addEventListener("input", () => { form.dataset.deliveryDirty = "true"; });
  deliveryHost.addEventListener("change", () => { form.dataset.deliveryDirty = "true"; });
  update.addEventListener("change", updateScope);
  form._refreshCustomerSuggestions = refresh;
  if (!selected) refresh();
}

function validateOrderCustomerSelection(form, { editing = false } = {}) {
  if (form.elements.customer_id.value) return true;
  const phone = window.TrinketCustomers.normalizePhone(form.elements.customer_phone.value);
  if (editing || state.data.customers.some((customer) => window.TrinketCustomers.normalizePhone(customer.phone) === phone)) {
    form._refreshCustomerSuggestions();
    form.elements.customer_phone.focus();
    toast("Hãy chọn khách cũ trong danh sách gợi ý trước khi lưu.");
    return false;
  }
  return true;
}

async function refreshCustomersAfterConflict(form, error) {
  if (!["customer-selection-required", "customer-missing", "customer-address-conflict"].includes(error.code)) return;
  try {
    const fresh = await api("/api/bootstrap");
    state.data.customers = fresh.customers;
    form._refreshCustomerSuggestions();
  } catch { /* Preserve the form and original actionable error if refresh is unavailable. */ }
}

function collectOrderItems(form, imageOverrides = new Map()) {
  return [...form.querySelectorAll(".product-item-row")].map((row) => {
    const itemId = row.dataset.itemId || createClientId("itm");
    row.dataset.itemId = itemId;
    const productMode = row.querySelector('[data-field="product_mode"]')?.value || "custom";
    const productId = productMode === "catalog" ? row.querySelector('[data-field="product_id"]')?.value || "" : "";
    const product = state.data.products.find((item) => item.id === productId);
    const materialId = row.querySelector('[data-field="material_id"]')?.value || "";
    const material = (state.data.settings?.material_catalog || []).find((item) => item.id === materialId);
    const quantity = Math.max(1, Number(row.querySelector('[data-field="quantity"]')?.value || 1));
    const storedImage = parseItemImage(row.dataset.image);
    const image = imageOverrides.has(itemId)
      ? imageOverrides.get(itemId)
      : row.dataset.imageRemoved === "true" ? null : storedImage;
    let legacyMetalPricing = { mode: "none", unit: material?.default_unit || "g", weight: 0, unit_price: 0, material_cost: 0 };
    try { legacyMetalPricing = JSON.parse(row.dataset.metalPricing || "{}"); } catch (error) { /* Preserve a safe zero-cost fallback. */ }
    return {
      id: itemId,
      product_mode: productMode,
      product_id: productId,
      product_sku: product?.sku || "",
      product_type: product?.type || row.querySelector('[data-field="product_type"]')?.value || "Other",
      product_name: row.querySelector('[data-field="product_name"]')?.value.trim() || product?.name || "Sản phẩm",
      quantity,
      unit_price: readMoneyField(row.querySelector('[data-field="unit_price"]')),
      ...(canSeeCosts() ? {
        unit_cost: productMode === "catalog"
          ? Number(row.dataset.unitCost || 0)
          : readMoneyField(row.querySelector('[data-field="unit_cost"]')),
        metal_pricing: legacyMetalPricing,
      } : state.role === "sale" && productMode === "custom" ? {
        unit_cost: readMoneyField(row.querySelector('[data-field="unit_cost"]')),
      } : {}),
      size: row.querySelector('[data-field="size"]')?.value.trim() || "",
      note: row.querySelector('[data-field="note"]')?.value.trim() || "",
      material_id: materialId,
      image,
      specs: {
        material: material?.name || "",
        stone: row.querySelector('[data-field="stone"]')?.value.trim() || "",
        weight: row.dataset.legacyWeight || "",
      },
    };
  });
}

function collectSourceLines(form) {
  return [...form.querySelectorAll(".source-line-row")].map((row) => ({
    id: row.dataset.lineId || "",
    vendor_id: row.querySelector('[data-field="vendor_id"]')?.value || "",
    material: row.querySelector('[data-field="material"]')?.value.trim() || "",
    cost: readMoneyField(row.querySelector('[data-field="cost"]')),
    status: row.querySelector('[data-field="status"]')?.value || "Dự kiến",
  }));
}

function setPricingOutput(form, key, value, prefix = "") {
  const output = form.querySelector(`[data-pricing-output="${key}"]`);
  if (!output) return;
  output.dataset.value = String(value);
  output.textContent = prefix || fmtMoney(value);
}

function refreshOrderPricing(form = document.querySelector(".order-editor-form")) {
  if (!form) return;
  const items = collectOrderItems(form);
  const itemCost = items.reduce((total, item) => total + Number(item.unit_cost || 0) * item.quantity, 0);
  const sourceCost = collectSourceLines(form).reduce((total, line) => total + Number(line.cost || 0), 0);
  const legacyCost = items.reduce((total, item) => total + Number(item.metal_pricing?.material_cost || 0), 0);
  const shippingCost = readMoneyField(form.elements.shipping_cost);
  const baseCost = itemCost + sourceCost + legacyCost + shippingCost;
  const profitRate = Number(form.elements.profit_rate?.value || 0);
  const pricingTaxRate = Math.min(100, Math.max(0, Number(form.elements.pricing_tax_rate?.value || 0)));
  const profitAmount = Math.round((baseCost * profitRate) / 100 / 1000) * 1000;
  const pricingBeforeTax = baseCost + profitAmount;
  const pricingTaxAmount = Math.round((pricingBeforeTax * pricingTaxRate) / 100 / 1000) * 1000;
  const itemSubtotal = items.reduce((total, item) => total + item.unit_price * item.quantity, 0);
  const adjustment = readMoneyField(form.elements.price_adjustment);
  const quotePrice = itemSubtotal + adjustment;
  const shippingPayer = form.elements.shipping_payer?.value === "shop" ? "shop" : "customer";
  const configuredShippingFee = readMoneyField(form.elements.shipping_fee);
  const shippingFee = shippingPayer === "shop" ? 0 : configuredShippingFee;
  const taxRate = Math.min(100, Math.max(0, Number(form.elements.tax_rate?.value || 0)));
  const taxInclusion = form.elements.tax_inclusion?.value === "inclusive" ? "inclusive" : "exclusive";
  const taxBase = form.elements.tax_base?.value === "products_shipping" ? "products_shipping" : "products";
  const taxableAmount = quotePrice + (taxBase === "products_shipping" ? shippingFee : 0);
  const taxAmount = !taxRate
    ? 0
    : taxInclusion === "inclusive"
      ? Math.round((taxableAmount * taxRate) / (100 + taxRate))
      : Math.round((taxableAmount * taxRate) / 100);
  const invoiceTotal = quotePrice + shippingFee + (taxInclusion === "exclusive" ? taxAmount : 0);
  const suggestedPrice = baseCost > 0 ? pricingBeforeTax + pricingTaxAmount : itemSubtotal;
  [...form.querySelectorAll(".product-item-row")].forEach((row, index) => {
    const item = items[index];
    const output = row.querySelector("[data-item-cost-output]");
    if (output && item) output.textContent = fmtMoney(Number(item.unit_cost || 0) * item.quantity);
  });
  setPricingOutput(form, "item_cost", itemCost);
  setPricingOutput(form, "source_cost", sourceCost);
  setPricingOutput(form, "legacy_cost", legacyCost);
  setPricingOutput(form, "profit_amount", profitAmount);
  setPricingOutput(form, "pricing_tax_amount", pricingTaxAmount);
  setPricingOutput(form, "quote_price", quotePrice);
  setPricingOutput(form, "tax_amount", taxAmount);
  setPricingOutput(form, "invoice_total", invoiceTotal);
  setPricingOutput(form, "suggested_price", suggestedPrice);
  setPricingOutput(form, "item_subtotal", itemSubtotal);
  const modalTotal = form.closest(".modal")?.querySelector("[data-modal-invoice-total]");
  if (modalTotal) modalTotal.textContent = fmtMoney(invoiceTotal);

  const shippingFeeInput = form.elements.shipping_fee;
  if (shippingFeeInput) shippingFeeInput.disabled = shippingPayer === "shop";
  const shippingFeeNote = form.querySelector("[data-shipping-fee-note]");
  if (shippingFeeNote) shippingFeeNote.textContent = shippingPayer === "shop"
    ? "Hóa đơn sẽ hiển thị miễn phí ship."
    : "Khoản cộng thêm trên hóa đơn.";
  const taxLabel = form.querySelector('[data-pricing-output="tax_amount"]')?.closest(".field")?.querySelector("label");
  if (taxLabel) taxLabel.textContent = taxInclusion === "inclusive" ? "Thuế đã gồm trong giá" : "Tiền thuế cộng thêm";
  const formula = form.querySelector("[data-tax-formula]");
  if (formula) {
    const baseLabel = taxBase === "products_shipping" ? "giá sản phẩm và phí ship" : "giá sản phẩm";
    formula.textContent = taxInclusion === "inclusive"
      ? `Thuế ${fmtPercent(taxRate)} được bóc từ ${baseLabel}; không cộng thêm vào tổng thanh toán.`
      : `Thuế ${fmtPercent(taxRate)} tính trên ${baseLabel} và được cộng vào tổng thanh toán.`;
  }
  form.querySelectorAll('[data-action="set-tax-rate"]').forEach((button) => {
    button.classList.toggle("is-active", Number(button.dataset.rate) === taxRate);
  });
}

function syncProductRowFromCatalog(row) {
  const productId = row.querySelector('[data-field="product_id"]')?.value || "";
  const product = state.data.products.find((item) => item.id === productId);
  if (!product) return;
  const nameInput = row.querySelector('[data-field="product_name"]');
  const priceInput = row.querySelector('[data-field="unit_price"]');
  const typeInput = row.querySelector('[data-field="product_type"]');
  const materialInput = row.querySelector('[data-field="material_id"]');
  const sizeInput = row.querySelector('[data-field="size"]');
  const stoneInput = row.querySelector('[data-field="stone"]');
  const stockNote = row.querySelector("[data-stock-note]");
  if (nameInput) nameInput.value = product.name;
  if (priceInput) setMoneyField(priceInput, product.default_price || 0);
  if (typeInput) typeInput.value = product.type || "Other";
  if (materialInput) materialInput.value = product.material_id || "";
  if (sizeInput) sizeInput.value = product.default_size || "";
  if (stoneInput) stoneInput.value = product.default_stone || "";
  if (stockNote) stockNote.textContent = product.track_inventory ? `Khả dụng ${fmtNumber(product.available)} sản phẩm` : "Không theo dõi tồn kho";
  row.dataset.unitCost = String(Number(product.default_cost || 0));
}

function syncProductModeRow(row, mode, { hydrateCatalog = true } = {}) {
  if (!row) return;
  const nextMode = mode === "catalog" ? "catalog" : "custom";
  const previousMode = row.querySelector('[data-field="product_mode"]')?.value || nextMode;
  const costInput = row.querySelector('[data-field="unit_cost"]');
  if (previousMode === "custom" && nextMode === "catalog" && costInput) {
    row.dataset.customUnitCost = String(readMoneyField(costInput));
  }
  row.querySelector('[data-field="product_mode"]').value = nextMode;
  row.classList.toggle("mode-catalog", nextMode === "catalog");
  row.classList.toggle("mode-custom", nextMode === "custom");
  row.querySelectorAll('[data-action="set-product-mode"]').forEach((button) => button.classList.toggle("is-active", button.dataset.mode === nextMode));
  const productSelect = row.querySelector('[data-field="product_id"]');
  const typeSelect = row.querySelector('[data-field="product_type"]');
  const nameInput = row.querySelector('[data-field="product_name"]');
  if (productSelect) productSelect.disabled = nextMode === "custom";
  if (typeSelect) typeSelect.disabled = nextMode === "catalog";
  if (nameInput) nameInput.readOnly = nextMode === "catalog";
  if (nextMode === "catalog") {
    if (productSelect && !productSelect.value) productSelect.value = state.data.products.find((product) => product.status === "active")?.id || "";
    if (hydrateCatalog) syncProductRowFromCatalog(row);
  } else {
    const customUnitCost = previousMode === "catalog" ? Number(row.dataset.customUnitCost || 0) : readMoneyField(costInput);
    row.dataset.unitCost = String(customUnitCost);
    if (costInput) setMoneyField(costInput, customUnitCost);
  }
}

function addOrderItemRow() {
  const form = document.querySelector(".order-editor-form");
  const list = form?.querySelector(".product-items-list");
  if (!list) return;
  const index = list.querySelectorAll(".product-item-row").length;
  list.insertAdjacentHTML("beforeend", productItemEditorRow(defaultOrderItem(), index));
  syncProductModeRow(list.lastElementChild, list.lastElementChild.querySelector('[data-field="product_mode"]')?.value);
  bindOrderFormEnhancements(list.lastElementChild);
  refreshOrderPricing(form);
  refreshIcons();
}

function removeOrderItemRow(button) {
  const form = button.closest(".order-editor-form");
  const rows = form?.querySelectorAll(".product-item-row") || [];
  if (rows.length <= 1) {
    toast("Deal cần ít nhất một sản phẩm");
    return;
  }
  const row = button.closest(".product-item-row");
  const storedImage = parseItemImage(row?.dataset.image);
  if (storedImage) {
    form._removedImages = form._removedImages || [];
    form._removedImages.push(storedImage);
  }
  if (row?._pendingPreviewUrl) URL.revokeObjectURL(row._pendingPreviewUrl);
  row?.remove();
  [...form.querySelectorAll(".product-item-row")].forEach((row, index) => {
    const title = row.querySelector(".editor-item-header strong");
    if (title) title.textContent = `Sản phẩm ${index + 1}`;
  });
  refreshOrderPricing(form);
}

function addSourceLineRow() {
  const form = document.querySelector(".order-editor-form");
  const list = form?.querySelector(".source-lines");
  if (!list) return;
  const index = list.querySelectorAll(".source-line-row").length;
  list.insertAdjacentHTML("beforeend", sourceLineEditorRow({}, index));
  window.TrinketMoney.bindMoneyInputs(list.lastElementChild);
  refreshOrderPricing(form);
  refreshIcons();
}

function removeSourceLineRow(button) {
  const form = button.closest(".order-editor-form");
  const rows = form?.querySelectorAll(".source-line-row") || [];
  if (rows.length <= 1) {
    rows[0]?.querySelectorAll("input").forEach((input) => {
      if (input.matches("[data-money-input]")) setMoneyField(input, 0);
      else input.value = input.type === "number" ? "0" : "";
    });
  } else {
    button.closest(".source-line-row")?.remove();
  }
  refreshOrderPricing(form);
}

function cleanupOrderImagePreviews(form) {
  if (!form) return;
  form.querySelectorAll(".product-item-row").forEach((row) => {
    if (row._pendingPreviewUrl) URL.revokeObjectURL(row._pendingPreviewUrl);
    row._pendingPreviewUrl = "";
  });
}

function cleanupCatalogProductImagePreview(form) {
  if (!form) return;
  if (form._pendingPreviewUrl) URL.revokeObjectURL(form._pendingPreviewUrl);
  form._pendingPreviewUrl = "";
}

function renderOrderImagePreview(row, { url = "", name = "", size = 0, status = "" } = {}) {
  const editor = row?.querySelector("[data-image-editor]");
  const preview = editor?.querySelector("[data-action='open-product-image']");
  const statusNode = editor?.querySelector("[data-image-status]");
  const chooseLabel = editor?.querySelector("[data-action='choose-order-image'] span, [data-action='choose-catalog-product-image'] span");
  const removeButton = editor?.querySelector("[data-action='remove-order-image'], [data-action='remove-catalog-product-image']");
  if (!editor || !preview) return;
  if (url) {
    preview.innerHTML = "";
    const image = document.createElement("img");
    image.src = url;
    image.alt = name || "Ảnh sản phẩm";
    preview.appendChild(image);
    preview.dataset.imageUrl = url;
    preview.dataset.imageName = name || "Ảnh sản phẩm";
    preview.disabled = false;
    editor.classList.add("has-image");
    if (chooseLabel) chooseLabel.textContent = "Thay ảnh";
    if (removeButton) removeButton.hidden = false;
    if (statusNode) statusNode.textContent = status || `${name || "Ảnh sản phẩm"}${size ? ` · ${imageSizeLabel(size)}` : ""}`;
  } else {
    preview.innerHTML = '<span data-image-placeholder><i data-lucide="image-plus"></i><small>Chưa có ảnh</small></span>';
    delete preview.dataset.imageUrl;
    delete preview.dataset.imageName;
    preview.disabled = true;
    editor.classList.remove("has-image");
    if (chooseLabel) chooseLabel.textContent = "Tải ảnh lên";
    if (removeButton) removeButton.hidden = true;
    if (statusNode) statusNode.textContent = status || "JPG, PNG hoặc WEBP · tối đa 5 MB";
  }
  refreshIcons();
}

async function hydrateProductImages(root = document) {
  const images = [...root.querySelectorAll("img[data-storage-image]")];
  await Promise.all(images.map(async (image) => {
    if (image.dataset.loading === "true" || image.dataset.loaded === "true") return;
    image.dataset.loading = "true";
    try {
      const url = await window.TrinketFirebase.productImageUrl(image.dataset.storageImage);
      if (!image.isConnected || !url) return;
      image.src = url;
      image.dataset.loaded = "true";
      image.hidden = false;
      const preview = image.closest("[data-action='open-product-image']");
      if (preview) {
        preview.dataset.imageUrl = url;
        preview.dataset.imageName = image.alt || "Ảnh sản phẩm";
        preview.disabled = false;
      }
      image.parentElement?.querySelector("[data-image-placeholder]")?.remove();
    } catch (error) {
      if (!image.isConnected) return;
      const placeholder = image.parentElement?.querySelector("[data-image-placeholder]");
      if (placeholder) placeholder.textContent = "Không tải được ảnh";
    } finally {
      delete image.dataset.loading;
    }
  }));
}

function collectOrderQuote(form) {
  return {
    version: 2,
    adjustment: readMoneyField(form.elements.price_adjustment),
    shipping_fee: readMoneyField(form.elements.shipping_fee),
    shipping_payer: form.elements.shipping_payer?.value === "shop" ? "shop" : "customer",
    tax_rate: Math.min(100, Math.max(0, Number(form.elements.tax_rate?.value || 0))),
    tax_inclusion: form.elements.tax_inclusion?.value === "inclusive" ? "inclusive" : "exclusive",
    tax_base: form.elements.tax_base?.value === "products_shipping" ? "products_shipping" : "products",
  };
}

function enhanceMobileOrderSections(form) {
  if (!form || form.dataset.mobileSectionsReady === "true") return;
  form.dataset.mobileSectionsReady = "true";
  const sections = [...form.querySelectorAll(":scope > .editor-section")];
  if (!sections.length) return;
  const shortLabels = ["Khách", "Trạng thái", "Sản phẩm", "Báo giá", "Nguồn hàng", "Nội bộ", "Cọc"];
  const navigation = document.createElement("nav");
  navigation.className = "mobile-section-nav";
  navigation.setAttribute("aria-label", "Đi nhanh đến phần trong deal");

  sections.forEach((section, index) => {
    const number = String(index + 1).padStart(2, "0");
    const header = section.querySelector(":scope > .editor-section-header");
    const title = section.querySelector(":scope > .editor-section-header .section-title span:last-child")?.textContent?.trim() || `Phần ${number}`;
    section.id ||= `${form.id}-section-${number}`;
    section.dataset.mobileSection = number;

    if (header) {
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "mobile-section-toggle";
      toggle.setAttribute("aria-controls", section.id);
      toggle.setAttribute("aria-label", `Thu gọn hoặc mở ${title}`);
      toggle.innerHTML = '<i data-lucide="chevron-down"></i>';
      header.append(toggle);
      toggle.addEventListener("click", () => {
        const collapsed = section.classList.toggle("is-mobile-collapsed");
        toggle.setAttribute("aria-expanded", String(!collapsed));
      });
    }

    if (window.matchMedia("(max-width: 767px)").matches && index > 0) {
      section.classList.add("is-mobile-collapsed");
      header?.querySelector(".mobile-section-toggle")?.setAttribute("aria-expanded", "false");
    } else {
      header?.querySelector(".mobile-section-toggle")?.setAttribute("aria-expanded", "true");
    }

    const jump = document.createElement("button");
    jump.type = "button";
    jump.className = "mobile-section-jump";
    jump.innerHTML = `<strong>${number}</strong><span>${esc(shortLabels[index] || title)}</span>`;
    jump.addEventListener("click", () => {
      section.classList.remove("is-mobile-collapsed");
      header?.querySelector(".mobile-section-toggle")?.setAttribute("aria-expanded", "true");
      section.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    navigation.append(jump);
  });

  form.prepend(navigation);
}

function bindOrderFormEnhancements(form) {
  if (!form) return;
  window.TrinketMoney.bindMoneyInputs(form);
  hydrateProductImages(form);
  enhanceMobileOrderSections(form);
  refreshIcons();
}

function validateOrderImageFile(file) {
  if (!file) throw new Error("Chưa chọn ảnh");
  if (!ORDER_IMAGE_TYPES.has(file.type)) throw new Error("Ảnh phải là JPG, JPEG, PNG hoặc WEBP");
  if (file.size > MAX_ORDER_IMAGE_SIZE) throw new Error("Ảnh vượt quá dung lượng tối đa 5 MB");
  if (file.size <= 0) throw new Error("File ảnh không hợp lệ");
}

function selectOrderItemImage(input) {
  const row = input.closest(".product-item-row");
  const file = input.files?.[0];
  validateOrderImageFile(file);
  if (row._pendingPreviewUrl) URL.revokeObjectURL(row._pendingPreviewUrl);
  row._pendingImageFile = file;
  row._pendingPreviewUrl = URL.createObjectURL(file);
  row.dataset.imageRemoved = "false";
  renderOrderImagePreview(row, {
    url: row._pendingPreviewUrl,
    name: file.name,
    size: file.size,
    status: `${file.name} · ${imageSizeLabel(file.size)} · sẵn sàng tải lên`,
  });
}

function removeOrderItemImage(row) {
  const storedImage = parseItemImage(row?.dataset.image);
  if (row?._pendingPreviewUrl) URL.revokeObjectURL(row._pendingPreviewUrl);
  row._pendingPreviewUrl = "";
  row._pendingImageFile = null;
  const fileInput = row?.querySelector('[data-field="product_image_file"]');
  if (fileInput) fileInput.value = "";
  row.dataset.imageRemoved = storedImage ? "true" : "false";
  renderOrderImagePreview(row, { status: storedImage ? "Ảnh sẽ được xóa sau khi lưu deal" : "JPG, PNG hoặc WEBP · tối đa 5 MB" });
}

function selectCatalogProductImage(input) {
  const form = input.closest("#productForm");
  const file = input.files?.[0];
  validateOrderImageFile(file);
  if (form._pendingPreviewUrl) URL.revokeObjectURL(form._pendingPreviewUrl);
  form._pendingImageFile = file;
  form._pendingPreviewUrl = URL.createObjectURL(file);
  form.dataset.imageRemoved = "false";
  renderOrderImagePreview(form, {
    url: form._pendingPreviewUrl,
    name: file.name,
    size: file.size,
    status: `${file.name} · ${imageSizeLabel(file.size)} · sẵn sàng tải lên`,
  });
}

function removeCatalogProductImage(form) {
  const storedImage = parseItemImage(form?.dataset.image);
  cleanupCatalogProductImagePreview(form);
  form._pendingImageFile = null;
  const fileInput = form?.querySelector('[data-field="catalog_product_image_file"]');
  if (fileInput) fileInput.value = "";
  form.dataset.imageRemoved = storedImage ? "true" : "false";
  renderOrderImagePreview(form, { status: storedImage ? "Ảnh sẽ được xóa sau khi lưu sản phẩm" : "JPG, PNG hoặc WEBP · tối đa 5 MB" });
}

function setOrderUploadState(form, uploading) {
  form.dataset.uploading = uploading ? "true" : "false";
  form.querySelectorAll("button, input, select, textarea").forEach((control) => {
    if (uploading) {
      control.dataset.uploadWasDisabled = control.disabled ? "true" : "false";
      control.disabled = true;
    } else if (Object.prototype.hasOwnProperty.call(control.dataset, "uploadWasDisabled")) {
      control.disabled = control.dataset.uploadWasDisabled === "true";
      delete control.dataset.uploadWasDisabled;
    }
  });
  modalHost.querySelectorAll('[data-action="save-order"], [data-action="save-order-edit"]').forEach((button) => {
    button.disabled = uploading;
    button.classList.toggle("is-loading", uploading);
    button.setAttribute("aria-busy", uploading ? "true" : "false");
    const icon = button.querySelector("i");
    if (icon) {
      icon.setAttribute("data-lucide", uploading ? "loader-circle" : "save");
      icon.removeAttribute("data-rendered");
      icon.innerHTML = "";
    }
    const label = button.querySelector("span");
    if (label) label.textContent = uploading ? "Đang lưu..." : "Lưu deal";
  });
  refreshIcons();
}

function setCatalogProductUploadState(form, uploading) {
  form.dataset.uploading = uploading ? "true" : "false";
  form.querySelectorAll("button, input, select, textarea").forEach((control) => {
    if (uploading) {
      control.dataset.uploadWasDisabled = control.disabled ? "true" : "false";
      control.disabled = true;
    } else if (Object.prototype.hasOwnProperty.call(control.dataset, "uploadWasDisabled")) {
      control.disabled = control.dataset.uploadWasDisabled === "true";
      delete control.dataset.uploadWasDisabled;
    }
  });
  const saveButton = modalHost.querySelector('[data-action="save-product"]');
  if (saveButton) {
    saveButton.disabled = uploading;
    const label = saveButton.querySelector("span");
    if (label) label.textContent = uploading ? "Đang tải ảnh..." : "Lưu mẫu";
  }
}

function imageExtension(contentType) {
  if (contentType === "image/png") return "png";
  if (contentType === "image/webp") return "webp";
  return "jpg";
}

async function deleteStoredImages(images, { quiet = false } = {}) {
  const paths = [...new Set((images || []).map((image) => image?.storage_path).filter(Boolean))];
  if (!paths.length) return true;
  const results = await Promise.allSettled(paths.map((path) => window.TrinketFirebase.deleteProductImage(path)));
  const failed = results.filter((result) => result.status === "rejected").length;
  if (failed && !quiet) toast(`Đã lưu deal nhưng chưa dọn được ${failed} ảnh cũ`);
  return failed === 0;
}

async function uploadPendingOrderImages(form) {
  const orderId = String(form.elements.id?.value || "");
  const overrides = new Map();
  const uploaded = [];
  const rows = [...form.querySelectorAll(".product-item-row")].filter((row) => row._pendingImageFile);
  try {
    for (const row of rows) {
      const file = row._pendingImageFile;
      validateOrderImageFile(file);
      const itemId = row.dataset.itemId;
      const filename = `${Date.now()}-${createClientId("img").slice(4)}.${imageExtension(file.type)}`;
      const path = `deal-items/${orderId}/${itemId}/${filename}`;
      const progress = row.querySelector("[data-image-progress]");
      const status = row.querySelector("[data-image-status]");
      if (progress) {
        progress.hidden = false;
        progress.value = 0;
      }
      const metadata = await window.TrinketFirebase.uploadProductImage(file, path, (percent) => {
        if (progress) progress.value = percent;
        if (status) status.textContent = `Đang tải ${file.name}: ${percent}%`;
      });
      const image = { ...metadata, uploaded_at: new Date().toISOString() };
      overrides.set(itemId, image);
      uploaded.push(image);
      if (progress) {
        progress.value = 100;
        progress.hidden = true;
      }
      if (status) status.textContent = `${file.name} · đã tải lên`;
    }
    return { overrides, uploaded };
  } catch (error) {
    await deleteStoredImages(uploaded, { quiet: true });
    throw new Error(`Tải ảnh thất bại: ${error.message || "Không xác định"}`);
  }
}

async function uploadPendingCatalogProductImage(form, productId) {
  const file = form._pendingImageFile;
  if (!file) return null;
  validateOrderImageFile(file);
  const filename = `${Date.now()}-${createClientId("img").slice(4)}.${imageExtension(file.type)}`;
  const path = `product-images/${productId}/${filename}`;
  const progress = form.querySelector("[data-image-progress]");
  const status = form.querySelector("[data-image-status]");
  if (progress) {
    progress.hidden = false;
    progress.value = 0;
  }
  try {
    const metadata = await window.TrinketFirebase.uploadProductImage(file, path, (percent) => {
      if (progress) progress.value = percent;
      if (status) status.textContent = `Đang tải ${file.name}: ${percent}%`;
    });
    if (progress) {
      progress.value = 100;
      progress.hidden = true;
    }
    if (status) status.textContent = `${file.name} · đã tải lên`;
    return { ...metadata, uploaded_at: new Date().toISOString() };
  } catch (error) {
    throw new Error(`Tải ảnh thất bại: ${error.message || "Không xác định"}`);
  }
}

function replacedOrRemovedImages(form, overrides) {
  const images = [...(form._removedImages || [])];
  form.querySelectorAll(".product-item-row").forEach((row) => {
    const storedImage = parseItemImage(row.dataset.image);
    if (!storedImage) return;
    if (row.dataset.imageRemoved === "true" || overrides.has(row.dataset.itemId)) images.push(storedImage);
  });
  return images;
}

function openProductImageLightbox(url, name = "Ảnh sản phẩm") {
  if (!url) return;
  const lightbox = document.createElement("div");
  lightbox.className = "product-image-lightbox";
  lightbox.dataset.action = "close-product-image";
  lightbox.innerHTML = `<div class="product-image-lightbox-content"><img src="${esc(url)}" alt="${esc(name)}"><button class="ghost" type="button" data-action="close-product-image" aria-label="Đóng ảnh"><i data-lucide="x"></i></button></div>`;
  modalHost.appendChild(lightbox);
  refreshIcons();
}

function applySuggestedPrice() {
  const form = document.querySelector(".order-editor-form");
  const output = form?.querySelector('[data-pricing-output="suggested_price"]');
  if (!form || !output) return;
  const itemSubtotal = Number(form.querySelector('[data-pricing-output="item_subtotal"]')?.dataset.value || 0);
  setMoneyField(form.elements.price_adjustment, Number(output.dataset.value || 0) - itemSubtotal);
  refreshOrderPricing(form);
  toast("Đã áp dụng giá đề xuất");
}

function bindAddressPicker(root) {
  if (!root) return;
  const modeToggle = root.querySelector("[data-address-mode-toggle]");
  const searchInput = root.querySelector("[data-address-search]");
  const provinceSelect = root.querySelector("[data-address-province]");
  const districtSelect = root.querySelector("[data-address-district]");
  const wardSelect = root.querySelector("[data-address-ward]");
  const districtField = root.querySelector("[data-address-district-field]");
  const levelGrid = root.querySelector("[data-address-levels]");
  const feedback = root.querySelector("[data-address-feedback]");
  if (!modeToggle || !searchInput || !provinceSelect || !districtSelect || !wardSelect) return;

  const matches = (value, normalizedQuery, rawQuery) => {
    if (!normalizedQuery) return true;
    const useDiacritics = /[^\u0000-\u007f]/.test(rawQuery);
    const normalized = useDiacritics
      ? String(value || "").toLocaleLowerCase("vi").replace(/\s+/g, " ").trim()
      : normalizeAddressTerm(value);
    const query = useDiacritics
      ? String(rawQuery || "").toLocaleLowerCase("vi").replace(/\s+/g, " ").trim()
      : normalizedQuery;
    if (query.includes(" ") && normalized.includes(query)) return true;
    return normalized.split(/[\s/-]+/).some((token) => token.startsWith(query));
  };
  const setOptions = (select, values, preferred) => {
    const selected = addressValue(values, preferred);
    select.innerHTML = addressOptionTags(values, selected);
    select.value = selected;
    select.disabled = !values.length;
    return selected;
  };

  const refresh = () => {
    const mode = modeToggle.checked ? "current" : "legacy";
    const rawQuery = searchInput.value;
    const query = normalizeAddressTerm(rawQuery);
    const allProvinces = ADDRESS_DATA[mode] || [];
    const previousProvince = provinceSelect.value;
    const previousDistrict = districtSelect.value;
    const previousWard = wardSelect.value;
    const provinceDirectMatches = query ? allProvinces.filter((province) => matches(province[0], query, rawQuery)) : [];
    let provinces = allProvinces;

    if (query) {
      provinces = provinceDirectMatches.length
        ? provinceDirectMatches
        : allProvinces.filter((province) => {
          if (mode === "current") return province[1].some((ward) => matches(ward, query, rawQuery));
          return province[1].some(
            (district) => matches(district[0], query, rawQuery)
              || district[1].some((ward) => matches(ward, query, rawQuery)),
          );
        });
    }

    const province = setOptions(provinceSelect, provinces.map((entry) => entry[0]), previousProvince);
    const provinceEntry = allProvinces.find((entry) => entry[0] === province);
    const provinceMatchesQuery = Boolean(query && provinceEntry && matches(provinceEntry[0], query, rawQuery));

    root.dataset.addressMode = mode;
    districtField.hidden = mode === "current";
    levelGrid?.classList.toggle("is-two-level", mode === "current");

    let wards = [];
    if (mode === "legacy") {
      districtSelect.required = true;
      const allDistricts = provinceEntry?.[1] || [];
      const directDistricts = query && !provinceMatchesQuery
        ? allDistricts.filter((district) => matches(district[0], query, rawQuery))
        : [];
      const districts = query && !provinceMatchesQuery
        ? (directDistricts.length
          ? directDistricts
          : allDistricts.filter((district) => district[1].some((ward) => matches(ward, query, rawQuery))))
        : allDistricts;
      const district = setOptions(districtSelect, districts.map((entry) => entry[0]), previousDistrict);
      districtSelect.disabled = !districts.length;
      const districtEntry = allDistricts.find((entry) => entry[0] === district);
      const districtMatchesQuery = Boolean(query && districtEntry && matches(districtEntry[0], query, rawQuery));
      wards = districtEntry?.[1] || [];
      if (query && !provinceMatchesQuery && !districtMatchesQuery) {
        wards = wards.filter((ward) => matches(ward, query, rawQuery));
      }
    } else {
      districtSelect.required = false;
      districtSelect.disabled = true;
      districtSelect.innerHTML = '<option value=""></option>';
      wards = provinceEntry?.[1] || [];
      if (query && !provinceMatchesQuery) wards = wards.filter((ward) => matches(ward, query, rawQuery));
    }

    setOptions(wardSelect, wards, previousWard);
    wardSelect.required = true;

    if (!provinces.length) {
      feedback.textContent = "Không tìm thấy địa chỉ phù hợp. Hãy thử từ khóa khác hoặc xóa ô tìm kiếm.";
      feedback.classList.add("is-empty");
    } else if (query) {
      feedback.textContent = `Tìm thấy ${fmtNumber(provinces.length)} tỉnh/thành phù hợp · có thể nhập có dấu hoặc không dấu.`;
      feedback.classList.remove("is-empty");
    } else {
      feedback.textContent = addressPickerSummary(mode);
      feedback.classList.remove("is-empty");
    }
  };

  searchInput.addEventListener("input", refresh);
  provinceSelect.addEventListener("change", refresh);
  districtSelect.addEventListener("change", refresh);
  modeToggle.addEventListener("change", refresh);
  if (root.dataset.preserveAddress !== "true") refresh();
}

function openOrderForm() {
  if (!canCreateOrders()) {
    toast("Bạn không có quyền tạo deal.");
    return;
  }
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal" role="dialog" aria-modal="true" aria-label="Tạo deal mới">
        <div class="modal-header">
          <div><h2>Tạo deal mới</h2><p class="muted small">Nhập theo trình tự khách hàng → sản phẩm → báo giá → nguồn hàng. Modal chỉ đóng bằng X, Hủy hoặc sau khi lưu thành công.</p></div>
          <button class="ghost" data-action="close-modal" aria-label="Đóng" title="Đóng"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body">${orderFormTemplate()}</div>
        <div class="modal-footer">
          <div class="modal-total"><span>Tổng thanh toán</span><strong data-modal-invoice-total>${fmtMoney(0)}</strong></div>
          <div class="modal-footer-actions"><button class="button" data-action="close-modal">Hủy</button><button class="primary" data-action="save-order"><i data-lucide="save"></i><span>Lưu deal</span></button></div>
        </div>
      </section>
    </div>
  `;
  bindOrderCustomerFields(document.querySelector("#orderForm"));
  document.querySelectorAll("#orderForm .product-item-row").forEach((row) => syncProductModeRow(row, row.querySelector('[data-field="product_mode"]')?.value, { hydrateCatalog: false }));
  bindOrderFormEnhancements(document.querySelector("#orderForm"));
  refreshOrderPricing(document.querySelector("#orderForm"));
  refreshIcons();
}

function openCustomerDetail(customerId) {
  const customer = state.data.customers.find((item) => item.id === customerId);
  if (!customer) return;
  const orders = state.data.orders
    .filter((order) => order.customer_id === customerId)
    .sort((a, b) => String(b.date_order).localeCompare(String(a.date_order)));
  const receivable = sum(orders, (order) => order.balance_due);
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal" role="dialog" aria-modal="true" aria-label="Hồ sơ khách hàng">
        <div class="modal-header">
          <div>
            <h2>${esc(customer.full_name)}</h2>
            <p class="muted small">${esc(customer.phone)} · ${esc(customer.channel)} · ${esc(customer.account || "-")}</p>
          </div>
          <div class="row-actions always-visible">
            ${canEditEntity("customers") ? `<button class="ghost" data-action="edit-customers" data-id="${esc(customer.id)}" title="Sửa khách"><i data-lucide="pen-line"></i></button>` : ""}
            ${canDeleteEntity("customers") ? `<button class="ghost danger-link" data-action="delete-customers" data-id="${esc(customer.id)}" title="Xóa khách"><i data-lucide="trash-2"></i></button>` : ""}
            <button class="ghost" data-action="close-modal" aria-label="Đóng" title="Đóng"><i data-lucide="x"></i></button>
          </div>
        </div>
        <div class="modal-body">
          <div class="detail-layout">
            <div class="stack">
              <section class="kpi-grid">
                ${kpiCard("Tổng chi tiêu", fmtMoney(customer.total_spend), `${fmtNumber(customer.order_count)} đơn`)}
                ${kpiCard("Công nợ", fmtMoney(receivable), "Còn phải thu")}
                ${kpiCard("Phân khúc", customer.segment, "Theo chi tiêu & số đơn")}
                ${kpiCard("Lần mua gần nhất", fmtDate(customer.last_order_at), customer.channel)}
              </section>
              <section class="panel">
                <div class="panel-header"><h3>Lịch sử đơn</h3><span class="tag">${orders.length} đơn</span></div>
                <div class="table-wrap">
                  <table>
                    <thead><tr><th>Mã đơn</th><th>Sản phẩm</th><th>Trạng thái</th><th class="money">Giá trị</th><th class="money">Còn thu</th></tr></thead>
                    <tbody>
                      ${orders
                        .map(
                          (order) => `
                        <tr data-action="open-order" data-order-id="${esc(order.id)}">
                          <td>${esc(order.order_code)}<br><span class="small muted">${fmtDate(order.date_order)}</span></td>
                          <td>${esc(order.product_name)}<br><span class="small muted">${esc(order.product_type)} ${esc(order.size || "")}</span></td>
                          <td>${statusPill(order.status)}</td>
                          <td class="money">${fmtMoney(orderInvoiceTotal(order))}</td>
                          <td class="money">${fmtMoney(order.balance_due)}</td>
                        </tr>
                      `,
                        )
                        .join("")}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
            <aside class="stack">
              <section class="panel">
                <div class="panel-header"><h3>Hồ sơ CRM</h3></div>
                <div class="panel-body">
                  <div class="metric-row"><span>Địa chỉ</span><strong>${esc(customer.address || "-")}</strong></div>
                  <div class="metric-row"><span>Khu vực</span><strong>${esc([customer.ward, customer.district, customer.province].filter(Boolean).join(", ") || "-")}</strong></div>
                  <div class="metric-row"><span>Ghi chú / size</span><strong>${esc(customer.note || "Chưa có")}</strong></div>
                </div>
              </section>
              <section class="panel">
                <div class="panel-header"><h3>Gợi ý chăm sóc</h3></div>
                <div class="panel-body">
                  <div class="metric-row"><span>Khách lâu chưa mua</span><strong>${customer.last_order_at && Date.now() - businessDayTimestamp(customer.last_order_at) > 45 * 86400000 ? "Có" : "Không"}</strong></div>
                  <div class="metric-row"><span>Ưu tiên upsell</span><strong>${customer.segment === "VIP" || customer.segment === "Quay lại" ? "Cao" : "Theo dõi"}</strong></div>
                </div>
              </section>
            </aside>
          </div>
        </div>
      </section>
    </div>
  `;
  refreshIcons();
}

function customerAddressFields(customer) {
  return addressPickerTemplate({
    prefix: "",
    idPrefix: "customer",
    value: customer,
    preserveValue: true,
  });
}

function openCustomerEditor(customerId) {
  if (!canEditEntity("customers")) return toast("Bạn không có quyền sửa khách hàng.");
  const customer = state.data.customers.find((item) => item.id === customerId);
  if (!customer) return;
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal" role="dialog" aria-modal="true" aria-label="Sửa khách hàng">
        <div class="modal-header">
          <div><h2>Sửa khách hàng</h2><p class="muted small">${esc(customer.full_name)} · ${esc(customer.phone)}</p></div>
          <button class="ghost" data-action="close-modal" aria-label="Đóng" title="Đóng"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body">
          <form id="customerEditForm" class="form-grid">
            <input type="hidden" name="id" value="${esc(customer.id)}">
            <div class="field"><label>Tên khách</label><input name="full_name" value="${esc(customer.full_name)}" required></div>
            <div class="field"><label>Số điện thoại</label><input name="phone" value="${esc(customer.phone)}" required></div>
            <div class="field"><label>Kênh</label><select name="channel">${optionTags(state.data.meta.channels, customer.channel)}</select></div>
            <div class="field"><label>Account</label><input name="account" value="${esc(customer.account || "")}"></div>
            <div class="field full"><label>Địa chỉ</label><input name="address" value="${esc(customer.address || "")}"></div>
            ${customerAddressFields(customer)}
            <div class="field full"><label>Ghi chú</label><textarea name="note">${esc(customer.note || "")}</textarea></div>
          </form>
        </div>
        <div class="modal-footer">
          <button class="button" data-action="close-modal">Hủy</button>
          <button class="primary" data-action="save-customer-edit"><i data-lucide="save"></i><span>Lưu khách</span></button>
        </div>
      </section>
    </div>
  `;
  bindAddressPicker(document.querySelector("#customerEditForm [data-address-picker]"));
  refreshIcons();
}

async function saveCustomerEditFromForm() {
  if (!canEditEntity("customers")) return toast("Bạn không có quyền sửa khách hàng.");
  const form = document.querySelector("#customerEditForm");
  if (!form || !formIsValid(form)) return;
  const data = new FormData(form);
  const customerId = data.get("id");
  const addressMode = form.querySelector("[data-address-picker]").dataset.addressMode;
  data.set("address_mode", addressMode);
  if (addressMode === "current") data.set("district", "");
  await api(`/api/customers/${customerId}`, {
    method: "PATCH",
    body: Object.fromEntries(data.entries()),
  });
  closeModal();
  await loadData();
  toast("Đã cập nhật khách hàng");
  render();
}

async function deleteCustomer(customerId) {
  if (!canDeleteEntity("customers")) return toast("Chỉ Admin được xóa khách hàng.");
  const customer = state.data.customers.find((item) => item.id === customerId);
  if (!customer) return;
  const orderCount = state.data.orders.filter((order) => order.customer_id === customerId).length;
  const suffix = orderCount ? ` Khách này có ${orderCount} deal; các deal/payment/vận đơn liên quan cũng sẽ bị xóa.` : "";
  if (!window.confirm(`Xóa khách ${customer.full_name}?${suffix}`)) return;
  await api(`/api/customers/${customerId}`, { method: "DELETE" });
  clearSelection("customers");
  closeModal();
  await loadData();
  toast("Đã xóa khách hàng");
  render();
}

async function saveOrderFromForm() {
  const form = document.querySelector("#orderForm");
  if (!formIsValid(form)) return;
  if (form.dataset.uploading === "true") return;
  if (!validateOrderCustomerSelection(form)) return;
  if (!window.confirm("Tạo deal mới với thông tin hiện tại?")) return;
  const data = new FormData(form);
  const delivery = collectOrderDelivery(form);
  let uploadResult = { overrides: new Map(), uploaded: [] };
  let orderPersisted = false;
  setOrderUploadState(form, true);
  try {
    uploadResult = await uploadPendingOrderImages(form);
    const items = collectOrderItems(form, uploadResult.overrides);
    const createdOrder = await api("/api/orders", {
      method: "POST",
      body: {
        id: data.get("id"),
        customer_id: data.get("customer_id") || undefined,
        delivery,
        update_customer_address: data.get("update_customer_address") === "on",
        expected_customer_address: form._customerBaseline,
        customer: {
          full_name: data.get("customer_full_name"),
          phone: data.get("customer_phone"),
          channel: data.get("customer_channel"),
          account: data.get("customer_account"),
          address: data.get("customer_address"),
          province: data.get("customer_province"),
          district: data.get("customer_district"),
          ward: data.get("customer_ward"),
          address_mode: delivery.address_mode,
        },
        status: data.get("status"),
        items,
        quote: collectOrderQuote(form),
        date_order: parseViDate(data.get("date_order")),
        due_date: parseViDate(data.get("due_date")),
        assignee: data.get("assignee"),
        request: data.get("request"),
        note: data.get("note"),
        ...(canSeeCosts() ? {
          shipping_cost: readMoneyField(form.elements.shipping_cost),
          pricing: {
            profit_rate: Number(data.get("profit_rate") || 0),
            tax_rate: Number(data.get("pricing_tax_rate") || 0),
          },
          sourcing_lines: collectSourceLines(form),
        } : {}),
      },
    });
    orderPersisted = true;
    const depositAmount = readMoneyField(form.elements.deposit_amount);
    if (depositAmount !== 0) {
      try {
        await api("/api/payments", {
          method: "POST",
          body: {
            order_id: createdOrder.id,
            amount: depositAmount,
            type: depositAmount >= orderInvoiceTotal(createdOrder) ? "thanh_toan_du" : "coc",
            method: data.get("deposit_method"),
          },
        });
      } catch (error) {
        toast(`Deal đã tạo nhưng chưa ghi nhận được tiền cọc: ${error.message}`);
      }
    }
    setOrderUploadState(form, false);
    closeModal();
    await loadData();
    toast("Đã tạo deal mới");
    state.view = "orders";
    persistUiState();
    render();
  } catch (error) {
    if (!orderPersisted) await deleteStoredImages(uploadResult.uploaded, { quiet: true });
    await refreshCustomersAfterConflict(form, error);
    throw error;
  } finally {
    if (form.isConnected) setOrderUploadState(form, false);
  }
}

function openOrderEditor(orderId) {
  if (!canEditOrders()) {
    toast("Bạn không có quyền sửa deal.");
    return;
  }
  const order = state.data.orders.find((item) => item.id === orderId);
  if (!order) return;
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal" role="dialog" aria-modal="true" aria-label="Sửa deal">
        <div class="modal-header">
          <div><h2>Sửa deal</h2><p class="muted small">${esc(order.order_code)} · ${esc(order.product_name)} · chỉ đóng bằng X, Hủy hoặc sau khi lưu thành công.</p></div>
          <button class="ghost" data-action="close-modal" aria-label="Đóng" title="Đóng"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body">${orderFormTemplate(order)}</div>
        <div class="modal-footer">
          <div class="modal-total"><span>Tổng thanh toán</span><strong data-modal-invoice-total>${fmtMoney(orderInvoiceTotal(order))}</strong></div>
          <div class="modal-footer-actions"><button class="button" data-action="close-modal">Hủy</button><button class="primary" data-action="save-order-edit"><i data-lucide="save"></i><span>Lưu deal</span></button></div>
        </div>
      </section>
    </div>
  `;
  bindOrderCustomerFields(document.querySelector("#orderEditForm"), order);
  document.querySelectorAll("#orderEditForm .product-item-row").forEach((row) => syncProductModeRow(row, row.querySelector('[data-field="product_mode"]')?.value, { hydrateCatalog: false }));
  bindOrderFormEnhancements(document.querySelector("#orderEditForm"));
  refreshOrderPricing(document.querySelector("#orderEditForm"));
  refreshIcons();
}

async function saveOrderEditFromForm() {
  const form = document.querySelector("#orderEditForm");
  if (!form || !formIsValid(form)) return;
  if (form.dataset.uploading === "true") return;
  if (!validateOrderCustomerSelection(form, { editing: true })) return;
  const data = new FormData(form);
  const orderId = data.get("id");
  const customerId = String(data.get("customer_id") || "");
  const delivery = collectOrderDelivery(form);
  let uploadResult = { overrides: new Map(), uploaded: [] };
  let orderPersisted = false;
  setOrderUploadState(form, true);
  try {
    uploadResult = await uploadPendingOrderImages(form);
    await api(`/api/orders/${orderId}`, {
      method: "PATCH",
      body: {
        customer_id: customerId,
        delivery,
        update_customer_address: data.get("update_customer_address") === "on",
        expected_customer_address: form._customerBaseline,
        status: data.get("status"),
        items: collectOrderItems(form, uploadResult.overrides),
        quote: collectOrderQuote(form),
        date_order: parseViDate(data.get("date_order")),
        due_date: parseViDate(data.get("due_date")),
        assignee: data.get("assignee"),
        request: data.get("request"),
        note: data.get("note"),
        ...(canSeeCosts() ? {
          shipping_cost: readMoneyField(form.elements.shipping_cost),
          pricing: {
            profit_rate: Number(data.get("profit_rate") || 0),
            tax_rate: Number(data.get("pricing_tax_rate") || 0),
          },
          sourcing_lines: collectSourceLines(form),
        } : {}),
      },
    });
    orderPersisted = true;
    await deleteStoredImages(replacedOrRemovedImages(form, uploadResult.overrides));
    setOrderUploadState(form, false);
    closeModal();
    await loadData();
    toast("Đã cập nhật deal");
    render();
  } catch (error) {
    if (!orderPersisted) await deleteStoredImages(uploadResult.uploaded, { quiet: true });
    await refreshCustomersAfterConflict(form, error);
    throw error;
  } finally {
    if (form.isConnected) setOrderUploadState(form, false);
  }
}

async function deleteOrder(orderId) {
  if (state.role !== "admin") {
    toast("Chỉ Admin được xóa deal.");
    return;
  }
  const order = state.data.orders.find((item) => item.id === orderId);
  if (!order) return;
  if (!window.confirm(`Xóa deal ${order.order_code}? Payment, nguồn hàng và vận đơn của deal này cũng sẽ bị xóa.`)) return;
  const storedImages = (order.items || []).map((item) => parseItemImage(item.image)).filter(Boolean);
  await api(`/api/orders/${orderId}`, { method: "DELETE" });
  await deleteStoredImages(storedImages);
  clearSelection("orders");
  closeModal();
  await loadData();
  toast("Đã xóa deal");
  render();
}

function openOrderDetail(orderId) {
  const order = state.data.orders.find((item) => item.id === orderId);
  if (!order) return;
  const sourceRows = order.sourcing_lines
    .map(
      (line) => `
    <tr>
      <td>${esc(line.vendor?.name || "-")}${line.vendor && canSeeCosts() && vendorLedger(line.vendor.id).balance > 0 ? `<br><button class="link-button small" data-action="open-vendor-ledger" data-vendor-id="${esc(line.vendor.id)}" title="Xem sổ công nợ NCC">Còn nợ NCC ${fmtMoney(vendorLedger(line.vendor.id).balance)}</button>` : ""}</td>
      <td>${esc(line.material)}</td>
      <td>${esc(line.status)}</td>
      <td class="money">${canSeeCosts() ? fmtMoney(line.cost) : "Ẩn"}</td>
    </tr>
  `,
    )
    .join("");
  const paymentRows = order.payments
    .map((payment) => `<tr><td>${fmtDateTime(payment.paid_at)}</td><td>${esc(payment.method)}</td><td>${esc(payment.type)}</td><td class="money">${fmtMoney(payment.amount)}</td><td>${canManagePayments() ? `<div class="row-actions always-visible"><button class="ghost" data-action="edit-payment" data-payment-id="${esc(payment.id)}" title="Sửa thanh toán"><i data-lucide="pen-line"></i></button><button class="ghost danger-link" data-action="delete-payment" data-payment-id="${esc(payment.id)}" title="Xóa thanh toán"><i data-lucide="trash-2"></i></button></div>` : ""}</td></tr>`)
    .join("");
  const productRows = (order.items || []).map((item) => {
    const catalog = state.data.products.find((product) => product.id === item.product_id);
    const specs = [item.specs?.material, item.size ? `Size ${item.size}` : "", item.specs?.stone, item.specs?.weight].filter(Boolean).join(" · ");
    const image = parseItemImage(item.image);
    const imageCell = image
      ? `<button class="detail-product-thumbnail" type="button" data-action="open-product-image" disabled aria-label="Xem ${esc(image.original_name || item.product_name)}"><img data-storage-image="${esc(image.storage_path)}" alt="${esc(image.original_name || item.product_name)}" hidden><span data-image-placeholder><i data-lucide="image"></i></span></button>`
      : '<span class="muted">—</span>';
    const itemCost = Number(item.unit_cost || 0) * Number(item.quantity || 1);
    return `<tr><td>${imageCell}</td><td><strong>${esc(catalog?.sku || "Tùy chỉnh")}</strong><br><span class="small muted">${item.product_mode === "custom" ? "Mẫu tùy chỉnh" : "Mẫu có sẵn"}</span></td><td>${esc(item.product_name)}${item.note ? `<br><span class="small muted">${esc(item.note)}</span>` : ""}</td><td>${esc(specs || "-")}</td><td>${fmtNumber(item.quantity)}</td>${canSeeCosts() ? `<td class="money">${fmtMoney(itemCost)}</td>` : ""}<td class="money">${fmtMoney(item.unit_price * item.quantity)}</td></tr>`;
  }).join("");
  const shipmentHistory = order.shipment?.status_history
    ?.map(
      (item, index, history) => `
    <div class="timeline-item ${index === history.length - 1 ? "is-latest" : ""}">
      <span class="timeline-dot"></span>
      <span><strong>${esc(item.label)}</strong><br><span class="small muted">${fmtDateTime(item.at)}</span></span>
    </div>
  `,
    )
    .join("");

  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal" role="dialog" aria-modal="true" aria-label="Chi tiết đơn">
        <div class="modal-header">
          <div class="detail-modal-heading">
            <div class="detail-title-row"><h2>${esc(order.order_code)} · ${esc(order.product_summary || order.product_name)}</h2>${statusPill(order.status)}</div>
            <p class="muted small">${esc(order.customer?.full_name || "")} · ${esc(order.customer?.phone || "")}</p>
          </div>
          <button class="ghost" data-action="close-modal" aria-label="Đóng" title="Đóng"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body">
          <div class="detail-layout">
            <div class="stack">
              <section class="panel">
                <div class="panel-header"><h3>Thông tin deal</h3>${statusPill(order.status)}</div>
                <div class="panel-body">
                  <div class="grid-2">
                    <div class="metric-row"><span>Tổng thanh toán</span><strong>${fmtMoney(orderInvoiceTotal(order))}</strong></div>
                    <div class="metric-row"><span>Đã thu</span><strong>${fmtMoney(order.paid_amount)}</strong></div>
                    <div class="metric-row"><span>Giá vốn</span><strong>${canSeeCosts() ? fmtMoney(order.total_cost) : "Ẩn"}</strong></div>
                    <div class="metric-row"><span>Lợi nhuận</span><strong class="${moneyTone(order.profit)}">${canSeeFinancials() ? fmtMoney(order.profit) : "Ẩn"}</strong></div>
                    <div class="metric-row"><span>Ngày đặt</span><strong>${fmtDate(order.date_order)}</strong></div>
                    <div class="metric-row"><span>Due date</span><strong class="${order.overdue ? "overdue" : ""}">${fmtDate(order.due_date)}</strong></div>
                  </div>
                  <p class="muted">${esc(order.request || order.note || "")}</p>
                </div>
              </section>
              <section class="panel">
                <div class="panel-header">
                  <h3>Sản phẩm trong deal</h3>
                  ${canEditOrders() ? `<button class="ghost" data-action="edit-orders" data-id="${esc(order.id)}"><i data-lucide="pen-line"></i><span>Sửa sản phẩm</span></button>` : ""}
                </div>
                <div class="table-wrap"><table><thead><tr><th>Ảnh</th><th>Mã mẫu</th><th>Sản phẩm / ghi chú</th><th>Thông số</th><th>SL</th>${canSeeCosts() ? '<th class="money">Giá vốn</th>' : ""}<th class="money">Thành tiền</th></tr></thead><tbody>${productRows}</tbody></table></div>
              </section>
              <section class="panel order-delivery-detail">
                <div class="panel-header"><h3>Giao hàng cho deal này</h3></div>
                <div class="panel-body"><strong>${esc(order.delivery?.full_name || order.customer?.full_name || "")}</strong><p>${esc(order.delivery?.phone || order.customer?.phone || "")}</p><p>${esc([order.delivery?.address, order.delivery?.ward, order.delivery?.district, order.delivery?.province].filter(Boolean).join(", ") || "Chưa có địa chỉ")}</p><span class="small muted">Địa chỉ lưu riêng cho deal, có thể khác địa chỉ mặc định trong hồ sơ khách.</span></div>
              </section>
              <section class="panel customer-quote-detail">
                <div class="panel-header"><h3>Báo giá khách</h3>${canEditOrders() ? `<button class="ghost" data-action="edit-orders" data-id="${esc(order.id)}"><i data-lucide="pen-line"></i><span>Sửa báo giá</span></button>` : ""}</div>
                <div class="panel-body grid-2">
                  <div class="metric-row"><span>Tổng đơn giá sản phẩm</span><strong>${fmtMoney(order.item_subtotal)}</strong></div>
                  <div class="metric-row"><span>Điều chỉnh / chiết khấu</span><strong class="${moneyTone(order.price_adjustment)}">${fmtMoney(order.price_adjustment)}</strong></div>
                  <div class="metric-row"><span>Giá báo khách</span><strong>${fmtMoney(order.price)}</strong></div>
                  <div class="metric-row"><span>Phí ship thu khách</span><strong>${order.quote?.shipping_payer === "shop" ? "Shop hỗ trợ" : fmtMoney(order.shipping_fee)}</strong></div>
                  <div class="metric-row"><span>${order.quote?.tax_inclusion === "inclusive" ? "Thuế đã gồm trong giá" : "Thuế cộng thêm"} (${fmtPercent(order.quote?.tax_rate)})</span><strong>${fmtMoney(order.tax_amount)}</strong></div>
                  <div class="metric-row"><span>Tổng thanh toán</span><strong class="quote-detail-total">${fmtMoney(orderInvoiceTotal(order))}</strong></div>
                </div>
              </section>
              ${canSeeCosts() ? `<section class="panel">
                <div class="panel-header"><h3>Nguồn hàng</h3><div class="toolbar-right"><span class="tag">${order.sourcing_lines.length} dòng</span>${canEditOrders() ? `<button class="ghost" data-action="edit-orders" data-id="${esc(order.id)}"><i data-lucide="pen-line"></i><span>Sửa chi phí</span></button>` : ""}</div></div>
                <div class="table-wrap"><table><thead><tr><th>Vendor</th><th>Vật liệu</th><th>Trạng thái</th><th class="money">Chi phí</th></tr></thead><tbody>${sourceRows}</tbody></table></div>
              </section>` : ""}
              ${canSeeCosts() ? `
              <section class="panel internal-pricing-detail">
                <div class="panel-header"><h3>Engine báo giá</h3>${canEditOrders() ? `<button class="ghost" data-action="edit-orders" data-id="${esc(order.id)}"><i data-lucide="pen-line"></i><span>Sửa công thức</span></button>` : ""}</div>
                <div class="panel-body grid-2">
                  <div class="metric-row"><span>Tổng giá vốn sản phẩm</span><strong>${fmtMoney(order.item_cost)}</strong></div>
                  <div class="metric-row"><span>Nguồn hàng / gia công</span><strong>${fmtMoney(order.source_cost)}</strong></div>
                  ${order.material_cost > 0 ? `<div class="metric-row"><span>Chi phí lịch sử Deal cũ</span><strong>${fmtMoney(order.material_cost)}</strong></div>` : ""}
                  <div class="metric-row"><span>Phí giao</span><strong>${fmtMoney(order.shipping_cost)}</strong></div>
                  <div class="metric-row"><span>Tổng giá vốn</span><strong>${fmtMoney(order.total_cost)}</strong></div>
                  <div class="metric-row"><span>Lãi trên giá vốn</span><strong>${fmtPercent(order.pricing?.profit_rate)}</strong></div>
                  <div class="metric-row"><span>Thuế</span><strong>${fmtPercent(order.pricing?.tax_rate)}</strong></div>
                  ${canSeeFinancials() ? `<div class="metric-row"><span>Giá đề xuất</span><strong>${fmtMoney(order.pricing?.suggested_price)}</strong></div>` : ""}
                  <div class="metric-row"><span>Giá đã báo</span><strong>${fmtMoney(order.price)}</strong></div>
                  ${canSeeFinancials() ? `<div class="metric-row"><span>Lãi thực tế</span><strong class="${moneyTone(order.profit)}">${fmtMoney(order.profit)}</strong></div>` : ""}
                </div>
              </section>` : ""}
              <section class="panel">
                <div class="panel-header"><h3>Thanh toán</h3><span class="tag">Còn thu ${fmtMoney(order.balance_due)}</span></div>
                <div class="table-wrap"><table><thead><tr><th>Thời gian</th><th>Phương thức</th><th>Loại</th><th class="money">Số tiền</th><th>Thao tác</th></tr></thead><tbody>${paymentRows || `<tr><td colspan="5" class="muted">Chưa có thanh toán.</td></tr>`}</tbody></table></div>
                ${canCreatePayments() ? `<div class="panel-body">
                  ${paymentRows ? "" : emptyState("wallet", "Chưa có thanh toán", "Ghi nhận cọc hoặc thanh toán còn lại ngay tại form bên dưới.", `<button class="button" data-action="focus-payment"><i data-lucide="plus"></i><span>Thêm thanh toán</span></button>`)}
                  <form id="paymentForm" class="form-grid">
                    <input type="hidden" name="order_id" value="${esc(order.id)}">
                    <div class="field"><label>Số tiền</label><input name="amount" data-money-input inputmode="numeric" value="${moneyInputValue(Math.max(0, order.balance_due))}"></div>
                    <div class="field"><label>Loại</label><select name="type"><option value="coc">Cọc</option><option value="thanh_toan_con_lai">Thanh toán còn lại</option><option value="thanh_toan_du">Thanh toán đủ</option><option value="hoan_tien">Hoàn tiền</option></select></div>
                    <div class="field"><label>Phương thức</label><select name="method"><option>Chuyển khoản</option><option>Tiền mặt</option><option>COD</option><option>Ví</option></select></div>
                    <div class="field"><label>&nbsp;</label><button class="primary" type="submit"><i data-lucide="wallet"></i><span>Ghi nhận</span></button></div>
                  </form>
                </div>` : ""}
              </section>
            </div>
            <aside class="stack">
              <section class="panel">
                <div class="panel-header"><h3>Thao tác</h3></div>
                <div class="panel-body stack">
                  ${canEditOrders() ? `<button class="button" data-action="edit-orders" data-id="${esc(order.id)}"><i data-lucide="pen-line"></i><span>Sửa deal</span></button>` : ""}
                  ${state.role === "admin" ? `<button class="button danger-soft" data-action="delete-orders" data-id="${esc(order.id)}"><i data-lucide="trash-2"></i><span>Xóa deal</span></button>` : ""}
                  ${canUpdateOrderStatus() ? `<select id="detailStatus">${state.data.meta.order_statuses.map((status) => `<option value="${esc(status.id)}" ${status.id === order.status ? "selected" : ""}>${esc(status.label)}</option>`).join("")}</select>
                  <button class="button" data-action="update-order-status" data-order-id="${esc(order.id)}"><i data-lucide="refresh-cw"></i><span>Cập nhật trạng thái</span></button>` : ""}
                  <button class="button" data-action="print-receipt" data-order-id="${esc(order.id)}" data-lang="vi"><i data-lucide="receipt-text"></i><span>Hóa đơn VN</span></button>
                  <button class="button" data-action="print-receipt" data-order-id="${esc(order.id)}" data-lang="en"><i data-lucide="receipt"></i><span>Receipt EN</span></button>
                  <p class="muted small">Hóa đơn đang là trang in HTML, dùng Print để lưu PDF từ trình duyệt.</p>
                  ${canManageShipments() ? (
                    order.shipment
                      ? `<button class="button" data-action="sync-shipment" data-shipment-id="${esc(order.shipment.id)}"><i data-lucide="truck"></i><span>Sync tracking</span></button>`
                      : `<button class="primary" data-action="create-shipment" data-order-id="${esc(order.id)}"><i data-lucide="truck"></i><span>Tạo vận đơn VTP</span></button>`
                  ) : ""}
                </div>
              </section>
              <section class="panel">
                <div class="panel-header"><h3>Vận chuyển</h3><span class="tag">${esc(order.shipment?.carrier || "Chưa tạo")}</span></div>
                <div class="panel-body">
                  ${
                    order.shipment
                      ? `
                        <div class="metric-row"><span>Mã vận đơn</span><strong>${esc(order.shipment.tracking_code)}</strong></div>
                        <div class="metric-row"><span>Cước</span><strong>${fmtMoney(order.shipment.fee)}</strong></div>
                        <div class="metric-row"><span>COD</span><strong>${fmtMoney(order.shipment.cod_amount)}</strong></div>
                        <div class="timeline">${shipmentHistory}</div>
                      `
                      : emptyState("truck", "Đơn chưa có vận đơn", "Chưa có thông tin vận chuyển.", canManageShipments() ? `<button class="primary" data-action="create-shipment" data-order-id="${esc(order.id)}"><i data-lucide="truck"></i><span>Tạo vận đơn</span></button>` : "")
                  }
                </div>
              </section>
            </aside>
          </div>
        </div>
      </section>
    </div>
  `;
  window.TrinketMoney.bindMoneyInputs(modalHost);
  hydrateProductImages(modalHost);
  refreshIcons();
}

function openSpecsEditor(orderId) {
  if (!canEditOrders()) return toast("Bạn không có quyền sửa deal.");
  const order = state.data.orders.find((item) => item.id === orderId);
  if (!order) return;
  const specs = order.product_specs || {};
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal modal-narrow" role="dialog" aria-modal="true" aria-label="Nhập thông số trang sức">
        <div class="modal-header">
          <div>
            <h2>Thông số trang sức</h2>
            <p class="muted small">${esc(order.order_code)} · ${esc(order.product_name)}</p>
          </div>
          <button class="ghost" data-action="close-modal" aria-label="Đóng" title="Đóng"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body">
          <form id="specsForm" class="form-grid">
            <input type="hidden" name="order_id" value="${esc(order.id)}">
            <div class="field"><label>Chất liệu</label><input name="material" value="${esc(specs.material || "")}" placeholder="VD: Bạc 925, vàng 10K"></div>
            <div class="field"><label>Đá / charm</label><input name="stone" value="${esc(specs.stone || "")}" placeholder="VD: Pearl, zircon, charm chữ"></div>
            <div class="field"><label>Trọng lượng</label><input name="weight" value="${esc(specs.weight || "")}" placeholder="VD: 3.2g"></div>
          </form>
        </div>
        <div class="modal-footer">
          <button class="button" data-action="open-order" data-order-id="${esc(order.id)}">Quay lại đơn</button>
          <button class="primary" data-action="save-specs"><i data-lucide="save"></i><span>Lưu thông số</span></button>
        </div>
      </section>
    </div>
  `;
  refreshIcons();
}

async function saveSpecsFromForm() {
  if (!canEditOrders()) return toast("Bạn không có quyền sửa deal.");
  const form = document.querySelector("#specsForm");
  if (!form || !formIsValid(form)) return;
  const data = new FormData(form);
  const orderId = data.get("order_id");
  await api(`/api/orders/${orderId}`, {
    method: "PATCH",
    body: {
      product_specs: {
        material: data.get("material"),
        stone: data.get("stone"),
        weight: data.get("weight"),
      },
    },
  });
  await loadData();
  toast("Đã lưu thông số trang sức");
  render();
  openOrderDetail(orderId);
}

function openVendorForm() {
  if (!canManageCatalog()) return toast("Bạn không có quyền thêm nhà cung cấp.");
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal" role="dialog" aria-modal="true" aria-label="Thêm nhà cung cấp">
        <div class="modal-header"><h2>Thêm nhà cung cấp</h2><button class="ghost" data-action="close-modal" aria-label="Đóng" title="Đóng"><i data-lucide="x"></i></button></div>
        <div class="modal-body">
          <form id="vendorForm" class="form-grid">
            <div class="field"><label>Tên</label><input name="name" required></div>
            <div class="field"><label>Loại</label><select name="type"><option>Đá quý</option><option>Vàng-bạc</option><option>Gia công</option><option>Mạ</option><option>Khác</option></select></div>
            <div class="field"><label>Liên hệ</label><input name="contact"></div>
            <div class="field"><label>SĐT</label><input name="phone"></div>
            <div class="field full"><label>Địa chỉ</label><input name="address"></div>
            <div class="field full"><label>Ghi chú</label><textarea name="note"></textarea></div>
          </form>
        </div>
        <div class="modal-footer"><button class="button" data-action="close-modal">Hủy</button><button class="primary" data-action="save-vendor"><i data-lucide="save"></i><span>Lưu NCC</span></button></div>
      </section>
    </div>
  `;
  refreshIcons();
}

async function saveVendorFromForm() {
  if (!canManageCatalog()) return toast("Bạn không có quyền thêm nhà cung cấp.");
  const form = document.querySelector("#vendorForm");
  if (!formIsValid(form)) return;
  const body = Object.fromEntries(new FormData(form).entries());
  await api("/api/vendors", { method: "POST", body });
  closeModal();
  await loadData();
  toast("Đã thêm nhà cung cấp");
  render();
}

function openVendorEditor(vendorId) {
  if (!canManageCatalog()) return toast("Bạn không có quyền sửa nhà cung cấp.");
  const vendor = state.data.vendors.find((item) => item.id === vendorId);
  if (!vendor) return;
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal modal-narrow" role="dialog" aria-modal="true" aria-label="Sửa nhà cung cấp">
        <div class="modal-header">
          <div><h2>Sửa nhà cung cấp</h2><p class="muted small">${esc(vendor.name)} · ${esc(vendor.phone || "")}</p></div>
          <button class="ghost" data-action="close-modal" aria-label="Đóng" title="Đóng"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body">
          <form id="vendorEditForm" class="form-grid">
            <input type="hidden" name="id" value="${esc(vendor.id)}">
            <div class="field"><label>Tên</label><input name="name" value="${esc(vendor.name)}" required></div>
            <div class="field"><label>Loại</label><select name="type">${optionTags(["Đá quý", "Vàng-bạc", "Gia công", "Mạ", "Khác"], vendor.type)}</select></div>
            <div class="field"><label>Liên hệ</label><input name="contact" value="${esc(vendor.contact || "")}"></div>
            <div class="field"><label>SĐT</label><input name="phone" value="${esc(vendor.phone || "")}"></div>
            <div class="field full"><label>Địa chỉ</label><input name="address" value="${esc(vendor.address || "")}"></div>
            <div class="field full"><label>Ghi chú</label><textarea name="note">${esc(vendor.note || "")}</textarea></div>
          </form>
        </div>
        <div class="modal-footer">
          <button class="button" data-action="close-modal">Hủy</button>
          <button class="primary" data-action="save-vendor-edit"><i data-lucide="save"></i><span>Lưu NCC</span></button>
        </div>
      </section>
    </div>
  `;
  refreshIcons();
}

async function saveVendorEditFromForm() {
  if (!canManageCatalog()) return toast("Bạn không có quyền sửa nhà cung cấp.");
  const form = document.querySelector("#vendorEditForm");
  if (!form || !formIsValid(form)) return;
  const data = new FormData(form);
  const vendorId = data.get("id");
  await api(`/api/vendors/${vendorId}`, { method: "PATCH", body: Object.fromEntries(data.entries()) });
  closeModal();
  await loadData();
  toast("Đã cập nhật nhà cung cấp");
  render();
}

async function deleteVendor(vendorId) {
  if (!canManageCatalog()) return toast("Bạn không có quyền xóa nhà cung cấp.");
  const vendor = state.data.vendors.find((item) => item.id === vendorId);
  if (!vendor) return;
  const lineCount = state.data.order_sourcing_lines.filter((line) => line.vendor_id === vendorId).length;
  const suffix = lineCount ? ` ${lineCount} dòng nguồn hàng sẽ được giữ lại nhưng gỡ liên kết NCC.` : "";
  if (!window.confirm(`Xóa NCC ${vendor.name}?${suffix}`)) return;
  await api(`/api/vendors/${vendorId}`, { method: "DELETE" });
  clearSelection("vendors");
  closeModal();
  await loadData();
  toast("Đã xóa nhà cung cấp");
  render();
}

function materialMarketOptions(selected = "") {
  const market = state.data.market_prices || {};
  return optionTags([
    { id: "", label: "Không liên kết · dùng giá cơ sở riêng" },
    ...(market.gold?.karats || []).map((row) => ({ id: `gold:${String(row.code).toUpperCase()}`, label: `Vàng · ${row.label || row.code}` })),
    ...(market.silver?.purities || []).map((row) => ({ id: `silver:${String(row.code).toUpperCase()}`, label: `Bạc · ${row.label || row.code}` })),
  ], selected);
}

function openMaterialEditor(materialId = "") {
  if (!canManageCatalog()) return toast("Bạn không có quyền sửa chất liệu.");
  const material = (state.data.settings?.material_catalog || []).find((item) => item.id === materialId) || {
    id: "", name: "", group: "Khác", market_key: "", default_unit: "g", default_price: 0, note: "",
  };
  const editing = Boolean(materialId);
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal modal-narrow" role="dialog" aria-modal="true" aria-label="${editing ? "Sửa" : "Thêm"} chất liệu">
        <div class="modal-header"><div><h2>${editing ? "Sửa" : "Thêm"} chất liệu</h2><p class="small muted">Chất liệu sau khi lưu sẽ xuất hiện trong dropdown của từng sản phẩm trong Deal.</p></div><button class="ghost" data-action="close-modal" aria-label="Đóng"><i data-lucide="x"></i></button></div>
        <div class="modal-body">
          <form id="materialForm" class="form-grid">
            <input type="hidden" name="id" value="${esc(material.id)}">
            <div class="field"><label>Tên chất liệu</label><input name="name" value="${esc(material.name)}" required placeholder="Bạc 950"></div>
            <div class="field"><label>Nhóm</label><input name="group" value="${esc(material.group)}" required placeholder="Vàng / Bạc / Đá / Khác"></div>
            <div class="field full"><label>Liên kết nguồn giá</label><select name="market_key">${materialMarketOptions(material.market_key)}</select></div>
            <div class="field"><label>Đơn vị mặc định</label><select name="default_unit"><option value="g" ${material.default_unit === "g" ? "selected" : ""}>gram</option><option value="chi" ${material.default_unit === "chi" ? "selected" : ""}>chỉ</option></select></div>
            <div class="field"><label>Giá cơ sở riêng / đơn vị</label><input name="default_price" type="number" step="100" value="${Number(material.default_price || 0)}"></div>
            <div class="field full"><label>Ghi chú</label><textarea name="note">${esc(material.note || "")}</textarea></div>
          </form>
        </div>
        <div class="modal-footer"><button class="button" data-action="close-modal">Hủy</button><button class="primary" data-action="save-material"><i data-lucide="save"></i><span>Lưu chất liệu</span></button></div>
      </section>
    </div>
  `;
  refreshIcons();
}

async function saveMaterialFromForm() {
  if (!canManageCatalog()) return toast("Bạn không có quyền sửa chất liệu.");
  const form = document.querySelector("#materialForm");
  if (!form || !formIsValid(form)) return;
  const data = new FormData(form);
  const materialId = data.get("id");
  await api(materialId ? `/api/materials/${materialId}` : "/api/materials", {
    method: materialId ? "PATCH" : "POST",
    body: {
      name: data.get("name"),
      group: data.get("group"),
      market_key: data.get("market_key"),
      default_unit: data.get("default_unit"),
      default_price: Number(data.get("default_price") || 0),
      note: data.get("note"),
    },
  });
  closeModal();
  await loadData();
  toast(materialId ? "Đã cập nhật chất liệu" : "Đã thêm chất liệu");
  render();
}

async function deleteMaterial(materialId) {
  if (!canManageCatalog()) return toast("Bạn không có quyền xóa chất liệu.");
  const material = (state.data.settings?.material_catalog || []).find((item) => item.id === materialId);
  if (!material || !window.confirm(`Xóa chất liệu ${material.name}? Deal cũ vẫn giữ snapshot tên và giá đã dùng.`)) return;
  await api(`/api/materials/${materialId}`, { method: "DELETE" });
  await loadData();
  toast("Đã xóa chất liệu");
  render();
}

function openProductEditor(productId = "") {
  if (!canManageCatalog()) return toast("Bạn không có quyền sửa sản phẩm.");
  const product = state.data.products.find((item) => item.id === productId) || { sku: "", name: "", type: "Ring", material_id: "", default_size: "", default_stone: "", default_price: 0, default_cost: 0, status: "active", track_inventory: false, low_stock_threshold: 1, note: "", image: null };
  const editing = Boolean(productId);
  const editorProductId = productId || createClientId("prd");
  const productImage = parseItemImage(product.image);
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal modal-narrow" role="dialog" aria-modal="true" aria-label="${editing ? "Sửa" : "Thêm"} mẫu sản phẩm">
        <div class="modal-header"><div><h2>${editing ? "Sửa" : "Thêm"} sản phẩm có sẵn</h2><p class="small muted">Thông tin này sẽ được sao chép vào Deal khi Sale chọn sản phẩm.</p></div><button class="ghost" data-action="close-modal" aria-label="Đóng"><i data-lucide="x"></i></button></div>
        <div class="modal-body">
          <form id="productForm" class="form-grid" data-editing="${editing ? "true" : "false"}" data-image="${esc(productImage ? JSON.stringify(productImage) : "")}" data-image-removed="false">
            <input type="hidden" name="id" value="${esc(editorProductId)}">
            <div class="field"><label>SKU / mã sản phẩm</label><input name="sku" value="${esc(product.sku)}" required placeholder="TR-RING-001"></div>
            <div class="field"><label>Loại</label><select name="type">${optionTags(state.data.meta.product_types, product.type)}</select></div>
            <div class="field full"><label>Tên sản phẩm</label><input name="name" value="${esc(product.name)}" required placeholder="Nhẫn twist 4 chấu"></div>
            <div class="field"><label>Chất liệu</label><select name="material_id">${materialCatalogOptions(product.material_id)}</select></div>
            <div class="field"><label>Trạng thái bán</label><select name="status"><option value="active" ${product.status === "active" ? "selected" : ""}>Đang bán</option><option value="inactive" ${product.status === "inactive" ? "selected" : ""}>Ngừng bán</option></select></div>
            <div class="field"><label>Size mặc định</label><input name="default_size" value="${esc(product.default_size || "")}" placeholder="12 / 42cm"></div>
            <div class="field"><label>Đá / charm mặc định</label><input name="default_stone" value="${esc(product.default_stone || "")}" placeholder="Zircon trắng..."></div>
            <div class="field"><label>Giá bán mặc định</label><input name="default_price" type="number" step="1000" value="${Number(product.default_price || 0)}"></div>
            <div class="field"><label>Giá vốn mặc định</label><input name="default_cost" type="number" step="1000" value="${Number(product.default_cost || 0)}"></div>
            ${catalogProductImageEditor(productImage)}
            <div class="field full inventory-toggle"><label class="check-control"><input name="track_inventory" type="checkbox" ${product.track_inventory ? "checked" : ""}><span>Theo dõi tồn kho cho sản phẩm này</span></label></div>
            ${editing ? `<div class="field"><label>Tồn hiện tại</label><output class="field-output">${fmtNumber(product.on_hand)} sản phẩm</output></div>` : `<div class="field"><label>Tồn đầu kỳ</label><input name="initial_stock" type="number" min="0" step="1" value="0"></div>`}
            <div class="field"><label>Cảnh báo khi tồn còn</label><input name="low_stock_threshold" type="number" min="0" step="1" value="${Number(product.low_stock_threshold || 0)}"></div>
            <div class="field full"><label>Ghi chú</label><textarea name="note">${esc(product.note || "")}</textarea></div>
          </form>
        </div>
        <div class="modal-footer"><button class="button" data-action="close-modal">Hủy</button><button class="primary" data-action="save-product"><i data-lucide="save"></i><span>Lưu mẫu</span></button></div>
      </section>
    </div>
  `;
  hydrateProductImages(modalHost);
  refreshIcons();
}

async function saveProductFromForm() {
  if (!canManageCatalog()) return toast("Bạn không có quyền sửa sản phẩm.");
  const form = document.querySelector("#productForm");
  if (!form || !formIsValid(form)) return;
  if (form.dataset.uploading === "true") return;
  const data = new FormData(form);
  const productId = data.get("id");
  const editing = form.dataset.editing === "true";
  const storedImage = parseItemImage(form.dataset.image);
  let uploadedImage = null;
  let productPersisted = false;
  const body = {
    id: productId,
    sku: data.get("sku"),
    type: data.get("type"),
    name: data.get("name"),
    default_price: Number(data.get("default_price") || 0),
    default_cost: Number(data.get("default_cost") || 0),
    material_id: data.get("material_id"),
    default_size: data.get("default_size"),
    default_stone: data.get("default_stone"),
    status: data.get("status"),
    track_inventory: data.get("track_inventory") === "on",
    low_stock_threshold: Number(data.get("low_stock_threshold") || 0),
    initial_stock: Number(data.get("initial_stock") || 0),
    note: data.get("note"),
  };
  setCatalogProductUploadState(form, true);
  try {
    uploadedImage = await uploadPendingCatalogProductImage(form, productId);
    body.image = uploadedImage || (form.dataset.imageRemoved === "true" ? null : storedImage);
    await api(editing ? `/api/products/${productId}` : "/api/products", { method: editing ? "PATCH" : "POST", body });
    productPersisted = true;
    if (storedImage && (uploadedImage || form.dataset.imageRemoved === "true")) {
      const cleaned = await deleteStoredImages([storedImage], { quiet: true });
      if (!cleaned) toast("Đã lưu sản phẩm nhưng chưa xóa được ảnh cũ");
    }
    setCatalogProductUploadState(form, false);
    closeModal();
    await loadData();
    toast(editing ? "Đã cập nhật mẫu sản phẩm" : "Đã thêm mẫu sản phẩm");
    render();
  } catch (error) {
    if (!productPersisted && uploadedImage) await deleteStoredImages([uploadedImage], { quiet: true });
    throw error;
  } finally {
    if (form.isConnected) setCatalogProductUploadState(form, false);
  }
}

async function deleteProduct(productId) {
  if (!canManageCatalog()) return toast("Bạn không có quyền xóa sản phẩm.");
  const product = state.data.products.find((item) => item.id === productId);
  if (!product || !window.confirm(`${product.order_count ? "Ngừng bán" : "Xóa"} sản phẩm ${product.name}? Deal cũ luôn giữ snapshot đã bán.`)) return;
  const result = await api(`/api/products/${productId}`, { method: "DELETE" });
  if (!result.archived && product.image) {
    const cleaned = await deleteStoredImages([parseItemImage(product.image)], { quiet: true });
    if (!cleaned) toast("Đã xóa sản phẩm nhưng chưa xóa được ảnh trên Storage");
  }
  await loadData();
  toast(result.archived ? "Sản phẩm đã được chuyển sang ngừng bán" : "Đã xóa sản phẩm");
  render();
}

function openStockAdjustment(productId) {
  if (!canManageCatalog()) return toast("Bạn không có quyền điều chỉnh tồn kho.");
  const product = state.data.products.find((item) => item.id === productId);
  if (!product) return;
  modalHost.innerHTML = `<div class="modal-backdrop" data-action="close-modal"><section class="modal modal-narrow" role="dialog" aria-modal="true" aria-label="Điều chỉnh tồn kho"><div class="modal-header"><div><h2>Điều chỉnh tồn kho</h2><p class="small muted">${esc(product.name)} · hiện có ${fmtNumber(product.on_hand)}, đang giữ ${fmtNumber(product.reserved)}</p></div><button class="ghost" data-action="close-modal" aria-label="Đóng"><i data-lucide="x"></i></button></div><div class="modal-body"><form id="stockAdjustmentForm" class="form-grid"><input type="hidden" name="product_id" value="${esc(product.id)}"><div class="field"><label>Loại biến động</label><select name="type"><option value="receipt">Nhập thêm</option><option value="adjustment">Điều chỉnh tăng/giảm</option></select></div><div class="field"><label>Số lượng thay đổi</label><input name="quantity" type="number" step="1" required placeholder="VD: 5 hoặc -2"></div><div class="field full"><label>Lý do</label><input name="reason" required placeholder="Nhập hàng mới, kiểm kê, hư hỏng..."></div></form></div><div class="modal-footer"><button class="button" data-action="close-modal">Hủy</button><button class="primary" data-action="save-stock-adjustment"><i data-lucide="save"></i><span>Lưu biến động</span></button></div></section></div>`;
  refreshIcons();
}

async function saveStockAdjustment() {
  if (!canManageCatalog()) return toast("Bạn không có quyền điều chỉnh tồn kho.");
  const form = document.querySelector("#stockAdjustmentForm");
  if (!form || !formIsValid(form)) return;
  const data = new FormData(form);
  await api("/api/inventory/adjustments", { method: "POST", body: { product_id: data.get("product_id"), type: data.get("type"), quantity: Number(data.get("quantity")), reason: data.get("reason") } });
  closeModal();
  await loadData();
  toast("Đã cập nhật tồn kho");
  render();
}

const METAL_RULE_MODES = [
  { id: "market", label: "Theo thị trường" },
  { id: "percent", label: "Thị trường ± %" },
  { id: "add", label: "Thị trường ± số tiền" },
  { id: "manual", label: "Giá cố định" },
];

function metalRuleSummary(rule = {}) {
  if (rule.mode === "percent") return `${Number(rule.value || 0) >= 0 ? "+" : ""}${fmtNumber(rule.value)}%`;
  if (rule.mode === "add") return `${Number(rule.value || 0) >= 0 ? "+" : ""}${fmtMoney(rule.value)}`;
  if (rule.mode === "manual") return "Cố định";
  return "Thị trường";
}

function metalRuleResult(marketValue, mode, value) {
  if (mode === "percent") return Math.round((marketValue * (1 + value / 100)) / 1000) * 1000;
  if (mode === "add") return Math.max(0, marketValue + value);
  if (mode === "manual") return Math.max(0, value);
  return marketValue;
}

function syncMetalRuleRow(row) {
  if (!row) return;
  const mode = row.querySelector('[data-field="mode"]')?.value || "market";
  const valueInput = row.querySelector('[data-field="value"]');
  const marketValue = Number(row.dataset.marketValue || 0);
  if (valueInput) {
    valueInput.disabled = mode === "market";
    valueInput.step = mode === "percent" ? "0.1" : "1000";
    valueInput.placeholder = mode === "percent" ? "VD: 3 hoặc -2" : "Nhập số tiền";
  }
  const result = metalRuleResult(marketValue, mode, Number(valueInput?.value || 0));
  const output = row.querySelector('[data-field="result"]');
  if (output) output.textContent = fmtMoney(result);
  row.classList.toggle("is-adjusted", mode !== "market");
}

function openMetalPriceEditor() {
  if (state.role !== "admin") return toast("Chỉ Admin được điều chỉnh giá kim loại.");
  const market = state.data.market_prices || {};
  const rules = state.data.settings?.metal_price_rules || {};
  const groups = [
    ["gold", "Vàng", market.gold?.karats || []],
    ["silver", "Bạc", market.silver?.purities || []],
  ];
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal" role="dialog" aria-modal="true" aria-label="Cấu hình giá kim loại">
        <div class="modal-header"><div><h2>Engine giá kim loại</h2><p class="small muted">Mỗi tuổi kim loại có thể bám thị trường, cộng/trừ phần trăm, cộng/trừ số tiền hoặc dùng giá cố định.</p></div><button class="ghost" data-action="close-modal" aria-label="Đóng"><i data-lucide="x"></i></button></div>
        <div class="modal-body">
          <form id="metalPriceForm" class="stack">
            ${groups.map(([group, label, rows]) => `
              <section class="editor-section">
                <div class="editor-section-header"><h3>${label}</h3><span class="tag">${rows.length} mức giá</span></div>
                <div class="metal-rule-list">
                  ${rows.map((row) => {
                    const key = `${group}:${String(row.code).toUpperCase()}`;
                    const rule = rules[key] || row.price_rule || { mode: "market", value: 0 };
                    const marketValue = Number(row.market_sell || row.sell || 0);
                    return `<div class="metal-rule-row" data-price-key="${esc(key)}" data-market-value="${marketValue}"><div><strong>${esc(row.label || row.code)}</strong><span class="small muted">Thị trường ${fmtMoney(marketValue)}</span></div><select data-field="mode" aria-label="Quy tắc ${esc(row.label || row.code)}">${optionTags(METAL_RULE_MODES, rule.mode)}</select><input data-field="value" type="number" value="${Number(rule.value || 0)}" aria-label="Giá trị điều chỉnh ${esc(row.label || row.code)}"><output data-field="result">${fmtMoney(metalRuleResult(marketValue, rule.mode, Number(rule.value || 0)))}</output></div>`;
                  }).join("")}
                </div>
              </section>
            `).join("")}
          </form>
        </div>
        <div class="modal-footer"><button class="button" data-action="close-modal">Hủy</button><button class="primary" data-action="save-metal-prices"><i data-lucide="save"></i><span>Lưu cấu hình giá</span></button></div>
      </section>
    </div>
  `;
  document.querySelectorAll(".metal-rule-row").forEach(syncMetalRuleRow);
  refreshIcons();
}

async function saveMetalPricesFromForm() {
  if (state.role !== "admin") return toast("Chỉ Admin được điều chỉnh giá kim loại.");
  const form = document.querySelector("#metalPriceForm");
  if (!form) return;
  const rules = {};
  form.querySelectorAll(".metal-rule-row").forEach((row) => {
    rules[row.dataset.priceKey] = {
      mode: row.querySelector('[data-field="mode"]')?.value || "market",
      value: Number(row.querySelector('[data-field="value"]')?.value || 0),
    };
  });
  await api("/api/settings", { method: "PATCH", body: { metal_price_rules: rules } });
  closeModal();
  await loadData();
  toast("Đã lưu engine giá kim loại");
  render();
}

function nextGoalMonth(months) {
  const latest = months.at(-1) || businessDateIso().slice(0, 7);
  const [year, month] = latest.split("-").map(Number);
  const date = new Date(year, month, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function syncGoalEditorDraft() {
  const form = document.querySelector("#revenueTargetForm");
  if (!form || !goalEditorDraft) return;
  goalEditorDraft.goals = [...form.querySelectorAll(".goal-editor-row")].map((row) => ({
    id: row.dataset.goalId,
    name: row.querySelector('[data-field="goal_name"]')?.value.trim() || "Mục tiêu",
    metric: row.querySelector('[data-field="goal_metric"]')?.value || "revenue",
    color: row.querySelector('[data-field="goal_color"]')?.value || chartColors[0],
    targets: Object.fromEntries(goalEditorDraft.months.map((month) => [month, Number(row.querySelector(`[data-target-month="${month}"]`)?.value || 0)])),
  }));
}

function renderRevenueTargetEditor() {
  const draft = goalEditorDraft;
  if (!draft) return;
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal goal-editor-modal" role="dialog" aria-modal="true" aria-label="Cấu hình mục tiêu kinh doanh">
        <div class="modal-header"><div><h2>Mục tiêu kinh doanh</h2><p class="small muted">Tạo nhiều loại mục tiêu, chọn cách đo và đặt giá trị độc lập cho từng tháng.</p></div><button class="ghost" data-action="close-modal" aria-label="Đóng"><i data-lucide="x"></i></button></div>
        <div class="modal-body">
          <div class="goal-editor-toolbar">
            <div class="field"><label>Tháng mới</label><input id="newGoalMonth" type="month" value="${esc(nextGoalMonth(draft.months))}"></div>
            <button class="button" type="button" data-action="add-goal-month"><i data-lucide="calendar-plus"></i><span>Thêm tháng</span></button>
            <button class="button" type="button" data-action="add-business-goal"><i data-lucide="plus"></i><span>Thêm mục tiêu</span></button>
          </div>
          <form id="revenueTargetForm">
            <div class="goal-matrix-wrap">
              <table class="goal-matrix">
                <thead><tr><th class="goal-name-col">Mục tiêu</th><th class="goal-metric-col">Chỉ số đo</th>${draft.months.map((month) => `<th><span>Tháng ${month.slice(5)}/${month.slice(0, 4)}</span><button class="ghost danger-link icon-only" type="button" data-action="delete-goal-month" data-month="${esc(month)}" title="Xóa tháng" aria-label="Xóa tháng ${esc(month)}"><i data-lucide="x"></i></button></th>`).join("")}<th class="goal-action-col">Xóa</th></tr></thead>
                <tbody>
                  ${draft.goals.map((goal) => `<tr class="goal-editor-row" data-goal-id="${esc(goal.id)}">
                    <td><div class="goal-name-input"><input data-field="goal_color" type="color" value="${esc(goal.color || chartColors[0])}" aria-label="Màu mục tiêu"><input data-field="goal_name" value="${esc(goal.name)}" required></div></td>
                    <td><select data-field="goal_metric">${optionTags(GOAL_METRICS, goal.metric)}</select></td>
                    ${draft.months.map((month) => `<td><input data-target-month="${esc(month)}" type="number" min="0" step="1000" value="${Number(goal.targets?.[month] || 0)}" aria-label="${esc(goal.name)} tháng ${esc(month)}"></td>`).join("")}
                    <td><button class="ghost danger-link icon-only" type="button" data-action="delete-business-goal" data-goal-id="${esc(goal.id)}" title="Xóa mục tiêu" aria-label="Xóa mục tiêu"><i data-lucide="trash-2"></i></button></td>
                  </tr>`).join("")}
                </tbody>
              </table>
            </div>
          </form>
        </div>
        <div class="modal-footer"><button class="button" data-action="close-modal">Hủy</button><button class="primary" data-action="save-revenue-targets"><i data-lucide="save"></i><span>Lưu mục tiêu</span></button></div>
      </section>
    </div>
  `;
  refreshIcons();
}

function openRevenueTargetEditor() {
  if (state.role !== "admin") return toast("Chỉ Admin được cấu hình mục tiêu.");
  const settings = state.data.settings || {};
  goalEditorDraft = {
    months: [...(settings.goal_months || buildMonthlySeries().map((point) => point.month))],
    goals: JSON.parse(JSON.stringify(settings.business_goals || [{ id: "goal_revenue", name: "Doanh thu", metric: "revenue", color: chartColors[1], targets: settings.monthly_revenue_targets || {} }])),
  };
  renderRevenueTargetEditor();
}

function addGoalMonth() {
  syncGoalEditorDraft();
  const month = document.querySelector("#newGoalMonth")?.value;
  if (!month || goalEditorDraft.months.includes(month)) {
    toast(month ? "Tháng này đã có trong bảng" : "Chọn tháng cần thêm");
    return;
  }
  goalEditorDraft.months.push(month);
  goalEditorDraft.months.sort();
  goalEditorDraft.goals.forEach((goal) => { goal.targets[month] = 0; });
  renderRevenueTargetEditor();
}

function deleteGoalMonth(month) {
  if (goalEditorDraft.months.length <= 1) {
    toast("Cần giữ ít nhất một tháng");
    return;
  }
  syncGoalEditorDraft();
  goalEditorDraft.months = goalEditorDraft.months.filter((item) => item !== month);
  goalEditorDraft.goals.forEach((goal) => { delete goal.targets[month]; });
  renderRevenueTargetEditor();
}

function addBusinessGoal() {
  syncGoalEditorDraft();
  const index = goalEditorDraft.goals.length;
  goalEditorDraft.goals.push({ id: `goal_${Date.now().toString(36)}`, name: `Mục tiêu ${index + 1}`, metric: "revenue", color: chartColors[index % chartColors.length], targets: Object.fromEntries(goalEditorDraft.months.map((month) => [month, 0])) });
  renderRevenueTargetEditor();
}

function deleteBusinessGoal(goalId) {
  if (goalEditorDraft.goals.length <= 1) {
    toast("Cần giữ ít nhất một mục tiêu");
    return;
  }
  syncGoalEditorDraft();
  goalEditorDraft.goals = goalEditorDraft.goals.filter((goal) => goal.id !== goalId);
  renderRevenueTargetEditor();
}

async function saveRevenueTargetsFromForm() {
  if (state.role !== "admin") return toast("Chỉ Admin được cấu hình mục tiêu.");
  const form = document.querySelector("#revenueTargetForm");
  if (!form || !formIsValid(form)) return;
  syncGoalEditorDraft();
  const revenueGoal = goalEditorDraft.goals.find((goal) => goal.metric === "revenue");
  await api("/api/settings", {
    method: "PATCH",
    body: {
      goal_months: goalEditorDraft.months,
      business_goals: goalEditorDraft.goals,
      monthly_revenue_targets: revenueGoal?.targets || {},
    },
  });
  goalEditorDraft = null;
  closeModal();
  await loadData();
  toast("Đã cập nhật mục tiêu kinh doanh");
  render();
}

async function refreshMarketPrices() {
  toast("Đang cập nhật giá vàng/bạc...");
  const payload = await api("/api/market-prices?refresh=1");
  state.data.market_prices = payload;
  toast(payload.status === "fallback" ? "Không lấy được nguồn live, đang dùng giá dự phòng" : "Đã cập nhật giá kim loại");
  render();
}

async function createShipment(orderId) {
  if (!canManageShipments()) return toast("Bạn không có quyền tạo vận đơn.");
  const order = state.data.orders.find((item) => item.id === orderId);
  if (!order) return;
  const cod = order.balance_due || 0;
  if (!window.confirm(`Tạo vận đơn Viettel Post mock cho ${order.order_code} với COD ${fmtMoney(cod)}?`)) return;
  await api("/api/shipments/create", {
    method: "POST",
    body: {
      order_id: orderId,
      weight: 320,
      dimensions: "12x10x6",
      cod_amount: cod,
      service_code: "VCN",
    },
  });
  await loadData();
  toast("Đã tạo vận đơn Viettel Post");
  render();
  if (modalHost.innerHTML) openOrderDetail(orderId);
}

async function syncShipment(shipmentId) {
  if (!canManageShipments()) return toast("Bạn không có quyền đồng bộ vận đơn.");
  const shipment = await api(`/api/shipments/${shipmentId}/tracking-sync`, { method: "POST", body: {} });
  await loadData();
  toast(`Đã đồng bộ: ${shipment.status_label}`);
  render();
  const shipmentAfter = state.data.shipments.find((item) => item.id === shipmentId);
  if (modalHost.innerHTML && shipmentAfter) openOrderDetail(shipmentAfter.order_id);
}

function openShipmentEditor(shipmentId) {
  if (!canManageShipments()) return toast("Bạn không có quyền sửa vận đơn.");
  const shipment = state.data.shipments.find((item) => item.id === shipmentId);
  if (!shipment) return;
  const order = state.data.orders.find((item) => item.id === shipment.order_id);
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal modal-narrow" role="dialog" aria-modal="true" aria-label="Sửa vận đơn">
        <div class="modal-header">
          <div><h2>Sửa vận đơn</h2><p class="muted small">${esc(shipment.tracking_code)} · ${esc(order?.order_code || "")}</p></div>
          <button class="ghost" data-action="close-modal" aria-label="Đóng" title="Đóng"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body">
          <form id="shipmentEditForm" class="form-grid">
            <input type="hidden" name="id" value="${esc(shipment.id)}">
            <div class="field"><label>Mã vận đơn</label><input name="tracking_code" value="${esc(shipment.tracking_code)}" required></div>
            <div class="field"><label>Đơn vị</label><input name="carrier" value="${esc(shipment.carrier || "Viettel Post")}"></div>
            <div class="field"><label>Dịch vụ</label><input name="service_code" value="${esc(shipment.service_code || "")}"></div>
            <div class="field"><label>Trạng thái</label><select name="status">${optionTags(SHIPMENT_STATUSES, shipment.status)}</select></div>
            <div class="field full"><label>Nhãn trạng thái</label><input name="status_label" value="${esc(shipment.status_label || "")}"></div>
            <div class="field"><label>Dự kiến giao</label><input name="expected_delivery" class="date-text" inputmode="numeric" pattern="\\d{1,2}/\\d{1,2}/\\d{4}" placeholder="dd/mm/yyyy" value="${formatDateInput(shipment.expected_delivery)}"></div>
            <div class="field"><label>Cước</label><input name="fee" type="number" step="1000" value="${Number(shipment.fee || 0)}"></div>
            <div class="field"><label>COD</label><input name="cod_amount" type="number" step="1000" value="${Number(shipment.cod_amount || 0)}"></div>
            <div class="field"><label>Khối lượng gram</label><input name="weight" type="number" min="0" step="1" value="${Number(shipment.weight || 0)}"></div>
            <div class="field"><label>Kích thước</label><input name="dimensions" value="${esc(shipment.dimensions || "")}"></div>
          </form>
        </div>
        <div class="modal-footer">
          <button class="button" data-action="close-modal">Hủy</button>
          <button class="primary" data-action="save-shipment-edit"><i data-lucide="save"></i><span>Lưu vận đơn</span></button>
        </div>
      </section>
    </div>
  `;
  refreshIcons();
}

async function saveShipmentEditFromForm() {
  if (!canManageShipments()) return toast("Bạn không có quyền sửa vận đơn.");
  const form = document.querySelector("#shipmentEditForm");
  if (!form || !formIsValid(form)) return;
  const data = new FormData(form);
  const shipmentId = data.get("id");
  await api(`/api/shipments/${shipmentId}`, {
    method: "PATCH",
    body: {
      tracking_code: data.get("tracking_code"),
      carrier: data.get("carrier"),
      service_code: data.get("service_code"),
      status: data.get("status"),
      status_label: data.get("status_label"),
      expected_delivery: parseViDate(data.get("expected_delivery")),
      fee: Number(data.get("fee") || 0),
      cod_amount: Number(data.get("cod_amount") || 0),
      weight: Number(data.get("weight") || 0),
      dimensions: data.get("dimensions"),
    },
  });
  closeModal();
  await loadData();
  toast("Đã cập nhật vận đơn");
  render();
}

async function deleteShipment(shipmentId) {
  if (!canManageShipments()) return toast("Bạn không có quyền xóa vận đơn.");
  const shipment = state.data.shipments.find((item) => item.id === shipmentId);
  if (!shipment) return;
  if (!window.confirm(`Xóa vận đơn ${shipment.tracking_code}? Deal liên quan sẽ được gỡ vận đơn.`)) return;
  await api(`/api/shipments/${shipmentId}`, { method: "DELETE" });
  clearSelection("shipments");
  closeModal();
  await loadData();
  toast("Đã xóa vận đơn");
  render();
}

async function updateOrderStatus(orderId) {
  if (!canUpdateOrderStatus()) return toast("Bạn không có quyền cập nhật trạng thái deal.");
  const status = document.querySelector("#detailStatus")?.value;
  if (!status) return;
  const order = state.data.orders.find((item) => item.id === orderId);
  const nextLabel = statusLabel(status);
  if (order?.status === status) {
    toast("Trạng thái chưa thay đổi");
    return;
  }
  if (!window.confirm(`Cập nhật trạng thái ${order?.order_code || "đơn"} thành "${nextLabel}"?`)) return;
  await api(`/api/orders/${orderId}`, { method: "PATCH", body: { status } });
  await loadData();
  toast("Đã cập nhật trạng thái đơn");
  render();
  openOrderDetail(orderId);
}

async function copyReminder(orderId) {
  const order = state.data.orders.find((item) => item.id === orderId);
  if (!order) return;
  const message = `Trinket nhắc nhẹ đơn ${order.order_code}: phần còn lại cần thanh toán là ${fmtMoney(order.balance_due)}. Khi bạn tiện, mình xác nhận giúp Trinket nhé.`;
  await navigator.clipboard?.writeText(message);
  toast("Đã copy nội dung nhắc thu");
}

async function submitPayment(event) {
  event.preventDefault();
  const form = event.target;
  if (!canCreatePayments()) return toast("Bạn không có quyền ghi nhận thanh toán.");
  const body = Object.fromEntries(new FormData(form).entries());
  body.amount = readMoneyField(form.elements.amount);
  form.elements.amount.setCustomValidity(body.amount !== 0 ? "" : "Số tiền phải khác 0.");
  if (!formIsValid(form)) return;
  await api("/api/payments", { method: "POST", body });
  await loadData();
  toast("Đã ghi nhận thanh toán");
  render();
  openOrderDetail(body.order_id);
}

function openPaymentEditor(paymentId) {
  if (!canManagePayments()) return toast("Bạn không có quyền sửa thanh toán.");
  const payment = state.data.orders.flatMap((order) => order.payments || []).find((item) => item.id === paymentId);
  if (!payment) return;
  const order = state.data.orders.find((item) => item.id === payment.order_id);
  const paidAt = businessDateTimeLocalValue(payment.paid_at || new Date());
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal modal-narrow" role="dialog" aria-modal="true" aria-label="Sửa thanh toán">
        <div class="modal-header"><div><h2>Sửa thanh toán</h2><p class="small muted">${esc(order?.order_code || "")} · ${esc(order?.customer?.full_name || "")}</p></div><button class="ghost" data-action="close-modal" aria-label="Đóng"><i data-lucide="x"></i></button></div>
        <div class="modal-body">
          <form id="paymentEditForm" class="form-grid">
            <input type="hidden" name="id" value="${esc(payment.id)}"><input type="hidden" name="order_id" value="${esc(payment.order_id)}">
            <div class="field"><label>Số tiền</label><input name="amount" data-money-input inputmode="numeric" value="${moneyInputValue(payment.amount || 0)}" required></div>
            <div class="field"><label>Loại</label><select name="type">${optionTags([{ id: "coc", label: "Cọc" }, { id: "thanh_toan_con_lai", label: "Thanh toán còn lại" }, { id: "thanh_toan_du", label: "Thanh toán đủ" }, { id: "hoan_tien", label: "Hoàn tiền" }], payment.type)}</select></div>
            <div class="field"><label>Phương thức</label><select name="method">${optionTags(["Chuyển khoản", "Tiền mặt", "COD", "Ví"], payment.method)}</select></div>
            <div class="field"><label>Thời gian</label><input name="paid_at" type="datetime-local" value="${esc(paidAt)}"></div>
          </form>
        </div>
        <div class="modal-footer"><button class="button" data-action="open-order" data-order-id="${esc(payment.order_id)}">Quay lại deal</button><button class="primary" data-action="save-payment-edit"><i data-lucide="save"></i><span>Lưu thanh toán</span></button></div>
      </section>
    </div>
  `;
  window.TrinketMoney.bindMoneyInputs(modalHost);
  refreshIcons();
}

async function savePaymentEditFromForm() {
  if (!canManagePayments()) return toast("Bạn không có quyền sửa thanh toán.");
  const form = document.querySelector("#paymentEditForm");
  if (!form || !formIsValid(form)) return;
  const data = new FormData(form);
  const amount = readMoneyField(form.elements.amount);
  form.elements.amount.setCustomValidity(amount !== 0 ? "" : "Số tiền phải khác 0.");
  if (!formIsValid(form)) return;
  const paymentId = data.get("id");
  const orderId = data.get("order_id");
  await api(`/api/payments/${paymentId}`, {
    method: "PATCH",
    body: {
      amount,
      type: data.get("type"),
      method: data.get("method"),
      paid_at: businessDateTimeLocalToIso(data.get("paid_at")),
    },
  });
  await loadData();
  toast("Đã cập nhật thanh toán");
  render();
  openOrderDetail(orderId);
}

async function deletePayment(paymentId) {
  if (!canManagePayments()) return toast("Bạn không có quyền xóa thanh toán.");
  const payment = state.data.orders.flatMap((order) => order.payments || []).find((item) => item.id === paymentId);
  if (!payment || !window.confirm(`Xóa giao dịch ${fmtMoney(payment.amount)}? Công nợ deal sẽ được tính lại.`)) return;
  await api(`/api/payments/${paymentId}`, { method: "DELETE" });
  await loadData();
  toast("Đã xóa thanh toán");
  render();
  openOrderDetail(payment.order_id);
}

async function submitExpense(event) {
  event.preventDefault();
  const form = event.target;
  if (!canManageExpenses() || !formIsValid(form)) return;
  const body = Object.fromEntries(new FormData(form).entries());
  body.amount = Number(body.amount || 0);
  body.date = parseViDate(body.date) || body.date;
  await api("/api/expenses", { method: "POST", body });
  await loadData();
  toast("Đã ghi nhận chi phí");
  render();
}

function openExpenseEditor(expenseId) {
  if (!canManageExpenses()) return toast("Bạn không có quyền sửa chi phí.");
  const expense = state.data.expenses.find((item) => item.id === expenseId);
  if (!expense) return;
  const categoryOptions = state.data.meta.expense_categories.map((item) => `<option ${item === expense.category ? "selected" : ""}>${esc(item)}</option>`).join("");
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal modal-narrow" role="dialog" aria-modal="true" aria-label="Sửa chi phí">
        <div class="modal-header">
          <div><h2>Sửa chi phí</h2><p class="muted small">${esc(expense.description || expense.category)}</p></div>
          <button class="ghost" data-action="close-modal" aria-label="Đóng" title="Đóng"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body">
          <form id="expenseEditForm" class="form-grid">
            <input type="hidden" name="id" value="${esc(expense.id)}">
            <div class="field"><label>Ngày</label><input name="date" class="date-text" inputmode="numeric" pattern="\\d{1,2}/\\d{1,2}/\\d{4}" placeholder="dd/mm/yyyy" value="${formatDateInput(expense.date)}"></div>
            <div class="field"><label>Nhóm</label><select name="category">${categoryOptions}</select></div>
            <div class="field full"><label>Diễn giải</label><input name="description" value="${esc(expense.description)}"></div>
            <div class="field"><label>Số tiền</label><input name="amount" type="number" step="1000" value="${Number(expense.amount || 0)}" required></div>
          </form>
        </div>
        <div class="modal-footer">
          <button class="button" data-action="close-modal">Hủy</button>
          <button class="primary" data-action="save-expense"><i data-lucide="save"></i><span>Lưu chi phí</span></button>
        </div>
      </section>
    </div>
  `;
  refreshIcons();
}

async function saveExpenseFromForm() {
  if (!canManageExpenses()) return toast("Bạn không có quyền sửa chi phí.");
  const form = document.querySelector("#expenseEditForm");
  if (!form || !formIsValid(form)) return;
  const body = Object.fromEntries(new FormData(form).entries());
  const expenseId = body.id;
  delete body.id;
  body.amount = Number(body.amount || 0);
  body.date = parseViDate(body.date) || body.date;
  await api(`/api/expenses/${expenseId}`, { method: "PATCH", body });
  closeModal();
  await loadData();
  toast("Đã cập nhật chi phí");
  render();
}

async function deleteExpense(expenseId) {
  if (!canManageExpenses()) return toast("Bạn không có quyền xóa chi phí.");
  const expense = state.data.expenses.find((item) => item.id === expenseId);
  if (!expense) return;
  if (!window.confirm(`Xóa chi phí "${expense.description || expense.category}"?`)) return;
  await api(`/api/expenses/${expenseId}`, { method: "DELETE" });
  await loadData();
  toast("Đã xóa chi phí");
  render();
}

function entityBasePath(entity) {
  return {
    orders: "/api/orders",
    products: "/api/products",
    customers: "/api/customers",
    vendors: "/api/vendors",
    shipments: "/api/shipments",
  }[entity];
}

function entityLabel(entity) {
  return {
    orders: "deal",
    products: "sản phẩm",
    customers: "khách hàng",
    vendors: "nhà cung cấp",
    shipments: "vận đơn",
  }[entity] || "bản ghi";
}

function bulkEditFields(entity) {
  if (entity === "orders") {
    return `
      <div class="field"><label>Trạng thái</label><select name="status">${optionTags(state.data.meta.order_statuses, "", "Giữ nguyên")}</select></div>
      <div class="field"><label>Thanh toán</label><select name="payment_status">${optionTags(state.data.meta.payment_statuses, "", "Giữ nguyên")}</select></div>
      <div class="field"><label>Người phụ trách</label><input name="assignee" placeholder="Bỏ trống để giữ nguyên"></div>
      <div class="field"><label>Due date</label><input name="due_date" class="date-text" inputmode="numeric" pattern="\\d{1,2}/\\d{1,2}/\\d{4}" placeholder="dd/mm/yyyy"></div>
      <div class="field full"><label>Ghi chú nội bộ</label><textarea name="note" placeholder="Bỏ trống để giữ nguyên"></textarea></div>
    `;
  }
  if (entity === "customers") {
    return `
      <div class="field"><label>Kênh</label><select name="channel">${optionTags(state.data.meta.channels, "", "Giữ nguyên")}</select></div>
      <div class="field full"><label>Ghi chú</label><textarea name="note" placeholder="Bỏ trống để giữ nguyên"></textarea></div>
    `;
  }
  if (entity === "products") {
    return `
      <div class="field"><label>Trạng thái</label><select name="status"><option value="">Giữ nguyên</option><option value="active">Đang bán</option><option value="inactive">Ngừng bán</option></select></div>
      <div class="field"><label>Loại sản phẩm</label><select name="type">${optionTags(state.data.meta.product_types, "", "Giữ nguyên")}</select></div>
      <div class="field full"><label>Chất liệu</label><select name="material_id">${materialCatalogOptions("").replace("Chọn chất liệu", "Giữ nguyên")}</select></div>
    `;
  }
  if (entity === "vendors") {
    return `
      <div class="field"><label>Loại</label><select name="type">${optionTags(["Đá quý", "Vàng-bạc", "Gia công", "Mạ", "Khác"], "", "Giữ nguyên")}</select></div>
      <div class="field full"><label>Ghi chú</label><textarea name="note" placeholder="Bỏ trống để giữ nguyên"></textarea></div>
    `;
  }
  if (entity === "shipments") {
    return `
      <div class="field"><label>Trạng thái</label><select name="status">${optionTags(SHIPMENT_STATUSES, "", "Giữ nguyên")}</select></div>
      <div class="field"><label>Dự kiến giao</label><input name="expected_delivery" class="date-text" inputmode="numeric" pattern="\\d{1,2}/\\d{1,2}/\\d{4}" placeholder="dd/mm/yyyy"></div>
      <div class="field full"><label>Nhãn trạng thái</label><input name="status_label" placeholder="Bỏ trống để dùng nhãn tự động"></div>
    `;
  }
  return "";
}

function openBulkEditor(entity) {
  if (!canEditEntity(entity)) return toast("Bạn không có quyền sửa dữ liệu này.");
  const ids = selectedIds(entity);
  if (!ids.length) return toast("Chưa chọn dòng nào");
  modalHost.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <section class="modal modal-narrow" role="dialog" aria-modal="true" aria-label="Sửa hàng loạt">
        <div class="modal-header">
          <div><h2>Sửa hàng loạt</h2><p class="muted small">${fmtNumber(ids.length)} ${entityLabel(entity)} đã chọn</p></div>
          <button class="ghost" data-action="close-modal" aria-label="Đóng" title="Đóng"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body">
          <form id="bulkEditForm" class="form-grid">
            <input type="hidden" name="entity" value="${esc(entity)}">
            ${bulkEditFields(entity)}
          </form>
          <p class="small muted">Chỉ các trường có nhập/chọn giá trị mới được cập nhật.</p>
        </div>
        <div class="modal-footer">
          <button class="button" data-action="close-modal">Hủy</button>
          <button class="primary" data-action="save-bulk-edit"><i data-lucide="save"></i><span>Lưu hàng loạt</span></button>
        </div>
      </section>
    </div>
  `;
  refreshIcons();
}

async function saveBulkEditFromForm() {
  const form = document.querySelector("#bulkEditForm");
  if (!form || !formIsValid(form)) return;
  const data = new FormData(form);
  const entity = data.get("entity");
  const ids = selectedIds(entity);
  const body = {};
  for (const [key, value] of data.entries()) {
    if (key === "entity" || value === "") continue;
    body[key] = ["due_date", "expected_delivery"].includes(key) ? parseViDate(value) : value;
  }
  if (!Object.keys(body).length) return toast("Chưa có trường nào để cập nhật");
  const basePath = entityBasePath(entity);
  for (const id of ids) await api(`${basePath}/${id}`, { method: "PATCH", body });
  clearSelection(entity);
  closeModal();
  await loadData();
  toast(`Đã cập nhật ${fmtNumber(ids.length)} ${entityLabel(entity)}`);
  render();
}

async function bulkDelete(entity) {
  if (!canDeleteEntity(entity)) return toast("Bạn không có quyền xóa dữ liệu này.");
  const ids = selectedIds(entity);
  if (!ids.length) return toast("Chưa chọn dòng nào");
  const extra = entity === "customers" ? " Khách bị xóa sẽ xóa kèm toàn bộ deal/payment/vận đơn liên quan." : entity === "orders" ? " Deal bị xóa sẽ xóa kèm payment/source line/vận đơn liên quan." : "";
  if (!window.confirm(`Xóa ${fmtNumber(ids.length)} ${entityLabel(entity)} đã chọn?${extra}`)) return;
  const basePath = entityBasePath(entity);
  for (const id of ids) await api(`${basePath}/${id}`, { method: "DELETE" });
  clearSelection(entity);
  closeModal();
  await loadData();
  toast(`Đã xóa ${fmtNumber(ids.length)} ${entityLabel(entity)}`);
  render();
}

function closeMobileTools() {
  const topbar = document.querySelector(".topbar");
  topbar?.classList.remove("is-search-open", "is-filter-open");
  document.querySelector(".mobile-more-nav")?.removeAttribute("open");
}

function bindShell() {
  document.querySelectorAll(".nav-item").forEach((button) => {
    button.addEventListener("click", () => {
      state.view = button.dataset.view;
      closeMobileTools();
      persistUiState();
      render();
    });
  });

  document.querySelector("#globalSearch").addEventListener("input", (event) => {
    state.search = event.target.value;
    render();
  });

  const periodControl = document.querySelector(".period-filter-control");
  const periodFilter = document.querySelector("#periodFilter");
  periodFilter.addEventListener("change", (event) => {
    if (!event.target.value) return;
    state.period = event.target.value;
    closePeriodRangePopover();
    syncPeriodControlState();
    render();
  });
  document.querySelector("#customPeriodButton").addEventListener("click", openPeriodRangePopover);
  document.querySelector("#applyPeriodRange").addEventListener("click", applyPeriodRange);
  document.querySelector("#cancelPeriodRange").addEventListener("click", () => closePeriodRangePopover({ restoreFilter: true }));
  document.addEventListener("click", (event) => {
    const popover = document.querySelector("#periodRangePopover");
    if (!popover?.hidden && !periodControl.contains(event.target)) closePeriodRangePopover({ restoreFilter: true });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !document.querySelector("#periodRangePopover")?.hidden) closePeriodRangePopover({ restoreFilter: true });
  });

  document.querySelector("#roleFilter").addEventListener("change", (event) => {
    if (state.session?.enabled) {
      event.target.value = state.role;
      return;
    }
    state.role = event.target.value;
    render();
  });

  document.querySelector("#newOrderBtn").addEventListener("click", openOrderForm);

  app.addEventListener("change", async (event) => {
    if (event.target.matches("[data-mobile-order-status]")) {
      const select = event.target;
      const orderId = select.dataset.mobileOrderStatus;
      const order = state.data.orders.find((item) => item.id === orderId);
      const previous = select.dataset.previousStatus || order?.status || "";
      const nextStatus = select.value;
      if (!order || !nextStatus || nextStatus === previous) return;
      if (!window.confirm(`Chuyển ${order.order_code} sang "${statusLabel(nextStatus)}"?`)) {
        select.value = previous;
        return;
      }
      try {
        select.disabled = true;
        await api(`/api/orders/${orderId}`, { method: "PATCH", body: { status: nextStatus } });
        await loadData();
        toast(`Đã chuyển ${order.order_code} sang ${statusLabel(nextStatus)}`);
        render();
      } catch (error) {
        select.disabled = false;
        select.value = previous;
        toast(error.message, "error");
      }
      return;
    }
    if (event.target.id === "statusFilter") {
      state.statusFilter = event.target.value;
      render();
    }
    if (event.target.id === "quickFilter") {
      state.quickFilter = event.target.value;
      render();
    }
    if (event.target.id === "adminUserRoleFilter") {
      state.accountFilters.role = event.target.value;
      loadAdminUsers({ page: 1 }).catch((error) => toast(error.message, "error"));
    }
    if (event.target.id === "adminUserStatusFilter") {
      state.accountFilters.status = event.target.value;
      loadAdminUsers({ page: 1 }).catch((error) => toast(error.message, "error"));
    }
  });

  app.addEventListener("keydown", (event) => {
    if (!["Enter", " "].includes(event.key)) return;
    const target = event.target.closest("[data-action]");
    if (!target) return;
    event.preventDefault();
    target.click();
  });

  document.addEventListener("keydown", (event) => {
    const lightbox = modalHost.querySelector(".product-image-lightbox");
    if (event.key === "Escape" && lightbox) {
      lightbox.remove();
      return;
    }
    const modal = modalHost.querySelector(".modal");
    if (!modal) return;
    if (event.key === "Escape") {
      if (modal.dataset.authLock === "true") return;
      closeModal();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...modal.querySelectorAll("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")].filter((item) => !item.disabled && item.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  app.addEventListener("submit", async (event) => {
    if (event.target.id === "adminUserSearchForm") {
      event.preventDefault();
      state.accountFilters.q = String(new FormData(event.target).get("q") || "").trim();
      try {
        await loadAdminUsers({ page: 1 });
      } catch (error) {
        toast(error.message, "error");
      }
      return;
    }
    if (event.target.id === "expenseForm") {
      try {
        await submitExpense(event);
      } catch (error) {
        toast(error.message, "error");
      }
    }
  });

  app.addEventListener("dragstart", (event) => {
    const card = event.target.closest(".deal-card");
    if (!card || !canUpdateOrderStatus()) return;
    state.dragOrderId = card.dataset.orderId;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", state.dragOrderId);
  });

  app.addEventListener("dragover", (event) => {
    const column = event.target.closest(".kanban-column");
    if (!column || !state.dragOrderId) return;
    event.preventDefault();
    column.classList.add("is-drop-target");
  });

  app.addEventListener("dragleave", (event) => {
    const column = event.target.closest(".kanban-column");
    if (column) column.classList.remove("is-drop-target");
  });

  app.addEventListener("dragend", () => {
    state.dragOrderId = null;
    document.querySelectorAll(".kanban-column.is-drop-target").forEach((column) => column.classList.remove("is-drop-target"));
  });

  app.addEventListener("drop", async (event) => {
    const column = event.target.closest(".kanban-column");
    if (!column || !state.dragOrderId || !canUpdateOrderStatus()) return;
    event.preventDefault();
    column.classList.remove("is-drop-target");
    const orderId = state.dragOrderId;
    state.dragOrderId = null;
    const nextStatus = column.dataset.statusId;
    const order = state.data.orders.find((item) => item.id === orderId);
    if (!order || order.status === nextStatus) return;
    if (!window.confirm(`Chuyển ${order.order_code} sang "${statusLabel(nextStatus)}"?`)) return;
    try {
      await api(`/api/orders/${orderId}`, { method: "PATCH", body: { status: nextStatus } });
      await loadData();
      toast(`Đã chuyển ${order.order_code} sang ${statusLabel(nextStatus)}`);
      render();
    } catch (error) {
      toast(error.message, "error");
    }
  });

  modalHost.addEventListener("input", (event) => {
    const form = event.target.closest(".order-editor-form");
    if (form) refreshOrderPricing(form);
    if (event.target.closest(".metal-rule-row")) syncMetalRuleRow(event.target.closest(".metal-rule-row"));
  });

  modalHost.addEventListener("change", (event) => {
    const form = event.target.closest(".order-editor-form");
    if (form) {
      if (event.target.matches('[data-field="product_image_file"]')) {
        try {
          selectOrderItemImage(event.target);
        } catch (error) {
          event.target.value = "";
          toast(error.message, "error");
        }
      }
      if (event.target.matches('[data-field="product_id"]')) syncProductRowFromCatalog(event.target.closest(".product-item-row"));
      refreshOrderPricing(form);
    }
    if (event.target.matches('[data-field="catalog_product_image_file"]')) {
      try {
        selectCatalogProductImage(event.target);
      } catch (error) {
        event.target.value = "";
        toast(error.message, "error");
      }
    }
    if (event.target.closest(".metal-rule-row")) syncMetalRuleRow(event.target.closest(".metal-rule-row"));
  });

  modalHost.addEventListener("submit", async (event) => {
    if (event.target.id === "authLoginForm") {
      event.preventDefault();
      const submitter = document.querySelector('[type="submit"][form="authLoginForm"]');
      const data = new FormData(event.target);
      if (submitter) submitter.disabled = true;
      try {
        const session = await window.TrinketFirebase.signIn(String(data.get("email") || "").trim(), String(data.get("password") || ""));
        await enterAuthenticatedApp(session);
      } catch (error) {
        showLogin(error.message || "Đăng nhập không thành công.");
      } finally {
        if (submitter) submitter.disabled = false;
      }
      return;
    }
    if (event.target.id === "loginPasswordChangeForm") {
      event.preventDefault();
      const submitter = document.querySelector('[type="submit"][form="loginPasswordChangeForm"]');
      const data = new FormData(event.target);
      const email = String(data.get("email") || "").trim().toLowerCase();
      const currentPassword = String(data.get("current_password") || "");
      const password = String(data.get("password") || "");
      const confirmation = String(data.get("password_confirm") || "");
      if (password !== confirmation) {
        showLoginPasswordChange("Hai ô mật khẩu mới chưa trùng nhau.", email);
        return;
      }
      if (submitter) submitter.disabled = true;
      try {
        await window.TrinketFirebase.signIn(email, currentPassword);
        await api("/api/auth/change-password", { method: "POST", body: { password } });
        await window.TrinketFirebase.signOut();
        state.data = null;
        state.session = null;
        showLogin("Đổi mật khẩu thành công. Vui lòng đăng nhập bằng mật khẩu mới.");
      } catch (error) {
        await window.TrinketFirebase.signOut().catch(() => {});
        showLoginPasswordChange(error.message || "Không thể đổi mật khẩu.", email);
      } finally {
        if (submitter?.isConnected) submitter.disabled = false;
      }
      return;
    }
    if (event.target.id === "requiredPasswordChangeForm") {
      event.preventDefault();
      const submitter = document.querySelector('[type="submit"][form="requiredPasswordChangeForm"]');
      const data = new FormData(event.target);
      const password = String(data.get("password") || "");
      const confirmation = String(data.get("password_confirm") || "");
      if (password !== confirmation) {
        showRequiredPasswordChange("Hai ô mật khẩu chưa trùng nhau.");
        return;
      }
      if (submitter) submitter.disabled = true;
      try {
        await api("/api/auth/change-password", { method: "POST", body: { password } });
        await window.TrinketFirebase.signOut();
        state.data = null;
        state.session = null;
        showLogin("Đổi mật khẩu thành công. Vui lòng đăng nhập bằng mật khẩu mới.");
      } catch (error) {
        showRequiredPasswordChange(error.message || "Không thể đổi mật khẩu.");
      } finally {
        if (submitter?.isConnected) submitter.disabled = false;
      }
      return;
    }
    if (event.target.id === "adminUserForm") {
      event.preventDefault();
      try {
        await saveAdminUserForm(event.target);
      } catch (error) {
        toast(error.message, "error");
      }
      return;
    }
    if (event.target.id === "paymentForm") {
      try {
        await submitPayment(event);
      } catch (error) {
        toast(error.message, "error");
      }
    }
  });

  document.addEventListener("click", async (event) => {
    const actionTarget = event.target.closest("[data-action]");
    if (!actionTarget) return;
    const action = actionTarget.dataset.action;
    try {
      if (action === "toggle-mobile-search") {
        const topbar = document.querySelector(".topbar");
        const willOpen = !topbar?.classList.contains("is-search-open");
        topbar?.classList.toggle("is-search-open", willOpen);
        topbar?.classList.remove("is-filter-open");
        document.querySelector(".mobile-more-nav")?.removeAttribute("open");
        if (willOpen) requestAnimationFrame(() => document.querySelector("#globalSearch")?.focus());
      }
      if (action === "toggle-mobile-filters") {
        const topbar = document.querySelector(".topbar");
        const willOpen = !topbar?.classList.contains("is-filter-open");
        topbar?.classList.toggle("is-filter-open", willOpen);
        topbar?.classList.remove("is-search-open");
        document.querySelector(".mobile-more-nav")?.removeAttribute("open");
      }
      if (action === "close-mobile-tools") closeMobileTools();
      if (action === "close-modal") {
        if (actionTarget.classList.contains("modal-backdrop")) return;
        closeModal();
      }
      if (action === "logout") {
        await window.TrinketFirebase.signOut();
        state.data = null;
        state.session = null;
        const logoutButton = document.querySelector("#logoutBtn");
        if (logoutButton) logoutButton.hidden = true;
        showLogin("Bạn đã đăng xuất.");
      }
      if (action === "open-login-password-change") showLoginPasswordChange();
      if (action === "back-to-login") {
        await window.TrinketFirebase.signOut().catch(() => {});
        showLogin();
      }
      if (action === "clear-search") {
        state.search = "";
        render();
        document.querySelector("#globalSearch")?.focus();
      }
      if (action === "toggle-select") {
        const entity = actionTarget.dataset.entity;
        const id = actionTarget.dataset.id;
        if (state.selected[entity]?.has(id)) state.selected[entity].delete(id);
        else state.selected[entity]?.add(id);
        render();
      }
      if (action === "toggle-select-all") {
        const entity = actionTarget.dataset.entity;
        const ids = (actionTarget.dataset.ids || "").split(",").filter(Boolean);
        const allSelected = ids.length > 0 && ids.every((id) => state.selected[entity]?.has(id));
        ids.forEach((id) => {
          if (allSelected) state.selected[entity]?.delete(id);
          else state.selected[entity]?.add(id);
        });
        render();
      }
      if (action === "clear-selection") {
        clearSelection(actionTarget.dataset.entity);
        render();
      }
      if (action === "bulk-edit") openBulkEditor(actionTarget.dataset.entity);
      if (action === "bulk-delete") await bulkDelete(actionTarget.dataset.entity);
      if (action === "new-order") openOrderForm();
      if (action === "add-order-item") addOrderItemRow();
      if (action === "set-product-mode") {
        const row = actionTarget.closest(".product-item-row");
        syncProductModeRow(row, actionTarget.dataset.mode);
        refreshOrderPricing(row?.closest(".order-editor-form"));
      }
      if (action === "remove-order-item") removeOrderItemRow(actionTarget);
      if (action === "choose-order-image") actionTarget.closest(".product-item-row")?.querySelector('[data-field="product_image_file"]')?.click();
      if (action === "remove-order-image") removeOrderItemImage(actionTarget.closest(".product-item-row"));
      if (action === "choose-catalog-product-image") actionTarget.closest("#productForm")?.querySelector('[data-field="catalog_product_image_file"]')?.click();
      if (action === "remove-catalog-product-image") removeCatalogProductImage(actionTarget.closest("#productForm"));
      if (action === "open-product-image") openProductImageLightbox(actionTarget.dataset.imageUrl, actionTarget.dataset.imageName);
      if (action === "close-product-image") {
        if (actionTarget.classList.contains("product-image-lightbox") && event.target !== actionTarget) return;
        actionTarget.closest(".product-image-lightbox")?.remove();
      }
      if (action === "add-source-line") addSourceLineRow();
      if (action === "remove-source-line") removeSourceLineRow(actionTarget);
      if (action === "set-tax-rate") {
        const form = actionTarget.closest(".order-editor-form");
        if (form?.elements.tax_rate) form.elements.tax_rate.value = actionTarget.dataset.rate || "0";
        refreshOrderPricing(form);
      }
      if (action === "apply-suggested-price") applySuggestedPrice();
      if (action === "save-order") await saveOrderFromForm();
      if (action === "edit-orders") openOrderEditor(actionTarget.dataset.id);
      if (action === "save-order-edit") await saveOrderEditFromForm();
      if (action === "delete-orders") await deleteOrder(actionTarget.dataset.id);
      if (action === "open-order") openOrderDetail(actionTarget.dataset.orderId);
      if (action === "edit-customers") openCustomerEditor(actionTarget.dataset.id);
      if (action === "save-customer-edit") await saveCustomerEditFromForm();
      if (action === "delete-customers") await deleteCustomer(actionTarget.dataset.id);
      if (action === "open-customer") openCustomerDetail(actionTarget.dataset.customerId);
      if (action === "switch-view") {
        state.view = actionTarget.dataset.view || "dashboard";
        if (actionTarget.dataset.filter === "receivable") state.quickFilter = "receivable";
        closeMobileTools();
        persistUiState();
        render();
      }
      if (action === "filter-status") {
        state.view = "orders";
        state.statusFilter = actionTarget.dataset.statusId;
        state.quickFilter = "all";
        state.orderView = "table";
        persistUiState();
        render();
      }
      if (action === "sort-orders") {
        const key = actionTarget.dataset.sortKey;
        state.orderSort = {
          key,
          dir: state.orderSort.key === key && state.orderSort.dir === "desc" ? "asc" : "desc",
        };
        render();
      }
      if (action === "set-order-view") {
        state.orderView = actionTarget.dataset.mode;
        persistUiState();
        render();
      }
      if (action === "scroll-kanban-column") {
        const column = [...document.querySelectorAll(".kanban-column")].find((item) => item.dataset.statusId === actionTarget.dataset.statusId);
        column?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "start" });
      }
      if (action === "create-shipment") await createShipment(actionTarget.dataset.orderId);
      if (action === "sync-shipment") await syncShipment(actionTarget.dataset.shipmentId);
      if (action === "update-order-status") await updateOrderStatus(actionTarget.dataset.orderId);
      if (action === "copy-reminder") await copyReminder(actionTarget.dataset.orderId);
      if (action === "focus-payment") {
        document.querySelector("#paymentForm input[name='amount']")?.focus();
      }
      if (action === "edit-payment") openPaymentEditor(actionTarget.dataset.paymentId);
      if (action === "save-payment-edit") await savePaymentEditFromForm();
      if (action === "delete-payment") await deletePayment(actionTarget.dataset.paymentId);
      if (action === "print-receipt") {
        const params = new URLSearchParams({ order: actionTarget.dataset.orderId, lang: actionTarget.dataset.lang });
        // Open during the click, before any asynchronous work, so browsers allow the tab.
        window.open(`/receipt.html?${params}`, "_blank", "noopener");
        toast("Đang mở hóa đơn. Chọn In / Lưu PDF để lưu file theo mã deal.");
      }
      if (action === "export-orders") {
        event.preventDefault();
        await authenticatedResource("/api/export/orders.csv", { downloadName: "trinket-orders.csv" });
      }
      if (action === "edit-specs") openSpecsEditor(actionTarget.dataset.orderId);
      if (action === "save-specs") await saveSpecsFromForm();
      if (action === "edit-expense") openExpenseEditor(actionTarget.dataset.expenseId);
      if (action === "save-expense") await saveExpenseFromForm();
      if (action === "delete-expense") await deleteExpense(actionTarget.dataset.expenseId);
      if (action === "new-vendor") openVendorForm();
      if (action === "save-vendor") await saveVendorFromForm();
      if (action === "edit-vendors") openVendorEditor(actionTarget.dataset.id);
      if (action === "save-vendor-edit") await saveVendorEditFromForm();
      if (action === "delete-vendors") await deleteVendor(actionTarget.dataset.id);
      if (action === "open-vendor-ledger") openVendorLedger(actionTarget.dataset.vendorId);
      if (action === "new-vendor-payment") openVendorPaymentForm(actionTarget.dataset.vendorId);
      if (action === "edit-vendor-payment") openVendorPaymentForm(actionTarget.dataset.vendorId, actionTarget.dataset.paymentId);
      if (action === "save-vendor-payment") await saveVendorPaymentFromForm();
      if (action === "delete-vendor-payment") await deleteVendorPayment(actionTarget.dataset.vendorId, actionTarget.dataset.paymentId);
      if (action === "set-vendor-debt-filter") {
        state.vendorDebtFilter = actionTarget.dataset.filter === "owing" ? "owing" : "all";
        render();
      }
      if (action === "new-material") openMaterialEditor();
      if (action === "edit-material") openMaterialEditor(actionTarget.dataset.materialId);
      if (action === "save-material") await saveMaterialFromForm();
      if (action === "delete-material") await deleteMaterial(actionTarget.dataset.materialId);
      if (action === "set-product-tab") {
        state.productTab = actionTarget.dataset.tab || "catalog";
        persistUiState();
        render();
      }
      if (action === "set-settings-tab") {
        const tab = actionTarget.dataset.tab || "permissions";
        if (tab === "accounts" && state.role !== "admin") throw new Error("Bạn không có quyền thực hiện thao tác này.");
        state.settingsTab = tab;
        persistUiState();
        render();
        if (tab === "accounts" && !state.accountUsers) await loadAdminUsers();
      }
      if (action === "reload-admin-users") await loadAdminUsers();
      if (action === "new-admin-user") openAdminUserEditor();
      if (action === "edit-admin-user") openAdminUserEditor(actionTarget.dataset.userId);
      if (action === "disable-admin-user") await setAdminUserDisabled(actionTarget.dataset.userId, true);
      if (action === "enable-admin-user") await setAdminUserDisabled(actionTarget.dataset.userId, false);
      if (action === "reset-admin-password") await resetAdminPassword(actionTarget.dataset.userId);
      if (action === "delete-admin-user") await deleteAdminUser(actionTarget.dataset.userId);
      if (action === "admin-users-page") await loadAdminUsers({ page: Number(actionTarget.dataset.page || 1) });
      if (action === "new-product") openProductEditor();
      if (action === "edit-product") openProductEditor(actionTarget.dataset.productId);
      if (action === "save-product") await saveProductFromForm();
      if (action === "delete-product") await deleteProduct(actionTarget.dataset.productId);
      if (action === "adjust-stock") openStockAdjustment(actionTarget.dataset.productId);
      if (action === "save-stock-adjustment") await saveStockAdjustment();
      if (action === "edit-shipments") openShipmentEditor(actionTarget.dataset.id);
      if (action === "save-shipment-edit") await saveShipmentEditFromForm();
      if (action === "delete-shipments") await deleteShipment(actionTarget.dataset.id);
      if (action === "save-bulk-edit") await saveBulkEditFromForm();
      if (action === "edit-metal-prices") openMetalPriceEditor();
      if (action === "save-metal-prices") await saveMetalPricesFromForm();
      if (action === "edit-revenue-targets") openRevenueTargetEditor();
      if (action === "add-goal-month") addGoalMonth();
      if (action === "delete-goal-month") deleteGoalMonth(actionTarget.dataset.month);
      if (action === "add-business-goal") addBusinessGoal();
      if (action === "delete-business-goal") deleteBusinessGoal(actionTarget.dataset.goalId);
      if (action === "save-revenue-targets") await saveRevenueTargetsFromForm();
      if (action === "refresh-market-prices") await refreshMarketPrices();
    } catch (error) {
      toast(error.message, "error");
    }
  });
}

async function init() {
  bindShell();
  try {
    const session = await window.TrinketFirebase.initialize();
    state.session = session;
    if (session.enabled && !session.user) {
      showLogin();
      return;
    }
    await enterAuthenticatedApp(session);
  } catch (error) {
    setAuthSessionHint(false);
    app.innerHTML = `<div class="empty">Không tải được dữ liệu: ${esc(error.message)}</div>`;
    closeModal();
    finishAuthBootstrap({ revealApp: true });
  }
}

init();
