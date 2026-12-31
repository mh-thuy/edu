import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { periodOrdinal, shortClassName } from "../src/modules/finance/payments/services/receipt-pdf-data";
import { renderReceiptPdf, type ReceiptPdfData } from "../src/modules/finance/payments/services/receipt-pdf-layout";

assert.equal(shortClassName("ANH VĂN 7A5"), "7A5");
assert.equal(shortClassName("HOÁ 7A1-7A7"), "7A1-7A7");
assert.equal(shortClassName("HUỶ BỎ"), "HUỶ BỎ");

const periods = [
  { billingYear: 2027, billingMonth: 1 },
  { billingYear: 2026, billingMonth: 11 },
  { billingYear: 2026, billingMonth: 9 },
  { billingYear: 2026, billingMonth: 11 },
];
assert.equal(periodOrdinal(periods, { billingYear: 2026, billingMonth: 11 }), 2);
assert.equal(periodOrdinal(periods, { billingYear: 2027, billingMonth: 1 }), 3);
assert.equal(periodOrdinal(periods, { billingYear: 2026, billingMonth: 10 }), null);

const fee = (month: number, content = "Học phí Anh Văn 7A5") => ({
  period: `2026-${String(month).padStart(2, "0")}`,
  ordinal: month - 8,
  content,
  amount: 390000,
  adjustments: [] as Array<{ label: string; amount: number }>,
});
const base: ReceiptPdfData = {
  receiptNo: "BRC-PB-20261222-114300",
  collectedAt: new Date("2026-12-22T03:00:00Z"),
  studentName: "Nguyễn Gia Hân",
  classNames: ["7A5"],
  subjects: ["Anh Văn 7A5"],
  fees: [fee(11), fee(12)],
  amount: 780000,
  isPartial: false,
};
const many = (count: number) => Array.from({ length: count }, (_, index) => fee(9 + (index % 4)));

// Đặt RECEIPT_PDF_OUT=<thư mục> để lưu các mẫu và xem bằng mắt.
const cases: Array<[name: string, data: ReceiptPdfData, pages: number]> = [
  ["sample", base, 1],
  ["partial", { ...base, fees: [{ ...fee(12), amount: 100000 }], amount: 100000, isPartial: true }, 1],
  ["long", {
    ...base,
    receiptNo: "REC-PB-20261222-114300-001",
    studentName: "Nguyễn Hoàng Phương Khánh Quỳnh Trâm Anh Thư",
    classNames: ["7A1-7A7", "7A5"],
    subjects: ["ANH VĂN 7A1-7A7", "TOÁN 7A5", "HOÁ 7A1-7A7", "VĂN 7A5"],
    fees: [
      { ...fee(12, "Học phí ANH VĂN 7A1-7A7, TOÁN 7A5"), adjustments: [{ label: "Giảm giá", amount: -50000 }, { label: "Phụ thu", amount: 20000 }] },
      fee(12, "Học phí HOÁ 7A1-7A7"),
      { ...fee(12, "Học phí VĂN 7A5"), ordinal: null },
    ],
    amount: 12780000,
  }, 1],
  ["eight", { ...base, fees: many(8), amount: 3120000 }, 1],
  ["thirty", { ...base, fees: many(30), amount: 11700000 }, 2],
];

async function run() {
  const output = process.env.RECEIPT_PDF_OUT;
  if (output) await mkdir(output, { recursive: true });
  for (const [name, data, pages] of cases) {
    const pdf = await renderReceiptPdf(data);
    if (output) await writeFile(join(output, `${name}.pdf`), pdf);
    const document = await PDFDocument.load(pdf);
    assert.equal(document.getPageCount(), pages, name);
    const { width, height } = document.getPage(0).getSize();
    assert.deepEqual([width, height], [419.53, 595.28]);
  }
  console.log("receipt-pdf: OK");
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
