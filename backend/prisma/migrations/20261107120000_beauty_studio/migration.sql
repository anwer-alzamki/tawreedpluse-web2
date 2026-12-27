-- Beauty Studio (additive only): product try-on metadata, variant shade fields,
-- role-based product media and face models. No column is dropped, renamed or retyped;
-- every new column is nullable or has a default, so existing rows and API consumers are unaffected.
-- Existing product_images rows become role=MAIN, mediaType=IMAGE (the current gallery).

-- CreateEnum
CREATE TYPE "ProductType" AS ENUM ('NAIL_POLISH', 'LIPSTICK', 'FACE_POWDER', 'FOUNDATION', 'BLUSH', 'HIGHLIGHTER', 'BRONZER', 'SKINCARE_CREAM', 'SKINCARE_SERUM', 'SKINCARE_GEL', 'SKINCARE_FOAM', 'SKINCARE_CLAY', 'SKINCARE_TONER', 'OTHER');

-- CreateEnum
CREATE TYPE "VirtualTryOnType" AS ENUM ('NAIL', 'LIP', 'FACE', 'SKINCARE', 'NONE');

-- CreateEnum
CREATE TYPE "ProductTexture" AS ENUM ('CREAM', 'SERUM', 'GEL', 'FOAM', 'CLAY', 'TONER', 'LIQUID', 'POWDER', 'BALM', 'OIL', 'LOTION', 'STICK');

-- CreateEnum
CREATE TYPE "ProductFinish" AS ENUM ('MATTE', 'SATIN', 'CREAM', 'GLOSSY', 'SHEER', 'SHIMMER', 'PEARL', 'GLITTER', 'METALLIC', 'NATURAL', 'DEWY', 'RADIANT');

-- CreateEnum
CREATE TYPE "MediaRole" AS ENUM ('MAIN', 'HERO', 'THUMBNAIL', 'APPLICATION', 'TEXTURE', 'VARIANT', 'TRY_ON_BASE', 'TRY_ON_MASK', 'TRY_ON_OVERLAY', 'TRY_ON_PREVIEW');

-- CreateEnum
CREATE TYPE "MediaType" AS ENUM ('IMAGE', 'VIDEO');

-- CreateEnum
CREATE TYPE "SkinTone" AS ENUM ('LIGHT', 'MEDIUM', 'DEEP');

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "applicationInstructionsAr" TEXT,
ADD COLUMN     "applicationInstructionsEn" TEXT,
ADD COLUMN     "finish" "ProductFinish",
ADD COLUMN     "howToUseAr" TEXT,
ADD COLUMN     "howToUseEn" TEXT,
ADD COLUMN     "ingredientsAr" TEXT,
ADD COLUMN     "ingredientsEn" TEXT,
ADD COLUMN     "isVirtualTryOnEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "productType" "ProductType",
ADD COLUMN     "texture" "ProductTexture",
ADD COLUMN     "virtualTryOnType" "VirtualTryOnType";

-- AlterTable
ALTER TABLE "product_images" ADD COLUMN     "mediaType" "MediaType" NOT NULL DEFAULT 'IMAGE',
ADD COLUMN     "role" "MediaRole" NOT NULL DEFAULT 'MAIN',
ADD COLUMN     "variantId" TEXT;

-- AlterTable
ALTER TABLE "product_variants" ADD COLUMN     "finish" "ProductFinish",
ADD COLUMN     "shadeCode" TEXT;

-- CreateTable
CREATE TABLE "face_models" (
    "id" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "skinTone" "SkinTone" NOT NULL,
    "baseImageUrl" TEXT NOT NULL,
    "faceMaskUrl" TEXT,
    "cheekMaskUrl" TEXT,
    "highlightMaskUrl" TEXT,
    "contourMaskUrl" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "face_models_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "face_models_isActive_sortOrder_idx" ON "face_models"("isActive", "sortOrder");

-- CreateIndex
CREATE INDEX "products_productType_idx" ON "products"("productType");

-- CreateIndex
CREATE INDEX "product_images_productId_role_idx" ON "product_images"("productId", "role");

-- CreateIndex
CREATE INDEX "product_images_variantId_idx" ON "product_images"("variantId");

-- AddForeignKey
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

