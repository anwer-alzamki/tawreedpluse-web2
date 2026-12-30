import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { StorefrontCustomer } from "@/types/storefront";

interface CustomerAuthState {
  accessToken: string | null;
  customer: StorefrontCustomer | null;
  guestSessionId: string | null;
  conversationId: string | null;
  setCustomerSession: (accessToken: string, customer: StorefrontCustomer) => void;
  setGuestSessionId: (guestSessionId: string) => void;
  setConversationId: (conversationId: string | null) => void;
  clearCustomerSession: () => void;
}

export const useCustomerAuthStore = create<CustomerAuthState>()(
  persist(
    (set) => ({
      accessToken: null,
      customer: null,
      guestSessionId: null,
      conversationId: null,
      setCustomerSession: (accessToken, customer) => set({ accessToken, customer }),
      setGuestSessionId: (guestSessionId) => set({ guestSessionId }),
      setConversationId: (conversationId) => set({ conversationId }),
      clearCustomerSession: () => set({ accessToken: null, customer: null }),
    }),
    {
      name: "tawreed-storefront-session",
      partialize: (state) => ({
        accessToken: state.accessToken,
        customer: state.customer,
        guestSessionId: state.guestSessionId,
        conversationId: state.conversationId,
      }),
    },
  ),
);
