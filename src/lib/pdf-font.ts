import { readFile } from "node:fs/promises";
import { join } from "node:path";

const FONT_PATH = join(process.cwd(), "public", "fonts", "DejaVuSans.ttf");

let fontBytes: Promise<Buffer> | undefined;

export function getPdfFontBytes(): Promise<Buffer> {
  fontBytes ??= readFile(FONT_PATH);
  return fontBytes;
}

const RECEIPT_FONT_PATHS = {
  regular: join(process.cwd(), "public", "fonts", "SourceSans3-Regular.ttf"),
  bold: join(process.cwd(), "public", "fonts", "SourceSans3-Bold.ttf"),
  italic: join(process.cwd(), "public", "fonts", "SourceSans3-Italic.ttf"),
  serifBold: join(process.cwd(), "public", "fonts", "SourceSerif4-Bold.ttf"),
};

type ReceiptFonts = Record<keyof typeof RECEIPT_FONT_PATHS, Buffer>;

let receiptFontBytes: Promise<ReceiptFonts> | undefined;

export function getReceiptFontBytes(): Promise<ReceiptFonts> {
  receiptFontBytes ??= Promise.all([
    readFile(RECEIPT_FONT_PATHS.regular),
    readFile(RECEIPT_FONT_PATHS.bold),
    readFile(RECEIPT_FONT_PATHS.italic),
    readFile(RECEIPT_FONT_PATHS.serifBold),
  ]).then(([regular, bold, italic, serifBold]) => ({ regular, bold, italic, serifBold }));
  return receiptFontBytes;
}
