import { Suspense } from "react";
import { RequirePermission } from "@/components/layout/require-permission";
import { PageSkeleton } from "@/components/shared/states";
import { WhatsAppInboxView } from "@/features/whatsapp/whatsapp-inbox-view";

export const metadata = { title: "WhatsApp Inbox" };

export default function Page() {
  return (
    <RequirePermission permission="whatsapp:view">
      <Suspense fallback={<PageSkeleton />}>
        <WhatsAppInboxView />
      </Suspense>
    </RequirePermission>
  );
}
