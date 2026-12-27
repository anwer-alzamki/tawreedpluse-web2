"use client";

import { useRef, useState } from "react";
import { FileText, ImagePlus, Loader2, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { errorMessage } from "@/lib/api-client";
import { IMAGE_ACCEPT, MAX_UPLOAD_MB, uploadsService } from "@/services/uploads.service";
import { Button } from "@/components/ui/button";
import { MediaImage } from "@/components/shared/media-image";

/** Single-file uploader that stores the returned URL (category images, logos, banners, receipts). */
export function ImageUploader({
  value,
  onChange,
  folder = "misc",
  accept = IMAGE_ACCEPT,
  className,
  aspect = "aspect-square",
  label,
}: {
  value?: string | null;
  onChange: (url: string | null) => void;
  folder?: string;
  accept?: string;
  className?: string;
  aspect?: string;
  label?: string;
}) {
  const { t } = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const isPdf = !!value && /\.pdf($|\?)/i.test(value);

  async function handle(file?: File | null) {
    if (!file) return;
    if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      toast.error(`${t("errors.fileTooLarge")} (max ${MAX_UPLOAD_MB} MB)`);
      return;
    }
    setBusy(true);
    try {
      const res = await uploadsService.upload(file, folder);
      onChange(res.url);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div className={cn("space-y-2", className)}>
      <div
        className={cn(
          "group relative flex w-full items-center justify-center overflow-hidden rounded-card border-2 border-dashed border-border bg-muted/40 transition-colors",
          aspect,
          dragOver && "border-primary bg-accent",
        )}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void handle(e.dataTransfer.files?.[0]);
        }}
      >
        {value ? (
          isPdf ? (
            <a href={value} target="_blank" rel="noreferrer" className="flex flex-col items-center gap-2 text-sm text-primary">
              <FileText className="h-10 w-10" /> PDF
            </a>
          ) : (
            <MediaImage
              src={value}
              alt={label ?? ""}
              priority
              className="h-full w-full object-cover"
              fallback={<ImagePlus className="h-6 w-6 text-muted-foreground" />}
            />
          )
        ) : (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground hover:text-foreground"
          >
            {busy ? <Loader2 className="h-6 w-6 animate-spin text-primary" /> : <ImagePlus className="h-7 w-7 text-primary" />}
            <span>{busy ? t("common.uploading") : t("common.dragDrop")}</span>
          </button>
        )}
        {busy && value && (
          <div className="absolute inset-0 flex items-center justify-center bg-card/70">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        )}
      </div>
      {value && (
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => inputRef.current?.click()} disabled={busy}>
            <Upload /> {t("common.replace")}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)} disabled={busy} aria-label={t("common.remove")}>
            <Trash2 /> {t("common.remove")}
          </Button>
        </div>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="sr-only"
        tabIndex={-1}
        aria-label={label ?? t("common.upload")}
        onChange={(e) => void handle(e.target.files?.[0])}
      />
    </div>
  );
}
