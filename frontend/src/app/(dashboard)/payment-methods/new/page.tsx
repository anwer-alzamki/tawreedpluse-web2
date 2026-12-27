"use client";

import { RequirePermission } from "@/components/layout/require-permission";
import { PaymentMethodFormView } from "@/features/payment-methods/payment-method-form-view";

export default function NewPaymentMethodPage() {
  return (
    <RequirePermission permission="payment_methods:create">
      <PaymentMethodFormView mode="create" />
    </RequirePermission>
  );
}
