import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError } from "@/lib/api-client";
import { useAuthStore } from "@/store/auth-store";
import { usePreferences } from "@/store/preferences-store";
import { RequirePermission } from "@/components/layout/require-permission";
import { PaymentMethodsView } from "../payment-methods-view";
import { PaymentMethodFormView } from "../payment-method-form-view";
import { PaymentMethodViewDialog } from "../payment-method-view-dialog";
import {
  PAYMENT_METHOD_QUERY_KEYS,
  useCreatePaymentMethod,
  useDeletePaymentMethod,
  useReorderPaymentMethods,
  useRestorePaymentMethod,
  useTogglePaymentMethodStatus,
  useUpdatePaymentMethod,
} from "../use-payment-methods";
import { OrderDetailView } from "@/features/orders/order-detail-view";
import { PaymentDialog } from "@/features/orders/order-dialogs";
import { paymentMethodsService } from "@/services/payment-methods.service";
import type { AdminUser, DynamicPaymentMethod, Order } from "@/types/models";
import type { Paginated } from "@/types/api";

jest.mock("zustand", () => {
  const actual = jest.requireActual("zustand");
  return {
    ...actual,
    create: <T,>(fn: unknown) => {
      const store = actual.create(fn);
      const useMock = (selector = (s: T) => s as unknown) => selector(store.getState());
      return Object.assign(useMock, store);
    },
  };
});

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  usePathname: () => "/payment-methods",
  useSearchParams: () => new URLSearchParams(),
}));

jest.mock("sonner", () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
  },
}));

jest.mock("@/services/payment-methods.service", () => ({
  paymentMethodsService: {
    list: jest.fn(),
    get: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    setStatus: jest.fn(),
    restore: jest.fn(),
    reorder: jest.fn(),
    remove: jest.fn(),
  },
}));

jest.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div data-testid="mock-dialog">{children}</div> : null,
  DialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
  DialogBody: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogFooter: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AlertDialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div data-testid="mock-alert-dialog">{children}</div> : null,
  AlertDialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AlertDialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  AlertDialogDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
  AlertDialogCancel: ({ children }: { children: React.ReactNode }) => <button type="button">{children}</button>,
}));

const mockedService = paymentMethodsService as jest.Mocked<typeof paymentMethodsService>;

const MOCK_METHODS: DynamicPaymentMethod[] = [
  {
    id: "pm-wallet",
    code: "jawali-wallet",
    type: "ELECTRONIC_WALLET",
    legacyMethod: null,
    nameEn: "Jawali Wallet",
    nameAr: "محفظة جوالي",
    providerNameEn: "Jawali Financial",
    providerNameAr: "شركة جوالي",
    descriptionEn: "Instant wallet transfer",
    descriptionAr: "تحويل فوري",
    instructionsEn: "Transfer to wallet 777123456",
    instructionsAr: "حوّل إلى المحفظة 777123456",
    logoUrl: "/uploads/payment-methods/jawali.png",
    beneficiaryName: "SHELY Store",
    accountNumber: null,
    iban: null,
    walletNumber: "777123456",
    phoneNumber: "+967777123456",
    accountIdentifier: "777123456",
    transferDetailsEn: null,
    transferDetailsAr: null,
    feeType: "FIXED",
    feeValue: "250.00",
    currency: "YER",
    availableCities: ["Sanaa", "Aden"],
    allowedDeliveryMethods: ["HOME_DELIVERY"],
    minOrderAmount: "1000.00",
    maxOrderAmount: null,
    requiresTransferProof: true,
    autoMarkPaidOnDelivery: false,
    isActive: true,
    sortOrder: 0,
    deletedAt: null,
    createdAt: "2026-11-10T10:00:00.000Z",
    updatedAt: "2026-11-20T10:00:00.000Z",
    status: "ACTIVE",
    isArchived: false,
    isCustomerAvailable: true,
    ordersCount: 4,
    paymentsCount: 3,
    totalReferences: 7,
    canHardDelete: false,
  },
  {
    id: "pm-archived",
    code: "legacy-transfer",
    type: "MONEY_TRANSFER",
    legacyMethod: null,
    nameEn: "Al-Najm Exchange",
    nameAr: "صرافة النجم",
    providerNameEn: "Al-Najm Co.",
    providerNameAr: "شركة النجم",
    descriptionEn: null,
    descriptionAr: null,
    instructionsEn: null,
    instructionsAr: null,
    logoUrl: null,
    beneficiaryName: "SHELY HQ",
    accountNumber: "9001122",
    iban: null,
    walletNumber: null,
    phoneNumber: null,
    accountIdentifier: "9001122",
    transferDetailsEn: null,
    transferDetailsAr: null,
    feeType: "NONE",
    feeValue: "0.00",
    currency: "YER",
    availableCities: [],
    allowedDeliveryMethods: [],
    minOrderAmount: null,
    maxOrderAmount: null,
    requiresTransferProof: false,
    autoMarkPaidOnDelivery: false,
    isActive: false,
    sortOrder: 1,
    deletedAt: "2026-11-18T12:00:00.000Z",
    createdAt: "2026-10-01T10:00:00.000Z",
    updatedAt: "2026-11-18T12:00:00.000Z",
    status: "ARCHIVED",
    isArchived: true,
    isCustomerAvailable: false,
    ordersCount: 2,
    paymentsCount: 2,
    totalReferences: 4,
    canHardDelete: false,
  },
];

function makeAdminUser(permissions: string[], isSuperAdmin = false): AdminUser {
  return {
    id: "admin-1",
    email: "ops@shely.ye",
    fullName: "Ops Admin",
    roles: [isSuperAdmin ? "SUPER_ADMIN" : "STAFF"],
    isSuperAdmin,
    permissions,
    isActive: true,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
  };
}

function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        retryOnMount: false,
        refetchOnMount: false,
        staleTime: Infinity,
      },
      mutations: { retry: false },
    },
  });
}

function seedPaymentMethodsData(qc: QueryClient, rows = MOCK_METHODS, total = MOCK_METHODS.length) {
  qc.setQueryData(PAYMENT_METHOD_QUERY_KEYS.summaryActive(), {
    data: [MOCK_METHODS[0]],
    meta: { total: 3, page: 1, limit: 1, totalPages: 3 },
  });
  qc.setQueryData(PAYMENT_METHOD_QUERY_KEYS.summaryDisabled(), {
    data: [],
    meta: { total: 1, page: 1, limit: 1, totalPages: 1 },
  });
  qc.setQueryData(PAYMENT_METHOD_QUERY_KEYS.summaryArchived(), {
    data: [MOCK_METHODS[1]],
    meta: { total: 1, page: 1, limit: 1, totalPages: 1 },
  });
  qc.setQueryData(PAYMENT_METHOD_QUERY_KEYS.cities(), {
    data: rows,
    meta: { total: rows.length, page: 1, limit: 100, totalPages: 1 },
  });
  const listPage: Paginated<DynamicPaymentMethod> = {
    data: rows,
    meta: { total, page: 1, limit: 20, totalPages: Math.max(1, Math.ceil(total / 20)) },
  };
  qc.setQueryData(
    PAYMENT_METHOD_QUERY_KEYS.list({
      page: 1,
      limit: 20,
      sortBy: "sortOrder",
      sortOrder: "asc",
      status: "ALL",
    }),
    listPage,
  );
}

function renderWithClient(qc: QueryClient, node: React.ReactNode): string {
  return renderToStaticMarkup(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
}

describe("Dynamic Payment Methods Admin Portal UI & Order Snapshot Integration", () => {
  beforeAll(() => {
    (useAuthStore as unknown as { getServerState: () => unknown }).getServerState = useAuthStore.getState;
    (usePreferences as unknown as { getServerState: () => unknown }).getServerState = usePreferences.getState;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    usePreferences.setState({ locale: "en", theme: "light" });
    useAuthStore.setState({
      accessToken: "tok",
      status: "authenticated",
      user: makeAdminUser([
        "payment_methods:view",
        "payment_methods:create",
        "payment_methods:update",
        "payment_methods:delete",
        "orders:view",
        "payments:create",
      ]),
    });
  });

  it("renders dynamic payment methods dashboard in EN & AR with availability badges, fees, logo, and restore controls", () => {
    const qc = makeQueryClient();
    seedPaymentMethodsData(qc);

    const enHtml = renderWithClient(qc, <PaymentMethodsView />);
    expect(enHtml).toContain("Payment Methods");
    expect(enHtml).toContain("Jawali Wallet");
    expect(enHtml).toContain("محفظة جوالي");
    expect(enHtml).toContain("Electronic Wallet");
    expect(enHtml).toContain("250.00 YER");
    expect(enHtml).toContain("Available to customers");
    expect(enHtml).toContain("Hidden from customers");
    expect(enHtml).toContain("Restore Al-Najm Exchange");
    expect(enHtml).toContain('href="/payment-methods/new"');
    expect(enHtml).toContain('href="/payment-methods/pm-wallet/edit"');
    expect(enHtml).toContain('role="status"');

    usePreferences.setState({ locale: "ar" });
    const arHtml = renderWithClient(qc, <PaymentMethodsView />);
    expect(arHtml).toContain("طرق الدفع");
    expect(arHtml).toContain("محفظة جوالي");
    expect(arHtml).toContain("متاحة للعملاء");
    expect(arHtml).toContain("مخفية عن العملاء");
    expect(arHtml).toContain("استعادة صرافة النجم");
  });

  it("renders Create & Edit 2-column forms and View Details dialog cleanly in EN & AR", () => {
    const qc = makeQueryClient();
    qc.setQueryData(PAYMENT_METHOD_QUERY_KEYS.detail("pm-wallet"), MOCK_METHODS[0]);

    const createHtml = renderWithClient(qc, <PaymentMethodFormView mode="create" />);
    expect(createHtml).toContain("Add Payment Method");
    expect(createHtml).toContain("Identity &amp; Branding");
    expect(createHtml).toContain("Account, Beneficiary &amp; Transfer Details");
    expect(createHtml).toContain("Customer Payment Instructions");
    expect(createHtml).toContain("Customer Checkout Preview");

    const editHtml = renderWithClient(qc, <PaymentMethodFormView mode="edit" methodId="pm-wallet" />);
    expect(editHtml).toContain("Edit Payment Method");
    expect(editHtml).toContain("Jawali Wallet");
    expect(editHtml).toContain("Edits apply to future orders only.");

    const viewDialogHtml = renderWithClient(
      qc,
      <PaymentMethodViewDialog method={MOCK_METHODS[0]} open={true} onOpenChange={jest.fn()} />,
    );
    expect(viewDialogHtml).toContain("Jawali Financial");
    expect(viewDialogHtml).toContain("777123456");
    expect(viewDialogHtml).toContain("4 orders · 3 payments");

    usePreferences.setState({ locale: "ar" });
    const arFormHtml = renderWithClient(qc, <PaymentMethodFormView mode="create" />);
    expect(arFormHtml).toContain("إضافة طريقة دفع");
    expect(arFormHtml).toContain("الهوية والشعار");
    expect(arFormHtml).toContain("معاينة بطاقة العميل");
  });

  it("enforces RBAC permission visibility strictly across view, create, update, and delete", () => {
    const qc = makeQueryClient();
    seedPaymentMethodsData(qc);

    // No payment_methods:view -> forbidden
    useAuthStore.setState({ user: makeAdminUser(["orders:view"]) });
    const blocked = renderWithClient(
      qc,
      <RequirePermission permission="payment_methods:view">
        <PaymentMethodsView />
      </RequirePermission>,
    );
    expect(blocked).toContain("Access restricted");
    expect(blocked).not.toContain("Jawali Wallet");

    // View-only -> hides Add, Edit, Toggle, Restore, Delete
    useAuthStore.setState({ user: makeAdminUser(["payment_methods:view"]) });
    const viewOnly = renderWithClient(qc, <PaymentMethodsView />);
    expect(viewOnly).toContain("Jawali Wallet");
    expect(viewOnly).toContain("View Jawali Wallet");
    expect(viewOnly).not.toContain("Add payment method");
    expect(viewOnly).not.toContain("Edit Jawali Wallet");
    expect(viewOnly).not.toContain("Delete Jawali Wallet");
    expect(viewOnly).not.toContain("Restore Al-Najm Exchange");
    expect(viewOnly).not.toContain('role="switch"');

    // Update-only -> shows Edit, Toggle, Restore; hides Add and Delete
    useAuthStore.setState({ user: makeAdminUser(["payment_methods:view", "payment_methods:update"]) });
    const updateOnly = renderWithClient(qc, <PaymentMethodsView />);
    expect(updateOnly).toContain("Edit Jawali Wallet");
    expect(updateOnly).toContain("Restore Al-Najm Exchange");
    expect(updateOnly).toContain('role="switch"');
    expect(updateOnly).not.toContain("Add payment method");
    expect(updateOnly).not.toContain("Delete Jawali Wallet");
  });

  it("renders API error state and empty state gracefully", () => {
    const errClient = makeQueryClient();
    errClient
      .getQueryCache()
      .build(errClient, {
        queryKey: PAYMENT_METHOD_QUERY_KEYS.list({
          page: 1,
          limit: 20,
          sortBy: "sortOrder",
          sortOrder: "asc",
          status: "ALL",
        }),
      })
      .setState({
        status: "error",
        error: new ApiError("Payment methods service unavailable", 500),
        errorUpdatedAt: Date.now(),
        errorUpdateCount: 1,
        fetchStatus: "idle",
      });
    const errHtml = renderWithClient(errClient, <PaymentMethodsView />);
    expect(errHtml).toContain("Payment methods service unavailable");

    const emptyClient = makeQueryClient();
    seedPaymentMethodsData(emptyClient, [], 0);
    const emptyHtml = renderWithClient(emptyClient, <PaymentMethodsView />);
    expect(emptyHtml).toContain("No payment methods found");
  });

  it("executes real React Query mutation hooks for create, edit, enable/disable, restore, reorder, and delete/archive", async () => {
    const qc = makeQueryClient();
    const invalidateSpy = jest.spyOn(qc, "invalidateQueries");

    let hooks!: {
      create: ReturnType<typeof useCreatePaymentMethod>;
      update: ReturnType<typeof useUpdatePaymentMethod>;
      toggle: ReturnType<typeof useTogglePaymentMethodStatus>;
      restore: ReturnType<typeof useRestorePaymentMethod>;
      reorder: ReturnType<typeof useReorderPaymentMethods>;
      remove: ReturnType<typeof useDeletePaymentMethod>;
    };

    function Harness() {
      hooks = {
        create: useCreatePaymentMethod(),
        update: useUpdatePaymentMethod(),
        toggle: useTogglePaymentMethodStatus(),
        restore: useRestorePaymentMethod(),
        reorder: useReorderPaymentMethods(),
        remove: useDeletePaymentMethod(),
      };
      return null;
    }

    renderWithClient(qc, <Harness />);

    mockedService.create.mockResolvedValueOnce(MOCK_METHODS[0]);
    await hooks.create.mutateAsync({ type: "ELECTRONIC_WALLET", nameEn: "Jawali Wallet", nameAr: "محفظة جوالي" });
    expect(toast.success).toHaveBeenCalledWith("Payment method created");

    mockedService.update.mockResolvedValueOnce(MOCK_METHODS[0]);
    await hooks.update.mutateAsync({ id: "pm-wallet", body: { feeValue: "300.00" } });
    expect(toast.success).toHaveBeenCalledWith("Payment method updated");

    mockedService.setStatus.mockResolvedValueOnce({ ...MOCK_METHODS[0], isActive: false });
    await hooks.toggle.mutateAsync({ id: "pm-wallet", isActive: false });
    expect(toast.success).toHaveBeenCalledWith("Payment method disabled for customers");

    mockedService.setStatus.mockResolvedValueOnce({ ...MOCK_METHODS[0], isActive: true });
    await hooks.toggle.mutateAsync({ id: "pm-wallet", isActive: true });
    expect(toast.success).toHaveBeenCalledWith("Payment method enabled for customers");

    mockedService.restore.mockResolvedValueOnce({ ...MOCK_METHODS[1], isArchived: false, isActive: true });
    await hooks.restore.mutateAsync({ id: "pm-archived", activate: true });
    expect(toast.success).toHaveBeenCalledWith("Payment method restored");

    mockedService.reorder.mockResolvedValueOnce(MOCK_METHODS);
    await hooks.reorder.mutateAsync(["pm-archived", "pm-wallet"]);
    expect(toast.success).toHaveBeenCalledWith("Payment method order updated");

    mockedService.remove.mockResolvedValueOnce({
      id: "pm-wallet",
      deleted: true,
      archived: true,
      permanent: false,
      ordersCount: 4,
      paymentsCount: 3,
    });
    await hooks.remove.mutateAsync("pm-wallet");
    expect(toast.success).toHaveBeenCalledWith("Payment method archived to preserve historical records");

    mockedService.remove.mockResolvedValueOnce({
      id: "pm-new",
      deleted: true,
      archived: false,
      permanent: true,
      ordersCount: 0,
      paymentsCount: 0,
    });
    await hooks.remove.mutateAsync("pm-new");
    expect(toast.success).toHaveBeenCalledWith("Payment method deleted permanently");

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: PAYMENT_METHOD_QUERY_KEYS.all });
  });

  it("displays immutable historical paymentMethodSnapshot on OrderDetailView and dynamic methods in PaymentDialog", () => {
    const qc = makeQueryClient();
    const order: Order = {
      id: "ord-1",
      orderNumber: "SHL-261121-00001",
      customerId: "cust-1",
      status: "CONFIRMED",
      stockState: "DEDUCTED",
      subtotal: "10000.00",
      discountAmount: "0.00",
      shippingFee: "1000.00",
      paymentFeeSnapshot: "250.00",
      taxAmount: "0.00",
      totalAmount: "11250.00",
      paidAmount: "0.00",
      refundedAmount: "0.00",
      currency: "YER",
      paymentMethod: "BANK_TRANSFER",
      paymentMethodId: "pm-wallet",
      paymentMethodSnapshot: {
        paymentMethodId: "pm-wallet",
        code: "jawali-wallet",
        type: "ELECTRONIC_WALLET",
        nameEn: "Original Jawali Wallet",
        nameAr: "محفظة جوالي الأصلية",
        providerNameEn: "Jawali Co",
        providerNameAr: "شركة جوالي",
        beneficiaryName: "SHELY Store",
        accountIdentifier: "777123456",
        instructionsEn: "Original transfer note",
        instructionsAr: "تعليمات أصلية",
        logoUrl: "/uploads/payment-methods/jawali.png",
        feeType: "FIXED",
        feeValue: "250.00",
        feeAmount: "250.00",
        currency: "YER",
        snapshotAt: "2026-11-20T09:00:00.000Z",
      },
      paymentStatus: "UNPAID",
      shippingAddress: { city: "Sanaa", street: "Hadda St" },
      placedAt: "2026-11-20T09:00:00.000Z",
      updatedAt: "2026-11-20T09:00:00.000Z",
      items: [],
      payments: [],
      statusHistory: [],
    };

    qc.setQueryData(["orders", "detail", "ord-1"], order);
    qc.setQueryData(["payment-methods", "record-payment-options"], {
      data: [MOCK_METHODS[0]],
      meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
    });

    const detailHtml = renderWithClient(qc, <OrderDetailView id="ord-1" />);
    expect(detailHtml).toContain("Original Jawali Wallet");
    expect(detailHtml).toContain("Payment fee");
    expect(detailHtml).toContain("250.00");
    expect(detailHtml).toContain("777123456");
    expect(detailHtml).toContain("Original transfer note");

    const dialogHtml = renderWithClient(
      qc,
      <PaymentDialog open={true} onOpenChange={jest.fn()} order={order} />,
    );
    expect(dialogHtml).toContain("Jawali Wallet");
    expect(dialogHtml).not.toContain("Tabby");
  });
});
