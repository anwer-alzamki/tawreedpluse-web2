import { api } from "@/lib/api-client";
import type { CurrencyOverview, ExchangeRateRow } from "@/types/models";

/** Admin currency endpoints (base currency YER; SAR→YER exchange rate). */
export const currencyService = {
  /** Current rate. Requires products:view (product editors need it for the YER preview). */
  overview: () => api.get<CurrencyOverview>("/admin/currency"),
  /** Rate history, newest first. Requires currency:view. */
  history: (limit = 20) => api.get<ExchangeRateRow[]>("/admin/currency/rates", { currency: "SAR", limit }),
  /** Sets the rate and recalculates SAR product prices. Requires currency:update. */
  setRate: (body: { rate: string; note?: string }) => api.put<ExchangeRateRow>("/admin/currency/rate", { currency: "SAR", ...body }),
};
