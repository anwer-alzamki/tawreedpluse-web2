import { RequirePermission } from "@/components/layout/require-permission";
import { PickupPointsView } from "@/features/delivery/pickup-points-view";

export const metadata = { title: "Pickup Points" };

export default function PickupPointsPage() {
  return (
    <RequirePermission permission="delivery:view">
      <PickupPointsView />
    </RequirePermission>
  );
}

