"use client";
import Image from "next/image";
import { useState } from "react";

export default function SmartImage({
  src,
  alt,
  className,
  sizes = "(max-width:768px) 50vw, 25vw",
  priority,
  loading,
  fill = true,
  width,
  height,
}: {
  src: string | null | undefined;
  alt: string;
  className?: string;
  sizes?: string;
  priority?: boolean;
  loading?: "eager" | "lazy";
  fill?: boolean;
  width?: number;
  height?: number;
}) {
  const [error, setError] = useState(false);
  const url = !error && src ? src : "/placeholder.svg";
  const isSvg = typeof url === "string" && url.toLowerCase().endsWith(".svg");
  const isRemote = typeof url === "string" && /^https?:\/\//i.test(url);
  // Remote images (Supabase/storage/CDN) are already optimized at source; bypass Next.js/Vercel image optimizer to avoid deployment 402 optimization-limit failures.
  const unopt = isSvg || isRemote;

  return fill ? (
    <Image
      src={url}
      alt={alt || "Product image"}
      fill
      sizes={sizes}
      className={className}
      priority={priority}
      loading={priority ? undefined : loading}
      unoptimized={unopt}
      onError={() => {
        if (!error) setError(true);
      }}
    />
  ) : (
    <Image
      src={url}
      alt={alt || "Product image"}
      width={width ?? 400}
      height={height ?? 500}
      className={className}
      priority={priority}
      loading={priority ? undefined : loading}
      unoptimized={unopt}
      onError={() => {
        if (!error) setError(true);
      }}
    />
  );
}
