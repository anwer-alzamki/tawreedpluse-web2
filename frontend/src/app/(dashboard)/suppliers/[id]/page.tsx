import { RequirePermission } from "@/components/layout/require-permission";
import { SupplierDetailView } from "@/features/suppliers/supplier-detail-view";

export const metadata = { title: "Supplier" };

export default function Page({ params }: { params: { id: string } }) {
  return (
    <RequirePermission permission="suppliers:view">
      <SupplierDetailView id={params.id} />
    </RequirePermission>
  );
}
