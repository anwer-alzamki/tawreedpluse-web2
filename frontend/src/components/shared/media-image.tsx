"use client";

import { useState, type ImgHTMLAttributes, type ReactNode } from "react";
import { resolveMediaUrl } from "@/lib/media";

export interface MediaImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> {
  src?: string | null;
  fallback?: ReactNode;
  priority?: boolean;
}

/**
 * Renders catalog and uploaded media safely in Porter, normalizing legacy local URLs,
 * prioritizing LCP images when requested, and falling back cleanly when an asset is missing.
 */
export function MediaImage({ src, fallback = null, priority = false, alt = "", loading, decoding, onError, ...props }: MediaImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const resolved = resolveMediaUrl(src);

  if (!resolved || failedSrc === resolved) return <>{fallback}</>;

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      {...props}
      src={resolved}
      alt={alt}
      loading={priority ? undefined : (loading ?? "lazy")}
      decoding={decoding ?? "async"}
      {...(priority ? { fetchPriority: "high" as const } : {})}
      onError={(e) => {
        setFailedSrc(resolved);
        onError?.(e);
      }}
    />
  );
}

