import { formatDateTime } from "@/lib/date-format";
import ExcelJS from "exceljs";

export type AttendanceExportSubject = {
  subjectName: string;
  sessions: {
    sessionAt: Date;
    records: { studentCode: string; studentName: string; status: "PRESENT" | "ABSENT" }[];
  }[];
};

const forbiddenSheetNameCharacters = /[\\/*?:\[\]]/g;

function getSheetName(subjectName: string, usedNames: Set<string>) {
  const baseName = subjectName.replace(forbiddenSheetNameCharacters, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31) || "Môn học";
  let name = baseName;
  let suffix = 2;
  while (usedNames.has(name.toLocaleLowerCase("vi"))) {
    const ending = ` (${suffix++})`;
    name = `${baseName.slice(0, 31 - ending.length)}${ending}`;
  }
  usedNames.add(name.toLocaleLowerCase("vi"));
  return name;
}

function formatSessionLabel(sessionAt: Date, index: number) {
  return `Buổi ${index + 1} · ${formatDateTime(sessionAt)}`;
}

export async function buildAttendanceExportExcel(subjects: AttendanceExportSubject[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const usedNames = new Set<string>();

  for (const subject of subjects) {
    const sessions = [...subject.sessions].sort((left, right) => left.sessionAt.getTime() - right.sessionAt.getTime());
    const sheet = workbook.addWorksheet(getSheetName(subject.subjectName, usedNames));
    const students = new Map<string, { name: string; statuses: Map<number, string> }>();
    sessions.forEach((session, index) => session.records.forEach((record) => {
      const student = students.get(record.studentCode) ?? { name: record.studentName, statuses: new Map<number, string>() };
      student.statuses.set(index, record.status === "PRESENT" ? "Có mặt" : "Vắng");
      students.set(record.studentCode, student);
    }));

    sheet.addRow(["Mã học viên", "Họ và tên", ...sessions.map((session, index) => formatSessionLabel(session.sessionAt, index))]);
    [...students.entries()].sort(([left], [right]) => left.localeCompare(right, "vi")).forEach(([code, student]) => {
      sheet.addRow([code, student.name, ...sessions.map((_, index) => student.statuses.get(index) ?? null)]);
    });
    sheet.getRow(1).font = { bold: true };
    sheet.getRow(1).alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    sheet.getRow(1).height = 32;
    sheet.getColumn(1).width = 18;
    sheet.getColumn(2).width = 30;
    sessions.forEach((_, index) => { sheet.getColumn(index + 3).width = 25; });
    sheet.views = [{ state: "frozen", ySplit: 1, xSplit: 2 }];
    sheet.autoFilter = { from: "A1", to: sheet.getCell(1, sessions.length + 2).address };
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
