import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError } from "@/lib/api-client";
import { useAuthStore } from "@/store/auth-store";
import { usePreferences } from "@/store/preferences-store";
import { RequirePermission } from "@/components/layout/require-permission";
import { DeliveryDashboardView } from "../delivery-dashboard-view";
import { PickupPointsView } from "../pickup-points-view";
import { DeliveryMethodDialog } from "../delivery-method-dialog";
import {
  PickupPointFormDialog,
  PickupPointViewDialog,
} from "../pickup-point-dialog";
import { PickupPointFormView } from "../pickup-point-form-view";
import {
  DELIVERY_QUERY_KEYS,
  useCreatePickupPoint,
  useDeletePickupPoint,
  useToggleDeliveryMethodStatus,
  useTogglePickupPointStatus,
  useUpdateDeliveryMethod,
  useUpdatePickupPoint,
} from "../use-delivery";
import { deliveryService } from "@/services/delivery.service";
import type { AdminUser, DeliverySettings, PickupPoint } from "@/types/models";
import type { Paginated } from "@/types/api";

jest.mock("zustand", () => {
  const actual = jest.requireActual("zustand");
  return {
    ...actual,
    create: <T,>(fn: unknown) => {
      const store = actual.create(fn);
      const useMock = (selector = (s: T) => s as unknown) =>
        selector(store.getState());
      return Object.assign(useMock, store);
    },
  };
});

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  usePathname: () => "/delivery",
  useSearchParams: () => new URLSearchParams(),
}));

jest.mock("sonner", () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
  },
}));

jest.mock("@/services/delivery.service", () => ({
  deliveryService: {
    listSettings: jest.fn(),
    getSetting: jest.fn(),
    updateSetting: jest.fn(),
    setMethodStatus: jest.fn(),
    setMethodFee: jest.fn(),
    listPickupPoints: jest.fn(),
    getPickupPoint: jest.fn(),
    createPickupPoint: jest.fn(),
    updatePickupPoint: jest.fn(),
    setPickupPointStatus: jest.fn(),
    setPickupPointFee: jest.fn(),
    removePickupPoint: jest.fn(),
  },
}));

// Render Radix Dialog / AlertDialog content inline during SSR tests so modal output can be verified
jest.mock("@/components/ui/dialog", () => {
  return {
    Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
      open ? <div data-testid="mock-dialog">{children}</div> : null,
    DialogContent: ({ children }: { children: React.ReactNode }) => (
      <div>{children}</div>
    ),
    DialogHeader: ({ children }: { children: React.ReactNode }) => (
      <div>{children}</div>
    ),
    DialogTitle: ({ children }: { children: React.ReactNode }) => (
      <h2>{children}</h2>
    ),
    DialogDescription: ({ children }: { children: React.ReactNode }) => (
      <p>{children}</p>
    ),
    DialogBody: ({ children }: { children: React.ReactNode }) => (
      <div>{children}</div>
    ),
    DialogFooter: ({ children }: { children: React.ReactNode }) => (
      <div>{children}</div>
    ),
    AlertDialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
      open ? <div data-testid="mock-alert-dialog">{children}</div> : null,
    AlertDialogContent: ({ children }: { children: React.ReactNode }) => (
      <div>{children}</div>
    ),
    AlertDialogTitle: ({ children }: { children: React.ReactNode }) => (
      <h2>{children}</h2>
    ),
    AlertDialogDescription: ({ children }: { children: React.ReactNode }) => (
      <p>{children}</p>
    ),
    AlertDialogCancel: ({ children }: { children: React.ReactNode }) => (
      <button type="button">{children}</button>
    ),
  };
});

const mockedService = deliveryService as jest.Mocked<typeof deliveryService>;

const MOCK_SETTINGS: DeliverySettings[] = [
  {
    id: "set-1",
    method: "HOME_DELIVERY",
    nameEn: "Home Delivery",
    nameAr: "التوصيل للمنزل",
    descriptionEn: "Doorstep delivery across supported areas",
    descriptionAr: "توصيل لباب المنزل",
    fee: "1500.00",
    currency: "YER",
    isEnabled: true,
    sortOrder: 1,
    createdAt: "2026-10-01T10:00:00.000Z",
    updatedAt: "2026-11-10T12:30:00.000Z",
  },
  {
    id: "set-2",
    method: "PICKUP_POINT",
    nameEn: "Pickup Points",
    nameAr: "نقاط الاستلام",
    descriptionEn: "Collect directly from an active hub",
    descriptionAr: "الاستلام مباشرة من نقطة معتمدة",
    fee: "800.00",
    currency: "YER",
    isEnabled: true,
    sortOrder: 2,
    createdAt: "2026-10-01T10:00:00.000Z",
    updatedAt: "2026-11-11T08:00:00.000Z",
  },
  {
    id: "set-3",
    method: "CUSTOM_LOCATION",
    nameEn: "Custom Location",
    nameAr: "موقع مخصص",
    descriptionEn: "Share pin coordinates or meeting spot",
    descriptionAr: "تحديد موقع التقاء أو إحداثيات",
    fee: "2000.00",
    currency: "YER",
    isEnabled: false,
    sortOrder: 3,
    createdAt: "2026-10-01T10:00:00.000Z",
    updatedAt: "2026-11-12T09:15:00.000Z",
  },
];

const MOCK_POINTS: PickupPoint[] = [
  {
    id: "pp-custom",
    nameEn: "Hadda Flagship Hub",
    nameAr: "نقطة حدة الرئيسية",
    name: "Hadda Flagship Hub",
    descriptionEn: "Open 9am-9pm",
    descriptionAr: "مفتوح من 9 صباحاً حتى 9 مساءً",
    city: "Sana'a",
    area: "Hadda",
    fullAddress: "Hadda Street Building 14",
    latitude: 15.3201,
    longitude: 44.1912,
    contactPhone: "+967770001111",
    fee: "500.00",
    effectiveFee: "500.00",
    currency: "YER",
    isActive: true,
    sortOrder: 1,
    deletedAt: null,
    createdAt: "2026-10-01T10:00:00.000Z",
    updatedAt: "2026-11-15T14:20:00.000Z",
  },
  {
    id: "pp-default",
    nameEn: "Crater Express Desk",
    nameAr: "مكتب كريتر السريع",
    name: "Crater Express Desk",
    descriptionEn: "Uses method default rate",
    descriptionAr: "يعتمد الرسوم الافتراضية",
    city: "Aden",
    area: "Crater",
    fullAddress: "Main Market Avenue 9",
    latitude: null,
    longitude: null,
    contactPhone: "+967770002222",
    fee: null,
    effectiveFee: "800.00",
    currency: "YER",
    isActive: false,
    sortOrder: 2,
    deletedAt: null,
    createdAt: "2026-10-05T10:00:00.000Z",
    updatedAt: "2026-11-16T11:00:00.000Z",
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

function seedDashboardData(qc: QueryClient, settings = MOCK_SETTINGS) {
  qc.setQueryData(DELIVERY_QUERY_KEYS.settings(), settings);
  const activePage: Paginated<PickupPoint> = {
    data: [MOCK_POINTS[0]],
    meta: { total: 4, page: 1, limit: 1, totalPages: 4 },
  };
  const inactivePage: Paginated<PickupPoint> = {
    data: [MOCK_POINTS[1]],
    meta: { total: 2, page: 1, limit: 1, totalPages: 2 },
  };
  qc.setQueryData(DELIVERY_QUERY_KEYS.pickupPointSummaryActive(), activePage);
  qc.setQueryData(DELIVERY_QUERY_KEYS.pickupPointSummaryInactive(), inactivePage);
}

function seedPickupPointsData(
  qc: QueryClient,
  points = MOCK_POINTS,
  total = MOCK_POINTS.length,
) {
  seedDashboardData(qc);
  const pageData: Paginated<PickupPoint> = {
    data: points,
    meta: {
      total,
      page: 1,
      limit: 15,
      totalPages: Math.max(1, Math.ceil(total / 15)),
    },
  };
  qc.setQueryData(
    DELIVERY_QUERY_KEYS.pickupPoints({
      page: 1,
      limit: 15,
      sortBy: "sortOrder",
      sortOrder: "asc",
    }),
    pageData,
  );
  qc.setQueryData(DELIVERY_QUERY_KEYS.pickupPointCities(), {
    data: MOCK_POINTS,
    meta: { total: MOCK_POINTS.length, page: 1, limit: 100, totalPages: 1 },
  });
}

function renderWithClient(qc: QueryClient, node: React.ReactNode): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>{node}</QueryClientProvider>,
  );
}

describe("Delivery Management & Pickup Points UI integration", () => {
  beforeAll(() => {
    // Allow Zustand hooks inside React SSR to read current test store snapshots instead of initial defaults
    (useAuthStore as unknown as { getServerState: () => unknown }).getServerState =
      useAuthStore.getState;
    (usePreferences as unknown as { getServerState: () => unknown }).getServerState =
      usePreferences.getState;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    usePreferences.setState({ locale: "en", theme: "light" });
    useAuthStore.setState({
      accessToken: "tok",
      status: "authenticated",
      user: makeAdminUser([
        "delivery:view",
        "delivery:create",
        "delivery:update",
        "delivery:delete",
      ]),
    });
  });

  it("renders all 3 delivery methods, YER fees, active/inactive pickup point counts, and navigation in English & Arabic", () => {
    const qc = makeQueryClient();
    seedDashboardData(qc);

    const enHtml = renderWithClient(qc, <DeliveryDashboardView />);
    expect(enHtml).toContain("Delivery Management");
    expect(enHtml).toContain("Home Delivery");
    expect(enHtml).toContain("Pickup Points");
    expect(enHtml).toContain("Custom Location");
    expect(enHtml).toContain("1,500.00");
    expect(enHtml).toContain("800.00");
    expect(enHtml).toContain("2,000.00");
    expect(enHtml).toContain("YER");
    expect(enHtml).toContain('href="/delivery/pickup-points"');
    expect(enHtml).toContain("Active pickup points");
    expect(enHtml).toContain(">4<");
    expect(enHtml).toContain("Inactive pickup points");
    expect(enHtml).toContain(">2<");
    expect(enHtml).toContain("Edit settings");

    usePreferences.setState({ locale: "ar" });
    const arHtml = renderWithClient(qc, <DeliveryDashboardView />);
    expect(arHtml).toContain("إدارة التوصيل");
    expect(arHtml).toContain("التوصيل للمنزل");
    expect(arHtml).toContain("نقاط الاستلام");
    expect(arHtml).toContain("موقع مخصص");
    expect(arHtml).toContain("نقاط الاستلام النشطة");
    expect(arHtml).toContain("نقاط الاستلام غير النشطة");
    expect(arHtml).toContain("تعديل الإعدادات");
  });

  it("displays individual fee vs default PICKUP_POINT fee clearly in list, detail view, and dialogs", () => {
    const qc = makeQueryClient();
    seedPickupPointsData(qc);

    const listHtml = renderWithClient(qc, <PickupPointsView />);
    expect(listHtml).toContain("Hadda Flagship Hub");
    expect(listHtml).toContain("نقطة حدة الرئيسية");
    expect(listHtml).toContain("Crater Express Desk");
    expect(listHtml).toContain("مكتب كريتر السريع");
    expect(listHtml).toContain("500.00");
    expect(listHtml).toContain("Individual fee");
    expect(listHtml).toContain("800.00");
    expect(listHtml).toContain("Default fee");
    expect(listHtml).toContain("Sana&#x27;a");
    expect(listHtml).toContain("Aden");

    const customModalHtml = renderWithClient(
      qc,
      <PickupPointViewDialog
        point={MOCK_POINTS[0]}
        defaultPickupFee="800.00"
        open={true}
        onOpenChange={jest.fn()}
      />,
    );
    expect(customModalHtml).toContain("Individual fee (500.00 YER)");

    const defaultModalHtml = renderWithClient(
      qc,
      <PickupPointViewDialog
        point={MOCK_POINTS[1]}
        defaultPickupFee="800.00"
        open={true}
        onOpenChange={jest.fn()}
      />,
    );
    expect(defaultModalHtml).toContain("Default PICKUP_POINT fee (800.00 YER)");

    const methodDialogHtml = renderWithClient(
      qc,
      <DeliveryMethodDialog
        setting={MOCK_SETTINGS[1]}
        open={true}
        onOpenChange={jest.fn()}
      />,
    );
    expect(methodDialogHtml).toContain("Configure Pickup Points");
    expect(methodDialogHtml).toContain("Default Pickup Fee (YER)");

    const createFormHtml = renderWithClient(
      qc,
      <PickupPointFormDialog
        mode="create"
        point={null}
        defaultPickupFee="800.00"
        open={true}
        onOpenChange={jest.fn()}
      />,
    );
    expect(createFormHtml).toContain("Add Pickup Point");
    expect(createFormHtml).toContain("Default PICKUP_POINT fee (800.00 YER)");

    usePreferences.setState({ locale: "ar" });
    const arListHtml = renderWithClient(qc, <PickupPointsView />);
    expect(arListHtml).toContain("إدارة نقاط الاستلام");
    expect(arListHtml).toContain("رسوم فردية");
    expect(arListHtml).toContain("رسوم افتراضية");
  });

  it("enforces RBAC permission visibility for delivery:view, delivery:create, delivery:update, and delivery:delete", () => {
    const qc = makeQueryClient();
    seedPickupPointsData(qc);

    // 1. Missing delivery:view -> blocked by RequirePermission
    useAuthStore.setState({
      user: makeAdminUser(["orders:view"]),
    });
    const forbiddenHtml = renderWithClient(
      qc,
      <RequirePermission permission="delivery:view">
        <DeliveryDashboardView />
      </RequirePermission>,
    );
    expect(forbiddenHtml).toContain("Access restricted");
    expect(forbiddenHtml).not.toContain("Home Delivery");

    // 2. delivery:view ONLY -> read-only mode (no Add, Edit, Activate/Deactivate, or Delete)
    useAuthStore.setState({
      user: makeAdminUser(["delivery:view"]),
    });
    const viewOnlyDash = renderWithClient(qc, <DeliveryDashboardView />);
    expect(viewOnlyDash).toContain("Home Delivery");
    expect(viewOnlyDash).not.toContain("Edit settings");
    expect(viewOnlyDash).not.toContain('role="switch"');

    const viewOnlyPoints = renderWithClient(qc, <PickupPointsView />);
    expect(viewOnlyPoints).toContain("Hadda Flagship Hub");
    expect(viewOnlyPoints).toContain("View Hadda Flagship Hub");
    expect(viewOnlyPoints).not.toContain("Add pickup point");
    expect(viewOnlyPoints).not.toContain("Edit Hadda Flagship Hub");
    expect(viewOnlyPoints).not.toContain("Deactivate Hadda Flagship Hub");
    expect(viewOnlyPoints).not.toContain("Delete Hadda Flagship Hub");

    // 3. delivery:view + delivery:create ONLY -> shows Add button, still hides Edit/Toggle/Delete
    useAuthStore.setState({
      user: makeAdminUser(["delivery:view", "delivery:create"]),
    });
    const createOnlyPoints = renderWithClient(qc, <PickupPointsView />);
    expect(createOnlyPoints).toContain("Add pickup point");
    expect(createOnlyPoints).not.toContain("Edit Hadda Flagship Hub");
    expect(createOnlyPoints).not.toContain("Delete Hadda Flagship Hub");

    // 4. delivery:view + delivery:update ONLY -> shows Edit + Activate/Deactivate, hides Add + Delete
    useAuthStore.setState({
      user: makeAdminUser(["delivery:view", "delivery:update"]),
    });
    const updateOnlyDash = renderWithClient(qc, <DeliveryDashboardView />);
    expect(updateOnlyDash).toContain("Edit settings");
    expect(updateOnlyDash).toContain('role="switch"');

    const updateOnlyPoints = renderWithClient(qc, <PickupPointsView />);
    expect(updateOnlyPoints).toContain("Edit Hadda Flagship Hub");
    expect(updateOnlyPoints).toContain("Deactivate Hadda Flagship Hub");
    expect(updateOnlyPoints).toContain("Activate Crater Express Desk");
    expect(updateOnlyPoints).not.toContain("Add pickup point");
    expect(updateOnlyPoints).not.toContain("Delete Hadda Flagship Hub");

    // 5. delivery:view + delivery:delete ONLY -> shows Delete, hides Add + Edit + Activate
    useAuthStore.setState({
      user: makeAdminUser(["delivery:view", "delivery:delete"]),
    });
    const deleteOnlyPoints = renderWithClient(qc, <PickupPointsView />);
    expect(deleteOnlyPoints).toContain("Delete Hadda Flagship Hub");
    expect(deleteOnlyPoints).not.toContain("Add pickup point");
    expect(deleteOnlyPoints).not.toContain("Edit Hadda Flagship Hub");
  });

  it("handles loading, empty state, and API error states gracefully", () => {
    // Loading state
    const loadingClient = makeQueryClient();
    const loadingHtml = renderWithClient(loadingClient, <DeliveryDashboardView />);
    expect(loadingHtml).toContain("Delivery Management");
    expect(loadingHtml).not.toContain("Home Delivery");

    // Error state on settings failure (e.g. 500 or 403)
    const errClient = makeQueryClient();
    errClient
      .getQueryCache()
      .build(errClient, { queryKey: DELIVERY_QUERY_KEYS.settings() })
      .setState({
        status: "error",
        error: new ApiError("Delivery service unavailable", 500),
        errorUpdatedAt: Date.now(),
        errorUpdateCount: 1,
        fetchStatus: "idle",
      });

    const dashErrHtml = renderWithClient(errClient, <DeliveryDashboardView />);
    expect(dashErrHtml).toContain("Delivery service unavailable");
    expect(dashErrHtml).toContain("Try again");

    // Error state on pickup points failure (403 Forbidden)
    const pointsErrClient = makeQueryClient();
    seedDashboardData(pointsErrClient);
    pointsErrClient
      .getQueryCache()
      .build(pointsErrClient, {
        queryKey: DELIVERY_QUERY_KEYS.pickupPoints({
          page: 1,
          limit: 15,
          sortBy: "sortOrder",
          sortOrder: "asc",
        }),
      })
      .setState({
        status: "error",
        error: new ApiError("Permission denied for pickup points", 403),
        errorUpdatedAt: Date.now(),
        errorUpdateCount: 1,
        fetchStatus: "idle",
      });

    const pointsErrHtml = renderWithClient(pointsErrClient, <PickupPointsView />);
    expect(pointsErrHtml).toContain("Permission denied for pickup points");

    // Empty state
    const emptyClient = makeQueryClient();
    seedPickupPointsData(emptyClient, [], 0);
    const emptyPointsHtml = renderWithClient(emptyClient, <PickupPointsView />);
    expect(emptyPointsHtml).toContain("No pickup points found");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("executes real React Query mutation hooks for settings updates, pickup point CRUD, activation/deactivation, and deletion with toasts and cache invalidation", async () => {
    const qc = makeQueryClient();
    const invalidateSpy = jest.spyOn(qc, "invalidateQueries");
    const onSuccessHook = jest.fn();

    let capturedHooks!: {
      updateMethod: ReturnType<typeof useUpdateDeliveryMethod>;
      toggleMethod: ReturnType<typeof useToggleDeliveryMethodStatus>;
      createPoint: ReturnType<typeof useCreatePickupPoint>;
      updatePoint: ReturnType<typeof useUpdatePickupPoint>;
      togglePoint: ReturnType<typeof useTogglePickupPointStatus>;
      deletePoint: ReturnType<typeof useDeletePickupPoint>;
    };

    function HookHarness() {
      capturedHooks = {
        updateMethod: useUpdateDeliveryMethod(onSuccessHook),
        toggleMethod: useToggleDeliveryMethodStatus(onSuccessHook),
        createPoint: useCreatePickupPoint(onSuccessHook),
        updatePoint: useUpdatePickupPoint(onSuccessHook),
        togglePoint: useTogglePickupPointStatus(),
        deletePoint: useDeletePickupPoint(),
      };
      return null;
    }

    renderWithClient(qc, <HookHarness />);

    // 1. Retrieve delivery settings + filtered/searched/paginated pickup points
    mockedService.listSettings.mockResolvedValueOnce(MOCK_SETTINGS);
    const loadedSettings = await qc.fetchQuery({
      queryKey: DELIVERY_QUERY_KEYS.settings(),
      queryFn: deliveryService.listSettings,
    });
    expect(loadedSettings).toHaveLength(3);

    mockedService.listPickupPoints.mockResolvedValueOnce({
      data: [MOCK_POINTS[0]],
      meta: { total: 1, page: 1, limit: 15, totalPages: 1 },
    });
    const filtered = await qc.fetchQuery({
      queryKey: DELIVERY_QUERY_KEYS.pickupPoints({
        page: 1,
        limit: 15,
        search: "Hadda",
        city: "Sana'a",
        isActive: "true",
      }),
      queryFn: () =>
        deliveryService.listPickupPoints({
          page: 1,
          limit: 15,
          search: "Hadda",
          city: "Sana'a",
          isActive: "true",
        }),
    });
    expect(mockedService.listPickupPoints).toHaveBeenCalledWith({
      page: 1,
      limit: 15,
      search: "Hadda",
      city: "Sana'a",
      isActive: "true",
    });
    expect(filtered.data[0].id).toBe("pp-custom");

    // 2. Update delivery method settings via real hook -> toast + invalidate + callback
    mockedService.updateSetting.mockResolvedValueOnce({
      ...MOCK_SETTINGS[0],
      fee: "1750.00",
    });
    await capturedHooks.updateMethod.mutateAsync({
      method: "HOME_DELIVERY",
      body: { fee: "1750.00", isEnabled: true },
    });
    expect(mockedService.updateSetting).toHaveBeenCalledWith("HOME_DELIVERY", {
      fee: "1750.00",
      isEnabled: true,
    });
    expect(toast.success).toHaveBeenCalledWith("Delivery method settings updated");

    // 3. Toggle method status via real hook
    mockedService.setMethodStatus.mockResolvedValueOnce({
      ...MOCK_SETTINGS[2],
      isEnabled: true,
    });
    await capturedHooks.toggleMethod.mutateAsync({
      method: "CUSTOM_LOCATION",
      isEnabled: true,
    });
    expect(mockedService.setMethodStatus).toHaveBeenCalledWith(
      "CUSTOM_LOCATION",
      true,
    );
    expect(toast.success).toHaveBeenCalledWith("Delivery method status updated");

    // 4. Create pickup point via real hook
    mockedService.createPickupPoint.mockResolvedValueOnce(MOCK_POINTS[0]);
    await capturedHooks.createPoint.mutateAsync({
      nameAr: "نقطة حدة الرئيسية",
      nameEn: "Hadda Flagship Hub",
      city: "Sana'a",
      area: "Hadda",
      fullAddress: "Hadda Street Building 14",
      contactPhone: "+967770001111",
      fee: "500.00",
    });
    expect(toast.success).toHaveBeenCalledWith("Pickup point created");

    // 5. Edit & clear individual fee -> null via real hook
    mockedService.updatePickupPoint.mockResolvedValueOnce({
      ...MOCK_POINTS[0],
      fee: null,
      effectiveFee: "800.00",
    });
    await capturedHooks.updatePoint.mutateAsync({
      id: "pp-custom",
      body: { fee: null },
    });
    expect(mockedService.updatePickupPoint).toHaveBeenCalledWith("pp-custom", {
      fee: null,
    });
    expect(toast.success).toHaveBeenCalledWith("Pickup point updated");

    // 6. Deactivate and activate via real hook -> status-dependent success toast
    mockedService.setPickupPointStatus.mockResolvedValueOnce({
      ...MOCK_POINTS[0],
      isActive: false,
    });
    await capturedHooks.togglePoint.mutateAsync({
      id: "pp-custom",
      isActive: false,
    });
    expect(toast.success).toHaveBeenCalledWith("Pickup point deactivated");

    mockedService.setPickupPointStatus.mockResolvedValueOnce({
      ...MOCK_POINTS[0],
      isActive: true,
    });
    await capturedHooks.togglePoint.mutateAsync({
      id: "pp-custom",
      isActive: true,
    });
    expect(toast.success).toHaveBeenCalledWith("Pickup point activated");

    // 7. Delete via real hook
    mockedService.removePickupPoint.mockResolvedValueOnce({
      id: "pp-custom",
      deleted: true,
      permanent: false,
    });
    await capturedHooks.deletePoint.mutateAsync("pp-custom");
    expect(mockedService.removePickupPoint).toHaveBeenCalledWith("pp-custom");
    expect(toast.success).toHaveBeenCalledWith("Pickup point deleted");

    expect(onSuccessHook).toHaveBeenCalledTimes(4);
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: DELIVERY_QUERY_KEYS.all,
    });

    // 8. Arabic dialogs render in RTL cleanly
    usePreferences.setState({ locale: "ar" });
    const arMethodDialog = renderWithClient(
      qc,
      <DeliveryMethodDialog
        setting={MOCK_SETTINGS[0]}
        open={true}
        onOpenChange={jest.fn()}
      />,
    );
    expect(arMethodDialog).toContain("حفظ الإعدادات");

    const arCreateForm = renderWithClient(
      qc,
      <PickupPointFormDialog
        mode="create"
        point={null}
        defaultPickupFee="800.00"
        open={true}
        onOpenChange={jest.fn()}
      />,
    );
    expect(arCreateForm).toContain("إضافة نقطة استلام");
    expect(arCreateForm).toContain("الرسوم الافتراضية لنقاط الاستلام (800.00 ريال)");
  });

  it("renders the redesigned 2-column PickupPointFormView and dashboard quick-add links in EN & AR with RBAC", () => {
    const qc = makeQueryClient();
    seedPickupPointsData(qc);
    qc.setQueryData(DELIVERY_QUERY_KEYS.pickupPoint("pp-custom"), MOCK_POINTS[0]);

    const dashHtml = renderWithClient(qc, <DeliveryDashboardView />);
    expect(dashHtml).toContain('href="/delivery/pickup-points/new"');

    const createPageEn = renderWithClient(
      qc,
      <RequirePermission permission="delivery:create">
        <PickupPointFormView mode="create" />
      </RequirePermission>,
    );
    expect(createPageEn).toContain("Add Pickup Point");
    expect(createPageEn).toContain("Bilingual Name &amp; Description");
    expect(createPageEn).toContain("Location &amp; Contact");
    expect(createPageEn).toContain("GPS Coordinates (Optional)");
    expect(createPageEn).toContain("Customer Card Preview");
    expect(createPageEn).toContain("Method default fee");
    expect(createPageEn).toContain("YER 800.00");

    const editPageEn = renderWithClient(
      qc,
      <RequirePermission permission="delivery:update">
        <PickupPointFormView mode="edit" pointId="pp-custom" />
      </RequirePermission>,
    );
    expect(editPageEn).toContain("Edit Pickup Point");
    expect(editPageEn).toContain("Hadda Flagship Hub");

    usePreferences.setState({ locale: "ar" });
    const createPageAr = renderWithClient(qc, <PickupPointFormView mode="create" />);
    expect(createPageAr).toContain("إضافة نقطة استلام");
    expect(createPageAr).toContain("معاينة بطاقة العميل");
    expect(createPageAr).toContain("الرسوم الافتراضية للطريقة");

    // Without delivery:create, new pickup point page is restricted
    useAuthStore.setState({ user: makeAdminUser(["delivery:view"]) });
    const restrictedCreate = renderWithClient(
      qc,
      <RequirePermission permission="delivery:create">
        <PickupPointFormView mode="create" />
      </RequirePermission>,
    );
    expect(restrictedCreate).not.toContain("Bilingual Name &amp; Description");
  });
});
