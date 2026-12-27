import { RequirePermission } from "@/components/layout/require-permission";
import { NotificationsView } from "@/features/notifications/notifications-view";

export const metadata = { title: "Notifications" };

export default function Page() {
  return (
    <RequirePermission permission="notifications:view">
      <NotificationsView />
    </RequirePermission>
  );
}
