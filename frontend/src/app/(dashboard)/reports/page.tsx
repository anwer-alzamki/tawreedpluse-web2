import { RequirePermission } from "@/components/layout/require-permission";
import { ReportsView } from "@/features/reports/reports-view";

export const metadata = { title: "Reports" };

export default function Page() {
  return (
    <RequirePermission permission="reports:view">
      <ReportsView />
    </RequirePermission>
  );
}
