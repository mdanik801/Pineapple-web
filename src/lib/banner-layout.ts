// src/lib/banner-layout.ts
// Canonical normalization and CSS layout helpers for responsive Visual Banner layouts.

import type { CSSProperties } from "react";

export type BannerElementKey = "title" | "subtitle" | "description" | "cta";
export type BannerAnchorX = "left" | "center" | "right";
export type BannerAnchorY = "top" | "center" | "bottom";
export type BannerTextAlign = "left" | "center" | "right";

export type BannerElementLayout = {
  x: number;
  y: number;
  anchorX: BannerAnchorX;
  anchorY: BannerAnchorY;
  maxWidth: number;
  textAlign: BannerTextAlign;
  zIndex: number;
  visible: boolean;
  fontSize: number;
  fontWeight: number;
  color: string;
  lineHeight: number;
};

export type BannerCtaLayout = BannerElementLayout & {
  backgroundColor: string;
  borderRadius: number;
  paddingX: number;
  paddingY: number;
  width: number | null;
  height: number | null;
};

export type BannerOverlayConfig = {
  enabled: boolean;
  type: "gradient-left" | "gradient-bottom" | "solid" | "none";
  color: string;
  opacity: number;
};

export type BannerDeviceLayout = {
  overlay: BannerOverlayConfig;
  elements: {
    title: BannerElementLayout;
    subtitle: BannerElementLayout;
    description: BannerElementLayout;
    cta: BannerCtaLayout;
  };
};

export type BannerLayoutConfig = {
  version: number;
  desktop: BannerDeviceLayout;
  mobile: BannerDeviceLayout;
};

const DESKTOP_REF_WIDTH = 1280;
const MOBILE_REF_WIDTH = 390;

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function clamp(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function defaultDeviceLayout(device: "desktop" | "mobile"): BannerDeviceLayout {
  const isMobile = device === "mobile";
  return {
    overlay: {
      enabled: true,
      type: "gradient-left",
      color: "#000000",
      opacity: isMobile ? 0.48 : 0.45,
    },
    elements: {
      title: {
        x: 6,
        y: isMobile ? 20 : 25,
        anchorX: "left",
        anchorY: "top",
        maxWidth: isMobile ? 88 : 50,
        textAlign: "left",
        zIndex: 30,
        visible: true,
        fontSize: isMobile ? 28 : 52,
        fontWeight: 600,
        color: "#FFFFFF",
        lineHeight: 1.15,
      },
      subtitle: {
        x: 6,
        y: isMobile ? 42 : 45,
        anchorX: "left",
        anchorY: "top",
        maxWidth: isMobile ? 86 : 44,
        textAlign: "left",
        zIndex: 25,
        visible: true,
        fontSize: isMobile ? 14 : 18,
        fontWeight: 500,
        color: "#F3F4F6",
        lineHeight: 1.35,
      },
      description: {
        x: 6,
        y: isMobile ? 52 : 54,
        anchorX: "left",
        anchorY: "top",
        maxWidth: isMobile ? 88 : 46,
        textAlign: "left",
        zIndex: 20,
        visible: true,
        fontSize: isMobile ? 13 : 15,
        fontWeight: 400,
        color: "#E5E7EB",
        lineHeight: 1.5,
      },
      cta: {
        x: 6,
        y: isMobile ? 74 : 72,
        anchorX: "left",
        anchorY: "top",
        maxWidth: isMobile ? 82 : 40,
        textAlign: "center",
        zIndex: 35,
        visible: true,
        fontSize: isMobile ? 12 : 14,
        fontWeight: 600,
        color: "#FFFFFF",
        lineHeight: 1.1,
        backgroundColor: "#C49A3E",
        borderRadius: 4,
        paddingX: isMobile ? 18 : 24,
        paddingY: isMobile ? 10 : 12,
        width: null,
        height: null,
      },
    },
  };
}

function normalizeElement(
  rawEl: unknown,
  def: BannerElementLayout | BannerCtaLayout,
  isCta: boolean
): BannerElementLayout | BannerCtaLayout {
  const src = isRecord(rawEl) ? rawEl : {};
  const anchorX: BannerAnchorX =
    src.anchorX === "center" || src.anchorX === "right" ? src.anchorX : "left";
  const anchorY: BannerAnchorY =
    src.anchorY === "center" || src.anchorY === "bottom" ? src.anchorY : "top";
  const textAlign: BannerTextAlign =
    src.textAlign === "center" || src.textAlign === "right" ? src.textAlign : "left";

  const base: BannerElementLayout = {
    x: round2(clamp(src.x, 0, 100, def.x)),
    y: round2(clamp(src.y, 0, 100, def.y)),
    anchorX,
    anchorY,
    maxWidth: round2(clamp(src.maxWidth, 10, 100, def.maxWidth)),
    textAlign,
    zIndex: Math.round(clamp(src.zIndex, 1, 100, def.zIndex)),
    visible: src.visible !== false,
    fontSize: round2(clamp(src.fontSize, 8, 160, def.fontSize)),
    fontWeight: Math.round(clamp(src.fontWeight, 300, 900, def.fontWeight)),
    color: typeof src.color === "string" && src.color.trim() ? src.color.trim() : def.color,
    lineHeight: round2(clamp(src.lineHeight, 0.8, 3, def.lineHeight)),
  };

  if (!isCta) return base;
  const ctaDef = def as BannerCtaLayout;
  const rawWidth = src.width !== null && src.width !== "" && Number.isFinite(Number(src.width)) && Number(src.width) > 0
    ? Math.round(clamp(src.width, 40, 600, 140))
    : null;
  const rawHeight = src.height !== null && src.height !== "" && Number.isFinite(Number(src.height)) && Number(src.height) > 0
    ? Math.round(clamp(src.height, 20, 240, 44))
    : null;

  return {
    ...base,
    backgroundColor:
      typeof src.backgroundColor === "string" && src.backgroundColor.trim()
        ? src.backgroundColor.trim()
        : ctaDef.backgroundColor,
    borderRadius: round2(clamp(src.borderRadius, 0, 999, ctaDef.borderRadius)),
    paddingX: round2(clamp(src.paddingX, 0, 120, ctaDef.paddingX)),
    paddingY: round2(clamp(src.paddingY, 0, 80, ctaDef.paddingY)),
    width: rawWidth,
    height: rawHeight,
  };
}

function normalizeDeviceLayout(rawDevice: unknown, device: "desktop" | "mobile"): BannerDeviceLayout {
  const def = defaultDeviceLayout(device);
  const src = isRecord(rawDevice) ? rawDevice : {};
  const rawOverlay = isRecord(src.overlay) ? src.overlay : {};
  const rawEls = isRecord(src.elements) ? src.elements : {};
  const overlayType: BannerOverlayConfig["type"] =
    rawOverlay.type === "gradient-bottom" || rawOverlay.type === "solid" || rawOverlay.type === "none"
      ? rawOverlay.type
      : "gradient-left";

  return {
    overlay: {
      enabled: rawOverlay.enabled !== false,
      type: overlayType,
      color:
        typeof rawOverlay.color === "string" && rawOverlay.color.trim()
          ? rawOverlay.color.trim()
          : def.overlay.color,
      opacity: round2(clamp(rawOverlay.opacity, 0, 1, def.overlay.opacity)),
    },
    elements: {
      title: normalizeElement(rawEls.title, def.elements.title, false),
      subtitle: normalizeElement(rawEls.subtitle, def.elements.subtitle, false),
      description: normalizeElement(rawEls.description, def.elements.description, false),
      cta: normalizeElement(rawEls.cta, def.elements.cta, true) as BannerCtaLayout,
    },
  };
}

export function normalizeBannerLayoutConfig(raw: unknown): BannerLayoutConfig | null {
  if (!isRecord(raw)) return null;
  if (!("desktop" in raw) && !("mobile" in raw) && !("version" in raw)) return null;
  return {
    version: 1,
    desktop: normalizeDeviceLayout(raw.desktop, "desktop"),
    mobile: normalizeDeviceLayout(raw.mobile, "mobile"),
  };
}

function hexToRgba(hex: string, alpha: number): string {
  const fallback = `rgba(0, 0, 0, ${alpha})`;
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if ([r, g, b].some(Number.isNaN)) return fallback;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if ([r, g, b].some(Number.isNaN)) return fallback;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return fallback;
}

export function computeBackdropStyle(overlay?: BannerOverlayConfig | null): CSSProperties | null {
  if (!overlay || overlay.enabled === false || overlay.type === "none" || overlay.opacity <= 0) {
    return null;
  }
  const color = overlay.color || "#000000";
  const op = clamp(overlay.opacity, 0, 1, 0.45);
  if (overlay.type === "solid") {
    return { backgroundColor: hexToRgba(color, op) };
  }
  if (overlay.type === "gradient-bottom") {
    return {
      background: `linear-gradient(to top, ${hexToRgba(color, op)} 0%, ${hexToRgba(color, round2(op * 0.35))} 55%, transparent 100%)`,
    };
  }
  return {
    background: `linear-gradient(to right, ${hexToRgba(color, op)} 0%, ${hexToRgba(color, round2(op * 0.35))} 55%, transparent 100%)`,
  };
}

export function computeElementWrapperStyle(el: BannerElementLayout, key: BannerElementKey): CSSProperties {
  const tx = el.anchorX === "center" ? "-50%" : el.anchorX === "right" ? "-100%" : "0%";
  const ty = el.anchorY === "center" ? "-50%" : el.anchorY === "bottom" ? "-100%" : "0%";
  let safeMaxWidth = el.maxWidth;
  if (el.anchorX === "left") safeMaxWidth = Math.min(safeMaxWidth, Math.max(10, round2(99 - el.x)));
  else if (el.anchorX === "right") safeMaxWidth = Math.min(safeMaxWidth, Math.max(10, round2(el.x - 1)));
  return {
    position: "absolute",
    left: `${el.x}%`,
    top: `${el.y}%`,
    transform: `translate(${tx}, ${ty})`,
    zIndex: el.zIndex,
    maxWidth: `${safeMaxWidth}%`,
    width: key === "cta" ? "auto" : "max-content",
  };
}

export function scalePxToCqw(px: number, device: "desktop" | "mobile", clampMinRatio = 0.58): string {
  const refWidth = device === "mobile" ? MOBILE_REF_WIDTH : DESKTOP_REF_WIDTH;
  const cqw = `${round2((px / refWidth) * 100)}cqw`;
  if (!clampMinRatio || clampMinRatio <= 0) return cqw;
  const minPx = Math.max(9, Math.round(px * clampMinRatio));
  const maxPx = Math.round(px * 1.45);
  return `clamp(${minPx}px, ${cqw}, ${maxPx}px)`;
}
