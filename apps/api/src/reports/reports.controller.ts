import { Controller, Get, Header, Query, StreamableFile } from "@nestjs/common";
import { z } from "zod";
import { CurrentUser, Roles, type AuthUser } from "../common/auth-user";
import { ZodPipe } from "../common/zod.pipe";
import { ReportsService } from "./reports.service";

const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Format bulan YYYY-MM");
/** The last `days` days, or one calendar month when `month` is given. */
const DashboardQuery = z.object({ days: z.coerce.number().int().min(1).max(90).default(14), month: Month.optional() });
const MonthQuery = z.object({ month: Month });
const AuditQuery = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) });

@Controller()
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Roles("BENDAHARA", "KETUA")
  @Get("reports/dashboard")
  dashboard(@CurrentUser() user: AuthUser, @Query(new ZodPipe(DashboardQuery)) q: z.infer<typeof DashboardQuery>) {
    return this.reports.dashboard(user, q);
  }

  @Roles("BENDAHARA", "KETUA")
  @Get("reports/monthly.csv")
  @Header("Content-Type", "text/csv; charset=utf-8")
  async monthly(@CurrentUser() user: AuthUser, @Query(new ZodPipe(MonthQuery)) q: z.infer<typeof MonthQuery>) {
    const csv = await this.reports.monthlyCsv(user, q.month);
    return new StreamableFile(Buffer.from(csv, "utf8"), {
      disposition: `attachment; filename="lumbung-${q.month}.csv"`,
    });
  }

  @Roles("BENDAHARA", "KETUA")
  @Get("audit-logs")
  audit(@CurrentUser() user: AuthUser, @Query(new ZodPipe(AuditQuery)) q: z.infer<typeof AuditQuery>) {
    return this.reports.auditLog(user, q.limit);
  }
}
