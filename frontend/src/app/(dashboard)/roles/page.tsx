import { RequirePermission } from "@/components/layout/require-permission";
import { RolesView } from "@/features/roles/roles-view";

export const metadata = { title: "Roles & Permissions" };

export default function Page() {
  return (
    <RequirePermission permission="roles:view">
      <RolesView />
    </RequirePermission>
  );
}
