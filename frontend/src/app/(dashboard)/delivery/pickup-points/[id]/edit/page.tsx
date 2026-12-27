import { RequirePermission } from "@/components/layout/require-permission";
import { PickupPointFormView } from "@/features/delivery/pickup-point-form-view";

export const metadata = { title: "Edit Pickup Point" };

export default function EditPickupPointPage({
  params,
}: {
  params: { id: string };
}) {
  return (
    <RequirePermission permission="delivery:update">
      <PickupPointFormView mode="edit" pointId={params.id} />
    </RequirePermission>
  );
}

