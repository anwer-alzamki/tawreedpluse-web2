import { api } from "@/lib/api-client";
import type { ListParams } from "@/types/api";
import type { AuditLog, Permission, Role, StaffUser } from "@/types/models";

export interface UserInput {
  email: string;
  fullName: string;
  phone?: string;
  avatar?: string;
  password?: string;
  roleIds?: string[];
  isActive?: boolean;
}

export const usersService = {
  list: (params: ListParams) => api.page<StaffUser>("/admin/users", params),
  get: (id: string) => api.get<StaffUser>(`/admin/users/${id}`),
  create: (body: UserInput & { password: string; roleIds: string[] }) => api.post<StaffUser>("/admin/users", body),
  update: (id: string, body: Partial<Omit<UserInput, "roleIds">>) => api.put<StaffUser>(`/admin/users/${id}`, body),
  setStatus: (id: string, isActive: boolean) => api.patch<StaffUser>(`/admin/users/${id}/status`, { isActive }),
  setRoles: (id: string, roleIds: string[]) => api.put<StaffUser>(`/admin/users/${id}/roles`, { roleIds }),
  remove: (id: string) => api.delete<unknown>(`/admin/users/${id}`),
};

export interface PermissionCatalog {
  items: Permission[];
  grouped: Record<string, Permission[]>;
}

export const rolesService = {
  list: () => api.get<Role[]>("/admin/roles"),
  get: (id: string) => api.get<Role>(`/admin/roles/${id}`),
  create: (body: { name: string; description?: string; permissions?: string[] }) => api.post<Role>("/admin/roles", body),
  update: (id: string, body: { name?: string; description?: string }) => api.put<Role>(`/admin/roles/${id}`, body),
  setPermissions: (id: string, permissions: string[]) => api.put<Role>(`/admin/roles/${id}/permissions`, { permissions }),
  remove: (id: string) => api.delete<unknown>(`/admin/roles/${id}`),
  permissions: () => api.get<PermissionCatalog>("/admin/permissions"),
};

export const auditService = {
  list: (params: ListParams) => api.page<AuditLog>("/admin/audit-logs", params),
};
