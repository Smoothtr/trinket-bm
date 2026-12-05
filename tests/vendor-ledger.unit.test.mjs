import assert from "node:assert/strict";
import test from "node:test";
import { buildVendorLedgers, normalizeVendorPayment, sourcingLineState } from "../lib/vendor-ledger.mjs";
import { authorizeApiRequest } from "../lib/auth.mjs";
import { buildBootstrapPayload, normalizeData } from "../server.mjs";

function fixture() {
  return {
    vendors: [
      { id: "ven_a", name: "Anh Hào" },
      { id: "ven_b", name: "Luxury Gems" },
      { id: "ven_c", name: "ITC In" },
    ],
    orders: [
      { id: "ord_1", order_code: "TRK-2026-0001", status: "hoan_tat", date_order: "2026-11-01" },
      { id: "ord_2", order_code: "TRK-2026-0002", status: "cho_coc", date_order: "2026-11-10" },
      { id: "ord_3", order_code: "TRK-2026-0003", status: "huy_hoan", date_order: "2026-11-15" },
    ],
    order_sourcing_lines: [
      { id: "src_1", order_id: "ord_1", vendor_id: "ven_a", material: "Bạc 925", cost: 2_000_000, status: "Hoàn tất" },
      { id: "src_2", order_id: "ord_2", vendor_id: "ven_a", material: "Vàng 14K", cost: 3_000_000, status: "Đã đặt" },
      { id: "src_3", order_id: "ord_2", vendor_id: "ven_a", material: "Mạ", cost: 500_000, status: "Dự kiến" },
      { id: "src_4", order_id: "ord_3", vendor_id: "ven_a", material: "Đá hủy", cost: 900_000, status: "Đã đặt" },
      { id: "src_5", order_id: "ord_3", vendor_id: "ven_b", material: "Đá đã nhận", cost: 700_000, status: "Đã nhận" },
      { id: "src_6", order_id: "ord_1", vendor_id: "", material: "Không NCC", cost: 100_000, status: "Hoàn tất" },
    ],
    vendor_payments: [
      { id: "vpay_1", vendor_id: "ven_a", type: "thanh_toan", date: "2026-11-05", amount: 1_500_000, method: "Chuyển khoản" },
      { id: "vpay_2", vendor_id: "ven_a", type: "no_dau_ky", date: "2026-10-01", amount: 400_000 },
      { id: "vpay_3", vendor_id: "ven_a", type: "hoan_tien", date: "2026-11-20", amount: 200_000, method: "Tiền mặt" },
      { id: "vpay_4", vendor_id: "ven_c", type: "thanh_toan", date: "2026-11-02", amount: 300_000, method: "Tiền mặt" },
    ].map(normalizeVendorPayment),
  };
}

test("công nợ đi theo trạng thái Deal, không bắt đổi trạng thái từng dòng", () => {
  // Deal chưa cọc: chưa tính, trừ khi dòng được đánh dấu đã đặt NCC.
  for (const orderStatus of ["tu_van", "cho_coc"]) {
    assert.equal(sourcingLineState({ status: "Dự kiến" }, { status: orderStatus }), "pending");
    assert.equal(sourcingLineState({ status: "" }, { status: orderStatus }), "pending");
    assert.equal(sourcingLineState({ status: "Đã đặt" }, { status: orderStatus }), "payable");
  }
  // Deal đã cọc trở đi: tự tính, kể cả dòng vẫn để "Dự kiến".
  for (const orderStatus of ["dat_nguon", "san_xuat", "cho_giao", "dang_giao", "hoan_tat"]) {
    assert.equal(sourcingLineState({ status: "Dự kiến" }, { status: orderStatus }), "payable");
    assert.equal(sourcingLineState({ status: "" }, { status: orderStatus }), "payable");
  }
  // Deal hủy: chỉ giữ nợ khi NCC đã giao hoặc đã làm.
  assert.equal(sourcingLineState({ status: "Đã đặt" }, { status: "huy_hoan" }), "excluded");
  assert.equal(sourcingLineState({ status: "Dự kiến" }, { status: "huy_hoan" }), "excluded");
  assert.equal(sourcingLineState({ status: "Đã nhận" }, { status: "huy_hoan" }), "payable");
});

test("công nợ NCC = nợ đầu kỳ + phát sinh − đã trả + hoàn tiền", () => {
  const ledgers = buildVendorLedgers(fixture());
  const hao = ledgers.ven_a;
  assert.equal(hao.payable, 400_000 + 2_000_000 + 3_000_000);
  assert.equal(hao.paid, 1_500_000 - 200_000);
  assert.equal(hao.balance, 4_100_000);
  assert.equal(hao.pending, 500_000);
  assert.equal(hao.pending_lines.length, 1);
  assert.equal(hao.order_count, 3);
  assert.equal(hao.last_payment_date, "2026-11-05");
  assert.deepEqual(hao.entries.map((entry) => entry.kind), ["opening", "charge", "payment", "charge", "refund"]);
  assert.deepEqual(hao.entries.map((entry) => entry.balance), [400_000, 2_400_000, 900_000, 3_900_000, 4_100_000]);
});

test("deal hủy vẫn tính nợ khi NCC đã giao, và trả trước cho số dư âm", () => {
  const ledgers = buildVendorLedgers(fixture());
  assert.equal(ledgers.ven_b.balance, 700_000);
  assert.equal(ledgers.ven_b.entries[0].order_cancelled, true);
  assert.equal(ledgers.ven_c.payable, 0);
  assert.equal(ledgers.ven_c.balance, -300_000);
});

test("giao dịch của NCC đã bị xóa không làm hỏng sổ", () => {
  const data = fixture();
  data.vendor_payments.push(normalizeVendorPayment({ id: "vpay_x", vendor_id: "ven_gone", amount: 1 }));
  assert.deepEqual(Object.keys(buildVendorLedgers(data)).sort(), ["ven_a", "ven_b", "ven_c"]);
});

test("Sale không nhận dữ liệu công nợ NCC, Vận hành và Kế toán thì có", () => {
  const data = normalizeData({
    schema_version: 4,
    customers: [],
    products: [],
    payments: [],
    shipments: [],
    ...fixture(),
  });
  const sale = buildBootstrapPayload(data, "sale");
  assert.deepEqual(sale.vendor_payments, []);
  assert.deepEqual(sale.vendor_ledgers, {});
  for (const role of ["admin", "accounting", "ops"]) {
    const payload = buildBootstrapPayload(data, role);
    assert.equal(payload.vendor_ledgers.ven_a.balance, 4_100_000);
    assert.equal(payload.vendor_payments.length, 4);
  }
});

test("chỉ Admin và Kế toán được ghi giao dịch NCC", () => {
  const status = (role, method, pathname) => {
    try {
      authorizeApiRequest({ method, user: { uid: role, role } }, pathname);
      return 200;
    } catch (error) {
      return error.statusCode;
    }
  };
  for (const [method, pathname] of [["POST", "/api/vendor-payments"], ["PATCH", "/api/vendor-payments/vpay_1"], ["DELETE", "/api/vendor-payments/vpay_1"]]) {
    assert.equal(status("admin", method, pathname), 200);
    assert.equal(status("accounting", method, pathname), 200);
    assert.equal(status("ops", method, pathname), 403);
    assert.equal(status("sale", method, pathname), 403);
  }
  assert.equal(status("accounting", "PATCH", "/api/vendors/ven_a"), 403);
});
