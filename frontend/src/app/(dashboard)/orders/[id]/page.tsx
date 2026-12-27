import { RequirePermission } from "@/components/layout/require-permission";
import { OrderDetailView } from "@/features/orders/order-detail-view";

export const metadata = { title: "Order details" };

export default function Page({ params }: { params: { id: string } }) {
  return (
    <RequirePermission permission="orders:view">
      <OrderDetailView id={params.id} />
    </RequirePermission>
  );
}
