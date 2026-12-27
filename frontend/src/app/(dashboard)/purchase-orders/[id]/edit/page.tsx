import { RequirePermission } from "@/components/layout/require-permission";
import { PurchaseOrderFormView } from "@/features/purchases/purchase-order-form";

export const metadata = { title: "Edit Purchase Order" };

export default function Page({ params }: { params: { id: string } }) {
  return (
    <RequirePermission permission="purchases:update">
      <PurchaseOrderFormView id={params.id} />
    </RequirePermission>
  );
}
