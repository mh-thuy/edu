import assert from "node:assert/strict";
import { formatDate, formatDateTime } from "../src/lib/date-format";

assert.equal(formatDate("2026-06-08"), "08/06/2026");
assert.equal(formatDate("2026-06-17T17:30:00Z"), "18/06/2026");
assert.equal(formatDate(new Date("2000-01-01T00:00:00.000Z")), "01/01/2000");
assert.equal(formatDate(null), "");
assert.equal(formatDate(undefined, "-"), "-");
assert.equal(formatDate("rác", "-"), "-");
assert.equal(formatDateTime("2026-06-08T03:05:00Z"), "08/06/2026 10:05");
assert.equal(formatDateTime("2026-06-17T17:30:00Z"), "18/06/2026 00:30");
assert.equal(formatDateTime(null, "-"), "-");
console.log("date-format ok");
