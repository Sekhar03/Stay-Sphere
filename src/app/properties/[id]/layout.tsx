import type { Metadata } from "next";
import prisma from "@/lib/db/prisma";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;

  try {
    const property = await prisma.pGProperty.findFirst({
      where: {
        OR: [{ id }, { slug: id }],
        isPublished: true,
        verificationStatus: "APPROVED",
      },
      select: {
        name: true,
        description: true,
        startingRent: true,
        propertyType: true,
        genderPreference: true,
        address: {
          select: {
            locality: true,
            city: true,
          },
        },
        media: {
          orderBy: [{ isCover: "desc" }, { sortOrder: "asc" }],
          take: 1,
          select: { url: true },
        },
      },
    });

    if (!property) {
      return {
        title: "Property Details | StaySphere",
        description: "Verified PG accommodation with 360° virtual tours and instant bed booking.",
      };
    }

    const location = [property.address?.locality, property.address?.city]
      .filter(Boolean)
      .join(", ");
    const title = `${property.name}${location ? ` in ${location}` : ""} · From ₹${property.startingRent.toLocaleString("en-IN")}/mo | StaySphere`;
    const description =
      property.description?.slice(0, 160) ||
      `${property.genderPreference} ${property.propertyType} starting at ₹${property.startingRent.toLocaleString("en-IN")}/month with 360° virtual tour.`;
    const coverUrl = property.media?.[0]?.url;

    return {
      title,
      description,
      openGraph: {
        title,
        description,
        type: "website",
        ...(coverUrl ? { images: [{ url: coverUrl }] } : {}),
      },
      twitter: {
        card: coverUrl ? "summary_large_image" : "summary",
        title,
        description,
        ...(coverUrl ? { images: [coverUrl] } : {}),
      },
    };
  } catch {
    return {
      title: "Property Details | StaySphere",
      description: "Verified PG accommodation with 360° virtual tours and instant bed booking.",
    };
  }
}

export default function PropertyDetailLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
