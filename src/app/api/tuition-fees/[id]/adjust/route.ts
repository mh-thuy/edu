import { NextRequest } from "next/server";
import { z } from "zod";
import { apiSuccess, handleApiError } from "@/lib/api";
import { requireApiUser } from "@/lib/api-auth";
import { getAuditContext } from "@/lib/audit";
import { tuitionAdjustSchema } from "@/modules/finance/tuition/schemas/tuition.schema";
import { adjustTuitionFee } from "@/modules/finance/tuition/services/tuition-adjustment.service";

const routeParamsSchema = z.object({ id: z.string().uuid() });

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireApiUser();
    if (user instanceof Response) return user;
    const { id } = routeParamsSchema.parse(await params);
    const { version, reason, reissueBatch, change } = tuitionAdjustSchema.parse(
      await request.json(),
    );
    return apiSuccess(
      await adjustTuitionFee(
        id,
        { version, reason, reissueBatch, change },
        user.id,
        getAuditContext(request),
      ),
    );
  } catch (error) {
    return handleApiError(error, "Không thể điều chỉnh học phí");
  }
}
