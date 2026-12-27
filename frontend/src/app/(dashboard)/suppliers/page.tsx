import { RequirePermission } from "@/components/layout/require-permission";
import { SuppliersView } from "@/features/suppliers/suppliers-view";

export const metadata = { title: "Suppliers" };

export default function Page() {
  return (
    <RequirePermission permission="suppliers:view">
      <SuppliersView />
    </RequirePermission>
  );
}
