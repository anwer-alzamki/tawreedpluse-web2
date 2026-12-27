import { api, request } from "@/lib/api-client";
import type { AdminUser } from "@/types/models";

export interface LoginResponse {
  user: AdminUser;
  accessToken: string;
  expiresIn: number;
}

export const authService = {
  login: (identifier: string, password: string) =>
    request<LoginResponse>("/admin/auth/login", { method: "POST", body: { identifier, password }, noRefresh: true }),
  logout: () => request<{ loggedOut: boolean }>("/admin/auth/logout", { method: "POST", body: {}, noRefresh: true }),
  me: () => api.get<AdminUser>("/admin/auth/me"),
  updateProfile: (body: { fullName?: string; phone?: string | null; avatar?: string | null }) => api.put<AdminUser>("/admin/auth/me", body),
  changePassword: (currentPassword: string, newPassword: string) =>
    api.put<{ message: string; accessToken: string }>("/admin/auth/me/password", { currentPassword, newPassword }),
};
