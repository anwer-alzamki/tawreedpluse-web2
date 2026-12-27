import { create } from "zustand";
import type { AdminUser } from "@/types/models";

type AuthStatus = "idle" | "loading" | "authenticated" | "unauthenticated";

interface AuthState {
  /** Access token is kept in memory only — never persisted to storage. */
  accessToken: string | null;
  user: AdminUser | null;
  status: AuthStatus;
  setSession: (token: string, user: AdminUser) => void;
  setUser: (user: AdminUser) => void;
  setToken: (token: string) => void;
  setStatus: (status: AuthStatus) => void;
  clear: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  accessToken: null,
  user: null,
  status: "idle",
  setSession: (accessToken, user) => set({ accessToken, user, status: "authenticated" }),
  setUser: (user) => set({ user }),
  setToken: (accessToken) => set({ accessToken }),
  setStatus: (status) => set({ status }),
  clear: () => set({ accessToken: null, user: null, status: "unauthenticated" }),
}));
