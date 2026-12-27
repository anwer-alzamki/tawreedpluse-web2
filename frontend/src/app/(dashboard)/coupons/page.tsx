import { RequirePermission } from "@/components/layout/require-permission";
import { CouponsView } from "@/features/coupons/coupons-view";

export const metadata = { title: "Coupons" };

export default function Page() {
  return (
    <RequirePermission permission="coupons:view">
      <CouponsView />
    </RequirePermission>
  );
}
