import { RequirePermission } from "@/components/layout/require-permission";
import { CustomerDetailView } from "@/features/customers/customer-detail-view";

export const metadata = { title: "Customer" };

export default function Page({ params }: { params: { id: string } }) {
  return (
    <RequirePermission permission="customers:view">
      <CustomerDetailView id={params.id} />
    </RequirePermission>
  );
}
