import { NextRequest } from "next/server";
import { z } from "zod";
import { apiSuccess, handleApiError } from "@/lib/api";
import { requireApiUser } from "@/lib/api-auth";
import { getAuditContext } from "@/lib/audit";
import { classTuitionAdjustSchema } from "@/modules/finance/tuition/schemas/tuition.schema";
import { adjustClassTuitionFees } from "@/modules/finance/tuition/services/tuition-adjustment.service";

const routeParamsSchema = z.object({ id: z.string().uuid() });

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireApiUser();
    if (user instanceof Response) return user;
    const { id } = routeParamsSchema.parse(await params);
    return apiSuccess(
      await adjustClassTuitionFees(
        id,
        classTuitionAdjustSchema.parse(await request.json()),
        user.id,
        getAuditContext(request),
      ),
    );
  } catch (error) {
    return handleApiError(error, "Không thể điều chỉnh học phí hàng loạt");
  }
}
