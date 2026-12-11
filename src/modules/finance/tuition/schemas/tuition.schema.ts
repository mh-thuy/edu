import { z } from "zod";

const decimal = z.coerce.number().finite().nonnegative();

export const tuitionFeeUpdateSchema = z.object({
  discountAmount: decimal.optional(),
  additionalAmount: decimal.optional(),
  dueDate: z.string().date().nullable().optional(),
  note: z.string().trim().max(1000).nullable().optional(),
  version: z.number().int().positive(),
  reason: z.string().trim().min(1).max(500),
});

export const tuitionFeeStatusSchema = z.object({
  status: z.enum(["EXEMPTED", "CANCELLED"]),
  reason: z.string().trim().min(1, "Lý do là bắt buộc").max(500),
  version: z.number().int().positive(),
});

export const tuitionFeeRestoreSchema = z.object({
  reason: z.string().trim().min(1, "Lý do là bắt buộc").max(500),
  version: z.number().int().positive(),
});

export const tuitionAdjustmentChangeSchema = z
  .discriminatedUnion("action", [
    z.object({
      action: z.literal("UPDATE_AMOUNT"),
      discountAmount: decimal.optional(),
      additionalAmount: decimal.optional(),
      dueDate: z.string().date().nullable().optional(),
      note: z.string().trim().max(1000).nullable().optional(),
    }),
    z.object({ action: z.literal("EXEMPT") }),
  ])
  .superRefine((change, ctx) => {
    if (
      change.action === "UPDATE_AMOUNT" &&
      [change.discountAmount, change.additionalAmount, change.dueDate, change.note].every(
        (value) => value === undefined,
      )
    )
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Chưa có thay đổi nào" });
  });

const adjustmentCommon = {
  reason: z.string().trim().min(1, "Lý do là bắt buộc").max(500),
  reissueBatch: z.boolean().default(true),
  change: tuitionAdjustmentChangeSchema,
};

export const tuitionAdjustSchema = z.object({
  version: z.number().int().positive(),
  ...adjustmentCommon,
});

export const classTuitionAdjustSchema = z.object({
  feeIds: z.array(z.string().uuid()).min(1).max(100),
  ...adjustmentCommon,
});

export type TuitionAdjustChange = z.infer<typeof tuitionAdjustmentChangeSchema>;
export type TuitionAdjust = z.infer<typeof tuitionAdjustSchema>;
export type ClassTuitionAdjust = z.infer<typeof classTuitionAdjustSchema>;
export type TuitionFeeUpdate = z.infer<typeof tuitionFeeUpdateSchema>;
export type TuitionFeeStatusUpdate = z.infer<typeof tuitionFeeStatusSchema>;
export type TuitionFeeRestore = z.infer<typeof tuitionFeeRestoreSchema>;
