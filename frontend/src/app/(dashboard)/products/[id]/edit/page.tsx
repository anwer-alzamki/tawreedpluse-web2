import { RequirePermission } from "@/components/layout/require-permission";
import { ProductForm } from "@/features/products/product-form";

export const metadata = { title: "Edit product" };

export default function Page({ params }: { params: { id: string } }) {
  return (
    <RequirePermission permission="products:update">
      <ProductForm productId={params.id} />
    </RequirePermission>
  );
}
