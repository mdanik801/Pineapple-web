// src/app/robots.js
import { getSiteUrl } from "@/lib/seo";

export const dynamic = "force-dynamic";

export default function robots() {
  const siteUrl = getSiteUrl();

  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/_next/static/", "/_next/image/"],
        disallow: [
          "/admin",
          "/admin/",
          "/dashboard",
          "/dashboard/",
          "/account",
          "/account/",
          "/checkout",
          "/checkout/",
          "/cart",
          "/cart/",
          "/wishlist",
          "/wishlist/",
          "/login",
          "/login/",
          "/register",
          "/register/",
          "/order-success",
          "/order-success/",
          "/track-order",
          "/track-order/",
          "/api/",
        ],
      },
    ],
    ...(siteUrl ? { sitemap: `${siteUrl}/sitemap.xml` } : {}),
  };
}
