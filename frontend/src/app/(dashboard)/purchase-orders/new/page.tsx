import { RequirePermission } from "@/components/layout/require-permission";
import { PurchaseOrderFormView } from "@/features/purchases/purchase-order-form";

export const metadata = { title: "New Purchase Order" };

export default function Page({ searchParams }: { searchParams: { supplierId?: string } }) {
  return (
    <RequirePermission permission="purchases:create">
      <PurchaseOrderFormView defaultSupplierId={searchParams.supplierId} />
    </RequirePermission>
  );
}
