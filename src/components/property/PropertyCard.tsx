"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import {
  MapPin,
  Compass,
  Star,
  Shield,
  Utensils,
  ArrowRight,
  Calendar,
  BedDouble,
  Navigation,
  Heart,
  LocateFixed,
} from "lucide-react";
import SafeImage from "@/components/ui/SafeImage";

function titleCase(str?: string) {
  if (!str) return "";
  return str
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export interface PropertyCardData {
  id: string;
  name: string;
  tagline: string | null;
  slug: string;
  city: string;
  locality: string;
  addressLine1?: string;
  latitude?: number;
  longitude?: number;
  genderCategory: "MALE" | "FEMALE" | "UNISEX" | "BOYS" | "GIRLS" | "COED";
  propertyType?: string;
  foodIncluded: boolean;
  foodOption: string;
  menuItems: {
    breakfast?: string[];
    lunch?: string[];
    dinner?: string[];
    snacks?: string[];
  };
  securityDeposit: number;
  maintenanceCharges: number;
  noticePeriodDays: number;
  gateClosingTime: string | null;
  featuredImage: string | null;
  variants?: any;
  blurData?: string | null;
  images: string[];
  averageRating: number;
  reviewCount: number;
  startingPrice: number;
  hasVirtualTour: boolean;
  rooms: any[];
  amenities: { id?: string; name: string; icon?: string | null; iconName?: string | null }[];
}

interface PropertyCardProps {
  pg: PropertyCardData;
  index: number;
  viewMode: "grid" | "split";
  isFocusedOnMap: boolean;
  isShortlisted: boolean;
  isExpandedAmenities: boolean;
  userDistance: { distanceKm: number; durationMinutes: number } | null;
  landmarkCommute: { distanceKm: number; durationMinutes: number } | null;
  landmarkShortLabel?: string;
  onToggleShortlist: (id: string) => void;
  onToggleAmenities: (id: string) => void;
  onHoverFocus: (pg: PropertyCardData) => void;
  onNavigate: (pg: PropertyCardData) => void;
  onOpenVisit: (pg: PropertyCardData) => void;
  onOpenMenu: (pg: PropertyCardData) => void;
}

const PropertyCard = React.memo(function PropertyCard({
  pg,
  index,
  viewMode,
  isFocusedOnMap,
  isShortlisted,
  isExpandedAmenities,
  userDistance,
  landmarkCommute,
  landmarkShortLabel,
  onToggleShortlist,
  onToggleAmenities,
  onHoverFocus,
  onNavigate,
  onOpenVisit,
  onOpenMenu,
}: PropertyCardProps) {
  const roomSummary = useMemo(() => {
    const rooms = pg.rooms || [];
    if (rooms.length === 0) return null;

    const sharingSet = new Set<string>();
    const floorSet = new Set<number>();
    let hasAttachedBath = false;
    let hasBalcony = false;
    let hasAirCondition = false;

    for (const r of rooms) {
      if (r.sharingType) sharingSet.add(titleCase(r.sharingType));
      if (typeof r.floorNumber === "number") floorSet.add(r.floorNumber);
      if (r.hasAttachedBath) hasAttachedBath = true;
      if (r.hasBalcony) hasBalcony = true;
      if (r.hasAirCondition) hasAirCondition = true;
    }

    const floorsText = Array.from(floorSet)
      .sort((a, b) => a - b)
      .map((f) => (f === 0 ? "Ground" : `Floor ${f}`))
      .join(", ");

    return {
      count: rooms.length,
      sharingText: Array.from(sharingSet).join(", "),
      floorsText: floorsText ? ` · ${floorsText}` : "",
      hasAttachedBath,
      hasBalcony,
      hasAirCondition,
    };
  }, [pg.rooms]);

  const hasMenuItems = useMemo(() => {
    const items = pg.menuItems || {};
    return Object.keys(items).some(
      (k) => Array.isArray((items as Record<string, unknown>)[k]) && ((items as Record<string, unknown[]>)[k]).length > 0
    );
  }, [pg.menuItems]);

  const amenities = pg.amenities || [];
  const visibleAmenities = isExpandedAmenities ? amenities : amenities.slice(0, 4);
  const remainingCount = amenities.length - 4;

  return (
    <div
      id={`property-card-${pg.id}`}
      role="link"
      tabIndex={0}
      className={`apple-card overflow-hidden flex flex-col cursor-pointer transition-shadow ${
        isFocusedOnMap ? "ring-2 ring-[#0071e3] border-[#0071e3]" : ""
      }`}
      style={{
        animation: `staggerIn 260ms var(--ease-out) ${Math.min(index * 35, 300)}ms both`,
      }}
      onMouseEnter={() => {
        if (viewMode === "split") onHoverFocus(pg);
      }}
      onClick={() => onNavigate(pg)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onNavigate(pg);
        }
      }}
    >
      {/* Photo & Badges */}
      <div
        className={`relative w-full bg-slate-100 overflow-hidden ${
          viewMode === "split" ? "h-40" : "h-52"
        }`}
      >
        <SafeImage
          src={
            pg.featuredImage ||
            pg.images?.[0] ||
            "https://images.unsplash.com/photo-1555854877-bab0e564b8d5?auto=format&fit=crop&w=800&q=80"
          }
          variants={pg.variants}
          blurData={pg.blurData}
          alt={pg.name}
          fill
          priority={index < 3}
          className="w-full h-full object-cover"
        />

        {/* Badges */}
        <div className="absolute top-3 left-3 flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-slate-900/85 text-white border border-white/20 shadow-xs">
            {pg.propertyType === "FLAT"
              ? "Flat"
              : pg.propertyType === "HOSTEL"
              ? "Hostel"
              : "PG Living"}
          </span>
          <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-slate-900/85 text-white border border-white/20 shadow-xs">
            {pg.genderCategory === "BOYS" || pg.genderCategory === "MALE"
              ? "Male"
              : pg.genderCategory === "GIRLS" || pg.genderCategory === "FEMALE"
              ? "Female"
              : "Unisex"}
          </span>
          <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-white/95 text-slate-800 border border-black/[0.08] shadow-xs flex items-center gap-1">
            <Shield className="w-3 h-3 text-emerald-600" />
            Verified
          </span>
        </div>

        {/* Heart / Shortlist button */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleShortlist(pg.id);
          }}
          className="absolute top-3 right-3 w-8 h-8 rounded-full bg-white/90 hover:bg-white flex items-center justify-center shadow-sm border border-black/[0.08] transition-colors cursor-pointer"
          title={isShortlisted ? "Remove from shortlist" : "Add to shortlist"}
        >
          <Heart
            className={`w-4 h-4 transition-colors ${
              isShortlisted ? "fill-rose-500 text-rose-500" : "text-slate-400"
            }`}
          />
        </button>

        {/* Bottom-right compact media & tour pill */}
        <div className="absolute bottom-2.5 right-2.5 bg-slate-900/85 backdrop-blur-xs text-white text-[10px] font-medium px-2.5 py-1 rounded-full border border-white/20 shadow-xs inline-flex items-center gap-1.5">
          {pg.hasVirtualTour && (
            <>
              <Compass className="w-3 h-3 text-sky-400" />
              <span>360°</span>
              <span className="text-white/40">·</span>
            </>
          )}
          <span>
            {pg.images?.length || 1} photo{(pg.images?.length || 1) !== 1 ? "s" : ""}
          </span>
        </div>
      </div>

      {/* Content */}
      <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
        <div>
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              {pg.locality ? `${pg.locality}, ${pg.city}` : pg.city}
            </span>
            {pg.averageRating > 0 && (
              <span className="flex items-center gap-1 text-slate-700 font-medium">
                <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                <span className="tabular-nums">{pg.averageRating.toFixed(1)}</span>
                <span className="text-slate-400 font-normal">({pg.reviewCount})</span>
              </span>
            )}
          </div>

          <h3 className="text-sm font-semibold text-slate-900 mt-1">{pg.name}</h3>

          {pg.tagline && (
            <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">{pg.tagline}</p>
          )}
          {userDistance && (
            <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-[#0071e3] text-[11px] font-medium">
                <LocateFixed className="w-3 h-3 shrink-0" />
                <span>
                  {userDistance.distanceKm} km from you · ~{userDistance.durationMinutes} min
                </span>
              </span>
              {index === 0 && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-semibold">
                  Nearest stay
                </span>
              )}
            </div>
          )}
          {landmarkCommute && landmarkShortLabel && (
            <div className="mt-1.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-800 text-[11px] font-medium">
              <Navigation className="w-3 h-3 text-blue-600 shrink-0" />
              <span>
                ~{landmarkCommute.durationMinutes} mins · {landmarkCommute.distanceKm} km from{" "}
                {landmarkShortLabel}
              </span>
            </div>
          )}
        </div>

        {/* 1. Facilities & Amenities */}
        {amenities.length > 0 && (
          <div className="pt-2.5 border-t border-slate-100 space-y-1.5">
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-600">
              {visibleAmenities.map((a, aIdx) => {
                const cleanLabel = a.name.replace(/\s*\([^)]*\)/g, "").trim();
                return (
                  <li key={aIdx} title={a.name} className="flex items-start gap-1.5 min-w-0">
                    <span
                      className="mt-1.5 w-1 h-1 rounded-full bg-slate-400 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="leading-snug text-slate-700">{cleanLabel}</span>
                  </li>
                );
              })}
            </ul>
            {remainingCount > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleAmenities(pg.id);
                }}
                className="text-[11px] font-medium text-[#0071e3] hover:text-[#005bb5] hover:underline cursor-pointer inline-flex items-center"
              >
                {isExpandedAmenities ? "Show less" : `+${remainingCount} more`}
              </button>
            )}
          </div>
        )}

        {/* 2. Stay & Dining Specs */}
        {(roomSummary || pg.foodIncluded) && (
          <div className="rounded-xl bg-slate-50/90 border border-slate-200/80 divide-y divide-slate-200/70 text-[11px]">
            {roomSummary && (
              <div className="px-3 py-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-slate-800">
                    <BedDouble className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span>{roomSummary.sharingText} Sharing</span>
                  </span>
                  <span className="text-slate-500 font-medium text-[11px] tabular-nums shrink-0">
                    {roomSummary.count} room{roomSummary.count !== 1 ? "s" : ""}
                    {roomSummary.floorsText}
                  </span>
                </div>
                {(roomSummary.hasAttachedBath ||
                  roomSummary.hasBalcony ||
                  roomSummary.hasAirCondition) && (
                  <div className="flex flex-wrap gap-1.5 text-[10px] text-slate-600">
                    {roomSummary.hasAttachedBath && (
                      <span className="px-1.5 py-0.5 rounded-[5px] bg-white border border-slate-200/90 font-medium">
                        Attached Bath
                      </span>
                    )}
                    {roomSummary.hasBalcony && (
                      <span className="px-1.5 py-0.5 rounded-[5px] bg-white border border-slate-200/90 font-medium">
                        Balcony
                      </span>
                    )}
                    {roomSummary.hasAirCondition && (
                      <span className="px-1.5 py-0.5 rounded-[5px] bg-white border border-slate-200/90 font-medium">
                        AC Room
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {pg.foodIncluded && (
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-slate-700 font-medium">
                  <Utensils className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span>
                    Meals:{" "}
                    <strong className="font-semibold text-slate-900">
                      {titleCase(pg.foodOption || "THREE_MEALS")}
                    </strong>
                  </span>
                </div>
                {hasMenuItems && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenMenu(pg);
                    }}
                    className="text-[11px] font-semibold text-[#0071e3] hover:text-[#005bb5] hover:underline transition-colors cursor-pointer shrink-0"
                  >
                    View menu
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* 3. Commercial Terms */}
        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-slate-500">
          <span>
            Deposit{" "}
            <strong className="font-semibold text-slate-700 tabular-nums">
              ₹{pg.securityDeposit.toLocaleString("en-IN")}
            </strong>
          </span>
          <span>
            Notice <strong className="font-semibold text-slate-700">{pg.noticePeriodDays || 30}d</strong>
          </span>
          {pg.gateClosingTime && (
            <span>
              Gate <strong className="font-semibold text-slate-700">{pg.gateClosingTime}</strong>
            </span>
          )}
        </div>

        {/* Pricing and Action */}
        <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] text-slate-400 block leading-tight">Starting</span>
            <p className="text-base font-semibold text-slate-900 tabular-nums">
              ₹{pg.startingPrice?.toLocaleString("en-IN")}
              <span className="text-xs font-normal text-slate-500"> / mo</span>
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenVisit(pg);
              }}
              className="btn-press py-1.5 px-3.5 bg-black/[0.04] hover:bg-black/[0.08] text-slate-700 text-xs font-medium rounded-full transition-all inline-flex items-center gap-1.5"
              title="Schedule free physical visit"
            >
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              <span className="hidden sm:inline">Visit</span>
            </button>

            <Link
              href={`/properties/${pg.id}`}
              onClick={(e) => e.stopPropagation()}
              className="apple-btn-primary inline-flex items-center gap-1.5 py-1.5 px-4 text-xs font-medium rounded-full btn-press"
            >
              <span>Reserve</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
});

export default PropertyCard;
