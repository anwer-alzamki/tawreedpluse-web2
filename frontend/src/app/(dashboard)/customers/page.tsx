import { Suspense } from "react";
import { RequirePermission } from "@/components/layout/require-permission";
import { PageSkeleton } from "@/components/shared/states";
import { CustomersView } from "@/features/customers/customers-view";

export const metadata = { title: "Customers" };

export default function Page() {
  return (
    <RequirePermission permission="customers:view">
      <Suspense fallback={<PageSkeleton />}>
        <CustomersView />
      </Suspense>
    </RequirePermission>
  );
}
