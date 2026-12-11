import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import { accumulatePayment, type DailyPaymentReportAccumulator } from "../src/modules/finance/reports/services/daily-payment-report.service";

const D = (v: number) => new Prisma.Decimal(v);
const item = (id: string, amount: number) => ({
  amount: D(amount), itemName: id, itemType: "TUITION", unitPrice: D(amount),
  classSubject: { id, subject: { name: id }, teacher: { fullName: "GV" }, class: { code: "C", name: "Lop" } },
});
const payment = (amount: number, studentName: string, items: ReturnType<typeof item>[], month = 6) => ({
  amount: D(amount), paymentMethod: "CASH", studentName, className: "Lop", billingMonth: month, billingYear: 2026,
  fee: { originalAmount: D(100), discountAmount: D(0), additionalAmount: D(0), finalAmount: D(100), items },
});
const total = (g: Map<string, DailyPaymentReportAccumulator>) => [...g.values()].reduce((s, r) => s.plus(r.total), D(0)).toNumber();

// Lỗi 1: lệch làm tròn không được sinh dòng "Chưa phân bổ" và tổng dòng phải bằng tiền thu
{
  const g = new Map<string, DailyPaymentReportAccumulator>();
  accumulatePayment(g, payment(100, "A", [item("x", 33), item("y", 33), item("z", 34)]));
  accumulatePayment(g, payment(10, "B", [item("x", 33), item("y", 33), item("z", 34)]));
  assert.equal([...g.keys()].some((k) => k.includes("RESIDUAL")), false);
  assert.equal(total(g), 110);
}
// Lỗi 2: dòng chưa phân bổ phải gộp đủ tên học sinh và kỳ học
{
  const g = new Map<string, DailyPaymentReportAccumulator>();
  accumulatePayment(g, payment(50, "A", [], 6));
  accumulatePayment(g, payment(70, "B", [], 7));
  const row = g.get("UNALLOCATED:RESIDUAL:Lop")!;
  assert.equal(row.count, 2);
  assert.equal(row.total.toNumber(), 120);
  assert.deepEqual([...row.studentNames].sort(), ["A", "B"]);
  assert.equal(row.billingPeriods, "THÁNG 6/2026, THÁNG 7/2026");
}
// Phần chưa gắn item thật sự (lớn hơn sai số làm tròn) vẫn phải hiện
{
  const g = new Map<string, DailyPaymentReportAccumulator>();
  accumulatePayment(g, payment(100, "A", [item("x", 60)]));
  assert.equal(g.has("UNALLOCATED:RESIDUAL:Lop"), true);
  assert.equal(total(g), 100);
}
console.log("daily-payment-report ok");
