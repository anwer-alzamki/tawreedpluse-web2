import { RequirePermission } from "@/components/layout/require-permission";
import { PurchaseOrdersView } from "@/features/purchases/purchase-orders-view";

export const metadata = { title: "Purchase Orders" };

export default function Page() {
  return (
    <RequirePermission permission="purchases:view">
      <PurchaseOrdersView />
    </RequirePermission>
  );
}
