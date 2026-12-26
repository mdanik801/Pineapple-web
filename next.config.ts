import type { NextConfig } from "next";

const supabaseHost = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname
  : "dyrptcmnmuajeizdwvic.supabase.co";

const nextConfig: NextConfig = {
  compress: true,
  // Ensure SSR responses resolve metadata before streaming so SEO crawlers & HTTP checks receive <head> tags and true 404/redirect status codes.
  htmlLimitedBots: /.*/,
  experimental: {
    // Keep static shell caching reasonable while ensuring dynamic product/category/PDP routes stay fresh.
    staleTimes: {
      dynamic: 0,
      static: 30,
    },
  },
  images: {
    // Disable Vercel/Next image optimization pipeline for this deployment.
    // Product/media assets are served from Supabase/public CDNs and the Vercel optimizer was returning 402 (OPTIMIZED_IMAGE_REQUEST_PAYMENT_REQUIRED), which broke images in production.
    unoptimized: true,
    formats: ["image/avif", "image/webp"],
    deviceSizes: [360, 414, 640, 768, 828, 1080, 1200, 1536],
    imageSizes: [16, 32, 48, 64, 96, 128, 180, 256, 320],
    minimumCacheTTL: 60,
    remotePatterns: [
      { protocol: "https", hostname: supabaseHost },
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "www.beginningboutique.com.au" },
      { protocol: "https", hostname: "images.riverisland.com" },
      { protocol: "https", hostname: "images.pexels.com" },
      { protocol: "https", hostname: "n.nordstrommedia.com" },
      { protocol: "https", hostname: "www.lulus.com" },
      { protocol: "https", hostname: "images.express.com" },
      { protocol: "https", hostname: "thisisunfolded.com" },
      { protocol: "https", hostname: "www.stfrock.com.au" },
      { protocol: "https", hostname: "images.asos-media.com" },
      { protocol: "https", hostname: "www.selfieleslie.com" },
      { protocol: "https", hostname: "**" },
      { protocol: "http", hostname: "**" },
    ],
    dangerouslyAllowSVG: true,
    contentDispositionType: "attachment",
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
  },
};

export default nextConfig;
