import { RequirePermission } from "@/components/layout/require-permission";
import { ProductDetail } from "@/features/products/product-detail";

export const metadata = { title: "Product" };

export default function Page({ params }: { params: { id: string } }) {
  return (
    <RequirePermission permission="products:view">
      <ProductDetail productId={params.id} />
    </RequirePermission>
  );
}
