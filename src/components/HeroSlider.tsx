"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import SmartImage from "./SmartImage";
import {
  computeBackdropStyle,
  computeElementWrapperStyle,
  scalePxToCqw,
  type BannerCtaLayout,
  type BannerDeviceLayout,
  type BannerLayoutConfig,
} from "@/lib/banner-layout";

type B = {
  id: string;
  title: string;
  subtitle: string | null;
  description?: string | null;
  image_url: string | null;
  mobile_image_url: string | null;
  cta_text: string | null;
  cta_link: string | null;
  layout_config?: BannerLayoutConfig | null;
};

const DUR = 900; // ms, must match bannerSlideIn animation duration

export default function HeroSlider({ banners, ariaLabel = "Featured", priority = true }: { banners: B[]; ariaLabel?: string; priority?: boolean }) {
  const n = banners.length;
  const [i, setI] = useState(0);
  const [prev, setPrev] = useState<number | null>(null);
  const [hasTransitioned, setHasTransitioned] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const touch = useRef<number | null>(null);

  const cur = useRef(0);
  const go = useCallback((to: number) => {
    if (to === cur.current) return;
    setHasTransitioned(true);
    setPrev(cur.current);
    cur.current = to;
    setI(to);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setPrev(null), DUR + 50);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (n < 2) return;
    const t = setTimeout(() => go((i + 1) % n), 6500);
    return () => clearTimeout(t);
  }, [i, n, go]);

  if (!n) return null;
  const hasMobile = banners.some((b) => b.mobile_image_url);

  return (
    <section
      aria-roledescription="carousel"
      aria-label={ariaLabel}
      onTouchStart={(e) => { touch.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => {
        if (touch.current == null) return;
        const d = e.changedTouches[0].clientX - touch.current;
        touch.current = null;
        if (Math.abs(d) > 50) go((i + (d < 0 ? 1 : -1) + n) % n);
      }}
      style={{ containerType: "inline-size" }}
      className={`relative w-full overflow-hidden bg-brand ${hasMobile ? "aspect-[4/5]" : "aspect-[16/10]"} sm:aspect-[16/8] lg:aspect-[16/7]`}
    >
      {banners.map((b, k) => {
        const active = k === i;
        const leaving = k === prev;
        const title = b.title.trim();
        const motion = active && hasTransitioned ? "[animation:bannerSlideIn_900ms_cubic-bezier(0.22,1,0.36,1)_both]" : "";
        const desktopSrc = b.image_url || b.mobile_image_url;
        const mobileSrc = b.mobile_image_url || b.image_url;
        const layout = b.layout_config || null;
        const textMotion = active && hasTransitioned ? "[animation:textIn_750ms_150ms_cubic-bezier(0.22,1,0.36,1)_both]" : "";
        const safeCtaHref =
          b.cta_link && (b.cta_link.startsWith("/") || b.cta_link.startsWith("http://") || b.cta_link.startsWith("https://"))
            ? b.cta_link
            : b.cta_link
            ? `/${b.cta_link}`
            : null;

        const renderConfiguredLayer = (device: "desktop" | "mobile", devLayout: BannerDeviceLayout, visibilityClass: string) => {
          const backdrop = computeBackdropStyle(devLayout.overlay);
          const { title: tCfg, subtitle: sCfg, description: dCfg, cta: cCfg } = devLayout.elements;
          const cta = cCfg as BannerCtaLayout;
          return (
            <div className={`${visibilityClass} absolute inset-0 pointer-events-none`}>
              {backdrop && <div className="absolute inset-0" style={backdrop} />}
              <div className={`absolute inset-0 ${textMotion}`}>
                {tCfg.visible && title && (
                  <div style={computeElementWrapperStyle(tCfg, "title")} data-banner-el="title">
                    <h2
                      className="font-serif break-words"
                      style={{
                        fontSize: scalePxToCqw(tCfg.fontSize, device, 0.55),
                        fontWeight: tCfg.fontWeight,
                        color: tCfg.color,
                        textAlign: tCfg.textAlign,
                        lineHeight: tCfg.lineHeight,
                      }}
                    >
                      {title}
                    </h2>
                  </div>
                )}

                {sCfg.visible && b.subtitle && (
                  <div style={computeElementWrapperStyle(sCfg, "subtitle")} data-banner-el="subtitle">
                    <p
                      className="break-words"
                      style={{
                        fontSize: scalePxToCqw(sCfg.fontSize, device, 0.65),
                        fontWeight: sCfg.fontWeight,
                        color: sCfg.color,
                        textAlign: sCfg.textAlign,
                        lineHeight: sCfg.lineHeight,
                      }}
                    >
                      {b.subtitle}
                    </p>
                  </div>
                )}

                {dCfg.visible && b.description && (
                  <div style={computeElementWrapperStyle(dCfg, "description")} data-banner-el="description">
                    <p
                      className="break-words"
                      style={{
                        fontSize: scalePxToCqw(dCfg.fontSize, device, 0.65),
                        fontWeight: dCfg.fontWeight,
                        color: dCfg.color,
                        textAlign: dCfg.textAlign,
                        lineHeight: dCfg.lineHeight,
                      }}
                    >
                      {b.description}
                    </p>
                  </div>
                )}

                {cta.visible && b.cta_text && safeCtaHref && (
                  <div style={computeElementWrapperStyle(cta, "cta")} data-banner-el="cta">
                    <Link
                      href={safeCtaHref}
                      tabIndex={active ? 0 : -1}
                      className="pointer-events-auto inline-flex items-center justify-center uppercase tracking-[0.06em] whitespace-nowrap transition-opacity hover:opacity-90"
                      style={{
                        fontSize: scalePxToCqw(cta.fontSize, device, 0.72),
                        fontWeight: cta.fontWeight,
                        color: cta.color,
                        backgroundColor: cta.backgroundColor,
                        borderRadius: `${cta.borderRadius}px`,
                        padding: `${scalePxToCqw(cta.paddingY, device, 0.6)} ${scalePxToCqw(cta.paddingX, device, 0.6)}`,
                        width: cta.width ? scalePxToCqw(cta.width, device, 0.65) : undefined,
                        height: cta.height ? scalePxToCqw(cta.height, device, 0.65) : undefined,
                        lineHeight: 1.1,
                      }}
                    >
                      {b.cta_text}
                    </Link>
                  </div>
                )}
              </div>
            </div>
          );
        };

        return (
          <div
            key={b.id}
            aria-hidden={!active}
            data-banner-id={b.id}
            className={`absolute inset-0 overflow-hidden will-change-[opacity] ${
              active ? "visible z-[2] opacity-100" : leaving ? "visible z-[1] opacity-100 pointer-events-none" : "invisible z-0 opacity-0 pointer-events-none"
            } ${motion}`}
          >
            <div className="absolute inset-0">
              <SmartImage src={desktopSrc} alt={title || "Pineapple banner"} priority={priority && k === 0} loading="eager" sizes="(min-width: 640px) 100vw, 0px" className="hidden object-cover object-center sm:block" />
              <SmartImage src={mobileSrc} alt="" priority={priority && k === 0} loading="eager" sizes="(max-width: 639px) 100vw, 0px" className="object-cover object-top sm:hidden" />
            </div>
            {layout ? (
              <>
                {renderConfiguredLayer("desktop", layout.desktop, "hidden sm:block")}
                {renderConfiguredLayer("mobile", layout.mobile, "block sm:hidden")}
              </>
            ) : (
              <>
                {(title || b.subtitle || b.description) && <div className="absolute inset-0 bg-gradient-to-r from-black/55 via-black/15 to-transparent" />}
                {(title || b.subtitle || b.description || (b.cta_text && b.cta_link)) && (
                  <div className={`absolute inset-0 flex flex-col justify-center px-4 sm:px-8 md:px-12 lg:px-16 text-white ${textMotion}`}>
                    {title && <h2 className="max-w-xl font-serif text-2xl leading-tight sm:text-4xl lg:text-6xl">{title}</h2>}
                    {b.subtitle && <p className="mt-3 max-w-md text-sm sm:text-base">{b.subtitle}</p>}
                    {b.description && <p className="mt-2 max-w-lg text-sm leading-6 text-white/90 sm:text-base">{b.description}</p>}
                    {b.cta_link && b.cta_text && <Link href={b.cta_link} tabIndex={active ? 0 : -1} className="btn btn-gold mt-6 w-fit">{b.cta_text}</Link>}
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}
      {n > 1 && (
        <div className="absolute bottom-4 left-1/2 z-[60] flex -translate-x-1/2 gap-2">
          {banners.map((b, k) => (
            <button key={b.id} aria-label={`Slide ${k + 1}`} onClick={() => go(k)} className={`h-2 rounded-full transition-all duration-500 ${k === i ? "w-7 bg-gold" : "w-2 bg-white/70 hover:bg-white"}`} />
          ))}
        </div>
      )}
    </section>
  );
}
