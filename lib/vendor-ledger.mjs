// Sổ công nợ nhà cung cấp. Đây là nguồn tính duy nhất cho trang Nguồn hàng và
// Tài chính, để hai nơi không bao giờ lệch số.
//
//   Còn nợ = Nợ đầu kỳ + Phát sinh từ Deal − Đã thanh toán + NCC hoàn tiền

const PENDING_LINE_STATUS = "Dự kiến";
const FULFILLED_LINE_STATUSES = new Set(["Đã nhận", "Đang gia công", "Hoàn tất"]);
const CANCELLED_ORDER_STATUS = "huy_hoan";
const COMMITTED_ORDER_STATUSES = new Set(["dat_nguon", "san_xuat", "cho_giao", "dang_giao", "hoan_tat"]);

const VENDOR_PAYMENT_TYPES = [
  { id: "thanh_toan", label: "Thanh toán" },
  { id: "hoan_tien", label: "NCC hoàn tiền" },
  { id: "no_dau_ky", label: "Nợ đầu kỳ" },
];
const VENDOR_PAYMENT_TYPE_IDS = new Set(VENDOR_PAYMENT_TYPES.map((type) => type.id));
const VENDOR_PAYMENT_METHODS = ["Chuyển khoản", "Tiền mặt"];

function amountOf(value) {
  const amount = Number(value || 0);
  return Number.isFinite(amount) ? amount : 0;
}

// Công nợ đi theo trạng thái Deal, để người dùng không phải đổi trạng thái từng dòng:
// Deal từ "Đã cọc / Đặt nguồn hàng" trở đi là tự tính nợ. Trạng thái của dòng chỉ là
// tùy chọn, dùng cho hai ngoại lệ: đặt NCC trước khi khách cọc, và Deal hủy khi NCC đã làm.
//
// "payable": tính vào công nợ.
// "pending": Deal chưa cọc, mới dự kiến, chưa tính.
// "excluded": Deal đã hủy và NCC chưa giao/làm, không tính.
function sourcingLineState(line, order) {
  const status = String(line?.status || "").trim();
  if (order?.status === CANCELLED_ORDER_STATUS) {
    return FULFILLED_LINE_STATUSES.has(status) ? "payable" : "excluded";
  }
  if (COMMITTED_ORDER_STATUSES.has(order?.status)) return "payable";
  return status && status !== PENDING_LINE_STATUS ? "payable" : "pending";
}

function normalizeVendorPayment(payment, index = 0) {
  const type = VENDOR_PAYMENT_TYPE_IDS.has(payment?.type) ? payment.type : "thanh_toan";
  return {
    id: payment?.id || `vpay_${String(index + 1).padStart(4, "0")}`,
    vendor_id: payment?.vendor_id || "",
    type,
    date: String(payment?.date || "").slice(0, 10),
    amount: amountOf(payment?.amount),
    method: type === "no_dau_ky" ? "" : (payment?.method || VENDOR_PAYMENT_METHODS[0]),
    note: String(payment?.note || ""),
    created_at: payment?.created_at || new Date().toISOString(),
    created_by: payment?.created_by || "",
  };
}

function emptyLedger() {
  return {
    payable: 0,
    paid: 0,
    balance: 0,
    pending: 0,
    order_count: 0,
    last_payment_date: "",
    entries: [],
    pending_lines: [],
  };
}

const ENTRY_ORDER = { opening: 0, charge: 1, refund: 2, payment: 3 };

function buildVendorLedgers(data) {
  const ordersById = new Map((data.orders || []).map((order) => [order.id, order]));
  const ledgers = Object.fromEntries((data.vendors || []).map((vendor) => [vendor.id, emptyLedger()]));
  const orderIdsByVendor = new Map();

  (data.order_sourcing_lines || []).forEach((line) => {
    const ledger = ledgers[line.vendor_id];
    if (!ledger) return;
    const order = ordersById.get(line.order_id) || null;
    if (!orderIdsByVendor.has(line.vendor_id)) orderIdsByVendor.set(line.vendor_id, new Set());
    orderIdsByVendor.get(line.vendor_id).add(line.order_id);

    const state = sourcingLineState(line, order);
    const base = {
      line_id: line.id || "",
      order_id: line.order_id || "",
      order_code: order?.order_code || "",
      order_status: order?.status || "",
      order_cancelled: order?.status === CANCELLED_ORDER_STATUS,
      date: String(order?.date_order || "").slice(0, 10),
      material: line.material || "",
      status: line.status || "",
      amount: amountOf(line.cost),
    };
    if (state === "payable") ledger.entries.push({ kind: "charge", ...base });
    if (state === "pending") ledger.pending_lines.push(base);
  });

  (data.vendor_payments || []).forEach((payment) => {
    const ledger = ledgers[payment.vendor_id];
    if (!ledger) return;
    const kind = payment.type === "no_dau_ky" ? "opening" : payment.type === "hoan_tien" ? "refund" : "payment";
    ledger.entries.push({
      kind,
      payment_id: payment.id,
      date: String(payment.date || "").slice(0, 10),
      amount: amountOf(payment.amount),
      method: payment.method || "",
      note: payment.note || "",
    });
  });

  Object.entries(ledgers).forEach(([vendorId, ledger]) => {
    ledger.entries.sort((a, b) => a.date.localeCompare(b.date) || ENTRY_ORDER[a.kind] - ENTRY_ORDER[b.kind]);
    let balance = 0;
    ledger.entries.forEach((entry) => {
      if (entry.kind === "charge" || entry.kind === "opening") {
        ledger.payable += entry.amount;
        balance += entry.amount;
      } else if (entry.kind === "refund") {
        ledger.paid -= entry.amount;
        balance += entry.amount;
      } else {
        ledger.paid += entry.amount;
        balance -= entry.amount;
        if (entry.date > ledger.last_payment_date) ledger.last_payment_date = entry.date;
      }
      entry.balance = balance;
    });
    ledger.balance = balance;
    ledger.pending = ledger.pending_lines.reduce((total, line) => total + line.amount, 0);
    ledger.order_count = orderIdsByVendor.get(vendorId)?.size || 0;
  });

  return ledgers;
}

export {
  VENDOR_PAYMENT_METHODS,
  VENDOR_PAYMENT_TYPES,
  VENDOR_PAYMENT_TYPE_IDS,
  buildVendorLedgers,
  normalizeVendorPayment,
  sourcingLineState,
};
