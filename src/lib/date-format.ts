type DateInput = Date | string | null | undefined;

const formatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function parts(value: DateInput) {
  if (!value) return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-");
    return { day, month, year, hour: "00", minute: "00", second: "00" };
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    formatter.formatToParts(date).find((part) => part.type === type)?.value ?? "";
  return { day: get("day"), month: get("month"), year: get("year"), hour: get("hour"), minute: get("minute"), second: get("second") };
}

/** Hiển thị ngày dd/MM/yyyy (giờ Việt Nam). */
export function formatDate(value: DateInput, fallback = ""): string {
  const p = parts(value);
  return p ? `${p.day}/${p.month}/${p.year}` : fallback;
}

/** Hiển thị ngày giờ dd/MM/yyyy HH:mm (giờ Việt Nam); withSeconds thêm :ss. */
export function formatDateTime(value: DateInput, fallback = "", withSeconds = false): string {
  const p = parts(value);
  if (!p) return fallback;
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}${withSeconds ? `:${p.second}` : ""}`;
}
