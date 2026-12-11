import { NextRequest } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireApiUser } from "@/lib/api-auth";
import { attendanceExportQuerySchema } from "@/modules/attendance/schemas/attendance.schema";
import { buildAttendanceExportExcel } from "@/modules/attendance/services/attendance-export-excel.service";
import { getAttendanceExport } from "@/modules/attendance/services/attendance.service";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const user = await requireApiUser({ allowTeacher: true });
    if (user instanceof Response) return user;

    const input = attendanceExportQuerySchema.parse({
      classId: request.nextUrl.searchParams.get("classId"),
      month: request.nextUrl.searchParams.get("month"),
    });
    const report = await getAttendanceExport(input.classId, input.month, user.teacherId ?? null);
    const file = await buildAttendanceExportExcel(report.subjects);
    const safeClassCode = report.classCode.replace(/[^A-Za-z0-9_-]/g, "-") || "lop";

    return new Response(file as BodyInit, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="bao-cao-diem-danh-${safeClassCode}-${input.month}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return handleApiError(error, "Không thể xuất báo cáo điểm danh");
  }
}
