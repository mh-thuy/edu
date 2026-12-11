import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { buildAttendanceExportExcel } from "@/modules/attendance/services/attendance-export-excel.service";

async function main() {
  const buffer = await buildAttendanceExportExcel([
    {
      subjectName: "Toán",
      sessions: [
        { sessionAt: new Date("2026-11-02T01:30:00.000Z"), records: [
          { studentCode: "HV002", studentName: "Trần An", status: "ABSENT" },
          { studentCode: "HV001", studentName: "Nguyễn Bình", status: "PRESENT" },
        ] },
        { sessionAt: new Date("2026-11-02T09:30:00.000Z"), records: [
          { studentCode: "HV001", studentName: "Nguyễn Bình", status: "ABSENT" },
        ] },
      ],
    },
    {
      subjectName: "Toán",
      sessions: [{ sessionAt: new Date("2026-11-03T01:30:00.000Z"), records: [
        { studentCode: "HV003", studentName: "Lê Chi", status: "PRESENT" },
      ] }],
    },
  ]);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ["Toán", "Toán (2)"]);
  assert.equal(workbook.worksheets[0]?.getCell("C1").value, "Buổi 1 · 02/11/2026 08:30");
  assert.equal(workbook.worksheets[0]?.getCell("C2").value, "Có mặt");
  assert.equal(workbook.worksheets[0]?.getCell("D2").value, "Vắng");
  assert.equal(workbook.worksheets[0]?.getCell("C3").value, "Vắng");
  assert.equal(workbook.worksheets[0]?.getCell("D3").value, null);
  console.log("Attendance Excel export self-check passed");
}

void main();
