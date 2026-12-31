"use client";

import { useCallback, useEffect, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import {
  Alert,
  Button,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Stack,
  Typography,
} from "@mui/material";
import { AppTextField } from "@/components/shared/forms/AppTextField";
import {
  fetchNoticeBankAccounts,
  type NoticeBankAccount,
} from "@/modules/finance/payments/services/payment-batch-management.client";
import {
  defaultReissueAccountId,
  type ReissueSource,
  type ReissueValue,
} from "./reissue-notice";

export function ReissueNoticeField({
  source,
  value,
  onChange,
  disabled,
}: {
  source: ReissueSource;
  value: ReissueValue;
  onChange: Dispatch<SetStateAction<ReissueValue>>;
  disabled: boolean;
}) {
  const [accounts, setAccounts] = useState<NoticeBankAccount[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const items = await fetchNoticeBankAccounts();
      setAccounts(items);
      setLoaded(true);
      onChange((current) => ({
        ...current,
        bankAccountId: defaultReissueAccountId(source, items),
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Không thể tải tài khoản ngân hàng");
    }
  }, [source, onChange]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Stack spacing={1.5}>
      <div>
        <FormControlLabel
          control={
            <Checkbox
              checked={value.enabled}
              onChange={(event) => {
                const enabled = event.target.checked;
                onChange((current) => ({ ...current, enabled }));
              }}
              disabled={disabled}
            />
          }
          label="Phát hành lại thông báo học phí"
        />
        <Typography variant="body2" color="text.secondary">
          {value.enabled
            ? "Tạo đợt chờ thu mới với số tiền còn nợ. Mã đợt và QR sẽ mới, cần gửi lại cho phụ huynh."
            : "Các khoản sẽ về tab Chưa phát, chưa có thông báo mới."}
        </Typography>
      </div>
      {value.enabled && error && (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={() => void load()}>
              Thử lại
            </Button>
          }
        >
          {error}
        </Alert>
      )}
      {value.enabled && !error && (
        <AppTextField
          select
          fullWidth
          required
          label="Tài khoản nhận"
          value={value.bankAccountId}
          onChange={(event) => {
            const bankAccountId = event.target.value;
            onChange((current) => ({ ...current, bankAccountId }));
          }}
          disabled={disabled || !accounts.length}
          helperText={
            loaded && !accounts.length
              ? "Chưa có tài khoản đang hoạt động. Bỏ chọn để chỉ hủy biên lai."
              : undefined
          }
        >
          {accounts.map((account) => (
            <MenuItem key={account.id} value={account.id}>
              {account.bankName} — {account.accountNo}
            </MenuItem>
          ))}
        </AppTextField>
      )}
    </Stack>
  );
}
