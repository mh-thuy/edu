import { formatDate } from "@/lib/date-format";
import { PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { getReceiptFontBytes } from "@/lib/pdf-font";

const CENTER_NAME = "TRUNG TÂM BDVH & LTĐH TRÍ NHÂN";
const CENTER_SLOGAN = "GIÁO VIÊN TẬN TÂM - HỌC SINH CHẤT LƯỢNG";

// Bố cục vẽ theo hệ tọa độ thiết kế rộng 595, gốc ở góc trên bên trái, rồi thu về khổ A5.
const A5_PAGE_SIZE: [number, number] = [419.53, 595.28];
const WIDTH = 595;
const SCALE = A5_PAGE_SIZE[0] / WIDTH;
const HEIGHT = A5_PAGE_SIZE[1] / SCALE;

const NAVY = rgb(0.063, 0.2, 0.365);
const INK = rgb(0.075, 0.13, 0.27);
const GOLD = rgb(0.8, 0.6, 0.22);
const GOLD_LIGHT = rgb(0.93, 0.78, 0.42);
const GOLD_TEXT = rgb(0.98, 0.86, 0.5);
const RED = rgb(0.7, 0.07, 0.12);
const GREEN = rgb(0.16, 0.55, 0.23);
const CREAM = rgb(0.996, 0.984, 0.953);
const CREAM_DARK = rgb(0.98, 0.918, 0.757);
const WHITE = rgb(1, 1, 1);

const ICON_PERSON =
  "M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4m0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4";
const ICON_SCHOOL = "M5 13.18v4L12 21l7-3.82v-4L12 17zM12 3 1 9l11 6 9-4.91V17h2V9z";
const ICON_BOOK =
  "M21 5c-1.11-.35-2.33-.5-3.5-.5-1.95 0-4.05.4-5.5 1.5-1.45-1.1-3.55-1.5-5.5-1.5S2.45 4.9 1 6v14.65c0 .25.25.5.5.5.1 0 .15-.05.25-.05C3.1 20.45 5.05 20 6.5 20c1.95 0 4.05.4 5.5 1.5 1.35-.85 3.8-1.5 5.5-1.5 1.65 0 3.35.3 4.75 1.05.1.05.15.05.25.05.25 0 .5-.25.5-.5V6c-.6-.45-1.25-.75-2-1m0 13.5c-1.1-.35-2.3-.5-3.5-.5-1.7 0-4.15.65-5.5 1.5V8c1.35-.85 3.8-1.5 5.5-1.5 1.2 0 2.4.15 3.5.5z";
const ICON_CALENDAR =
  "M19 4h-1V2h-2v2H8V2H6v2H5c-1.11 0-1.99.9-1.99 2L3 20c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2m0 16H5V10h14zm0-12H5V6h14zM9 14H7v-2h2zm4 0h-2v-2h2zm4 0h-2v-2h2zm-8 4H7v-2h2zm4 0h-2v-2h2zm4 0h-2v-2h2z";
const ICON_CHECK = "M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z";
const ICON_STAR =
  "M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z";
// Sách mở, tâm gáy sách tại (0, 0), rộng 88.
const OPEN_BOOK = [
  "M-1 0C-9 -7 -24 -9 -44 -4L-36 -21L-33 -21L-37 -9C-22 -12 -9 -10 -1 -4Z",
  "M1 0C9 -7 24 -9 44 -4L36 -21L33 -21L37 -9C22 -12 9 -10 1 -4Z",
  "M-1 -6C-9 -12 -21 -14 -34 -12L-28 -28C-16 -30 -7 -28 -1 -22Z",
  "M1 -6C9 -12 21 -14 34 -12L28 -28C16 -30 7 -28 1 -22Z",
];

export type ReceiptPdfFee = {
  period: string;
  ordinal: number | null;
  content: string;
  amount: number;
  adjustments: Array<{ label: string; amount: number }>;
};

export type ReceiptPdfData = {
  receiptNo: string;
  collectedAt: Date;
  studentName: string;
  classNames: string[];
  subjects: string[];
  fees: ReceiptPdfFee[];
  amount: number;
  isPartial: boolean;
};

const money = (value: number) => `${new Intl.NumberFormat("vi-VN").format(value)} VNĐ`;

const roundedRect = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}H${x + r}Q${x} ${y + h} ${x} ${y + h - r}V${y + r}Q${x} ${y} ${x + r} ${y}Z`;

/** Nối tên bằng khoảng trắng không ngắt bên trong để chỉ xuống dòng giữa các tên. */
const joinNames = (names: string[]) =>
  names.map((name) => name.replace(/\s+/g, "\u00a0")).join(", ");

/** Khung góc lõm. */
const notchedFrame = (inset: number, r: number) => {
  const right = WIDTH - inset;
  const bottom = HEIGHT - inset;
  return `M${inset + r} ${inset}H${right - r}Q${right - r} ${inset + r} ${right} ${inset + r}V${bottom}H${inset}V${inset + r}Q${inset + r} ${inset + r} ${inset + r} ${inset}Z`;
};

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/ +/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && font.widthOfTextAtSize(next, size) > maxWidth) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

const TABLE_LEFT = 32;
const TABLE_RIGHT = WIDTH - 32;
const PERIOD_LEFT = 80;
const CONTENT_LEFT = 240;
const AMOUNT_LEFT = 420;
// Số tiền từng dòng và tổng cộng dùng chung cột, cùng canh phải tại đây.
const AMOUNT_RIGHT = TABLE_RIGHT - 14;
const AMOUNT_WIDTH = AMOUNT_RIGHT - AMOUNT_LEFT - 8;
const CONTENT_WIDTH = AMOUNT_LEFT - CONTENT_LEFT - 16;
const COLUMN_HEADERS = [
  { label: "STT", center: (TABLE_LEFT + PERIOD_LEFT) / 2 },
  { label: "KỲ HỌC", center: (PERIOD_LEFT + CONTENT_LEFT) / 2 },
  { label: "NỘI DUNG THU", center: (CONTENT_LEFT + AMOUNT_LEFT) / 2 },
  { label: "SỐ TIỀN", center: (AMOUNT_LEFT + TABLE_RIGHT) / 2 },
];
const TABLE_HEADER_HEIGHT = 32;
const TOTAL_HEIGHT = 42;
const CONTENT_SIZE = 13;
const CONTENT_LINE = 16;
const ADJUSTMENT_LINE = 14;
const CONTINUATION_TOP = 90;
const CONTENT_BOTTOM = HEIGHT - 62;
// Tổng cộng + dấu xác nhận + lời cảm ơn + họa tiết cuối.
const CLOSING_HEIGHT = TOTAL_HEIGHT + 156;

export async function renderReceiptPdf(data: ReceiptPdfData) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const bytes = await getReceiptFontBytes();
  const regular = await pdf.embedFont(bytes.regular, { subset: true });
  const bold = await pdf.embedFont(bytes.bold, { subset: true });
  const italic = await pdf.embedFont(bytes.italic, { subset: true });
  const serif = await pdf.embedFont(bytes.serifBold, { subset: true });

  let page: PDFPage;
  const path = (
    d: string,
    options: { fill?: RGB; stroke?: RGB; width?: number; x?: number; y?: number; scale?: number },
  ) => {
    const scale = options.scale ?? 1;
    page.drawSvgPath(d, {
      x: (options.x ?? 0) * SCALE,
      y: (HEIGHT - (options.y ?? 0)) * SCALE,
      scale: SCALE * scale,
      color: options.fill,
      borderColor: options.stroke,
      borderWidth: options.stroke ? (options.width ?? 1) / scale : 0,
    });
  };
  const fit = (text: string, font: PDFFont, size: number, maxWidth: number) =>
    Math.min(size, (size * maxWidth) / font.widthOfTextAtSize(text, size));
  const text = (
    value: string,
    x: number,
    y: number,
    options: {
      font?: PDFFont;
      size?: number;
      color?: RGB;
      align?: "left" | "center" | "right";
      maxWidth?: number;
    } = {},
  ) => {
    const font = options.font ?? regular;
    const content = value.normalize("NFC");
    const size = fit(content, font, options.size ?? CONTENT_SIZE, options.maxWidth ?? WIDTH);
    const width = font.widthOfTextAtSize(content, size);
    const offset = options.align === "center" ? width / 2 : options.align === "right" ? width : 0;
    page.drawText(content, {
      x: (x - offset) * SCALE,
      y: (HEIGHT - y) * SCALE,
      size: size * SCALE,
      font,
      color: options.color ?? INK,
    });
  };
  const line = (x1: number, y1: number, x2: number, y2: number, width = 0.8) =>
    page.drawLine({
      start: { x: x1 * SCALE, y: (HEIGHT - y1) * SCALE },
      end: { x: x2 * SCALE, y: (HEIGHT - y2) * SCALE },
      thickness: width * SCALE,
      color: GOLD,
    });
  const openBook = (x: number, y: number, scale: number, fill: RGB) => {
    for (const d of OPEN_BOOK) path(d, { x, y, scale, fill });
  };

  const addPage = () => {
    page = pdf.addPage(A5_PAGE_SIZE);
    path(`M0 0H${WIDTH}V${HEIGHT}H0Z`, { fill: CREAM });
    path(notchedFrame(9, 20), { stroke: GOLD, width: 1.6 });
    path(notchedFrame(14, 20), { stroke: GOLD, width: 0.7 });
    // Dải sóng chân trang.
    const base = HEIGHT - 9;
    const wave = (edge: number, middle: number) =>
      `M9 ${base - edge}Q${WIDTH / 2} ${base + middle} ${WIDTH - 9} ${base - edge}V${base}H9Z`;
    path(wave(54, 38), { fill: GOLD_LIGHT });
    path(wave(48, 38), { fill: GOLD });
    path(wave(38, 34), { fill: NAVY });
  };

  const laurel = (x: number, y: number, direction: 1 | -1) => {
    // direction = 1: nhánh bên trái, cong về phía ngoài.
    const leaf = "M0 0C-4 -3 -5 -8 -2 -12C3 -9 4 -4 0 0Z";
    const point = (t: number) => ({
      px: x - direction * 17 * Math.sin(t * Math.PI * 0.62),
      py: y - 36 * t,
    });
    const rotate = (angle: number, px: number, py: number) =>
      leaf.replace(/(-?\d+) (-?\d+)/g, (_match, a: string, b: string) => {
        const lx = Number(a);
        const ly = Number(b);
        return `${(px + lx * Math.cos(angle) - ly * Math.sin(angle)).toFixed(2)} ${(py + lx * Math.sin(angle) + ly * Math.cos(angle)).toFixed(2)}`;
      });
    for (let index = 0; index < 6; index += 1) {
      const { px, py } = point(index / 6);
      const lean = direction * (-0.75 + index * 0.2);
      path(rotate(lean - 0.65, px, py), { fill: GOLD });
      path(rotate(lean + 0.65, px, py), { fill: GOLD });
    }
    const tip = point(1);
    path(rotate(direction * 0.5, tip.px, tip.py + 3), { fill: GOLD });
  };

  const drawFirstHeader = () => {
    const cx = WIDTH / 2;
    path(ICON_STAR, { x: cx - 11, y: 22, scale: 0.92, fill: GOLD });
    path(ICON_STAR, { x: cx - 30, y: 32, scale: 0.58, fill: GOLD });
    path(ICON_STAR, { x: cx + 16, y: 32, scale: 0.58, fill: GOLD });
    openBook(cx, 76, 1, NAVY);
    laurel(cx - 56, 72, 1);
    laurel(cx + 56, 72, -1);
    text(CENTER_NAME, cx, 107, { font: serif, size: 27, align: "center", maxWidth: 500, color: NAVY });
    const sloganWidth = regular.widthOfTextAtSize(CENTER_SLOGAN, 14);
    text(CENTER_SLOGAN, cx, 129, { size: 14, align: "center" });
    line(42, 124.5, cx - sloganWidth / 2 - 10, 124.5, 1.2);
    line(cx + sloganWidth / 2 + 10, 124.5, WIDTH - 42, 124.5, 1.2);

    path(roundedRect(68, 152, WIDTH - 136, 54, 26), { fill: NAVY, stroke: GOLD, width: 2.2 });
    path(roundedRect(71.5, 155.5, WIDTH - 143, 47, 23), { stroke: GOLD_LIGHT, width: 0.6 });
    text("BIÊN LAI THU HỌC PHÍ", cx, 189, { font: serif, size: 29, align: "center", color: GOLD_TEXT });

    const infoWidth = 200;
    const labelX = 64;
    const valueX = 144;
    path(ICON_PERSON, { x: 34, y: 225, scale: 0.92, fill: NAVY });
    text("Học viên:", labelX, 242, { font: bold, size: 15.5 });
    text(data.studentName, valueX, 242, { font: serif, size: 21, color: RED, maxWidth: WIDTH - 40 - valueX });

    let y = 271;
    const infoRow = (icon: string, label: string, value: string) => {
      path(icon, { x: 34, y: y - 16, scale: 0.92, fill: NAVY });
      text(label, labelX, y, { font: bold, size: 15.5 });
      const singleLine = regular.widthOfTextAtSize(value, 16) <= infoWidth;
      const size = singleLine ? 16 : 13;
      const lines = wrapText(value, regular, size, infoWidth);
      lines.forEach((item, index) =>
        text(item, valueX, y + index * 16, { size, maxWidth: infoWidth }),
      );
      y += 29 + (lines.length - 1) * 16;
    };
    infoRow(ICON_SCHOOL, "Lớp:", joinNames(data.classNames));
    infoRow(ICON_BOOK, "Môn học:", joinNames(data.subjects));

    path(roundedRect(356, 254, WIDTH - 36 - 356, 56, 8), { stroke: GOLD, width: 0.9 });
    text(`Số biên lai: ${data.receiptNo}`, 367, 277, { size: 14, maxWidth: 182 });
    path(ICON_CALENDAR, { x: 366, y: 285, scale: 0.72, fill: NAVY });
    text(`Ngày thu: ${formatDate(data.collectedAt)}`, 389, 299, { size: 14 });
    return Math.max(y, 329);
  };

  const drawContinuationHeader = () => {
    text("BIÊN LAI THU HỌC PHÍ (TIẾP)", WIDTH / 2, 52, { font: serif, size: 19, align: "center", color: NAVY });
    text(`${data.receiptNo} · ${data.studentName}`, WIDTH / 2, 72, { size: 12, align: "center", maxWidth: 480 });
    return CONTINUATION_TOP;
  };

  const rows = data.fees.map((fee, index) => {
    const lines = wrapText(fee.content, regular, CONTENT_SIZE, CONTENT_WIDTH);
    const textHeight = lines.length * CONTENT_LINE + fee.adjustments.length * ADJUSTMENT_LINE;
    return { fee, index, lines, textHeight };
  });
  type Row = (typeof rows)[number];

  const drawTable = (top: number, pageRows: Row[], padding: number, withTotal: boolean) => {
    const bodyBottom =
      top + TABLE_HEADER_HEIGHT + pageRows.reduce((sum, row) => sum + row.textHeight + padding, 0);
    const bottom = bodyBottom + (withTotal ? TOTAL_HEIGHT : 0);
    const r = 9;
    path(roundedRect(TABLE_LEFT, top, TABLE_RIGHT - TABLE_LEFT, bottom - top, r), { fill: WHITE });
    path(
      `M${TABLE_LEFT} ${top + TABLE_HEADER_HEIGHT}V${top + r}Q${TABLE_LEFT} ${top} ${TABLE_LEFT + r} ${top}H${TABLE_RIGHT - r}Q${TABLE_RIGHT} ${top} ${TABLE_RIGHT} ${top + r}V${top + TABLE_HEADER_HEIGHT}Z`,
      { fill: NAVY },
    );
    COLUMN_HEADERS.forEach(({ label, center }) =>
      text(label, center, top + 21, {
        font: bold, size: 13.5, align: "center", color: WHITE,
      }),
    );

    let y = top + TABLE_HEADER_HEIGHT;
    pageRows.forEach((row, rowIndex) => {
      const height = row.textHeight + padding;
      const middle = y + height / 2 + 4.5;
      if (rowIndex > 0) line(TABLE_LEFT, y, TABLE_RIGHT, y);
      text(String(row.index + 1), (TABLE_LEFT + PERIOD_LEFT) / 2, middle, { align: "center", size: 14 });

      const period = `Kỳ ${row.fee.period}`;
      const ordinal = row.fee.ordinal ? ` (Lần thứ ${row.fee.ordinal})` : "";
      const periodWidth = regular.widthOfTextAtSize(period, 14);
      const startX =
        (PERIOD_LEFT + CONTENT_LEFT - periodWidth - (ordinal ? bold.widthOfTextAtSize(ordinal, 14) : 0)) / 2;
      text(period, startX, middle, { size: 14 });
      if (ordinal) text(ordinal, startX + periodWidth, middle, { font: bold, size: 14 });

      let lineY = y + padding / 2 + 12.5;
      const contentX = (CONTENT_LEFT + AMOUNT_LEFT) / 2;
      for (const item of row.lines) {
        text(item, contentX, lineY, { align: "center", maxWidth: CONTENT_WIDTH });
        lineY += CONTENT_LINE;
      }
      for (const adjustment of row.fee.adjustments) {
        const sign = adjustment.amount < 0 ? "-" : "+";
        text(`${adjustment.label}: ${sign}${money(Math.abs(adjustment.amount))}`, contentX, lineY - 1, {
          font: italic, size: 11, align: "center",
        });
        lineY += ADJUSTMENT_LINE;
      }
      text(money(row.fee.amount), AMOUNT_RIGHT, middle, { align: "right", size: 14, maxWidth: AMOUNT_WIDTH });
      y += height;
    });
    for (const x of [PERIOD_LEFT, CONTENT_LEFT, AMOUNT_LEFT]) line(x, top, x, bodyBottom);

    if (withTotal) {
      path(
        `M${TABLE_LEFT} ${bodyBottom}H${TABLE_RIGHT}V${bottom - r}Q${TABLE_RIGHT} ${bottom} ${TABLE_RIGHT - r} ${bottom}H${TABLE_LEFT + r}Q${TABLE_LEFT} ${bottom} ${TABLE_LEFT} ${bottom - r}Z`,
        { fill: CREAM_DARK },
      );
      line(TABLE_LEFT, bodyBottom, TABLE_RIGHT, bodyBottom);
      line(AMOUNT_LEFT, bodyBottom, AMOUNT_LEFT, bottom);
      text(data.isPartial ? "SỐ TIỀN THU LẦN NÀY" : "TỔNG CỘNG THANH TOÁN", (TABLE_LEFT + AMOUNT_LEFT) / 2, bodyBottom + 27, {
        font: serif, size: 17, align: "center", color: NAVY,
      });
      text(money(data.amount), AMOUNT_RIGHT, bodyBottom + 27.5, {
        font: serif, size: 19, align: "right", color: RED, maxWidth: AMOUNT_WIDTH,
      });
    }
    path(roundedRect(TABLE_LEFT, top, TABLE_RIGHT - TABLE_LEFT, bottom - top, r), { stroke: GOLD, width: 1 });
    return bottom;
  };

  const drawClosing = (tableBottom: number) => {
    const cx = WIDTH / 2;
    // Phần giấy còn trống được chia đều cho các khoảng cách để trang cân đối.
    const spare = Math.max(0, CONTENT_BOTTOM - tableBottom - (CLOSING_HEIGHT - TOTAL_HEIGHT));
    const gap = Math.min(36, spare / 4);
    let y = tableBottom + 18 + gap;
    path(roundedRect(128, y, WIDTH - 256, 48, 11), { fill: WHITE, stroke: RED, width: 1.4 });
    page.drawCircle({ x: 170 * SCALE, y: (HEIGHT - y - 24) * SCALE, size: 17 * SCALE, color: GREEN });
    path(ICON_CHECK, { x: 156.5, y: y + 10, scale: 1.1, fill: WHITE, stroke: WHITE, width: 1.2 });
    text("ĐÃ NHẬN THANH TOÁN", 325, y + 31, { font: serif, size: 20.5, align: "center", color: RED });
    y += 48 + 25 + gap;
    const thanks = data.isPartial
      ? ["Trung tâm xin cảm ơn Quý Phụ huynh", "đã thanh toán học phí cho học viên!"]
      : ["Trung tâm xin cảm ơn Quý Phụ huynh đã hoàn thành học phí", "đúng hạn cho học viên!"];
    for (const item of thanks) {
      text(item, cx, y, { font: italic, size: 16, align: "center" });
      y += 21;
    }
    y += 5 + gap;
    openBook(cx, y + 6, 0.52, GOLD);
    line(cx - 146, y, cx - 32, y, 1.2);
    line(cx + 32, y, cx + 146, y, 1.2);
  };

  addPage();
  let top = drawFirstHeader();
  let remaining = rows;
  for (;;) {
    const available = CONTENT_BOTTOM - top - TABLE_HEADER_HEIGHT;
    const textHeight = remaining.reduce((sum, row) => sum + row.textHeight, 0);
    const padding = Math.min(20, (available - CLOSING_HEIGHT - textHeight) / Math.max(1, remaining.length));
    if (padding >= 7) {
      drawClosing(drawTable(top, remaining, padding, true));
      break;
    }
    // Không đủ chỗ: lấp đầy trang này nhưng luôn chừa ít nhất một dòng cho trang có tổng cộng.
    let used = 0;
    let count = 0;
    for (const row of remaining.slice(0, -1)) {
      if (used + row.textHeight + 14 > available) break;
      used += row.textHeight + 14;
      count += 1;
    }
    if (count > 0) drawTable(top, remaining.slice(0, count), 14, false);
    remaining = remaining.slice(count);
    addPage();
    top = drawContinuationHeader();
  }
  return Buffer.from(await pdf.save());
}
