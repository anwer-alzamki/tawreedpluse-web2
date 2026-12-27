import { RequirePermission } from "@/components/layout/require-permission";
import { PurchaseOrderDetailView } from "@/features/purchases/purchase-order-detail-view";

export const metadata = { title: "Purchase Order" };

export default function Page({ params }: { params: { id: string } }) {
  return (
    <RequirePermission permission="purchases:view">
      <PurchaseOrderDetailView id={params.id} />
    </RequirePermission>
  );
}
