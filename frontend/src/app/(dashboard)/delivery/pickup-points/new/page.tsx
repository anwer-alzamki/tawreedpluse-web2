import { RequirePermission } from "@/components/layout/require-permission";
import { PickupPointFormView } from "@/features/delivery/pickup-point-form-view";

export const metadata = { title: "Add Pickup Point" };

export default function NewPickupPointPage() {
  return (
    <RequirePermission permission="delivery:create">
      <PickupPointFormView mode="create" />
    </RequirePermission>
  );
}

