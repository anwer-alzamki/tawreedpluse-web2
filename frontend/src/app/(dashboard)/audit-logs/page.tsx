import { RequirePermission } from "@/components/layout/require-permission";
import { AuditView } from "@/features/audit/audit-view";

export const metadata = { title: "Audit Logs" };

export default function Page() {
  return (
    <RequirePermission permission="audit:view">
      <AuditView />
    </RequirePermission>
  );
}
