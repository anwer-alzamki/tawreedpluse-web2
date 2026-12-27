import { RequirePermission } from "@/components/layout/require-permission";
import { InvoiceView } from "@/features/orders/invoice-view";

export const metadata = { title: "Invoice" };

export default function Page({ params }: { params: { id: string } }) {
  return (
    <RequirePermission permission="orders:view">
      <InvoiceView id={params.id} />
    </RequirePermission>
  );
}
