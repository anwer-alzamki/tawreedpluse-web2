import { create } from "zustand";
import type { StorefrontCustomer } from "@/types/storefront";

interface CustomerAuthState {
  accessToken: string | null;
  customer: StorefrontCustomer | null;
  guestSessionId: string | null;
  setCustomerSession: (accessToken: string, customer: StorefrontCustomer) => void;
  setGuestSessionId: (guestSessionId: string) => void;
  clearCustomerSession: () => void;
}

export const useCustomerAuthStore = create<CustomerAuthState>((set) => ({
  accessToken: null,
  customer: null,
  guestSessionId: null,
  setCustomerSession: (accessToken, customer) => set({ accessToken, customer }),
  setGuestSessionId: (guestSessionId) => set({ guestSessionId }),
  clearCustomerSession: () => set({ accessToken: null, customer: null }),
}));
