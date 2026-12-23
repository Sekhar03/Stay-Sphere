import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") || "https://staysphere.in";

  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/properties/", "/terms", "/privacy", "/refund-policy"],
        disallow: [
          "/api/",
          "/admin/",
          "/owner/",
          "/staff/",
          "/dashboard/",
          "/tenant/",
          "/portal/",
        ],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
