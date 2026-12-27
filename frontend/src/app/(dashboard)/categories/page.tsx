import { RequirePermission } from "@/components/layout/require-permission";
import { CategoriesView } from "@/features/categories/categories-view";

export const metadata = { title: "Categories" };

export default function Page() {
  return (
    <RequirePermission permission="categories:view">
      <CategoriesView />
    </RequirePermission>
  );
}
