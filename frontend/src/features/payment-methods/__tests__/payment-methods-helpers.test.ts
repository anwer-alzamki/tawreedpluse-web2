import { createPaymentMethodSchema } from "@/schemas/payment-methods.schema";
import {
  buildPaymentMethodPayload,
  extractDistinctMethodCities,
  formatFeeSummary,
  parseCitiesInput,
  resolveOrderPaymentLabel,
  resolvePaymentTransactionLabel,
} from "../payment-methods-helpers";
import type { DynamicPaymentMethod, PaymentMethodSnapshot } from "@/types/models";

const MESSAGES = {
  required: "Required",
  nameMin: "Min 2 chars",
  invalidCode: "Invalid code",
  invalidPhone: "Invalid phone",
  invalidFee: "Invalid fee",
  invalidPercentage: "Must be 0-100",
  invalidAmount: "Invalid amount",
  maxBelowMin: "Max must be >= min",
  invalidSortOrder: "Invalid sort order",
};

describe("payment-methods helpers & validation schema", () => {
  it("parses deduplicated cities from English and Arabic commas", () => {
    expect(parseCitiesInput("Sanaa, Aden، sanaa, Taiz\nAden")).toEqual(["Sanaa", "Aden", "Taiz"]);
  });

  it("formats NONE, FIXED YER, and PERCENTAGE fees clearly", () => {
    expect(formatFeeSummary("NONE", "0.00", "No fee")).toBe("No fee");
    expect(formatFeeSummary("FIXED", "1500", "No fee")).toBe("1,500.00 YER");
    expect(formatFeeSummary("PERCENTAGE", "2.50", "No fee")).toBe("2.50%");
    expect(formatFeeSummary("PERCENTAGE", "3.00", "No fee")).toBe("3%");
  });

  it("validates percentage bounds and min/max order amount order", () => {
    const schema = createPaymentMethodSchema(MESSAGES);

    const badPct = schema.safeParse({
      type: "ELECTRONIC_WALLET",
      nameAr: "محفظة",
      nameEn: "Wallet",
      feeType: "PERCENTAGE",
      feeValue: "150",
      sortOrder: 0,
    });
    expect(badPct.success).toBe(false);

    const badBounds = schema.safeParse({
      type: "BANK_TRANSFER",
      nameAr: "بنك",
      nameEn: "Bank",
      feeType: "NONE",
      minOrderAmount: "5000",
      maxOrderAmount: "2000",
      sortOrder: 0,
    });
    expect(badBounds.success).toBe(false);

    const valid = schema.safeParse({
      type: "BANK_TRANSFER",
      nameAr: "بنك الكريمي",
      nameEn: "Kuraimi Bank",
      feeType: "FIXED",
      feeValue: "250.5",
      minOrderAmount: "1000",
      maxOrderAmount: "50000",
      availableCitiesText: "Sanaa, Aden",
      allowedDeliveryMethods: ["HOME_DELIVERY"],
      sortOrder: 1,
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      const payload = buildPaymentMethodPayload(valid.data);
      expect(payload).toMatchObject({
        type: "BANK_TRANSFER",
        nameAr: "بنك الكريمي",
        nameEn: "Kuraimi Bank",
        feeType: "FIXED",
        feeValue: "250.50",
        minOrderAmount: "1000.00",
        maxOrderAmount: "50000.00",
        availableCities: ["Sanaa", "Aden"],
        allowedDeliveryMethods: ["HOME_DELIVERY"],
      });
    }
  });

  it("always prefers immutable paymentMethodSnapshot over legacy enum labels", () => {
    const t = (k: string) => (k === "paymentMethod.BANK_TRANSFER" ? "Bank transfer" : k);
    const snapshot: PaymentMethodSnapshot = {
      paymentMethodId: "pm-1",
      code: "jawali-wallet",
      type: "ELECTRONIC_WALLET",
      nameEn: "Jawali Wallet",
      nameAr: "محفظة جوالي",
      feeType: "FIXED",
      feeValue: "250.00",
      feeAmount: "250.00",
      currency: "YER",
      snapshotAt: "2026-11-21T10:00:00.000Z",
    };

    expect(
      resolveOrderPaymentLabel({ paymentMethod: "BANK_TRANSFER", paymentMethodSnapshot: snapshot }, "en", t),
    ).toBe("Jawali Wallet");
    expect(
      resolveOrderPaymentLabel({ paymentMethod: "BANK_TRANSFER", paymentMethodSnapshot: snapshot }, "ar", t),
    ).toBe("محفظة جوالي");
    expect(
      resolvePaymentTransactionLabel({ method: "BANK_TRANSFER", paymentMethodSnapshot: null }, "en", t),
    ).toBe("Bank transfer");
  });

  it("extracts distinct sorted cities across methods", () => {
    const list = [
      { availableCities: ["Taiz", "Sanaa"] },
      { availableCities: ["sanaa", "Aden"] },
    ] as unknown as DynamicPaymentMethod[];
    expect(extractDistinctMethodCities(list)).toEqual(["Aden", "Sanaa", "Taiz"]);
  });
});
