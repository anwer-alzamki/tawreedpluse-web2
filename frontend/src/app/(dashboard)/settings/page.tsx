import { RequirePermission } from "@/components/layout/require-permission";
import { SettingsView } from "@/features/settings/settings-view";

export const metadata = { title: "Settings" };

export default function Page() {
  return (
    <RequirePermission permission="settings:view">
      <SettingsView />
    </RequirePermission>
  );
}
