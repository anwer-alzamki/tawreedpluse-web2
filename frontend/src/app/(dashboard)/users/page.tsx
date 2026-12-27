import { RequirePermission } from "@/components/layout/require-permission";
import { UsersView } from "@/features/users/users-view";

export const metadata = { title: "Users" };

export default function Page() {
  return (
    <RequirePermission permission="users:view">
      <UsersView />
    </RequirePermission>
  );
}
