import { api } from "@/lib/api-client";
import type { ListParams } from "@/types/api";
import type { AppSetting, Banner, Campaign, Faq, HomeSection } from "@/types/models";

export type BannerInput = Omit<Banner, "id" | "createdAt" | "updatedAt">;
export type HomeSectionInput = Omit<HomeSection, "id" | "createdAt" | "updatedAt">;
export type FaqInput = Omit<Faq, "id">;
export type CampaignInput = Omit<Campaign, "id" | "createdAt" | "updatedAt" | "pushSentAt" | "coupon" | "status">;

export const bannersService = {
  list: (params: ListParams = {}) => api.page<Banner>("/admin/banners", { limit: 100, ...params }),
  create: (body: Partial<BannerInput>) => api.post<Banner>("/admin/banners", body),
  update: (id: string, body: Partial<BannerInput>) => api.put<Banner>(`/admin/banners/${id}`, body),
  remove: (id: string) => api.delete<unknown>(`/admin/banners/${id}`),
  reorder: (ids: string[]) => api.put<unknown>("/admin/banners/reorder", { ids }),
};

export const homeSectionsService = {
  list: () => api.page<HomeSection>("/admin/home-sections", { limit: 100 }),
  create: (body: Partial<HomeSectionInput>) => api.post<HomeSection>("/admin/home-sections", body),
  update: (id: string, body: Partial<HomeSectionInput>) => api.put<HomeSection>(`/admin/home-sections/${id}`, body),
  remove: (id: string) => api.delete<unknown>(`/admin/home-sections/${id}`),
  reorder: (ids: string[]) => api.put<unknown>("/admin/home-sections/reorder", { ids }),
};

export const faqsService = {
  list: () => api.page<Faq>("/admin/faqs", { limit: 100 }),
  create: (body: Partial<FaqInput>) => api.post<Faq>("/admin/faqs", body),
  update: (id: string, body: Partial<FaqInput>) => api.put<Faq>(`/admin/faqs/${id}`, body),
  remove: (id: string) => api.delete<unknown>(`/admin/faqs/${id}`),
};

export const settingsService = {
  list: () => api.get<AppSetting[]>("/admin/settings"),
  update: (key: string, value: unknown, isPublic?: boolean) => api.put<AppSetting>(`/admin/settings/${key}`, { value, isPublic }),
};

export const campaignsService = {
  list: (params: ListParams = {}) => api.page<Campaign>("/admin/campaigns", params),
  create: (body: Partial<CampaignInput>) => api.post<Campaign>("/admin/campaigns", body),
  update: (id: string, body: Partial<CampaignInput>) => api.put<Campaign>(`/admin/campaigns/${id}`, body),
  remove: (id: string) => api.delete<unknown>(`/admin/campaigns/${id}`),
  send: (id: string) => api.post<unknown>(`/admin/campaigns/${id}/send`),
};
