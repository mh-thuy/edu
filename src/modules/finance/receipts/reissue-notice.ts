import { z } from "zod";

export type ReissueSource =
  | { bankAccountId?: string | null; noticeSnapshot?: unknown }
  | null
  | undefined;

export type ReissueValue = { enabled: boolean; bankAccountId: string };

const snapshotSchema = z.object({
  bankAccount: z.object({ bankCode: z.string(), accountNo: z.string() }),
});

export function hadNotice(source: ReissueSource): boolean {
  return Boolean(source?.noticeSnapshot);
}

// Đợt đã đổi sang tiền mặt không còn bankAccountId nên phải dò theo bản lưu thông báo.
// Trả về "" khi nhân viên phải tự chọn.
export function defaultReissueAccountId(
  source: ReissueSource,
  accounts: Array<{ id: string; bankCode: string; accountNo: string }>,
): string {
  const snapshot = snapshotSchema.safeParse(source?.noticeSnapshot).data?.bankAccount;
  const account =
    accounts.find(({ id }) => id === source?.bankAccountId) ??
    accounts.find(
      ({ bankCode, accountNo }) =>
        bankCode === snapshot?.bankCode && accountNo === snapshot?.accountNo,
    );
  return account?.id ?? "";
}
