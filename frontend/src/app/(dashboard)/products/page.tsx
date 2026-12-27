import { Suspense } from "react";
import { RequirePermission } from "@/components/layout/require-permission";
import { PageSkeleton } from "@/components/shared/states";
import { ProductsView } from "@/features/products/products-view";

export const metadata = { title: "Products" };

export default function Page() {
  return (
    <RequirePermission permission="products:view">
      <Suspense fallback={<PageSkeleton />}>
        <ProductsView />
      </Suspense>
    </RequirePermission>
  );
}
