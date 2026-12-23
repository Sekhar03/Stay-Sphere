"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  MapPin,
  Compass,
  Users,
  Eye,
  Star,
  Shield,
  Wifi,
  Utensils,
  Zap,
  ArrowRight,
  RotateCcw,
  Calendar,
  SlidersHorizontal,
  BedDouble,
  Layers,
  Clock,
  Coffee,
  Sparkles,
  Building,
  Wind,
  X,
  ChevronRight,
  Heart,
  Scale,
  LayoutGrid,
  Map as MapIcon,
  Loader2,
  Navigation,
  LocateFixed,
} from "lucide-react";
import PropertyCard from "@/components/property/PropertyCard";
const ScheduleVisitModal = dynamic(() => import("@/components/booking/ScheduleVisitModal"), { ssr: false });
import SafeImage from "@/components/ui/SafeImage";
import CustomSelect from "@/components/ui/CustomSelect";
import type { GeolocationStatus, MapBounds } from "@/components/maps/MultiPropertyMap";
import { POPULAR_LANDMARKS, estimateCommute } from "@/lib/maps/landmarks";

const MultiPropertyMap = dynamic(
  () => import("@/components/maps/MultiPropertyMap"),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-[360px] lg:h-[62vh] flex items-center justify-center bg-slate-50 border border-slate-200 rounded-2xl text-xs text-slate-400">
        Loading interactive map...
      </div>
    ),
  }
);
import { useNetworkStatus } from "@/hooks/useNetworkStatus";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  OfflineState,
  ZeroSearchResults,
} from "@/components/ui/states";

function titleCase(str?: string) {
  if (!str) return "";
  return str
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

interface PGPropertySummary {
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

// ─── Map API response to card-ready shape ───────────────────────────────────
function mapProperty(p: any): PGPropertySummary {
  return {
    id: p.id,
    name: p.name,
    tagline: p.description || p.tagline,
    slug: p.slug,
    city: p.address?.city || p.city || "Bangalore",
    locality: p.address?.locality || p.locality || "",
    addressLine1: p.address?.addressLine1 || "",
    latitude: typeof p.address?.latitude === "number" ? p.address.latitude : undefined,
    longitude: typeof p.address?.longitude === "number" ? p.address.longitude : undefined,
    genderCategory: p.genderPreference || p.genderCategory || "UNISEX",
    propertyType: p.propertyType || "PG",
    foodIncluded: p.foodOption ? p.foodOption !== "NONE" : Boolean(p.foodIncluded),
    foodOption: p.foodOption || "NONE",
    menuItems: (() => {
      try {
        return typeof p.menuItems === "string" ? JSON.parse(p.menuItems) : p.menuItems || {};
      } catch {
        return {};
      }
    })(),
    securityDeposit: p.securityDeposit || 0,
    maintenanceCharges: p.maintenanceCharges || 0,
    noticePeriodDays: p.noticePeriodDays || 30,
    gateClosingTime: p.gateClosingTime || null,
    featuredImage: p.mediaItems?.[0]?.url || p.media?.[0]?.url || p.featuredImage || null,
    variants: p.mediaItems?.[0]?.variants || null,
    blurData: p.mediaItems?.[0]?.blurData || null,
    images:
      (p.mediaItems && p.mediaItems.length > 0
        ? p.mediaItems.map((m: any) => m.url)
        : p.media?.map((m: any) => m.url)) || p.images || [],
    averageRating: p.avgRating || p.averageRating || 0,
    reviewCount: p.reviewCount || 0,
    startingPrice: p.startingRent || p.startingPrice || 6500,
    hasVirtualTour: p.virtualTours?.length > 0 || Boolean(p.hasVirtualTour),
    rooms: p.rooms || [],
    amenities:
      p.propertyAmenities?.map((pa: any) => ({
        id: pa.amenity?.id,
        name: pa.amenity?.name,
        code: pa.amenity?.code,
        iconName: pa.amenity?.iconName,
      })) || p.amenities || [],
  };
}

export default function HomePage() {
  const router = useRouter();
  const [properties, setProperties] = useState<PGPropertySummary[]>([]);
  // `loading` is true only when we have NO cached data for the current filters.
  // When we have stale cache we keep showing it while re-fetching silently.
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const { isOnline } = useNetworkStatus();
  const [city, setCity] = useState("");
  // Raw locality text (what the user is typing)
  const [localityInput, setLocalityInput] = useState("");
  // Debounced value that actually triggers the API fetch (300 ms delay)
  const [locality, setLocality] = useState("");
  const [propertyType, setPropertyType] = useState("");
  const [gender, setGender] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [sharing, setSharing] = useState("");
  const [food, setFood] = useState("");
  const [sortBy, setSortBy] = useState("createdAt");
  const [hasTourOnly, setHasTourOnly] = useState(false);
  const [hasAcOnly, setHasAcOnly] = useState(false);

  // Pagination state
  const [page, setPage] = useState(1);
  const [totalResults, setTotalResults] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);

  // Shortlist & Compare state (persisted in localStorage)
  const [shortlistIds, setShortlistIds] = useState<string[]>([]);
  const [shortlistOnly, setShortlistOnly] = useState(false);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [expandedAmenities, setExpandedAmenities] = useState<Record<string, boolean>>({});

  // View mode: Grid vs Split List + Map
  const [viewMode, setViewMode] = useState<"grid" | "split">("grid");
  const [focusedMapProperty, setFocusedMapProperty] = useState<PGPropertySummary | null>(null);
  const [mapBounds, setMapBounds] = useState<MapBounds | null>(null);
  const [userLocation, setUserLocation] = useState<{
    lat: number;
    lng: number;
    accuracy?: number;
    source?: "gps" | "manual";
  } | null>(null);
  const [locationStatus, setLocationStatus] = useState<GeolocationStatus>("idle");
  const [locationError, setLocationError] = useState<string | null>(null);
  const [detectedLocationLabel, setDetectedLocationLabel] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const bestAccuracyRef = useRef<number | null>(null);
  const [landmarkId, setLandmarkId] = useState("");
  const selectedLandmark = POPULAR_LANDMARKS.find((l) => l.id === landmarkId) || null;

  const stopLiveWatch = useCallback(() => {
    if (
      watchIdRef.current !== null &&
      typeof navigator !== "undefined" &&
      navigator.geolocation
    ) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const reverseGeocodeCoords = useCallback(async (lat: number, lng: number) => {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`,
        { headers: { Accept: "application/json" } }
      );
      if (res.ok) {
        const geo = await res.json();
        const addr = geo?.address || {};
        const area =
          addr.suburb ||
          addr.neighbourhood ||
          addr.city_district ||
          addr.town ||
          addr.city ||
          addr.state_district;
        const cityName = addr.city || addr.town || addr.state;
        const label = [area, cityName && cityName !== area ? cityName : null]
          .filter(Boolean)
          .join(", ");
        if (label) setDetectedLocationLabel(label);
      }
    } catch {
      // Silent fallback when reverse geocoding is offline/blocked
    }
  }, []);

  const applyResolvedLocation = useCallback(
    (lat: number, lng: number, accuracy?: number, source: "gps" | "manual" = "gps") => {
      if (source === "manual") {
        stopLiveWatch();
        bestAccuracyRef.current = null;
      } else if (typeof accuracy === "number") {
        bestAccuracyRef.current = accuracy;
      }
      setUserLocation({ lat, lng, accuracy, source });
      setLocationStatus("granted");
      setLocationError(null);
      reverseGeocodeCoords(lat, lng);
    },
    [reverseGeocodeCoords, stopLiveWatch]
  );

  // Stop background geolocation watch on unmount
  useEffect(() => {
    return () => stopLiveWatch();
  }, [stopLiveWatch]);

  const startLiveWatch = useCallback(() => {
    if (
      typeof navigator === "undefined" ||
      !navigator.geolocation ||
      watchIdRef.current !== null
    ) {
      return;
    }
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const acc = pos.coords.accuracy;
        const prevBest = bestAccuracyRef.current;
        // Accept fix if it improves accuracy or stays within reliable street precision
        const shouldAccept =
          prevBest === null || acc <= prevBest * 1.25 || acc <= 250;
        if (!shouldAccept) return;

        bestAccuracyRef.current = prevBest === null ? acc : Math.min(prevBest, acc);
        setUserLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: acc,
          source: "gps",
        });
        setLocationStatus("granted");
        setLocationError(null);
        reverseGeocodeCoords(pos.coords.latitude, pos.coords.longitude);
      },
      () => {
        // Ignore transient background watch errors once initial fix succeeded
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 }
    );
  }, [reverseGeocodeCoords]);

  const requestUserLocation = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocationStatus("unavailable");
      setLocationError("Geolocation is not supported in this browser. Click Adjust pin to set your location on the map.");
      return;
    }

    if (typeof window !== "undefined" && !window.isSecureContext) {
      setLocationStatus("unavailable");
      setLocationError("Live GPS requires https:// or http://localhost. Click Adjust pin to set your location on the map.");
      return;
    }

    stopLiveWatch();
    bestAccuracyRef.current = null;
    setLocationStatus("requesting");
    setLocationError(null);

    const onSuccess = (position: GeolocationPosition) => {
      applyResolvedLocation(
        position.coords.latitude,
        position.coords.longitude,
        position.coords.accuracy,
        "gps"
      );
      startLiveWatch();
    };

    const handleFailure = (err: GeolocationPositionError) => {
      if (err.code === err.PERMISSION_DENIED) {
        setLocationStatus("denied");
        setLocationError(
          "Location is blocked in your browser. Click the site settings icon next to the URL and allow Location, or use Adjust pin on the map."
        );
        return;
      }

      setLocationStatus("unavailable");
      setLocationError(
        "Device location service is turned off or unavailable. Turn on Windows Location Services or use Adjust pin on the map."
      );
    };

    navigator.geolocation.getCurrentPosition(
      onSuccess,
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          handleFailure(err);
          return;
        }
        // Fallback to network-assisted fix on desktop
        navigator.geolocation.getCurrentPosition(
          onSuccess,
          handleFailure,
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 30000 }
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  }, [applyResolvedLocation, startLiveWatch, stopLiveWatch]);

  const handleOpenMapView = () => {
    setViewMode("split");
    requestUserLocation();
  };

  // Schwartzian transform (O(N) distance precomputation) for user location or selected landmark sorting
  const userCommuteById = useMemo(() => {
    const map = new Map<string, { distanceKm: number; durationMinutes: number }>();
    if (!userLocation) return map;
    for (const pg of properties) {
      if (
        typeof pg.latitude === "number" &&
        typeof pg.longitude === "number" &&
        (pg.latitude !== 0 || pg.longitude !== 0)
      ) {
        map.set(pg.id, estimateCommute(userLocation.lat, userLocation.lng, pg.latitude, pg.longitude));
      }
    }
    return map;
  }, [properties, userLocation]);

  const landmarkCommuteById = useMemo(() => {
    const map = new Map<string, { distanceKm: number; durationMinutes: number }>();
    if (!selectedLandmark) return map;
    for (const pg of properties) {
      if (
        typeof pg.latitude === "number" &&
        typeof pg.longitude === "number" &&
        (pg.latitude !== 0 || pg.longitude !== 0)
      ) {
        map.set(
          pg.id,
          estimateCommute(pg.latitude, pg.longitude, selectedLandmark.lat, selectedLandmark.lng)
        );
      }
    }
    return map;
  }, [properties, selectedLandmark]);

  const displayedProperties = useMemo(() => {
    let base = shortlistOnly
      ? properties.filter((p) => shortlistIds.includes(p.id))
      : properties;

    if (mapBounds) {
      base = base.filter((p) => {
        if (typeof p.latitude !== "number" || typeof p.longitude !== "number") return false;
        return (
          p.latitude <= mapBounds.north &&
          p.latitude >= mapBounds.south &&
          p.longitude <= mapBounds.east &&
          p.longitude >= mapBounds.west
        );
      });
    }

    const activeDistMap = userLocation
      ? userCommuteById
      : selectedLandmark
      ? landmarkCommuteById
      : null;

    if (!activeDistMap) return base;

    return [...base].sort((a, b) => {
      const distA = activeDistMap.get(a.id)?.distanceKm ?? Infinity;
      const distB = activeDistMap.get(b.id)?.distanceKm ?? Infinity;
      return distA - distB;
    });
  }, [properties, shortlistOnly, shortlistIds, userLocation, selectedLandmark, userCommuteById, landmarkCommuteById]);

  // Keep focused map pin aligned with nearest stay when location is enabled
  useEffect(() => {
    if (viewMode === "split" && userLocation && displayedProperties.length > 0) {
      setFocusedMapProperty(displayedProperties[0]);
    }
  }, [viewMode, userLocation, displayedProperties]);

  // Load shortlist from localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem("staysphere_shortlist");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setShortlistIds(parsed);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleShortlist = useCallback((id: string) => {
    setShortlistIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem("staysphere_shortlist", JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleToggleAmenities = useCallback((id: string) => {
    setExpandedAmenities((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const handleHoverFocus = useCallback((pg: PGPropertySummary) => {
    setFocusedMapProperty(pg);
  }, []);

  const handleNavigateCard = useCallback((pg: PGPropertySummary) => {
    setFocusedMapProperty((curr) => (curr?.id === pg.id ? curr : pg));
    router.push(`/properties/${pg.id}`);
  }, [router]);

  const handleOpenVisit = useCallback((pg: PGPropertySummary) => {
    setSelectedVisitProperty({
      id: pg.id,
      name: pg.name,
      address: `${pg.locality}, ${pg.city}`,
    });
  }, []);

  const handleOpenMenu = useCallback((pg: PGPropertySummary) => {
    setSelectedMenuProperty(pg);
  }, []);

  // Visit modal state
  const [selectedVisitProperty, setSelectedVisitProperty] = useState<{
    id: string;
    name: string;
    address?: string;
  } | null>(null);

  // Dining menu modal state
  const [selectedMenuProperty, setSelectedMenuProperty] = useState<PGPropertySummary | null>(null);

  // ── Debounce locality input so we don't fire a request on every keystroke ──
  useEffect(() => {
    const timer = setTimeout(() => setLocality(localityInput), 300);
    return () => clearTimeout(timer);
  }, [localityInput]);

  // Synchronize with URL search parameters (e.g. from navbar dropdown or shared URL)
  useEffect(() => {
    const syncFromUrl = () => {
      if (typeof window !== "undefined") {
        const sp = new URLSearchParams(window.location.search);
        const pt = sp.get("propertyType");
        if (pt !== null) setPropertyType(pt);
        const c = sp.get("city");
        if (c !== null) setCity(c);
        const loc = sp.get("locality");
        if (loc) { setLocalityInput(loc); setLocality(loc); }
        const g = sp.get("gender");
        if (g !== null) setGender(g);
        const mr = sp.get("maxRent");
        if (mr !== null) setMaxPrice(mr);
        const sh = sp.get("sharing");
        if (sh !== null) setSharing(sh);
        const fd = sp.get("food");
        if (fd !== null) setFood(fd);
        const sb = sp.get("sortBy");
        if (sb !== null) setSortBy(sb);
        const ht = sp.get("hasTour");
        if (ht === "true") setHasTourOnly(true);
        const ac = sp.get("hasAirCondition");
        if (ac === "true") setHasAcOnly(true);
      }
    };

    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    window.addEventListener("staysphere:filter", syncFromUrl);
    return () => {
      window.removeEventListener("popstate", syncFromUrl);
      window.removeEventListener("staysphere:filter", syncFromUrl);
    };
  }, []);

  // Push active filter state to URL query string (shareable / bookmarkable)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams();
    if (city) sp.set("city", city);
    if (locality) sp.set("locality", locality);
    if (propertyType) sp.set("propertyType", propertyType);
    if (gender) sp.set("gender", gender);
    if (maxPrice) sp.set("maxRent", maxPrice);
    if (sharing) sp.set("sharing", sharing);
    if (food) sp.set("food", food);
    if (sortBy && sortBy !== "createdAt") sp.set("sortBy", sortBy);
    if (hasTourOnly) sp.set("hasTour", "true");
    if (hasAcOnly) sp.set("hasAirCondition", "true");
    const qs = sp.toString();
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(null, "", nextUrl);
  }, [city, locality, propertyType, gender, maxPrice, sharing, food, sortBy, hasTourOnly, hasAcOnly]);

  // ── In-memory SWR cache: key → list + pagination ─────────────────────────
  const cacheRef = React.useRef<
    Map<string, { items: PGPropertySummary[]; total: number; totalPages: number; cachedAt: number }>
  >(new Map());
  const abortControllerRef = React.useRef<AbortController | null>(null);

  const buildFilterParams = (targetPage = 1) => {
    const params = new URLSearchParams();
    if (city) params.append("city", city);
    if (locality) params.append("locality", locality);
    if (propertyType) params.append("propertyType", propertyType);
    if (gender) params.append("gender", gender);
    if (maxPrice) params.append("maxRent", maxPrice);
    if (sharing) params.append("sharing", sharing);
    if (food) params.append("food", food);
    if (sortBy) params.append("sortBy", sortBy);
    if (hasTourOnly) params.append("hasTour", "true");
    if (hasAcOnly) params.append("hasAirCondition", "true");
    if (targetPage > 1) params.append("page", String(targetPage));
    return params;
  };

  useEffect(() => {
    setPage(1);
    fetchProperties(1);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city, locality, propertyType, gender, maxPrice, sharing, food, sortBy, hasTourOnly, hasAcOnly]);

  const fetchProperties = async (targetPage = 1) => {
    const params = buildFilterParams(targetPage);
    const cacheKey = params.toString() || "default";

    if (targetPage === 1) {
      const cached = cacheRef.current.get(cacheKey);
      if (cached && Date.now() - cached.cachedAt < 60_000) {
        cacheRef.current.delete(cacheKey);
        cacheRef.current.set(cacheKey, cached);
        setProperties(cached.items);
        setTotalResults(cached.total);
        setTotalPages(cached.totalPages);
        setLoading(false);
      } else {
        if (cached) cacheRef.current.delete(cacheKey);
        setLoading(true);
      }
    } else {
      setLoadingMore(true);
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      setFetchError(null);
      const res = await fetch(`/api/properties?${params.toString()}`, {
        signal: controller.signal,
        next: { revalidate: 60 },
      } as RequestInit);
      if (!res.ok) {
        const friendlyMsg =
          res.status === 429
            ? "Too many requests right now. Please wait a moment and try again."
            : res.status >= 500
              ? "Our listings service is temporarily unavailable. Please try again in a moment."
              : "We couldn't load properties with these filters. Please try again.";
        throw new Error(friendlyMsg);
      }
      const data = await res.json();
      const mapped = (data.properties || []).map(mapProperty);
      const total = data.pagination?.total ?? mapped.length;
      const tPages = data.pagination?.totalPages ?? 1;

      if (targetPage === 1) {
        if (cacheRef.current.has(cacheKey)) cacheRef.current.delete(cacheKey);
        cacheRef.current.set(cacheKey, { items: mapped, total, totalPages: tPages, cachedAt: Date.now() });
        if (cacheRef.current.size > 40) {
          const oldestKey = cacheRef.current.keys().next().value;
          if (oldestKey) cacheRef.current.delete(oldestKey);
        }
        setProperties(mapped);
        if (mapped.length > 0 && !focusedMapProperty) {
          setFocusedMapProperty(mapped[0]);
        }
      } else {
        setProperties((prev) => {
          const seen = new Set(prev.map((item) => item.id));
          return [...prev, ...mapped.filter((item: PGPropertySummary) => !seen.has(item.id))];
        });
      }
      setTotalResults(total);
      setTotalPages(tPages);
      setPage(targetPage);
    } catch (err: any) {
      if (err.name !== "AbortError") {
        console.error("Failed to fetch properties:", err);
        const msg = typeof err?.message === "string" ? err.message : "";
        const isTechnical =
          !msg ||
          /HTTP\s*\d{3}/i.test(msg) ||
          /failed to fetch|networkerror|unexpected token|json/i.test(msg);
        setFetchError(
          !navigator.onLine
            ? "You appear to be offline. Reconnect to load fresh listings."
            : isTechnical
              ? "We couldn't load properties right now. Please try again in a moment."
              : msg
        );
      }
    } finally {
      if (!abortControllerRef.current?.signal.aborted) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  };

  const handleLoadMore = () => {
    if (!loadingMore && page < totalPages) {
      fetchProperties(page + 1);
    }
  };

  const handleResetFilters = () => {
    setCity("");
    setLocalityInput("");
    setLocality("");
    setPropertyType("");
    setGender("");
    setMaxPrice("");
    setSharing("");
    setFood("");
    setSortBy("createdAt");
    setHasTourOnly(false);
    setHasAcOnly(false);
    setShortlistOnly(false);
    setLandmarkId("");
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800">
      {/* ═══════════════════════════════════════════════════════════
          HERO — Booking.com-inspired layout
          Dark slate hero · left copy · right poster (sm+)
          Category tab strip at hero bottom
          Search bar overlaps hero/body seam
          ═══════════════════════════════════════════════════════════ */}
      <section className="relative bg-[#0f172a] text-white pb-16 sm:pb-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-10">

          {/* ── 2-column split ───────────────────────────────────── */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">

            {/* LEFT — headline + CTA */}
            <div className="lg:col-span-7 space-y-3 sm:space-y-4">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-slate-200 text-[11px] sm:text-xs font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                <span>Zero brokerage · Verified stays {city ? `in ${city}` : "across India"}</span>
              </div>

              <h1 className="text-2xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-white leading-[1.15]">
                Find your ideal PG &amp; co-living stay
              </h1>

              <p className="text-xs sm:text-sm text-slate-300 max-w-xl leading-relaxed">
                Verified rooms · meal plans · transparent rent · 360° virtual tours
              </p>

              <div className="pt-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => document.getElementById("listings-section")?.scrollIntoView({ behavior: "smooth" })}
                  className="inline-flex items-center justify-center gap-2 px-5 sm:px-6 py-2.5 sm:py-3 rounded-xl bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs sm:text-sm font-semibold shadow-lg shadow-blue-950/50 transition-colors cursor-pointer"
                >
                  Explore Verified Stays <ArrowRight className="w-4 h-4" />
                </button>
                <Link
                  href="/register"
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-3 rounded-xl border border-white/20 bg-white/[0.06] hover:bg-white/[0.12] text-slate-100 text-xs sm:text-sm font-medium transition-colors"
                >
                  List your property
                </Link>
              </div>
            </div>

            {/* RIGHT — editorial poster (hidden on mobile) */}
            <div className="hidden sm:flex lg:col-span-5 justify-center lg:justify-end">
              <div className="relative w-full max-w-md rounded-2xl overflow-hidden border border-white/10 bg-[#0f172a] shadow-2xl shadow-black/50">
                <img
                  src="/images/hero-poster.jpg"
                  alt="StaySphere Move-In Ready Verified PG Rooms"
                  fetchPriority="high"
                  decoding="async"
                  className="w-full h-52 sm:h-64 object-cover"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0f172a]/85 via-transparent to-transparent" />
                <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0f172a]/85 backdrop-blur-md border border-white/15 text-[10px] sm:text-[11px] font-semibold text-white">
                    <Shield className="w-3.5 h-3.5 text-emerald-400" /> KYC Verified Owners
                  </span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0071e3]/90 text-[10px] sm:text-[11px] font-semibold text-white">
                    <Compass className="w-3.5 h-3.5" /> 360° Tours
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* ── Category tab strip (Booking.com style) ───────────── */}
          <div className="mt-6 sm:mt-8 flex items-end gap-0.5 sm:gap-1 relative z-30 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {(
              [
                { value: "",            label: "All",     Icon: LayoutGrid },
                { value: "PG",          label: "PGs",     Icon: Building   },
                { value: "FLAT",        label: "Flats",   Icon: Layers     },
                { value: "HOSTEL",      label: "Hostels", Icon: Users      },
              ] as { value: string; label: string; Icon: React.ElementType }[]
            ).map(({ value, label, Icon }) => {
              const active = propertyType === value;
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => setPropertyType(value)}
                  className={[
                    "relative flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-5 py-2 sm:py-2.5 rounded-t-xl text-[11px] sm:text-sm font-medium transition-all whitespace-nowrap cursor-pointer shrink-0",
                    active
                      ? "bg-white text-slate-900 shadow-sm z-30 after:content-[''] after:absolute after:inset-x-0 after:-bottom-[1px] after:h-[2px] after:bg-white"
                      : "bg-white/[0.07] text-slate-300 hover:text-white hover:bg-white/[0.12]",
                  ].join(" ")}
                >
                  <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════════════════════════
          SEARCH BAR — flush with active tab, overlaps hero/body seam
          ═══════════════════════════════════════════════════════════ */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-20 -mt-16 sm:-mt-24">
        <div
          className={[
            "bg-white p-3 border border-slate-200/90 shadow-xl shadow-slate-900/10",
            propertyType === "" ? "rounded-b-2xl rounded-tr-2xl" : "rounded-2xl",
          ].join(" ")}
        >

          {/* Primary filter row */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">

            {/* Locality — primary wide input */}
            <div className="relative flex-1 min-w-0">
              <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={localityInput}
                onChange={(e) => setLocalityInput(e.target.value)}
                placeholder="Where are you moving? (locality, landmark…)"
                className="w-full h-10 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl pl-9 pr-3 text-xs text-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            {/* Filter dropdowns */}
            <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
              <div className="sm:w-32">
                <CustomSelect
                  value={city}
                  onChange={setCity}
                  placeholder="City"
                  icon={<Building className="w-3.5 h-3.5" />}
                  options={[
                    { value: "", label: "All cities" },
                    { value: "Bangalore", label: "Bangalore" },
                    { value: "Bhubaneswar", label: "Bhubaneswar" },
                    { value: "Delhi", label: "Delhi / NCR" },
                    { value: "Hyderabad", label: "Hyderabad" },
                    { value: "Pune", label: "Pune" },
                    { value: "Mumbai", label: "Mumbai" },
                  ]}
                />
              </div>

              <div className="sm:w-32">
                <CustomSelect
                  value={gender}
                  onChange={setGender}
                  placeholder="Occupancy"
                  icon={<Users className="w-3.5 h-3.5" />}
                  options={[
                    { value: "", label: "Any occupancy" },
                    { value: "BOYS", label: "Male / Boys" },
                    { value: "GIRLS", label: "Female / Girls" },
                    { value: "COED", label: "Coed / Unisex" },
                  ]}
                />
              </div>

              <div className="sm:w-32">
                <CustomSelect
                  value={sharing}
                  onChange={setSharing}
                  placeholder="Sharing"
                  options={[
                    { value: "", label: "Any sharing" },
                    { value: "SINGLE", label: "Single" },
                    { value: "DOUBLE", label: "Double" },
                    { value: "TRIPLE", label: "Triple" },
                    { value: "FOUR_PLUS", label: "4+ Sharing" },
                  ]}
                />
              </div>

              <div className="sm:w-32">
                <CustomSelect
                  value={maxPrice}
                  onChange={setMaxPrice}
                  placeholder="Budget"
                  options={[
                    { value: "", label: "Any budget" },
                    { value: "8000", label: "Up to ₹8k" },
                    { value: "12000", label: "Up to ₹12k" },
                    { value: "16000", label: "Up to ₹16k" },
                    { value: "25000", label: "Up to ₹25k" },
                  ]}
                />
              </div>

              {/* Search button */}
              <button
                type="button"
                onClick={() => document.getElementById("listings-section")?.scrollIntoView({ behavior: "smooth" })}
                className="col-span-2 sm:col-span-1 h-10 px-5 rounded-xl bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                Search
              </button>
            </div>
          </div>

          {/* Secondary options row */}
          <div className="mt-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-0.5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={food === "true"}
                  onChange={(e) => setFood(e.target.checked ? "true" : "")}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-[#0071e3] focus:ring-[#0071e3]"
                />
                <span className="font-medium">Food included</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={hasTourOnly}
                  onChange={(e) => setHasTourOnly(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-[#0071e3] focus:ring-[#0071e3]"
                />
                <span className="font-medium">360° Virtual Tour</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={hasAcOnly}
                  onChange={(e) => setHasAcOnly(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-[#0071e3] focus:ring-[#0071e3]"
                />
                <span className="font-medium">AC Rooms</span>
              </label>
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <div className="flex-1 min-w-[130px] sm:flex-none sm:w-44">
                <CustomSelect
                  value={landmarkId}
                  onChange={setLandmarkId}
                  placeholder="Near landmark"
                  icon={<Navigation className="w-3.5 h-3.5" />}
                  options={[
                    { value: "", label: "Any landmark" },
                    ...POPULAR_LANDMARKS.map((l) => ({ value: l.id, label: l.label })),
                  ]}
                />
              </div>
              <div className="flex-1 min-w-[120px] sm:flex-none sm:w-40">
                <CustomSelect
                  value={sortBy}
                  onChange={setSortBy}
                  placeholder="Recommended"
                  options={[
                    { value: "createdAt", label: "Recommended" },
                    { value: "priceAsc", label: "Price: Low → High" },
                    { value: "priceDesc", label: "Price: High → Low" },
                  ]}
                />
              </div>
              {(localityInput || gender || maxPrice || sharing || food || hasTourOnly || hasAcOnly || landmarkId || sortBy !== "createdAt" || propertyType) && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="ml-auto sm:ml-0 flex items-center gap-1 text-slate-500 hover:text-slate-900 text-xs font-medium cursor-pointer py-1 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3 h-3" /> Reset
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Property listings */}

      <section id="listings-section" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Results header: title + view controls */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              {locationStatus === "granted" && userLocation
                ? `Stays near you${city ? ` in ${city}` : ""}`
                : `Available properties ${city ? `in ${city}` : "across all locations"}`}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {loading
                ? "Loading…"
                : locationStatus === "requesting"
                ? "Detecting your location to suggest nearest stays…"
                : locationStatus === "granted" && userLocation
                ? `${displayedProperties.length} nearest verified listings${detectedLocationLabel ? ` · Detected near ${detectedLocationLabel}` : " sorted by distance"}`
                : totalResults > 0
                ? `${properties.length} of ${totalResults} verified listings`
                : "Verified by field inspectors & approved by administrators"}
            </p>
          </div>

          {/* View controls */}
          <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
            {/* Shortlist filter toggle */}
            {shortlistIds.length > 0 && (
              <button
                type="button"
                onClick={() => setShortlistOnly((v) => !v)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                  shortlistOnly
                    ? "bg-rose-50 border-rose-300 text-rose-700"
                    : "bg-white border-slate-200 text-slate-600 hover:border-rose-300 hover:text-rose-600"
                }`}
              >
                <Heart className={`w-3.5 h-3.5 ${shortlistOnly ? "fill-rose-500 text-rose-500" : ""}`} />
                Shortlisted ({shortlistIds.length})
              </button>
            )}

            {/* View mode: Grid / Map+List */}
            <div className="flex items-center bg-white border border-slate-200 rounded-full p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  viewMode === "grid"
                    ? "bg-slate-900 text-white"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" /> Grid
              </button>
              <button
                type="button"
                onClick={handleOpenMapView}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  viewMode === "split"
                    ? "bg-slate-900 text-white"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <MapIcon className="w-3.5 h-3.5" /> Map
              </button>
            </div>
          </div>
        </div>

        {/* Compare bar — appears when 2–3 PGs are shortlisted */}
        {shortlistIds.length >= 2 && (
          <div className="mb-4 flex items-center justify-between gap-3 bg-blue-50 border border-blue-200 rounded-xl px-4 py-2.5">
            <div className="flex items-center gap-2 text-xs text-blue-800 font-medium">
              <Scale className="w-4 h-4 text-blue-600 shrink-0" />
              {shortlistIds.length} PGs shortlisted — ready to compare side-by-side
            </div>
            <button
              type="button"
              onClick={() => setShowCompareModal(true)}
              className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-full transition-colors cursor-pointer whitespace-nowrap"
            >
              Compare now
            </button>
          </div>
        )}

        {loading ? (
          <LoadingState variant="cards" count={6} />
        ) : !isOnline && properties.length === 0 ? (
          <OfflineState
            title="You're offline and no cached listings match"
            description="Your connection dropped before these listings could be loaded. Reconnect to fetch live availability, or clear filters to view any cached properties."
            onRetry={() => fetchProperties(1)}
          />
        ) : fetchError && properties.length === 0 ? (
          <ErrorState
            title="Couldn't load properties"
            cause={fetchError}
            onRetry={() => fetchProperties(1)}
            secondaryAction={{
              label: "Reset filters",
              onClick: handleResetFilters,
            }}
          />
        ) : shortlistOnly && shortlistIds.length === 0 ? (
          <EmptyState
            icon={Heart}
            title="Your shortlist is empty"
            description="Save your favorite PGs and coliving spaces to compare rent, food plans, and commute times side-by-side."
            tips={[
              "Tap the heart icon on any property card to save it here.",
              "Select up to 3 shortlisted properties to compare them side-by-side.",
            ]}
            action={{
              label: "Browse all properties",
              onClick: () => setShortlistOnly(false),
            }}
          />
        ) : properties.length === 0 ? (
          <ZeroSearchResults
            querySummary={
              [
                city && `City: ${city}`,
                locality && `Locality: ${locality}`,
                propertyType && `Type: ${titleCase(propertyType)}`,
                gender && `For: ${titleCase(gender)}`,
                maxPrice && `Max ₹${Number(maxPrice).toLocaleString("en-IN")}`,
                sharing && `Sharing: ${titleCase(sharing)}`,
                hasTourOnly && "360° Tour",
                hasAcOnly && "AC Rooms",
              ]
                .filter(Boolean)
                .join(" · ") || undefined
            }
            title="No matching properties found"
            description="No listings matched all of your selected criteria. Try one of these quick alternatives or reset your filters:"
            suggestions={[
              ...(locality ? [{ label: `Clear "${locality}"`, onSelect: () => { setLocalityInput(""); setLocality(""); } }] : []),
              ...(maxPrice ? [{ label: "Remove price cap", onSelect: () => setMaxPrice("") }] : []),
              { label: "Explore Patia", onSelect: () => { handleResetFilters(); setLocalityInput("Patia"); setLocality("Patia"); } },
              { label: "Near KIIT", onSelect: () => { handleResetFilters(); setLocalityInput("KIIT"); setLocality("KIIT"); } },
              { label: "Near Infocity", onSelect: () => { handleResetFilters(); setLocalityInput("Infocity"); setLocality("Infocity"); } },
            ]}
            onResetFilters={handleResetFilters}
          />
        ) : (
          <>
            {/* Split-view location status bar */}
            {viewMode === "split" && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                <div className="flex items-center gap-2 text-slate-600">
                  <LocateFixed
                    className={`w-3.5 h-3.5 shrink-0 ${
                      locationStatus === "granted"
                        ? "text-[#0071e3]"
                        : locationStatus === "denied"
                        ? "text-amber-600"
                        : "text-slate-400"
                    }`}
                  />
                  <span>
                    {locationStatus === "requesting"
                      ? "Detecting your original location first to suggest nearest stays..."
                      : locationStatus === "granted" && userLocation
                      ? `${userLocation.source === "manual" ? "Selected pin" : "Live location active"}${
                          detectedLocationLabel ? ` (${detectedLocationLabel})` : ""
                        }${
                          userLocation.source !== "manual" && typeof userLocation.accuracy === "number" && userLocation.accuracy > 1500
                            ? ` · Approximate (±${(userLocation.accuracy / 1000).toFixed(1)} km — use Adjust pin on map if off)`
                            : ""
                        } — suggesting ${displayedProperties.length} stays nearest to you`
                      : locationError
                      ? locationError
                      : `Showing ${displayedProperties.length} stays on map — click Use my location or Adjust pin to set your location`}
                  </span>
                </div>
                {locationStatus !== "granted" && locationStatus !== "requesting" && (
                  <button
                    type="button"
                    onClick={requestUserLocation}
                    className="text-[11px] font-semibold text-[#0071e3] hover:underline cursor-pointer shrink-0"
                  >
                    Retry location
                  </button>
                )}
              </div>
            )}

            {/* Split: scrollable list (left) + sticky map (right / top on mobile) */}
            <div className={viewMode === "split" ? "flex flex-col-reverse lg:flex-row gap-4" : ""}>
              {/* Grid / List column */}
              <div className={viewMode === "split" ? "flex-1 lg:overflow-y-auto lg:max-h-[78vh] lg:pr-1" : ""}>
                <div className={viewMode === "split"
                  ? "grid grid-cols-1 md:grid-cols-2 gap-4"
                  : "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
                }>
                  {displayedProperties.map((pg, index) => (
                    <PropertyCard
                      key={pg.id}
                      pg={pg}
                      index={index}
                      viewMode={viewMode}
                      isFocusedOnMap={viewMode === "split" && focusedMapProperty?.id === pg.id}
                      isShortlisted={shortlistIds.includes(pg.id)}
                      isExpandedAmenities={Boolean(expandedAmenities[pg.id])}
                      userDistance={userCommuteById.get(pg.id) ?? null}
                      landmarkCommute={landmarkCommuteById.get(pg.id) ?? null}
                      landmarkShortLabel={selectedLandmark ? selectedLandmark.label.split(",")[0] : undefined}
                      onToggleShortlist={toggleShortlist}
                      onToggleAmenities={handleToggleAmenities}
                      onHoverFocus={handleHoverFocus}
                      onNavigate={handleNavigateCard}
                      onOpenVisit={handleOpenVisit}
                      onOpenMenu={handleOpenMenu}
                    />
                  ))}
                </div>
              </div>

              {/* Sticky Multi-Property Map panel (split mode only — visible on all viewports) */}
              {viewMode === "split" && (
                <div className="w-full lg:w-[42%] lg:sticky lg:top-4 self-start rounded-2xl overflow-hidden">
                  <MultiPropertyMap
                    properties={displayedProperties}
                    selectedPropertyId={(focusedMapProperty || displayedProperties[0])?.id}
                    onSelectProperty={(selected) => {
                      const matched = displayedProperties.find((item) => item.id === selected.id);
                      if (matched) setFocusedMapProperty(matched);
                      document
                        .getElementById(`property-card-${selected.id}`)
                        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
                    }}
                    userLocation={userLocation}
                    locationStatus={locationStatus}
                    onRequestLocation={requestUserLocation}
                    onSetCustomLocation={(lat, lng) => applyResolvedLocation(lat, lng, 25, "manual")}
                    onSearchThisArea={(bounds) => setMapBounds(bounds)}
                    isAreaFiltered={Boolean(mapBounds)}
                    onClearAreaFilter={() => setMapBounds(null)}
                    heightClass="h-[340px] lg:h-[66vh]"
                  />
                </div>
              )}
            </div>

            {/* Load More button */}
            {page < totalPages && (
              <div className="mt-8 flex justify-center">
                <button
                  type="button"
                  onClick={handleLoadMore}
                  disabled={loadingMore}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-white border border-slate-200 hover:border-slate-400 text-slate-700 text-sm font-medium rounded-full transition-colors shadow-sm cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {loadingMore ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
                      Loading more…
                    </>
                  ) : (
                    <>
                      Load more properties
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    </>
                  )}
                </button>
              </div>
            )}
          </>
        )}

        {/* Compare Modal */}
        {showCompareModal && shortlistIds.length >= 2 && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <div className="bg-white rounded-2xl max-w-5xl w-full p-5 sm:p-6 shadow-2xl border border-slate-200 max-h-[85vh] overflow-y-auto space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-blue-100 border border-blue-200 text-blue-700 flex items-center justify-center">
                    <Scale className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Compare PGs</h3>
                    <p className="text-[11px] text-slate-500">Side-by-side comparison of your shortlisted properties</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCompareModal(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Compare table */}
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr>
                      <th className="text-left text-slate-500 font-semibold py-2 pr-4 w-28 min-w-[7rem]">Feature</th>
                      {properties.filter((p) => shortlistIds.includes(p.id)).slice(0, 3).map((p) => (
                        <th key={p.id} className="text-left text-slate-900 font-semibold py-2 px-3 border-l border-slate-100">
                          <span className="block truncate max-w-[180px]">{p.name}</span>
                          <span className="font-normal text-slate-400 text-[11px]">{p.locality}, {p.city}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {[
                      { label: "Starting Rent", key: (p: PGPropertySummary) => `₹${p.startingPrice.toLocaleString("en-IN")}/mo` },
                      { label: "Security Deposit", key: (p: PGPropertySummary) => `₹${p.securityDeposit.toLocaleString("en-IN")}` },
                      { label: "Notice Period", key: (p: PGPropertySummary) => `${p.noticePeriodDays} days` },
                      { label: "Gender", key: (p: PGPropertySummary) => titleCase(p.genderCategory) },
                      { label: "Food", key: (p: PGPropertySummary) => p.foodIncluded ? titleCase(p.foodOption) : "Not included" },
                      { label: "360° Tour", key: (p: PGPropertySummary) => p.hasVirtualTour ? "✓ Available" : "—" },
                      { label: "Rating", key: (p: PGPropertySummary) => p.averageRating > 0 ? `${p.averageRating.toFixed(1)} ⭐ (${p.reviewCount})` : "No reviews yet" },
                      { label: "Amenities", key: (p: PGPropertySummary) => p.amenities.slice(0, 3).map((a) => a.name).join(", ") || "—" },
                    ].map((row) => (
                      <tr key={row.label}>
                        <td className="py-2 pr-4 text-slate-500 font-medium whitespace-nowrap">{row.label}</td>
                        {properties.filter((p) => shortlistIds.includes(p.id)).slice(0, 3).map((p) => (
                          <td key={p.id} className="py-2 px-3 text-slate-800 border-l border-slate-100">{row.key(p)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-2 justify-end">
                {properties.filter((p) => shortlistIds.includes(p.id)).slice(0, 3).map((p) => (
                  <Link
                    key={p.id}
                    href={`/properties/${p.id}`}
                    className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-full transition-colors inline-flex items-center gap-1.5"
                  >
                    Reserve {p.name.split(" ")[0]}
                    <ArrowRight className="w-3 h-3" />
                  </Link>
                ))}
                <button
                  type="button"
                  onClick={() => setShowCompareModal(false)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-full transition-colors cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* How it works */}
      <section id="why-us" className="py-12 bg-white border-y border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-xl space-y-1 mb-8">
            <h2 className="text-lg font-semibold text-slate-900">
              Direct booking with verified tours
            </h2>
            <p className="text-xs text-slate-500">
              Review room layouts and amenities prior to reserving.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="p-5 rounded-2xl border border-slate-200 space-y-2.5 bg-slate-50/60">
              <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200/80 text-[#0071e3] flex items-center justify-center font-semibold text-xs">
                1
              </div>
              <h3 className="text-xs font-semibold text-slate-900">
                360° Room tours & free visits
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Inspect room dimensions, attached bathrooms, study desks, and natural light via WebGL 3D, or book a free in-person site walkthrough.
              </p>
            </div>

            <div className="p-5 rounded-2xl border border-slate-200 space-y-2.5 bg-slate-50/60">
              <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200/80 text-[#0071e3] flex items-center justify-center font-semibold text-xs">
                2
              </div>
              <h3 className="text-xs font-semibold text-slate-900">
                Exact bed selection
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Choose the specific bed in the room: window-facing, doorway-side, or desk-adjacent with real-time status.
              </p>
            </div>

            <div className="p-5 rounded-2xl border border-slate-200 space-y-2.5 bg-slate-50/60">
              <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200/80 text-[#0071e3] flex items-center justify-center font-semibold text-xs">
                3
              </div>
              <h3 className="text-xs font-semibold text-slate-900">
                Transparent move-in breakdown
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                See exact security deposit and rent terms upfront with zero hidden brokerages. Pay token advance securely via UPI.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Property owner banner */}
      <section className="py-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="bg-slate-900 rounded-2xl p-6 sm:p-8 text-white flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-1.5 max-w-xl">
            <span className="text-[11px] font-medium text-slate-400">
              Property owners
            </span>
            <h3 className="text-base sm:text-lg font-semibold text-white">
              List your PG property on StaySphere
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Accept direct bookings, manage visit schedules, automate monthly rent reminders, and resolve tenant complaints on a single portal.
            </p>
          </div>
          <Link
            href="/register?role=PG_OWNER"
            className="px-5 py-2.5 bg-[#0071e3] hover:bg-[#0077ed] text-white font-semibold text-xs rounded-xl transition-colors whitespace-nowrap shadow-sm"
          >
            Register property
          </Link>
        </div>
      </section>

      {/* Schedule Visit Modal */}
      {selectedVisitProperty && (
        <ScheduleVisitModal
          isOpen={Boolean(selectedVisitProperty)}
          onClose={() => setSelectedVisitProperty(null)}
          propertyId={selectedVisitProperty.id}
          propertyName={selectedVisitProperty.name}
          propertyAddress={selectedVisitProperty.address}
        />
      )}

      {/* Daily Dining Menu Modal */}
      {selectedMenuProperty && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-100 border border-amber-300 text-amber-700 flex items-center justify-center">
                  <Utensils className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{selectedMenuProperty.name}</h3>
                  <p className="text-[11px] text-amber-700 font-semibold">
                    {titleCase(selectedMenuProperty.foodOption)} Included with Stay
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMenuProperty(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              {[
                { key: "breakfast" as const, title: "Breakfast", time: "Morning (7:30 AM – 9:30 AM)" },
                ...(selectedMenuProperty.foodOption === "THREE_MEALS"
                  ? [{ key: "lunch" as const, title: "Lunch", time: "Afternoon (12:30 PM – 2:30 PM)" }]
                  : []),
                ...(selectedMenuProperty.foodOption === "THREE_MEALS" || selectedMenuProperty.foodOption === "TWO_MEALS"
                  ? [{ key: "dinner" as const, title: "Dinner", time: "Night (7:30 PM – 9:30 PM)" }]
                  : []),
                { key: "snacks" as const, title: "Evening Snacks", time: "Evening (4:30 PM – 5:30 PM)" },
              ].map((m) => {
                const dishes = selectedMenuProperty.menuItems?.[m.key] || [];
                return (
                  <div key={m.key} className="p-3 rounded-xl border border-amber-200/80 bg-amber-50/40 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-900">
                        {m.title}
                      </span>
                      <span className="text-[10px] text-slate-500">{m.time}</span>
                    </div>
                    {dishes.length > 0 ? (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {dishes.map((dish: string, dIdx: number) => (
                          <span
                            key={dIdx}
                            className="bg-white text-amber-900 border border-amber-200 rounded-md px-2 py-0.5 text-xs font-medium"
                          >
                            {dish}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-400 italic">Standard homestyle meal plan</p>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="pt-2 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedMenuProperty(null)}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer"
              >
                Close Menu
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
