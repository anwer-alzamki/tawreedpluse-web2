"use client";

import { useParams } from "next/navigation";
import { RequirePermission } from "@/components/layout/require-permission";
import { PaymentMethodFormView } from "@/features/payment-methods/payment-method-form-view";

export default function EditPaymentMethodPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <RequirePermission permission="payment_methods:update">
      <PaymentMethodFormView mode="edit" methodId={id} />
    </RequirePermission>
  );
}
