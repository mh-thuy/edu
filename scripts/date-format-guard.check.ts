import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// Ngày hiển thị phải đi qua src/lib/date-format.ts (dd/MM/yyyy). Tiền tệ vi-VN (Number/NumberFormat) được phép.
const ALLOWED = new Set(["src/lib/date-format.ts", "src/lib/vietnam-time.ts"]);
const FORBIDDEN: [RegExp, string][] = [
  [/toLocaleDateString\(/, "toLocaleDateString"],
  [/toLocaleTimeString\(/, "toLocaleTimeString"],
  [/new Date\([^)]*\)\.toLocaleString\(/, "Date.toLocaleString"],
  [/DateTimeFormat\(\s*["']vi-VN["']/, "Intl.DateTimeFormat vi-VN"],
  [/\b(dateStyle|timeStyle)\s*:/, "dateStyle/timeStyle"],
];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const violations: string[] = [];
for (const file of walk("src")) {
  if (ALLOWED.has(file)) continue;
  readFileSync(file, "utf8").split("\n").forEach((line, index) => {
    if (line.includes('month: "long"')) return; // tiêu đề tháng của lịch, không phải ngày
    for (const [pattern, label] of FORBIDDEN) {
      if (pattern.test(line)) violations.push(`${file}:${index + 1} ${label}`);
    }
  });
}

if (violations.length) {
  console.error(violations.join("\n"));
  process.exit(1);
}
console.log("date-format guard ok");
