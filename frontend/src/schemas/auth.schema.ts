import { z } from "zod";

export const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,72}$/;

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, "Required").email("Enter a valid email").max(160),
  password: z.string().min(1, "Required").max(72),
});
export type LoginValues = z.infer<typeof loginSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Required"),
    newPassword: z.string().regex(PASSWORD_RULE, "8–72 characters with at least one letter and one number"),
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, { path: ["confirmPassword"], message: "Passwords do not match" });
export type ChangePasswordValues = z.infer<typeof changePasswordSchema>;

export const profileSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9]{8,15}$/, "8–15 digits, optionally starting with +")
    .or(z.literal("")),
  avatar: z.string().nullable().optional(),
});
export type ProfileValues = z.infer<typeof profileSchema>;
