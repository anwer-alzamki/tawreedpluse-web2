"use client";

import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ImagePlus, Loader2, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { errorMessage } from "@/lib/api-client";
import { productsService } from "@/services/catalog.service";
import { IMAGE_ACCEPT, MAX_UPLOAD_MB, uploadsService } from "@/services/uploads.service";
import type { ProductImage } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import { MediaImage } from "@/components/shared/media-image";

function useFilePicker(onFiles: (files: File[]) => void) {
  const ref = useRef<HTMLInputElement>(null);
  const input = (
    <input
      ref={ref}
      type="file"
      multiple
      accept={IMAGE_ACCEPT}
      className="sr-only"
      tabIndex={-1}
      aria-hidden
      onChange={(e) => {
        const files = Array.from(e.target.files ?? []);
        const ok = files.filter((f) => f.size <= MAX_UPLOAD_MB * 1024 * 1024);
        if (ok.length < files.length) toast.error(`Max ${MAX_UPLOAD_MB} MB per image`);
        if (ok.length) onFiles(ok);
        if (ref.current) ref.current.value = "";
      }}
    />
  );
  return { open: () => ref.current?.click(), input };
}

function Thumb({
  url,
  primary,
  onPrimary,
  onRemove,
  onUp,
  onDown,
  disabled,
}: {
  url: string;
  primary?: boolean;
  onPrimary?: () => void;
  onRemove: () => void;
  onUp?: () => void;
  onDown?: () => void;
  disabled?: boolean;
}) {
  const { t } = useT();
  return (
    <div className={cn("group relative aspect-square overflow-hidden rounded-btn border bg-muted", primary ? "border-primary ring-2 ring-primary/30" : "border-border")}>
      <MediaImage src={url} alt="" className="h-full w-full object-cover" fallback={<ImagePlus className="h-6 w-6 text-muted-foreground" />} />
      {primary && <Badge className="absolute start-2 top-2 bg-card/90">{t("common.primary")}</Badge>}
      <div className="absolute inset-x-0 bottom-0 flex justify-center gap-1 bg-gradient-to-t from-black/60 to-transparent p-2 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
        {onUp && (
          <Button type="button" size="icon-sm" variant="secondary" onClick={onUp} disabled={disabled} aria-label={t("common.moveUp")}>
            <ArrowLeft className="rtl-flip" />
          </Button>
        )}
        {onDown && (
          <Button type="button" size="icon-sm" variant="secondary" onClick={onDown} disabled={disabled} aria-label={t("common.moveDown")}>
            <ArrowRight className="rtl-flip" />
          </Button>
        )}
        {onPrimary && !primary && (
          <Button type="button" size="icon-sm" variant="secondary" onClick={onPrimary} disabled={disabled} aria-label={t("common.setPrimary")}>
            <Star />
          </Button>
        )}
        <Button type="button" size="icon-sm" variant="destructive" onClick={onRemove} disabled={disabled} aria-label={t("common.remove")}>
          <Trash2 />
        </Button>
      </div>
    </div>
  );
}

/** Create mode: upload to /admin/uploads and keep a list of URLs (sent as imageUrls). */
export function DraftImages({ value, onChange }: { value: string[]; onChange: (urls: string[]) => void }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const picker = useFilePicker(async (files) => {
    setBusy(true);
    try {
      const uploaded: string[] = [];
      for (const f of files) uploaded.push((await uploadsService.upload(f, "products")).url);
      onChange([...value, ...uploaded]);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  });
  const move = (i: number, d: number) => {
    const next = [...value];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x);
    onChange(next);
  };
  return (
    <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-5">
      {value.map((url, i) => (
        <Thumb
          key={url}
          url={url}
          primary={i === 0}
          onPrimary={() => move(i, -i)}
          onUp={i > 0 ? () => move(i, -1) : undefined}
          onDown={i < value.length - 1 ? () => move(i, 1) : undefined}
          onRemove={() => onChange(value.filter((u) => u !== url))}
        />
      ))}
      <button
        type="button"
        onClick={picker.open}
        className="flex aspect-square flex-col items-center justify-center gap-1.5 rounded-btn border-2 border-dashed border-border text-xs text-muted-foreground transition-colors hover:border-primary hover:bg-accent/40"
      >
        {busy ? <Loader2 className="h-5 w-5 animate-spin text-primary" /> : <ImagePlus className="h-5 w-5 text-primary" />}
        {busy ? t("common.uploading") : t("products.uploadImages")}
      </button>
      {picker.input}
    </div>
  );
}

/** Edit mode: images are persisted immediately through the product image endpoints. */
export function ProductImagesManager({ productId, images }: { productId: string; images: ProductImage[] }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["product", productId] });
  const wrap = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const picker = useFilePicker((files) => void wrap(() => productsService.uploadImages(productId, files)));
  const sorted = [...images].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sortOrder - b.sortOrder);
  const move = (i: number, d: number) => {
    const ids = sorted.map((x) => x.id);
    const [x] = ids.splice(i, 1);
    ids.splice(i + d, 0, x);
    void wrap(() => productsService.reorderImages(productId, ids));
  };

  return (
    <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-5">
      {sorted.map((img, i) => (
        <Thumb
          key={img.id}
          url={img.url}
          primary={img.isPrimary}
          disabled={busy}
          onPrimary={() => void wrap(() => productsService.updateImage(productId, img.id, { isPrimary: true }))}
          onUp={i > 0 ? () => move(i, -1) : undefined}
          onDown={i < sorted.length - 1 ? () => move(i, 1) : undefined}
          onRemove={() => void wrap(() => productsService.deleteImage(productId, img.id))}
        />
      ))}
      <button
        type="button"
        onClick={picker.open}
        disabled={busy}
        className="flex aspect-square flex-col items-center justify-center gap-1.5 rounded-btn border-2 border-dashed border-border text-xs text-muted-foreground transition-colors hover:border-primary hover:bg-accent/40 disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-5 w-5 animate-spin text-primary" /> : <ImagePlus className="h-5 w-5 text-primary" />}
        {busy ? t("common.uploading") : t("products.uploadImages")}
      </button>
      {picker.input}
    </div>
  );
}
