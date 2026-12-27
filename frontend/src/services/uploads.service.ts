import { api } from "@/lib/api-client";

export interface UploadResult {
  url: string;
  key: string;
}

export const MAX_UPLOAD_MB = 5;
export const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/gif";
export const RECEIPT_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";

export const uploadsService = {
  upload(file: File, folder = "misc") {
    const form = new FormData();
    form.append("file", file);
    return api.upload<UploadResult>("/admin/uploads", form, { folder });
  },
};
