import { RequirePermission } from "@/components/layout/require-permission";
import { DeliveryDashboardView } from "@/features/delivery/delivery-dashboard-view";

export const metadata = { title: "Delivery Management" };

export default function DeliveryPage() {
  return (
    <RequirePermission permission="delivery:view">
      <DeliveryDashboardView />
    </RequirePermission>
  );
}

