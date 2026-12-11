"use client";

import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Checkbox,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from "@mui/material";
import { CurrencyInput } from "@/components/shared/forms/CurrencyInput";
import { DatePickerField } from "@/components/shared/forms/DatePickerField";
import { LoadingState } from "@/components/shared/feedback/LoadingState";
import { extractApiErrorMessage, unwrapApiResponse } from "@/lib/api-client";

type FeeDetail = {
  feeNo: string;
  version: number;
  originalAmount: number;
  discountAmount: number;
  additionalAmount: number;
  dueDate?: string | null;
  note?: string | null;
  paymentAllocations?: Array<{ paymentBatch: { id: string; batchNo: string } }>;
};
type BatchPeers = {
  batchNo: string;
  others: Array<{ feeNo: string; classCode: string; period: string; amount: number }>;
};
type AdjustResult = {
  cancelledBatchNo: string | null;
  newBatch: { batchNo: string } | null;
};

type BulkResult = {
  succeeded: Array<AdjustResult & { studentName: string }>;
  failed: Array<{ feeId: string; feeNo: string | null; studentName: string | null; reason: string }>;
};

// Chế độ đơn: truyền feeId. Chế độ hàng loạt: truyền bulk (classId + feeIds); ô số tiền để trống nghĩa là không đổi.
export function TuitionAdjustDialog({
  open,
  feeId,
  bulk,
  hasPendingBatch,
  onClose,
  onDone,
}: {
  open: boolean;
  feeId?: string;
  bulk?: { classId: string; feeIds: string[] };
  hasPendingBatch: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const [fee, setFee] = useState<FeeDetail | null>(null);
  const [action, setAction] = useState<"UPDATE_AMOUNT" | "EXEMPT">("UPDATE_AMOUNT");
  const [discount, setDiscount] = useState<number | null>(0);
  const [additional, setAdditional] = useState<number | null>(0);
  const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);
  const [peers, setPeers] = useState<BatchPeers | null>(null);
  const [dueDate, setDueDate] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [reissue, setReissue] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError("");
    setReason("");
    setAction("UPDATE_AMOUNT");
    setReissue(true);
    setBulkResult(null);
    setPeers(null);
    if (!feeId) {
      setFee(null);
      setDiscount(null);
      setAdditional(null);
      setDueDate("");
      setNote("");
      setLoading(false);
      return;
    }
    setLoading(true);
    void (async () => {
      try {
        const response = await fetch(`/api/tuition-fees/${feeId}`);
        if (!response.ok)
          throw new Error(await extractApiErrorMessage(response, "Không thể tải học phí"));
        const data = await unwrapApiResponse<FeeDetail>(response);
        if (cancelled) return;
        setFee(data);
        setDiscount(Number(data.discountAmount));
        setAdditional(Number(data.additionalAmount));
        setDueDate(data.dueDate?.slice(0, 10) || "");
        setNote(data.note || "");
        const batch = data.paymentAllocations?.[0]?.paymentBatch;
        if (batch) void loadPeers(batch.id, batch.batchNo, feeId);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Không thể tải học phí");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    // Các khoản khác trong cùng đợt cũng bị đổi QR; chỉ để hiển thị nên lỗi tải thì bỏ qua.
    async function loadPeers(batchId: string, batchNo: string, currentFeeId: string) {
      try {
        const response = await fetch(`/api/payment-batches/${batchId}`);
        if (!response.ok) return;
        const batch = await unwrapApiResponse<{
          allocations: Array<{
            amount: number | string;
            tuitionFee: {
              id: string;
              feeNo: string;
              billingMonth: number;
              billingYear: number;
              class: { code: string };
            };
          }>;
        }>(response);
        if (cancelled) return;
        setPeers({
          batchNo,
          others: batch.allocations
            .filter((a) => a.tuitionFee.id !== currentFeeId)
            .map((a) => ({
              feeNo: a.tuitionFee.feeNo,
              classCode: a.tuitionFee.class.code,
              period: `${String(a.tuitionFee.billingMonth).padStart(2, "0")}/${a.tuitionFee.billingYear}`,
              amount: Number(a.amount),
            })),
        });
      } catch {
        /* chỉ để hiển thị */
      }
    }
    return () => {
      cancelled = true;
    };
  }, [open, feeId]);

  async function submit() {
    if (!fee && !bulk) return;
    if (!reason.trim()) {
      setError("Lý do là bắt buộc");
      return;
    }
    const change =
      action === "EXEMPT"
        ? { action }
        : {
            action,
            ...(discount !== null && { discountAmount: discount }),
            ...(additional !== null && { additionalAmount: additional }),
            ...(bulk ? (dueDate ? { dueDate } : {}) : { dueDate: dueDate || null }),
            ...(bulk ? (note ? { note } : {}) : { note: note || null }),
          };
    if (bulk && action === "UPDATE_AMOUNT" && Object.keys(change).length === 1) {
      setError("Hãy nhập ít nhất một thay đổi (giảm giá, phụ phí, hạn thanh toán hoặc ghi chú)");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const response = await fetch(
        bulk ? `/api/classes/${bulk.classId}/tuition-fees/adjust` : `/api/tuition-fees/${feeId}/adjust`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(bulk ? { feeIds: bulk.feeIds } : { version: fee?.version }),
            reason: reason.trim(),
            reissueBatch: reissue,
            change,
          }),
        },
      );
      if (!response.ok)
        throw new Error(await extractApiErrorMessage(response, "Không thể điều chỉnh học phí"));
      if (bulk) {
        setBulkResult(await unwrapApiResponse<BulkResult>(response));
        return;
      }
      const result = await unwrapApiResponse<AdjustResult>(response);
      if (result.newBatch) window.alert(`Đã phát hành đợt thu mới ${result.newBatch.batchNo}`);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không thể điều chỉnh học phí");
    } finally {
      setSaving(false);
    }
  }

  const total = fee ? fee.originalAmount - (discount ?? 0) + (additional ?? 0) : 0;

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{bulk ? `Điều chỉnh ${bulk.feeIds.length} khoản học phí` : `Điều chỉnh học phí ${fee?.feeNo ?? ""}`}</DialogTitle>
      <DialogContent>
        {loading ? (
          <LoadingState label="Đang tải học phí..." minHeight={200} />
        ) : (
          <Stack spacing={2} sx={{ pt: 1 }}>
            {(hasPendingBatch || bulk) && (
              <Alert severity="warning">
                QR cũ sẽ mất hiệu lực. Hãy kiểm tra sao kê xem phụ huynh đã chuyển khoản chưa trước khi tiếp tục.
              </Alert>
            )}
            {peers && peers.others.length > 0 && (
              <Alert severity="info">
                Đợt {peers.batchNo} đang gộp thêm {peers.others.length} khoản khác; QR của các khoản này cũng bị thay bằng QR mới (số tiền giữ nguyên):
                {peers.others.map((item) => (
                  <Typography key={item.feeNo} variant="body2">
                    • {item.classCode} · kỳ {item.period} · {item.amount.toLocaleString("vi-VN")} ₫
                  </Typography>
                ))}
              </Alert>
            )}
            <Tabs value={action} onChange={(_, value) => setAction(value)}>
              <Tab value="UPDATE_AMOUNT" label="Sửa số tiền" />
              <Tab value="EXEMPT" label="Miễn học phí" />
            </Tabs>
            {action === "UPDATE_AMOUNT" ? (
              <>
                <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
                  <CurrencyInput label="Giảm giá / học bổng" value={discount} onChange={setDiscount} />
                  <CurrencyInput label="Phụ phí" value={additional} onChange={setAdditional} />
                </Stack>
                {fee ? (
                  <Typography color="primary.main" fontWeight={700}>
                    Tổng mới: {total.toLocaleString("vi-VN")} ₫
                  </Typography>
                ) : (
                  <Typography variant="caption" color="text.secondary">
                    Ô để trống = giữ nguyên. Số tiền giảm/phụ phí là số tiền tuyệt đối áp cho từng khoản.
                  </Typography>
                )}
                <DatePickerField label="Hạn thanh toán" value={dueDate} onChange={setDueDate} />
                <TextField label="Ghi chú" value={note} onChange={(e) => setNote(e.target.value)} multiline />
              </>
            ) : (
              <Typography variant="body2" color="text.secondary">
                Khoản học phí sẽ chuyển sang trạng thái Miễn phí. Có thể khôi phục sau.
              </Typography>
            )}
            <TextField
              label="Lý do *"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              multiline
              minRows={2}
            />
            {(hasPendingBatch || bulk) && (
              <FormControlLabel
                control={<Checkbox checked={reissue} onChange={(e) => setReissue(e.target.checked)} />}
                label="Phát hành lại đợt thu và QR mới"
              />
            )}
            {error && <Alert severity="error">{error}</Alert>}
            {bulkResult && (
              <Stack spacing={0.5}>
                <Alert severity={bulkResult.failed.length ? "warning" : "success"}>
                  Thành công {bulkResult.succeeded.length} khoản, không thực hiện được {bulkResult.failed.length} khoản.
                </Alert>
                {bulkResult.failed.map((item) => (
                  <Typography key={item.feeId} variant="body2" color="error.main">
                    {item.studentName ?? "?"} ({item.feeNo ?? item.feeId}): {item.reason}
                  </Typography>
                ))}
              </Stack>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={bulkResult ? onDone : onClose} disabled={saving}>Đóng</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={saving || loading || (!fee && !bulk) || Boolean(bulkResult)}>
          {saving ? "Đang xử lý..." : "Xác nhận"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
