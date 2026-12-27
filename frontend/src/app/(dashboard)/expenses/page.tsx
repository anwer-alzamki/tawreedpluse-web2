import { RequirePermission } from "@/components/layout/require-permission";
import { ExpensesView } from "@/features/expenses/expenses-view";

export const metadata = { title: "Expenses" };

export default function Page() {
  return (
    <RequirePermission permission="expenses:view">
      <ExpensesView />
    </RequirePermission>
  );
}
