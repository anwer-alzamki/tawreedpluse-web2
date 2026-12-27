import { Suspense } from "react";
import { RequirePermission } from "@/components/layout/require-permission";
import { PageSkeleton } from "@/components/shared/states";
import { OrdersView } from "@/features/orders/orders-view";

export const metadata = { title: "Orders" };

export default function Page() {
  return (
    <RequirePermission permission="orders:view">
      <Suspense fallback={<PageSkeleton />}>
        <OrdersView />
      </Suspense>
    </RequirePermission>
  );
}
