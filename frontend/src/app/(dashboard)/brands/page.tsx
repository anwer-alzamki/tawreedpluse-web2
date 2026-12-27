import { RequirePermission } from "@/components/layout/require-permission";
import { BrandsView } from "@/features/brands/brands-view";

export const metadata = { title: "Brands" };

export default function Page() {
  return (
    <RequirePermission permission="brands:view">
      <BrandsView />
    </RequirePermission>
  );
}
