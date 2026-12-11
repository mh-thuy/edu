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
};
type AdjustResult = {
  cancelledBatchNo: string | null;
  newBatch: { batchNo: string } | null;
};

export function TuitionAdjustDialog({
  open,
  feeId,
  hasPendingBatch,
  onClose,
  onDone,
}: {
  open: boolean;
  feeId: string;
  hasPendingBatch: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const [fee, setFee] = useState<FeeDetail | null>(null);
  const [action, setAction] = useState<"UPDATE_AMOUNT" | "EXEMPT">("UPDATE_AMOUNT");
  const [discount, setDiscount] = useState(0);
  const [additional, setAdditional] = useState(0);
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
    setLoading(true);
    setError("");
    setReason("");
    setAction("UPDATE_AMOUNT");
    setReissue(true);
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
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Không thể tải học phí");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, feeId]);

  async function submit() {
    if (!fee) return;
    if (!reason.trim()) {
      setError("Lý do là bắt buộc");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/tuition-fees/${feeId}/adjust`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: fee.version,
          reason: reason.trim(),
          reissueBatch: reissue,
          change:
            action === "EXEMPT"
              ? { action }
              : {
                  action,
                  discountAmount: discount,
                  additionalAmount: additional,
                  dueDate: dueDate || null,
                  note: note || null,
                },
        }),
      });
      if (!response.ok)
        throw new Error(await extractApiErrorMessage(response, "Không thể điều chỉnh học phí"));
      const result = await unwrapApiResponse<AdjustResult>(response);
      if (result.newBatch) window.alert(`Đã phát hành đợt thu mới ${result.newBatch.batchNo}`);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không thể điều chỉnh học phí");
    } finally {
      setSaving(false);
    }
  }

  const total = fee ? fee.originalAmount - discount + additional : 0;

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Điều chỉnh học phí {fee?.feeNo}</DialogTitle>
      <DialogContent>
        {loading ? (
          <LoadingState label="Đang tải học phí..." minHeight={200} />
        ) : (
          <Stack spacing={2} sx={{ pt: 1 }}>
            {hasPendingBatch && (
              <Alert severity="warning">
                QR cũ sẽ mất hiệu lực. Hãy kiểm tra sao kê xem phụ huynh đã chuyển khoản chưa trước khi tiếp tục.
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
                <Typography color="primary.main" fontWeight={700}>
                  Tổng mới: {total.toLocaleString("vi-VN")} ₫
                </Typography>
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
            {hasPendingBatch && (
              <FormControlLabel
                control={<Checkbox checked={reissue} onChange={(e) => setReissue(e.target.checked)} />}
                label="Phát hành lại đợt thu và QR mới"
              />
            )}
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Đóng</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={saving || loading || !fee}>
          {saving ? "Đang xử lý..." : "Xác nhận"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
