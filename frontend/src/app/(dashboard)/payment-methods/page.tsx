"use client";

import { RequirePermission } from "@/components/layout/require-permission";
import { PaymentMethodsView } from "@/features/payment-methods/payment-methods-view";

export default function PaymentMethodsPage() {
  return (
    <RequirePermission permission="payment_methods:view">
      <PaymentMethodsView />
    </RequirePermission>
  );
}
