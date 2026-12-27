import { RequirePermission } from "@/components/layout/require-permission";
import { ContentView } from "@/features/content/content-view";

export const metadata = { title: "App Content" };

export default function Page() {
  return (
    <RequirePermission permission={["content:view", "settings:view"]}>
      <ContentView />
    </RequirePermission>
  );
}
