import { RequirePermission } from "@/components/layout/require-permission";
import { InventoryView } from "@/features/inventory/inventory-view";

export const metadata = { title: "Inventory" };

export default function Page() {
  return (
    <RequirePermission permission="inventory:view">
      <InventoryView />
    </RequirePermission>
  );
}
