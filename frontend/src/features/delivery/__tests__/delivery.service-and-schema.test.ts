import { ApiError, api } from "@/lib/api-client";
import en from "@/lib/i18n/en";
import ar from "@/lib/i18n/ar";
import { NAV } from "@/components/layout/nav-config";
import { deliveryService } from "@/services/delivery.service";
import {
  createDeliverySettingsSchema,
  createPickupPointSchema,
  deliverySettingsSchema,
  pickupPointSchema,
} from "@/schemas/delivery.schema";
import {
  buildDeliverySettingsPayload,
  buildPickupPointPayload,
  extractApiFieldErrors,
  extractDistinctCities,
  getPickupPointFeeInfo,
  sortDeliverySettings,
} from "../delivery-helpers";
import type { DeliverySettings, PickupPoint } from "@/types/models";

jest.mock("@/lib/api-client", () => {
  const actual = jest.requireActual("@/lib/api-client");
  return {
    ...actual,
    api: {
      get: jest.fn(),
      page: jest.fn(),
      post: jest.fn(),
      put: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
      download: jest.fn(),
    },
  };
});

const mockedApi = api as jest.Mocked<typeof api>;

describe("delivery i18n, navigation, schemas, helpers, and service", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("i18n parity and sidebar navigation", () => {
    it("registers Delivery Management in the sidebar under delivery:view permission", () => {
      const salesGroup = NAV.find((g) => g.labelKey === "nav.sales");
      const deliveryNav = salesGroup?.items.find((i) => i.href === "/delivery");
      expect(deliveryNav).toBeDefined();
      expect(deliveryNav?.labelKey).toBe("nav.delivery");
      expect(deliveryNav?.permission).toBe("delivery:view");
    });

    it("provides complete English and Arabic translation trees for delivery", () => {
      const collectKeys = (obj: Record<string, unknown>, prefix = ""): string[] =>
        Object.entries(obj).flatMap(([k, v]) => {
          const path = prefix ? `${prefix}.${k}` : k;
          if (v && typeof v === "object" && !Array.isArray(v)) {
            return collectKeys(v as Record<string, unknown>, path);
          }
          return [path];
        });

      expect(collectKeys(ar.delivery).sort()).toEqual(collectKeys(en.delivery).sort());
      expect(en.nav.delivery).toBe("Delivery Management");
      expect(ar.nav.delivery).toBe("إدارة التوصيل");
    });
  });

  describe("Zod validation schemas", () => {
    it("validates delivery method settings and rejects negative/invalid YER fees", () => {
      const valid = deliverySettingsSchema.safeParse({
        fee: "1500.00",
        isEnabled: true,
        nameEn: "Home Delivery",
        nameAr: "التوصيل للمنزل",
        descriptionEn: "Fast city delivery",
        descriptionAr: "توصيل سريع داخل المدينة",
      });
      expect(valid.success).toBe(true);

      const zeroFee = deliverySettingsSchema.safeParse({
        fee: "0",
        isEnabled: false,
        nameEn: "Pickup Point",
        nameAr: "نقطة استلام",
      });
      expect(zeroFee.success).toBe(true);

      const negativeFee = deliverySettingsSchema.safeParse({
        fee: "-100",
        isEnabled: true,
        nameEn: "Home Delivery",
        nameAr: "التوصيل للمنزل",
      });
      expect(negativeFee.success).toBe(false);
      if (!negativeFee.success) {
        expect(negativeFee.error.flatten().fieldErrors.fee).toBeDefined();
      }

      const shortName = createDeliverySettingsSchema({ nameMin: "Short" }).safeParse({
        fee: "1000",
        isEnabled: true,
        nameEn: "A",
        nameAr: "ب",
      });
      expect(shortName.success).toBe(false);
    });

    it("validates pickup point required fields, coordinates, phone, and optional fee", () => {
      const valid = pickupPointSchema.safeParse({
        nameAr: "فرع حدة",
        nameEn: "Hadda Branch",
        descriptionAr: "مقابل المركز التجاري",
        descriptionEn: "Opposite the shopping center",
        city: "Sana'a",
        area: "Hadda",
        fullAddress: "Hadda Street Building 14",
        contactPhone: "+967770001111",
        latitude: "15.3201",
        longitude: "44.1912",
        fee: "600.00",
        isActive: true,
        sortOrder: 1,
      });
      expect(valid.success).toBe(true);

      const withoutOptionalFeeOrCoords = pickupPointSchema.safeParse({
        nameAr: "فرع عدن",
        nameEn: "Aden Branch",
        descriptionAr: "",
        descriptionEn: "",
        city: "Aden",
        area: "Crater",
        fullAddress: "Main Commercial Road 8",
        contactPhone: "770002222",
        latitude: "",
        longitude: "",
        fee: "",
        isActive: true,
        sortOrder: 0,
      });
      expect(withoutOptionalFeeOrCoords.success).toBe(true);

      const invalidCoords = createPickupPointSchema().safeParse({
        nameAr: "نقطة اختبار",
        nameEn: "Test Point",
        city: "Taiz",
        area: "Hawban",
        fullAddress: "Street 12 near square",
        contactPhone: "+967770001111",
        latitude: "95.5",
        longitude: "-190",
        fee: "-50",
        isActive: true,
        sortOrder: -1,
      });
      expect(invalidCoords.success).toBe(false);
      if (!invalidCoords.success) {
        const errors = invalidCoords.error.flatten().fieldErrors;
        expect(errors.latitude).toBeDefined();
        expect(errors.longitude).toBeDefined();
        expect(errors.fee).toBeDefined();
        expect(errors.sortOrder).toBeDefined();
      }

      const invalidPhoneAndMissing = pickupPointSchema.safeParse({
        nameAr: "",
        nameEn: "",
        city: "I",
        area: "",
        fullAddress: "12",
        contactPhone: "abc-12",
        latitude: "",
        longitude: "",
        fee: "",
        isActive: true,
        sortOrder: 0,
      });
      expect(invalidPhoneAndMissing.success).toBe(false);
      if (!invalidPhoneAndMissing.success) {
        const errors = invalidPhoneAndMissing.error.flatten().fieldErrors;
        expect(errors.nameAr).toBeDefined();
        expect(errors.nameEn).toBeDefined();
        expect(errors.city).toBeDefined();
        expect(errors.area).toBeDefined();
        expect(errors.fullAddress).toBeDefined();
        expect(errors.contactPhone).toBeDefined();
      }

      const unpairedCoordinate = pickupPointSchema.safeParse({
        nameAr: "نقطة حدة",
        nameEn: "Hadda Point",
        city: "Sana'a",
        area: "Hadda",
        fullAddress: "Hadda Road",
        contactPhone: "+967770001111",
        latitude: "15.3201",
        longitude: "",
        fee: "",
        isActive: true,
        sortOrder: 0,
      });
      expect(unpairedCoordinate.success).toBe(false);
      if (!unpairedCoordinate.success) {
        expect(unpairedCoordinate.error.flatten().fieldErrors.longitude).toBeDefined();
      }
    });
  });

  describe("helpers & payload builders", () => {
    it("sorts delivery methods in canonical HOME_DELIVERY -> PICKUP_POINT -> CUSTOM_LOCATION order", () => {
      const unordered = [
        { method: "CUSTOM_LOCATION", sortOrder: 1 },
        { method: "PICKUP_POINT", sortOrder: 2 },
        { method: "HOME_DELIVERY", sortOrder: 3 },
      ] as DeliverySettings[];

      expect(sortDeliverySettings(unordered).map((s) => s.method)).toEqual([
        "HOME_DELIVERY",
        "PICKUP_POINT",
        "CUSTOM_LOCATION",
      ]);
    });

    it("distinguishes individual pickup point fee vs default PICKUP_POINT fee in YER", () => {
      const withCustom = getPickupPointFeeInfo(
        { fee: "500.00", effectiveFee: "500.00" },
        "800.00",
      );
      expect(withCustom).toEqual({
        usesIndividualFee: true,
        feeAmount: "500.00",
        currency: "YER",
      });

      const usingDefault = getPickupPointFeeInfo(
        { fee: null, effectiveFee: "800.00" },
        "800.00",
      );
      expect(usingDefault).toEqual({
        usesIndividualFee: false,
        feeAmount: "800.00",
        currency: "YER",
      });
    });

    it("builds nullable payloads cleanly (clearing fee override sets fee: null)", () => {
      expect(
        buildDeliverySettingsPayload({
          fee: "1200.00 ",
          isEnabled: true,
          nameEn: " Home Delivery ",
          nameAr: " التوصيل للمنزل ",
          descriptionEn: "   ",
          descriptionAr: " توصيل سريع ",
        }),
      ).toEqual({
        fee: "1200.00",
        isEnabled: true,
        nameEn: "Home Delivery",
        nameAr: "التوصيل للمنزل",
        descriptionEn: null,
        descriptionAr: "توصيل سريع",
      });

      expect(
        buildPickupPointPayload({
          nameAr: " فرع حدة ",
          nameEn: " Hadda Hub ",
          descriptionAr: "",
          descriptionEn: " Open daily ",
          city: " Sana'a ",
          area: " Hadda ",
          fullAddress: " Hadda Road ",
          contactPhone: " +967770001111 ",
          latitude: "",
          longitude: "44.191",
          fee: "   ",
          isActive: false,
          sortOrder: 3,
        }),
      ).toEqual({
        nameAr: "فرع حدة",
        nameEn: "Hadda Hub",
        descriptionAr: null,
        descriptionEn: "Open daily",
        city: "Sana'a",
        area: "Hadda",
        fullAddress: "Hadda Road",
        contactPhone: "+967770001111",
        latitude: null,
        longitude: 44.191,
        fee: null,
        isActive: false,
        sortOrder: 3,
      });
    });

    it("extracts distinct sorted cities and keeps selected city filter", () => {
      const pts = [
        { city: "Taiz" },
        { city: "Aden" },
        { city: "Taiz" },
        { city: "Sana'a" },
      ] as PickupPoint[];

      expect(extractDistinctCities(pts, "Mukalla")).toEqual([
        "Aden",
        "Mukalla",
        "Sana'a",
        "Taiz",
      ]);
    });

    it("extracts nested backend validation field errors from ApiError", () => {
      const apiErr = new ApiError("Validation failed", 400, [
        { field: "fee", messages: ["fee must be non-negative"] },
        { field: "contactPhone", messages: ["Invalid phone number"] },
      ]);

      expect(extractApiFieldErrors(apiErr)).toEqual({
        formMessage: "Validation failed",
        fieldErrors: {
          fee: "fee must be non-negative",
          contactPhone: "Invalid phone number",
        },
      });
    });
  });

  describe("deliveryService API integration", () => {
    it("calls delivery settings endpoints with exact documented URLs and bodies", async () => {
      await deliveryService.listSettings();
      expect(mockedApi.get).toHaveBeenCalledWith("/admin/delivery/settings");

      await deliveryService.getSetting("HOME_DELIVERY");
      expect(mockedApi.get).toHaveBeenCalledWith(
        "/admin/delivery/settings/HOME_DELIVERY",
      );

      await deliveryService.updateSetting("CUSTOM_LOCATION", {
        fee: "2000.00",
        isEnabled: true,
        nameEn: "Custom Pin",
        nameAr: "موقع مخصص",
      });
      expect(mockedApi.put).toHaveBeenCalledWith(
        "/admin/delivery/settings/CUSTOM_LOCATION",
        {
          fee: "2000.00",
          isEnabled: true,
          nameEn: "Custom Pin",
          nameAr: "موقع مخصص",
        },
      );

      await deliveryService.setMethodStatus("PICKUP_POINT", false);
      expect(mockedApi.patch).toHaveBeenCalledWith(
        "/admin/delivery/settings/PICKUP_POINT/status",
        { isEnabled: false },
      );

      await deliveryService.setMethodFee("HOME_DELIVERY", "1500.00");
      expect(mockedApi.patch).toHaveBeenCalledWith(
        "/admin/delivery/settings/HOME_DELIVERY/fee",
        { fee: "1500.00" },
      );
    });

    it("calls pickup point CRUD, status, fee, search, filter, and delete endpoints", async () => {
      await deliveryService.listPickupPoints({
        page: 2,
        limit: 15,
        search: "Hadda",
        city: "Sana'a",
        isActive: "true",
        sortBy: "city",
        sortOrder: "asc",
      });
      expect(mockedApi.page).toHaveBeenCalledWith("/admin/delivery/pickup-points", {
        page: 2,
        limit: 15,
        search: "Hadda",
        city: "Sana'a",
        isActive: "true",
        sortBy: "city",
        sortOrder: "asc",
      });

      await deliveryService.getPickupPoint("pp-1");
      expect(mockedApi.get).toHaveBeenCalledWith("/admin/delivery/pickup-points/pp-1");

      await deliveryService.createPickupPoint({
        nameAr: "نقطة حدة",
        nameEn: "Hadda Point",
        city: "Sana'a",
        area: "Hadda",
        fullAddress: "Hadda Street 5",
        contactPhone: "+967770001111",
        fee: "500.00",
      });
      expect(mockedApi.post).toHaveBeenCalledWith("/admin/delivery/pickup-points", {
        nameAr: "نقطة حدة",
        nameEn: "Hadda Point",
        city: "Sana'a",
        area: "Hadda",
        fullAddress: "Hadda Street 5",
        contactPhone: "+967770001111",
        fee: "500.00",
      });

      await deliveryService.updatePickupPoint("pp-1", { fee: null });
      expect(mockedApi.put).toHaveBeenCalledWith("/admin/delivery/pickup-points/pp-1", {
        fee: null,
      });

      await deliveryService.setPickupPointStatus("pp-1", false);
      expect(mockedApi.patch).toHaveBeenCalledWith(
        "/admin/delivery/pickup-points/pp-1/status",
        { isActive: false },
      );

      await deliveryService.setPickupPointFee("pp-1", "900.00");
      expect(mockedApi.patch).toHaveBeenCalledWith(
        "/admin/delivery/pickup-points/pp-1/fee",
        { fee: "900.00" },
      );

      await deliveryService.removePickupPoint("pp-1");
      expect(mockedApi.delete).toHaveBeenCalledWith("/admin/delivery/pickup-points/pp-1");
    });

    it("propagates API failures cleanly (403 Forbidden & 500)", async () => {
      mockedApi.put.mockRejectedValueOnce(
        new ApiError("Forbidden: missing permission delivery:update", 403),
      );
      await expect(
        deliveryService.updateSetting("HOME_DELIVERY", { fee: "1000.00" }),
      ).rejects.toThrow("Forbidden: missing permission delivery:update");

      mockedApi.post.mockRejectedValueOnce(new ApiError("Internal Server Error", 500));
      await expect(
        deliveryService.createPickupPoint({
          nameAr: "نقطة",
          nameEn: "Point",
          city: "Sana'a",
          area: "Hadda",
          fullAddress: "Address 123",
          contactPhone: "+967770001111",
        }),
      ).rejects.toThrow("Internal Server Error");
    });
  });
});
