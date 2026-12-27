import { RequirePermission } from "@/components/layout/require-permission";
import { ProductForm } from "@/features/products/product-form";

export const metadata = { title: "New product" };

export default function Page() {
  return (
    <RequirePermission permission="products:create">
      <ProductForm />
    </RequirePermission>
  );
}
