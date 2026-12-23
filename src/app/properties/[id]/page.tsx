"use client";

import React, { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  MapPin,
  Compass,
  Star,
  ShieldCheck,
  Check,
  Calendar,
  Share2,
  AlertCircle,
  Wifi,
  Utensils,
  Zap,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Shield,
  Layers,
  BedDouble,
  Bath,
  Wind,
  Sun,
} from "lucide-react";
import BedSelector from "@/components/booking/BedSelector";
import UpiCheckoutButton from "@/components/booking/RazorpayCheckoutButton";
import MoveInCostBreakdown from "@/components/booking/MoveInCostBreakdown";
import SafeImage from "@/components/ui/SafeImage";

// Lazy-load heavy 3D WebGL (Three.js), Maps, and Modal bundles only when opened
const PanoramaViewer = dynamic(() => import("@/components/viewer-3d/PanoramaViewer"), {
  ssr: false,
  loading: () => (
    <div className="w-full h-[450px] bg-slate-900 rounded-2xl flex items-center justify-center text-slate-400 text-xs">
      Loading 360° WebGL Viewer...
    </div>
  ),
});
const PGMap = dynamic(() => import("@/components/maps/PGMap"), { ssr: false });
const DistanceCalculator = dynamic(() => import("@/components/maps/DistanceCalculator"), { ssr: false });
const ScheduleVisitModal = dynamic(() => import("@/components/booking/ScheduleVisitModal"), { ssr: false });

function titleCase(str?: string) {
  if (!str) return "";
  return str
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export default function PropertyDetailsPage() {
  const params = useParams();
  const router = useRouter();
  const id = params?.id as string;

  const [property, setProperty] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Tab: overview, tour, rooms, location, reviews
  const [activeTab, setActiveTab] = useState<
    "overview" | "tour" | "rooms" | "location" | "reviews"
  >("overview");

  // Selected Room & Bed
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [selectedBedId, setSelectedBedId] = useState<string | null>(null);
  const [checkInDate, setCheckInDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d.toISOString().split("T")[0];
  });
  const [bookingStep, setBookingStep] = useState<"SELECT" | "CONFIRM" | "SUCCESS">(
    "SELECT"
  );
  const [createdBooking, setCreatedBooking] = useState<any>(null);
  const [bookingLoading, setBookingLoading] = useState(false);
  const [bookingError, setBookingError] = useState<string | null>(null);

  // Schedule visit modal state
  const [visitModalOpen, setVisitModalOpen] = useState(false);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewFeedback, setReviewFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [bookingKycPending, setBookingKycPending] = useState(false);
  const [currentUser, setCurrentUser] = useState<any>(null);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((res) => res.json())
      .then((data) => {
        if (data?.user) setCurrentUser(data.user);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    fetch(`/api/properties/${id}`)
      .then((res) => {
        if (!res.ok) throw new Error("Property not found");
        return res.json();
      })
      .then((data) => {
        setProperty(data.property);
        if (data.property.rooms && data.property.rooms.length > 0) {
          // Preselect room that has available beds (or first room as fallback)
          const roomWithAvailBed =
            data.property.rooms.find((r: any) =>
              r.beds?.some((b: any) => b.status === "AVAILABLE")
            ) || data.property.rooms[0];

          setSelectedRoomId(roomWithAvailBed.id);
          const firstAvailBed = roomWithAvailBed.beds?.find(
            (b: any) => b.status === "AVAILABLE"
          );
          if (firstAvailBed) {
            setSelectedBedId(firstAvailBed.id);
          } else {
            setSelectedBedId(null);
          }
        }
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 py-16">
        <div className="animate-pulse space-y-4">
          <div className="h-5 bg-slate-200 rounded w-1/4" />
          <div className="h-80 bg-slate-200 rounded-xl" />
        </div>
      </div>
    );
  }

  if (error || !property) {
    return (
      <div className="max-w-xl mx-auto text-center py-20 px-4">
        <AlertCircle className="w-10 h-10 text-rose-500 mx-auto mb-3" />
        <h2 className="text-lg font-semibold text-slate-900">Property not found</h2>
        <p className="text-slate-500 text-xs mt-1">{error || "Invalid property identifier"}</p>
        <Link
          href="/"
          className="mt-4 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-medium"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to listings
        </Link>
      </div>
    );
  }

  const activeRoom = property.rooms?.find((r: any) => r.id === selectedRoomId);
  const activeBed = activeRoom?.beds?.find((b: any) => b.id === selectedBedId);
  const foodIncluded = Boolean(
    property.foodIncluded ?? (property.foodOption && property.foodOption !== "NONE")
  );
  const virtualTourUrl =
    property.virtualTours?.[0]?.assetUrl ||
    property.virtualTours?.[0]?.panoramaUrl ||
    "https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?auto=format&fit=crop&w=2000&q=80";

  const handleCreateBooking = async () => {
    let bedToBook = selectedBedId;
    let roomToBook = selectedRoomId;

    // Auto-resolve bed if not explicitly set
    if (!bedToBook && activeRoom) {
      const avail = activeRoom.beds?.find((b: any) => b.status === "AVAILABLE");
      if (avail) {
        bedToBook = avail.id;
        setSelectedBedId(avail.id);
      }
    }

    // If active room has no available beds, try to switch to a room that has an available bed
    if (!bedToBook) {
      const altRoom = property.rooms?.find((r: any) =>
        r.beds?.some((b: any) => b.status === "AVAILABLE")
      );
      if (altRoom) {
        const altBed = altRoom.beds?.find((b: any) => b.status === "AVAILABLE");
        if (altBed) {
          roomToBook = altRoom.id;
          bedToBook = altBed.id;
          setSelectedRoomId(altRoom.id);
          setSelectedBedId(altBed.id);
        }
      }
    }

    if (!roomToBook) {
      setBookingError("Please select a room sharing option first.");
      return;
    }

    const currentRoom = property.rooms?.find((r: any) => r.id === roomToBook);
    const hasAvailableBed = currentRoom?.beds?.some((b: any) => b.status === "AVAILABLE");
    if (!hasAvailableBed && !bedToBook) {
      setBookingError("This sharing option is currently fully occupied. Please select an available room option above.");
      return;
    }

    if (!currentUser) {
      router.push(`/login?redirect=/properties/${property.slug || property.id}`);
      return;
    }

    setBookingLoading(true);
    setBookingError(null);
    setBookingKycPending(false);

    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          propertyId: property.id,
          roomId: roomToBook,
          bedId: bedToBook || undefined,
          checkInDate: new Date(checkInDate).toISOString(),
          monthlyRent: Number(currentRoom?.monthlyRent || property.startingRent),
          securityDeposit: Number(property.securityDeposit || currentRoom?.securityDeposit || 5000),
          tokenAmount: 2000,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (data.kycPending) {
          setBookingKycPending(true);
        }
        throw new Error(data.error || "Failed to initiate bed reservation");
      }

      setCreatedBooking(data.booking);
      setBookingStep("CONFIRM");
    } catch (err: any) {
      setBookingError(err.message || "Failed to initiate reservation");
    } finally {
      setBookingLoading(false);
    }
  };

  const rawGalleryPhotos = [
    ...(Array.isArray(property.mediaItems)
      ? property.mediaItems.map((m: any) => ({
          url: m?.url,
          variants: m?.variants,
          blurData: m?.blurData,
        }))
      : []),
    ...(Array.isArray(property.media)
      ? property.media.map((m: any) => ({
          url: m?.url,
          variants: m?.variants,
          blurData: m?.blurData,
        }))
      : []),
    ...(Array.isArray(property.images)
      ? property.images.map((url: string) => ({ url }))
      : []),
  ].filter((item) => typeof item.url === "string" && item.url.trim().length > 0);

  const seenGalleryUrls = new Set<string>();
  const galleryPhotos = rawGalleryPhotos.filter((item) => {
    if (seenGalleryUrls.has(item.url)) return false;
    seenGalleryUrls.add(item.url);
    return true;
  });
  if (galleryPhotos.length === 0) {
    galleryPhotos.push({ url: "/images/hero-poster.jpg" });
  }
  const activeGalleryIdx = Math.min(activePhotoIdx, galleryPhotos.length - 1);
  const extraGalleryPhotos = galleryPhotos.slice(1, 5);
  const displayedRent = Number(activeRoom?.monthlyRent || property.startingRent || 6500);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 pb-24 lg:pb-16">
      {/* Breadcrumb */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3">
        <div className="flex items-center gap-1.5 text-xs text-slate-500">
          <Link href="/" className="hover:text-slate-800 transition-colors">
            Home
          </Link>
          <ChevronRight className="w-3 h-3 text-slate-400" />
          <Link
            href={`/?city=${property.address?.city || "Bhubaneswar"}`}
            className="hover:text-slate-800 transition-colors"
          >
            {property.address?.city || "Bhubaneswar"}
          </Link>
          <ChevronRight className="w-3 h-3 text-slate-400" />
          <span className="text-slate-800 font-medium truncate">{property.name}</span>
        </div>
      </div>

      {/* Header */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1.5">
              <span className={`text-[11px] font-bold px-2 py-0.5 rounded border ${
                property.propertyType === "FLAT"
                  ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                  : property.propertyType === "HOSTEL"
                  ? "bg-purple-50 text-purple-800 border-purple-200"
                  : "bg-blue-50 text-blue-800 border-blue-200"
              }`}>
                {property.propertyType === "FLAT"
                  ? "Flat / Apartment"
                  : property.propertyType === "HOSTEL"
                  ? "Student Hostel"
                  : "PG Hostel"}
              </span>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-900 text-white">
                {property.genderCategory === "BOYS" || property.genderCategory === "MALE" || property.genderPreference === "BOYS"
                  ? "Male"
                  : property.genderCategory === "GIRLS" || property.genderCategory === "FEMALE" || property.genderPreference === "GIRLS"
                  ? "Female"
                  : "Unisex"}
              </span>
              {property.verificationStatus === "APPROVED" ? (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-white text-slate-800 border border-slate-200 flex items-center gap-1">
                  <Shield className="w-3 h-3 text-emerald-600" /> Verified space
                </span>
              ) : property.verificationStatus === "REJECTED" ? (
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 flex items-center gap-1">
                  <AlertCircle className="w-3 h-3 text-rose-600" /> Verification Rejected (Not Public)
                </span>
              ) : (
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 flex items-center gap-1">
                  <Shield className="w-3 h-3 text-amber-600" /> Pending Admin Approval (Preview Only)
                </span>
              )}
            </div>

            {(!property.isPublished || property.verificationStatus !== "APPROVED") && (
              <div
                className={`mt-2.5 p-3 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                  property.verificationStatus === "REJECTED"
                    ? "bg-rose-50 border-rose-200 text-rose-900"
                    : "bg-amber-50 border-amber-200 text-amber-900"
                }`}
              >
                <div className="space-y-0.5">
                  <div className="font-bold">
                    {property.verificationStatus === "REJECTED"
                      ? "This listing was not approved and is hidden from public StaySphere search."
                      : "This property is currently awaiting Super Admin approval."}
                  </div>
                  <div className="text-[11px] opacity-90">
                    {property.verificationStatus === "REJECTED" && property.rejectionReason
                      ? `Reason: ${property.rejectionReason}. Update your property details in Owner Dashboard to resubmit.`
                      : "Only you (owner) and StaySphere Administrators can preview this page until verification passes. Once approved, it automatically appears on the homepage."}
                  </div>
                </div>
                <Link
                  href="/owner/dashboard"
                  className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-slate-300 font-bold text-[11px] text-slate-800 hover:bg-slate-50"
                >
                  Open Owner Dashboard →
                </Link>
              </div>
            )}

            <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight">
              {property.name}
            </h1>
            <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
              <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              {property.address?.addressLine1 ? `${property.address.addressLine1}, ` : ""}
              {property.address?.locality ? `${property.address.locality}, ` : ""}
              {property.address?.city || "Bhubaneswar"}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setVisitModalOpen(true)}
              className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md transition-colors inline-flex items-center gap-1.5"
            >
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              <span>Schedule free visit</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (navigator.share) {
                  navigator.share({
                    title: property.name,
                    url: window.location.href,
                  });
                }
              }}
              className="p-1.5 rounded-md bg-white border border-slate-200 text-slate-600 hover:text-slate-900 transition-colors"
              title="Share listing"
            >
              <Share2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Photo Grid */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mb-6">
        {/* Mobile Photo Carousel */}
        <div className="md:hidden relative h-64 sm:h-80 rounded-xl overflow-hidden bg-slate-200">
          <SafeImage
            src={galleryPhotos[activeGalleryIdx].url}
            variants={galleryPhotos[activeGalleryIdx].variants}
            blurData={galleryPhotos[activeGalleryIdx].blurData}
            alt={`${property.name} photo ${activeGalleryIdx + 1}`}
            fill
            priority
            className="w-full h-full object-cover"
          />
          {galleryPhotos.length > 1 && (
            <>
              <button
                type="button"
                aria-label="Previous photo"
                onClick={() =>
                  setActivePhotoIdx((prev) => (prev - 1 + galleryPhotos.length) % galleryPhotos.length)
                }
                className="absolute left-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/90 hover:bg-white text-slate-800 shadow-xs flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="Next photo"
                onClick={() => setActivePhotoIdx((prev) => (prev + 1) % galleryPhotos.length)}
                className="absolute right-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/90 hover:bg-white text-slate-800 shadow-xs flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <span className="absolute bottom-3 right-3 px-2.5 py-1 rounded-full bg-slate-900/75 text-white text-[11px] font-medium tabular-nums">
                {activeGalleryIdx + 1} / {galleryPhotos.length}
              </span>
            </>
          )}
        </div>

        {/* Desktop Adaptive Photo Grid */}
        <div
          className={`hidden md:grid gap-2 rounded-xl overflow-hidden h-80 ${
            galleryPhotos.length === 1
              ? "grid-cols-1"
              : galleryPhotos.length === 2
              ? "grid-cols-2"
              : "grid-cols-4"
          }`}
        >
          <div
            className={`relative bg-slate-200 overflow-hidden h-full ${
              galleryPhotos.length >= 3 ? "col-span-2" : ""
            }`}
          >
            <SafeImage
              src={galleryPhotos[0].url}
              variants={galleryPhotos[0].variants}
              blurData={galleryPhotos[0].blurData}
              alt={property.name}
              fill
              priority
              className="w-full h-full object-cover"
            />
          </div>

          {galleryPhotos.length === 2 && (
            <div className="relative bg-slate-100 overflow-hidden h-full">
              <SafeImage
                src={galleryPhotos[1].url}
                variants={galleryPhotos[1].variants}
                blurData={galleryPhotos[1].blurData}
                alt={`${property.name} view 2`}
                fill
                className="w-full h-full object-cover"
              />
            </div>
          )}

          {galleryPhotos.length >= 3 && (
            <div
              className={`col-span-2 grid gap-2 h-80 ${
                extraGalleryPhotos.length === 2 ? "grid-cols-2" : "grid-cols-2 grid-rows-2"
              }`}
            >
              {extraGalleryPhotos.map((photo, idx) => (
                <div
                  key={`${photo.url}-${idx}`}
                  className={`relative bg-slate-100 overflow-hidden ${
                    extraGalleryPhotos.length === 3 && idx === 0 ? "col-span-2" : ""
                  }`}
                >
                  <SafeImage
                    src={photo.url}
                    variants={photo.variants}
                    blurData={photo.blurData}
                    alt={`${property.name} view ${idx + 2}`}
                    fill
                    className="w-full h-full object-cover"
                  />
                  {idx === extraGalleryPhotos.length - 1 && galleryPhotos.length > 5 && (
                    <span className="absolute bottom-2.5 right-2.5 px-2.5 py-1 rounded-full bg-slate-900/75 text-white text-[11px] font-medium">
                      +{galleryPhotos.length - 5} more
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mb-6 border-b border-slate-200">
        <div className="flex items-center gap-6 text-xs overflow-x-auto">
          {[
            { id: "overview", label: "Overview" },
            { id: "tour", label: "360° Room tour" },
            { id: "rooms", label: "Select bed" },
            { id: "location", label: "Location & commute" },
            { id: "reviews", label: `Reviews (${property.reviews?.length || 0})` },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`nav-item btn-press pb-2.5 border-b-2 whitespace-nowrap transition-colors cursor-pointer font-medium ${
                activeTab === tab.id
                  ? "border-slate-900 text-slate-900"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Content & Sidebar */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Main 2-column view */}
          <div className="lg:col-span-2 space-y-6">
            <div key={activeTab} className="tab-content space-y-6">
              {/* OVERVIEW */}
            {activeTab === "overview" && (
              <div className="space-y-6">
                {/* Description */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    About this property
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">
                    {property.description}
                  </p>
                </div>

                {/* Available Sharing Tiers & Configured Rooms */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                      <BedDouble className="w-4 h-4 text-blue-600" />
                      Room & Bed Configuration
                    </h3>
                    <span className="text-[11px] font-medium text-slate-500">
                      {property.rooms?.length || 0} room{property.rooms?.length !== 1 ? "s" : ""} configured
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {property.rooms?.map((rm: any) => {
                      const availCount = rm.beds?.filter((b: any) => b.status === "AVAILABLE").length || 0;
                      const isSelected = rm.id === selectedRoomId;
                      return (
                        <div
                          key={rm.id}
                          onClick={() => {
                            setSelectedRoomId(rm.id);
                            const firstAvail = rm.beds?.find((b: any) => b.status === "AVAILABLE");
                            setSelectedBedId(firstAvail ? firstAvail.id : null);
                            setBookingError(null);
                          }}
                          className={`p-3.5 rounded-xl border text-xs cursor-pointer transition-all relative ${
                            isSelected
                              ? "bg-blue-50/70 border-blue-600 shadow-xs ring-2 ring-blue-600/20"
                              : "bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/60"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-slate-900 text-xs">
                              Room {rm.roomNumber || "101"}
                            </span>
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                              {rm.floorNumber === 0 ? "Ground Floor" : `Floor ${rm.floorNumber}`}
                            </span>
                          </div>

                          <div className="mt-2">
                            <p className="text-xs font-bold text-blue-700 capitalize">
                              {titleCase(rm.sharingType)} Sharing
                            </p>
                            <p className="text-sm font-extrabold text-slate-900 mt-0.5">
                              ₹{Number(rm.monthlyRent).toLocaleString("en-IN")}
                              <span className="text-[11px] font-normal text-slate-500"> /mo</span>
                            </p>
                            {rm.securityDeposit && (
                              <p className="text-[10px] text-slate-500 mt-0.5">
                                Security Deposit: ₹{Number(rm.securityDeposit).toLocaleString("en-IN")}
                              </p>
                            )}
                          </div>

                          {/* Room Amenities */}
                          {(rm.hasAttachedBath || rm.hasBalcony || rm.hasAirCondition) && (
                            <div className="mt-2.5 pt-2 border-t border-slate-100 flex flex-wrap gap-1.5">
                              {[
                                rm.hasAttachedBath && { label: "Attached Bath", Icon: Bath },
                                rm.hasBalcony && { label: "Balcony", Icon: Sun },
                                rm.hasAirCondition && { label: "AC", Icon: Wind },
                              ]
                                .filter((item): item is { label: string; Icon: typeof Bath } => Boolean(item))
                                .map(({ label, Icon }) => (
                                  <span
                                    key={label}
                                    className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 font-medium"
                                  >
                                    <Icon className="w-3 h-3 text-slate-500" /> {label}
                                  </span>
                                ))}
                            </div>
                          )}

                          {/* Bed status summary */}
                          <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
                            <span
                              className={`font-semibold ${
                                availCount > 0 ? "text-emerald-700" : "text-rose-600"
                              }`}
                            >
                              {availCount > 0 ? `${availCount} beds free` : "Fully occupied"}
                            </span>
                            <span className="text-[10px] text-slate-400">
                              {rm.beds?.length || 1} total beds
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Amenities */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Included amenities &amp; facilities
                  </h3>
                  <ul className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-2 text-xs text-slate-700">
                    {property.propertyAmenities?.map((pa: any) => (
                      <li key={pa.id} className="flex items-start gap-2 leading-snug">
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-slate-400 mt-1.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{pa.amenity.name}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Daily Meal Schedule & Food Facility */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                        <Utensils className="w-4 h-4 text-amber-600" />
                        Food &amp; Dining Service
                      </h3>
                      <p className="text-xs text-slate-500">
                        {foodIncluded
                          ? "Hygienic home-style food audited for health and freshness"
                          : "Self-cooking facilities available for residents"}
                      </p>
                    </div>
                    <span className="text-[11px] font-semibold text-slate-700 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-md">
                      {foodIncluded
                        ? `${titleCase(property.foodOption || "THREE_MEALS")} Included`
                        : "No Food / Self-Cooking"}
                    </span>
                  </div>

                  {foodIncluded ? (
                    (() => {
                      const menu: {
                        breakfast?: string[];
                        lunch?: string[];
                        dinner?: string[];
                        snacks?: string[];
                      } = (() => {
                        try {
                          return typeof property.menuItems === "string"
                            ? JSON.parse(property.menuItems)
                            : property.menuItems || {};
                        } catch {
                          return {};
                        }
                      })();

                      const mealSlots = [
                        { key: "breakfast" as const, title: "Breakfast", time: "7:30 AM – 9:30 AM" },
                        ...(property.foodOption === "THREE_MEALS" || !property.foodOption
                          ? [{ key: "lunch" as const, title: "Lunch", time: "12:30 PM – 2:30 PM" }]
                          : []),
                        ...(property.foodOption === "THREE_MEALS" || property.foodOption === "TWO_MEALS" || !property.foodOption
                          ? [{ key: "dinner" as const, title: "Dinner", time: "7:30 PM – 10:00 PM" }]
                          : []),
                        { key: "snacks" as const, title: "Evening Snacks", time: "4:30 PM – 5:30 PM" },
                      ];

                      return (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                          {mealSlots.map((m) => {
                            const dishes = menu[m.key] || [];
                            return (
                              <div
                                key={m.key}
                                className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2"
                              >
                                <div className="flex items-center justify-between">
                                  <span className="font-semibold text-xs text-slate-900">
                                    {m.title}
                                  </span>
                                  <span className="text-[10px] text-slate-500 font-medium">{m.time}</span>
                                </div>
                                {dishes.length > 0 ? (
                                  <div className="flex flex-wrap gap-1">
                                    {dishes.map((dish: string, dIdx: number) => (
                                      <span
                                        key={dIdx}
                                        className="bg-white text-slate-700 border border-slate-200 rounded-md px-2 py-0.5 text-xs font-medium"
                                      >
                                        {dish}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  <p className="text-[11px] text-slate-400 italic">
                                    Fresh home-cooked daily meal
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()
                  ) : (
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600">
                      Food is not included with this accommodation. Residents have access to a shared kitchen or induction plate for preparing self-cooked meals.
                    </div>
                  )}
                </div>

                {/* House Rules */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900">
                    House policies
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div className="p-2.5 bg-slate-50 rounded-md border border-slate-200">
                      <span className="text-slate-500">Notice period:</span>
                      <p className="font-medium text-slate-900 mt-0.5">
                        {property.noticePeriodDays || 30} days prior to departure
                      </p>
                    </div>
                    <div className="p-2.5 bg-slate-50 rounded-md border border-slate-200">
                      <span className="text-slate-500">Gate timings:</span>
                      <p className="font-medium text-slate-900 mt-0.5">
                        {property.gateClosingTime || property.gateCloseTime || "11:00 PM (Biometric access 24/7)"}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 360 TOUR */}
            {activeTab === "tour" && (
              <div className="space-y-3 bg-white border border-slate-200 rounded-xl p-5">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <Compass className="w-4 h-4 text-blue-600" />
                    360° Room inspection
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Drag around to view the room proportions, wardrobe layout, and natural lighting.
                  </p>
                </div>

                <div className="h-[440px] rounded-lg overflow-hidden border border-slate-200 bg-slate-900">
                  <PanoramaViewer
                    panoramaUrl={virtualTourUrl}
                    title={`${property.name} - 360 Tour`}
                  />
                </div>
              </div>
            )}

            {/* ROOMS & BEDS */}
            {activeTab === "rooms" && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Bed position & selection
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Select your exact bed. Your selected bed number will be written into your booking agreement.
                  </p>
                </div>

                <BedSelector
                  rooms={property.rooms}
                  selectedRoomId={selectedRoomId}
                  selectedBedId={selectedBedId}
                  onSelectRoom={(roomId) => setSelectedRoomId(roomId)}
                  onSelectBed={(bedId) => setSelectedBedId(bedId)}
                />
              </div>
            )}

            {/* LOCATION */}
            {activeTab === "location" && (
              <div className="space-y-4">
                <PGMap
                  latitude={Number(property.address?.latitude || 20.2961)}
                  longitude={Number(property.address?.longitude || 85.8245)}
                  name={property.name}
                  address={`${property.address?.addressLine1 || ""}, ${property.address?.locality || ""}`}
                  city={property.address?.city || "Bhubaneswar"}
                />

                <DistanceCalculator
                  destLat={Number(property.address?.latitude || 20.2961)}
                  destLng={Number(property.address?.longitude || 85.8245)}
                  propertyName={property.name}
                />
              </div>
            )}

            {/* REVIEWS */}
            {activeTab === "reviews" && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Resident reviews
                    </h3>
                    <p className="text-xs text-slate-500">
                      Verified reviews from tenants who stayed at {property.name}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 text-slate-900 font-semibold text-sm">
                    <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                    <span>{property.avgRating?.toFixed(1) || "4.8"}</span>
                  </div>
                </div>

                {property.reviews && property.reviews.length > 0 ? (
                  <div className="space-y-3">
                    {property.reviews.map((rev: any) => (
                      <div
                        key={rev.id}
                        className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-slate-900">
                              {rev.user?.name || "Resident"}
                            </span>
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <ShieldCheck className="w-3 h-3 text-emerald-600" />
                              Verified resident
                            </span>
                          </div>
                          <span className="text-amber-500 text-xs">
                            {"★".repeat(rev.rating)}
                            {"☆".repeat(5 - rev.rating)}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {rev.comment}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-8 text-slate-400 text-xs">
                    No resident reviews published yet.
                  </div>
                )}

                {currentUser && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (reviewComment.trim().length < 10) {
                        setReviewFeedback({
                          type: "error",
                          text: "Please write at least 10 characters in your review.",
                        });
                        return;
                      }
                      setReviewSubmitting(true);
                      setReviewFeedback(null);
                      try {
                        const res = await fetch("/api/reviews", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            propertyId: property.id,
                            rating: reviewRating,
                            comment: reviewComment.trim(),
                            photos: [],
                          }),
                        });
                        const data = await res.json().catch(() => null);
                        if (!res.ok) {
                          throw new Error(data?.error || "Could not submit review");
                        }
                        setReviewComment("");
                        setReviewFeedback({
                          type: "success",
                          text: "Review submitted! It will appear once approved by moderation.",
                        });
                      } catch (err: any) {
                        setReviewFeedback({
                          type: "error",
                          text: err?.message || "Failed to submit review",
                        });
                      } finally {
                        setReviewSubmitting(false);
                      }
                    }}
                    className="pt-4 border-t border-slate-200 space-y-3"
                  >
                    <h4 className="text-xs font-bold text-slate-900">Write a Resident Review</h4>
                    {reviewFeedback && (
                      <div
                        className={`p-2.5 rounded-lg text-xs border ${
                          reviewFeedback.type === "success"
                            ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                            : "bg-rose-50 border-rose-200 text-rose-700"
                        }`}
                      >
                        {reviewFeedback.text}
                      </div>
                    )}
                    <div className="flex items-center gap-1.5">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          onClick={() => setReviewRating(star)}
                          className="cursor-pointer p-0.5"
                          aria-label={`Rate ${star} stars`}
                        >
                          <Star
                            className={`w-5 h-5 ${
                              star <= reviewRating
                                ? "fill-amber-400 text-amber-400"
                                : "text-slate-300"
                            }`}
                          />
                        </button>
                      ))}
                      <span className="text-xs text-slate-500 ml-1">{reviewRating}/5</span>
                    </div>
                    <textarea
                      rows={3}
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                      placeholder="Share your experience with rooms, food, WiFi, and management..."
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800"
                    />
                    <button
                      type="submit"
                      disabled={reviewSubmitting}
                      className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {reviewSubmitting ? "Submitting..." : "Submit Review"}
                    </button>
                  </form>
                )}
              </div>
            )}
            </div>
          </div>

          {/* Sticky Booking Widget */}
          <div id="booking-sidebar" className="lg:col-span-1 space-y-4 scroll-mt-20">
            <div className="sticky top-20 bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-xs">
              <div className="border-b border-slate-200 pb-3">
                <span className="text-xs text-slate-500 block">Monthly rent</span>
                <div className="flex items-baseline justify-between mt-0.5">
                  <span className="text-2xl font-bold text-slate-900 tabular-nums">
                    ₹{Number(activeRoom?.monthlyRent || property.startingRent || 6500).toLocaleString("en-IN")}
                  </span>
                  <span className="text-xs text-slate-500">per month</span>
                </div>
              </div>

              {/* Move-in Estimator */}
              <MoveInCostBreakdown
                monthlyRent={Number(activeRoom?.monthlyRent || property.startingRent || 6500)}
                securityDeposit={Number(activeRoom?.securityDeposit ?? property.securityDeposit ?? 5000)}
                tokenAmount={2000}
                sharingType={activeRoom?.sharingType || "Room"}
                foodIncluded={foodIncluded}
              />

              {/* Room Sharing & Bed Selector inside Booking Widget */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                  <span>Room Sharing Option</span>
                  {activeRoom && (
                    <span className="text-[11px] font-normal text-slate-500">
                      {activeRoom.beds?.filter((b: any) => b.status === "AVAILABLE").length || 0} beds free
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {property.rooms?.map((rm: any) => {
                    const isSelected = rm.id === selectedRoomId;
                    const avail = rm.beds?.filter((b: any) => b.status === "AVAILABLE").length || 0;
                    return (
                      <button
                        key={rm.id}
                        type="button"
                        onClick={() => {
                          setSelectedRoomId(rm.id);
                          const firstAvail = rm.beds?.find((b: any) => b.status === "AVAILABLE");
                          setSelectedBedId(firstAvail ? firstAvail.id : null);
                          setBookingError(null);
                        }}
                        className={`p-2 rounded-lg text-left border text-[11px] transition-all cursor-pointer ${
                          isSelected
                            ? "border-blue-600 bg-blue-50/80 text-blue-900 font-bold ring-1 ring-blue-500/30"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <div className="capitalize truncate font-bold text-slate-900">
                          {rm.sharingType.toLowerCase()} sharing
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-slate-500 mt-0.5">
                          <span>₹{Number(rm.monthlyRent).toLocaleString("en-IN")}/mo</span>
                          <span className={avail > 0 ? "text-emerald-600 font-semibold" : "text-rose-500 font-semibold"}>
                            {avail > 0 ? `${avail} left` : "Full"}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Bed Picker */}
                {activeRoom && activeRoom.beds && activeRoom.beds.length > 0 && (
                  <div className="pt-1.5">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Select Bed Assignment
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {activeRoom.beds.map((b: any) => {
                        const isSelected = b.id === selectedBedId;
                        const isAvail = b.status === "AVAILABLE";
                        return (
                          <button
                            key={b.id}
                            type="button"
                            disabled={!isAvail}
                            onClick={() => {
                              setSelectedBedId(b.id);
                              setBookingError(null);
                            }}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-bold border transition-colors ${
                              !isAvail
                                ? "bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed line-through"
                                : isSelected
                                ? "bg-blue-600 text-white border-blue-600 shadow-xs ring-1 ring-blue-500"
                                : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50 cursor-pointer"
                            }`}
                          >
                            Bed {b.bedNumber} {!isAvail && "(Occupied)"}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Move-in Date picker */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Planned move-in date
                </label>
                <input
                  type="date"
                  value={checkInDate}
                  min={new Date().toISOString().split("T")[0]}
                  onChange={(e) => setCheckInDate(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-md px-3 py-1.5 text-xs text-slate-800 font-medium focus:outline-none focus:border-blue-500"
                />
              </div>

              {bookingError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{bookingError}</span>
                  </div>
                  {bookingKycPending && (
                    <Link
                      href="/dashboard?tab=accommodation"
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-900 bg-rose-100 hover:bg-rose-200 px-3 py-1.5 rounded-lg transition-colors w-full justify-center"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Complete KYC in Dashboard →
                    </Link>
                  )}
                </div>
              )}

              {/* Actions */}
              {bookingStep === "SELECT" && (
                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={bookingLoading}
                    onClick={handleCreateBooking}
                    className="w-full py-2.5 px-3 rounded-md text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <span>{bookingLoading ? "Reserving..." : "Reserve bed (₹2,000 token)"}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setVisitModalOpen(true)}
                    className="w-full py-2 px-3 rounded-md text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 transition-colors"
                  >
                    Schedule free site visit first
                  </button>
                </div>
              )}

              {bookingStep === "CONFIRM" && createdBooking && (
                <div className="space-y-3 pt-1">
                  <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200 text-slate-700 text-xs">
                    Bed reserved temporarily. Complete the ₹2,000 token advance to lock your confirmation.
                  </div>

                  <UpiCheckoutButton
                    amount={Number(createdBooking.bookingAmount || 2000)}
                    paymentType="BOOKING_ADVANCE"
                    bookingId={createdBooking.id}
                    userEmail={currentUser?.email}
                    userName={currentUser?.name}
                    userPhone={currentUser?.phone}
                    onSuccess={() => {
                      setBookingStep("SUCCESS");
                    }}
                    buttonText={`Pay ₹${Number(createdBooking.bookingAmount || 2000).toLocaleString("en-IN")} advance via UPI`}
                    className="w-full py-2.5"
                  />
                </div>
              )}

              {bookingStep === "SUCCESS" && (
                <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-center space-y-2">
                  <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
                    <Check className="w-5 h-5" />
                  </div>
                  <h4 className="text-xs font-semibold text-slate-900">
                    Reservation confirmed
                  </h4>
                  <p className="text-xs text-slate-600">
                    Your advance was captured. The property manager has been informed.
                  </p>
                  <Link
                    href="/dashboard"
                    className="inline-block mt-1 py-1.5 px-3 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium"
                  >
                    View resident dashboard
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Sticky Mobile Booking Bar */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 px-4 py-3 shadow-[0_-4px_20px_rgba(15,23,42,0.08)]">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="block text-[11px] font-medium text-slate-500 truncate">
              {activeRoom ? `${titleCase(activeRoom.sharingType)} sharing` : "Starting rent"}
            </span>
            <div className="flex items-baseline gap-1">
              <span className="text-lg font-bold text-slate-900 tabular-nums">
                ₹{displayedRent.toLocaleString("en-IN")}
              </span>
              <span className="text-xs text-slate-500">/mo</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              document
                .getElementById("booking-sidebar")
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
            className="shrink-0 bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold px-5 py-2.5 rounded-lg transition-colors cursor-pointer"
          >
            Reserve bed
          </button>
        </div>
      </div>

      {/* Schedule Visit Modal */}
      <ScheduleVisitModal
        isOpen={visitModalOpen}
        onClose={() => setVisitModalOpen(false)}
        propertyId={property.id}
        propertyName={property.name}
        propertyAddress={`${property.address?.addressLine1 || ""}, ${property.address?.locality || ""}`}
      />
    </div>
  );
}
