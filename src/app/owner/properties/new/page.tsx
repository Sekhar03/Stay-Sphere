"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  Building,
  MapPin,
  Shield,
  DollarSign,
  Utensils,
  CheckCircle,
  ArrowLeft,
  Loader2,
  Compass,
  Bed,
  Plus,
  Trash2,
  Snowflake,
  Eye,
  AlertCircle,
} from "lucide-react";
import MediaUploader from "@/components/media/MediaUploader";
import { RoomBuilderSection, RoomConfigItem } from "@/components/property/RoomBuilderSection";

const LocationPickerMap = dynamic(() => import("@/components/maps/LocationPickerMap"), {
  ssr: false,
  loading: () => (
    <div className="h-[260px] rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-xs text-slate-500">
      Loading interactive map picker...
    </div>
  ),
});

export default function RegisterPropertyPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Form state
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [propertyType, setPropertyType] = useState<"PG" | "FLAT" | "HOSTEL">("PG");
  const [genderPreference, setGenderPreference] = useState("COED");
  const [foodOption, setFoodOption] = useState("THREE_MEALS");
  const [noticePeriodDays, setNoticePeriodDays] = useState(30);
  const [gateClosingTime, setGateClosingTime] = useState("22:30");
  const [startingRent, setStartingRent] = useState(8500);
  const [securityDeposit, setSecurityDeposit] = useState(15000);
  const [maintenanceCharges, setMaintenanceCharges] = useState(0);
  const [electricityCharges, setElectricityCharges] = useState("As per sub-meter consumption");
  const [kycVerified, setKycVerified] = useState<boolean | null>(null);

  // Address & Exact Map Location state
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [landmark, setLandmark] = useState("");
  const [locality, setLocality] = useState("");
  const [area, setArea] = useState("");
  const [city, setCity] = useState("Bangalore");
  const [state, setState] = useState("Karnataka");
  const [pincode, setPincode] = useState("");
  const [latitude, setLatitude] = useState(12.9352);
  const [longitude, setLongitude] = useState(77.6245);
  const [detectingLocation, setDetectingLocation] = useState(false);

  const handleDetectCurrentLocation = () => {
    if (!navigator.geolocation) {
      setError("Geolocation is not supported by your browser.");
      return;
    }
    setDetectingLocation(true);
    setError(null);

    const onSuccess = async (pos: GeolocationPosition) => {
      const nextLat = Number(pos.coords.latitude.toFixed(6));
      const nextLng = Number(pos.coords.longitude.toFixed(6));
      setLatitude(nextLat);
      setLongitude(nextLng);
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${nextLat}&lon=${nextLng}&addressdetails=1`,
          { headers: { Accept: "application/json" } }
        );
        if (res.ok) {
          const data = await res.json();
          const a = data?.address || {};
          const street = [a.house_number, a.road].filter(Boolean).join(" ");
          if (!addressLine1.trim() && street) setAddressLine1(street);
          const loc = a.suburb || a.neighbourhood || a.residential || a.village;
          if (!locality.trim() && loc) setLocality(loc);
          const detectedCity = a.city || a.town || a.state_district;
          if (detectedCity) setCity(detectedCity);
          if (a.state) setState(a.state);
          if (!pincode.trim() && a.postcode) setPincode(a.postcode);
        }
      } catch {
        // Non-blocking reverse geocode
      } finally {
        setDetectingLocation(false);
      }
    };

    navigator.geolocation.getCurrentPosition(
      onSuccess,
      () => {
        navigator.geolocation.getCurrentPosition(
          onSuccess,
          () => {
            setDetectingLocation(false);
            setError("Could not detect your location. Please allow location permission or click on the map to set your pin.");
          },
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
        );
      },
      { enableHighAccuracy: true, timeout: 7000, maximumAge: 30000 }
    );
  };

  // Amenities catalog & selected IDs
  const [amenities, setAmenities] = useState<any[]>([]);
  const [selectedAmenityIds, setSelectedAmenityIds] = useState<string[]>([]);

  // Media & Photos (owners upload real property photos or add image URLs)
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [newImageUrl, setNewImageUrl] = useState("");
  const [createdProperty, setCreatedProperty] = useState<{
    id: string;
    slug?: string;
    name: string;
    verificationStatus?: string;
    roomCount: number;
    bedCount: number;
    acRoomCount: number;
  } | null>(null);

  // Food menu (used when foodOption !== "NONE")
  const [menuBreakfast, setMenuBreakfast] = useState("Poha, Idli, Paratha & Tea");
  const [menuLunch, setMenuLunch] = useState("Roti, Dal, Rice & Seasonal Sabzi");
  const [menuDinner, setMenuDinner] = useState("Chapati, Paneer/Veg Curry & Rice");
  const [menuSnacks, setMenuSnacks] = useState("Evening Tea & Biscuits");

  // Rooms, beds & per-room AC / amenities setup
  const [rooms, setRooms] = useState<RoomConfigItem[]>([
    {
      roomNumber: "101",
      floorNumber: 1,
      sharingType: "DOUBLE",
      monthlyRent: 9500,
      securityDeposit: 15000,
      bedCount: 2,
      hasAttachedBath: true,
      hasBalcony: false,
      hasAirCondition: true,
    },
  ]);

  useEffect(() => {
    // Check owner authentication and KYC verification status
    fetch("/api/auth/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.user?.ownerProfile) {
          setKycVerified(Boolean(data.user.ownerProfile.isKycVerified));
        }
      })
      .catch(() => {});

    const defaultAmenities = [
      { id: "wifi", name: "High-Speed Wi-Fi" },
      { id: "ac", name: "Air Conditioning" },
      { id: "meals", name: "Three Homestyle Meals" },
      { id: "power", name: "24/7 Power Backup" },
      { id: "cctv", name: "CCTV Surveillance" },
      { id: "biometric", name: "Biometric Entry" },
      { id: "laundry", name: "Washing Machine & Laundry" },
      { id: "ro", name: "RO Water Purifier" },
      { id: "housekeeping", name: "Daily Housekeeping" },
      { id: "parking", name: "Two-Wheeler Parking" },
    ];
    setAmenities(defaultAmenities);

    // Fetch live amenities catalog from API
    fetch("/api/amenities")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.amenities && data.amenities.length > 0) {
          setAmenities(data.amenities);
        }
      })
      .catch(() => {});
  }, []);

  // Quick City Coordinate presets
  const handleCityPreset = (selectedCity: string) => {
    setCity(selectedCity);
    if (selectedCity === "Bhubaneswar") {
      setLatitude(20.2961);
      setLongitude(85.8245);
      setState("Odisha");
      setPincode("751024");
    } else if (selectedCity === "Bangalore") {
      setLatitude(12.9352);
      setLongitude(77.6245);
      setState("Karnataka");
    } else if (selectedCity === "Pune") {
      setLatitude(18.5912);
      setLongitude(73.7389);
      setState("Maharashtra");
    } else if (selectedCity === "Hyderabad") {
      setLatitude(17.4401);
      setLongitude(78.3489);
      setState("Telangana");
    } else if (selectedCity === "Gurgaon") {
      setLatitude(28.4950);
      setLongitude(77.0895);
      setState("Haryana");
    } else if (selectedCity === "Mumbai") {
      setLatitude(19.1136);
      setLongitude(72.8697);
      setState("Maharashtra");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (name.trim().length < 3) {
      setError("Property name must be at least 3 characters.");
      return;
    }
    if (description.trim().length < 20) {
      setError("Please provide a detailed description (minimum 20 characters).");
      return;
    }
    if (!addressLine1.trim() || addressLine1.trim().length < 5) {
      setError("Please enter a valid street address (at least 5 characters).");
      return;
    }
    if (!locality.trim() || locality.trim().length < 2) {
      setError("Please enter the locality / neighborhood.");
      return;
    }
    if (!city.trim() || city.trim().length < 2) {
      setError("Please enter a valid city.");
      return;
    }
    if (!state.trim() || state.trim().length < 2) {
      setError("Please enter a valid state.");
      return;
    }
    if (!/^[1-9][0-9]{5}$/.test(pincode.trim())) {
      setError("Please enter a valid 6-digit Indian PIN code.");
      return;
    }
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180 ||
      (latitude === 0 && longitude === 0)
    ) {
      setError("Please pinpoint a valid GPS location on the map.");
      return;
    }
    if (!rooms || rooms.length === 0) {
      setError("Please add at least 1 room with bed count and AC/room preferences.");
      return;
    }
    const seenRooms = new Set<string>();
    for (const rm of rooms) {
      const num = rm.roomNumber.trim().toLowerCase();
      if (!num) {
        setError("Every room must have a room number.");
        return;
      }
      if (seenRooms.has(num)) {
        setError(`Duplicate room number "${rm.roomNumber}" found.`);
        return;
      }
      seenRooms.add(num);
    }
    if (imageUrls.length === 0) {
      setError("Please upload or add at least 1 property photo before submitting.");
      return;
    }

    setLoading(true);
    try {
      const parseMenuLine = (val: string) =>
        val
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);

      const menuPayload =
        foodOption === "NONE"
          ? {}
          : {
              breakfast: parseMenuLine(menuBreakfast),
              ...(foodOption === "THREE_MEALS" ? { lunch: parseMenuLine(menuLunch) } : {}),
              ...(foodOption === "THREE_MEALS" || foodOption === "TWO_MEALS"
                ? { dinner: parseMenuLine(menuDinner) }
                : {}),
              snacks: parseMenuLine(menuSnacks),
            };

      const normalizedRooms = rooms.map((rm) => ({
        roomNumber: rm.roomNumber.trim(),
        floorNumber: Number(rm.floorNumber ?? 0),
        sharingType: rm.sharingType || "DOUBLE",
        bedCount: Math.max(1, Math.min(8, Number(rm.bedCount ?? 2))),
        monthlyRent: Number(rm.monthlyRent || startingRent || 8500),
        securityDeposit: Number(rm.securityDeposit ?? securityDeposit ?? 0),
        hasAttachedBath: Boolean(rm.hasAttachedBath),
        hasBalcony: Boolean(rm.hasBalcony),
        hasAirCondition: Boolean(rm.hasAirCondition),
      }));

      const lowestRoomRent = Math.min(...normalizedRooms.map((r) => r.monthlyRent));

      const payload = {
        name: name.trim(),
        description: description.trim(),
        propertyType,
        genderPreference,
        foodOption,
        menuItems: menuPayload,
        noticePeriodDays: Number(noticePeriodDays),
        gateClosingTime,
        rules: ["No smoking inside rooms", "Visitors allowed in common lounge till 9 PM", "Maintain quiet hours after 10 PM"],
        startingRent: Math.min(Number(startingRent) || lowestRoomRent, lowestRoomRent),
        securityDeposit: Number(securityDeposit),
        maintenanceCharges: Number(maintenanceCharges),
        electricityCharges,
        address: {
          addressLine1: addressLine1.trim(),
          addressLine2: addressLine2.trim() || undefined,
          landmark: landmark.trim() || undefined,
          locality: locality.trim(),
          area: (area || locality).trim(),
          city: city.trim(),
          state: state.trim(),
          pincode: pincode.trim(),
          latitude: Number(latitude),
          longitude: Number(longitude),
        },
        amenityIds: selectedAmenityIds,
        images: imageUrls,
        rooms: normalizedRooms,
      };

      const res = await fetch("/api/properties", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to register property");
      }

      setCreatedProperty({
        id: data.property?.id,
        slug: data.property?.slug,
        name: data.property?.name || name.trim(),
        verificationStatus: data.property?.verificationStatus,
        roomCount: normalizedRooms.length,
        bedCount: normalizedRooms.reduce((sum, r) => sum + r.bedCount, 0),
        acRoomCount: normalizedRooms.filter((r) => r.hasAirCondition).length,
      });
      setSuccess(true);
    } catch (err: any) {
      setError(err.message || "An unexpected error occurred");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 pb-20">
      <div className="max-w-4xl mx-auto px-4 py-8">
        <div className="flex items-center justify-between mb-6">
          <Link
            href="/owner/dashboard"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-blue-600 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Owner Dashboard
          </Link>
          <span className="text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200 px-3 py-1 rounded-full">
            Property Registration & Map Pinpoint
          </span>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
          <div className="p-6 sm:p-8 bg-gradient-to-r from-slate-900 to-slate-800 text-white">
            <h1 className="text-xl sm:text-2xl font-extrabold">Register a New PG / Coliving Property</h1>
            <p className="text-xs text-slate-300 mt-1">
              Submit exact map coordinates, room details, and amenities. Properties undergo a swift admin verification before going live.
            </p>
          </div>

          {success ? (
            <div className="p-8 sm:p-12 text-center space-y-5 max-w-xl mx-auto">
              <CheckCircle className="w-14 h-14 text-emerald-600 mx-auto" />
              <div className="space-y-2">
                <h2 className="text-xl font-extrabold text-slate-900">
                  {createdProperty?.name || "Property"} Submitted!
                </h2>
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
                  <Shield className="w-3.5 h-3.5 text-amber-600" />
                  {createdProperty?.verificationStatus === "APPROVED"
                    ? "Published Live on StaySphere"
                    : "Pending Super Admin Verification"}
                </div>
                <p className="text-xs text-slate-600 leading-relaxed pt-1">
                  Saved with <strong>{createdProperty?.roomCount ?? rooms.length} room(s)</strong>,{" "}
                  <strong>{createdProperty?.bedCount ?? 0} total bed(s)</strong>, and{" "}
                  <strong>{createdProperty?.acRoomCount ?? 0} AC room(s)</strong>.
                  {createdProperty?.verificationStatus !== "APPROVED" &&
                    " Note: Unapproved properties stay hidden from public marketplace search until verified by StaySphere Admin."}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <Link
                  href="/owner/dashboard"
                  className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
                >
                  Go to Owner Dashboard
                </Link>
                {createdProperty?.id && (
                  <Link
                    href={`/properties/${createdProperty.slug || createdProperty.id}`}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-bold"
                  >
                    <Eye className="w-3.5 h-3.5" /> Preview Listing Page
                  </Link>
                )}
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-8 text-xs">
              {kycVerified === false && (
                <div className="p-4 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl flex items-start gap-3">
                  <Shield className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <h4 className="font-bold text-xs text-amber-950">KYC Clearance Required</h4>
                    <p className="text-[11px] text-amber-800 mt-0.5 leading-relaxed">
                      StaySphere requires Super Admin verification of your PAN and Bank account details before your listings can be approved for live public bookings. You can register your property now, and it will be reviewed alongside your KYC status.
                    </p>
                  </div>
                </div>
              )}

              {error && (
                <div className="p-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl font-medium">
                  {error}
                </div>
              )}

              {/* 1. Basic Information */}
              <div className="space-y-4">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 pb-2 border-b border-slate-100">
                  <Building className="w-4 h-4 text-blue-600" />
                  1. Basic Property Information & Living Type
                </h3>

                {/* Living Space Type Selector */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">
                    Living Space Type *
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {[
                      { id: "PG", label: "PG Hostel", desc: "Shared rooms, meals, housekeeping" },
                      { id: "FLAT", label: "Flat / Apartment", desc: "1BHK, 2BHK, 3BHK flats" },
                      { id: "HOSTEL", label: "Student Hostel", desc: "Near colleges and universities" },
                    ].map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setPropertyType(t.id as any)}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          propertyType === t.id
                            ? "border-blue-600 bg-blue-50 text-blue-900 shadow-xs ring-1 ring-blue-600"
                            : "border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700"
                        }`}
                      >
                        <div className="font-bold text-xs">{t.label}</div>
                        <div className="text-[10px] text-slate-500 mt-0.5 leading-tight">{t.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block font-bold text-slate-700 mb-1">PG / Property Name *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. StaySphere Elite Luxury Men's PG"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block font-bold text-slate-700 mb-1">Detailed Description *</label>
                    <textarea
                      rows={3}
                      required
                      placeholder="Describe the rooms, food quality, security, power backup, and neighborhood vibe..."
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Gender Accommodation Type *</label>
                    <select
                      value={genderPreference}
                      onChange={(e) => setGenderPreference(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                    >
                      <option value="BOYS">Boys Only</option>
                      <option value="GIRLS">Girls Only</option>
                      <option value="COED">👫 Unisex / Co-living</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Food / Mess Option *</label>
                    <select
                      value={foodOption}
                      onChange={(e) => setFoodOption(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                    >
                      <option value="THREE_MEALS">3 Homestyle Meals Included</option>
                      <option value="TWO_MEALS">🍛 2 Meals (Breakfast & Dinner)</option>
                      <option value="BREAKFAST_ONLY">🍞 Breakfast Only</option>
                      <option value="NONE">No Food (Self-Cooking Kitchen)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Notice Period (Days)</label>
                    <input
                      type="number"
                      value={noticePeriodDays}
                      onChange={(e) => setNoticePeriodDays(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Gate Closing Time</label>
                    <input
                      type="text"
                      placeholder="e.g. 11:00 PM"
                      value={gateClosingTime}
                      onChange={(e) => setGateClosingTime(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                    />
                  </div>
                </div>
              </div>

              {/* 2. Exact Map Location & Address */}
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-emerald-600" />
                    2. Exact Map Location &amp; Address (Pinpoint)
                  </h3>
                  <button
                    type="button"
                    onClick={handleDetectCurrentLocation}
                    disabled={detectingLocation}
                    className="self-start sm:self-auto px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-all shadow-xs cursor-pointer disabled:opacity-50"
                  >
                    {detectingLocation ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Detecting GPS...</span>
                      </>
                    ) : (
                      <>
                        <MapPin className="w-3.5 h-3.5" />
                        <span>Detect Current Location</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="p-4 rounded-xl bg-blue-50/70 border border-blue-200 text-blue-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="font-medium">Quick City Preset (Auto-sets coordinates & state):</span>
                  <div className="flex flex-wrap gap-1.5">
                    {["Bhubaneswar", "Bangalore", "Pune", "Hyderabad", "Gurgaon", "Mumbai"].map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => handleCityPreset(c)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                          city === c ? "bg-blue-600 text-white shadow-xs" : "bg-white text-blue-700 border border-blue-200 hover:bg-blue-100"
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Address Line 1 *</label>
                    <input
                      type="text"
                      required
                      placeholder="Building No, Street Name, Society"
                      value={addressLine1}
                      onChange={(e) => setAddressLine1(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Address Line 2</label>
                    <input
                      type="text"
                      placeholder="Floor, Wing, Landmark reference"
                      value={addressLine2}
                      onChange={(e) => setAddressLine2(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Locality / Area *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Koramangala 5th Block / Hinjewadi Phase 1"
                      value={locality}
                      onChange={(e) => setLocality(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">City *</label>
                    <input
                      type="text"
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">State *</label>
                    <input
                      type="text"
                      required
                      value={state}
                      onChange={(e) => setState(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">6-Digit PIN Code *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. 560034"
                      value={pincode}
                      onChange={(e) => setPincode(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Latitude (GPS Pin) *</label>
                    <input
                      type="number"
                      step="any"
                      required
                      value={latitude}
                      onChange={(e) => setLatitude(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-mono font-semibold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Longitude (GPS Pin) *</label>
                    <input
                      type="number"
                      step="any"
                      required
                      value={longitude}
                      onChange={(e) => setLongitude(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-mono font-semibold text-slate-800"
                    />
                  </div>
                </div>

                {/* Interactive Map Pin Picker */}
                <LocationPickerMap
                  latitude={Number(latitude)}
                  longitude={Number(longitude)}
                  onChange={(lat, lng) => {
                    setLatitude(lat);
                    setLongitude(lng);
                  }}
                  onAddressSuggest={(addr) => {
                    if (!addressLine1.trim() && addr.addressLine1) setAddressLine1(addr.addressLine1);
                    if (!locality.trim() && addr.locality) setLocality(addr.locality);
                    if (addr.city) setCity(addr.city);
                    if (addr.state) setState(addr.state);
                    if (!pincode.trim() && addr.pincode) setPincode(addr.pincode);
                  }}
                />
              </div>

              {/* 3. Pricing, Food Menu & Charges */}
              <div className="space-y-4">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 pb-2 border-b border-slate-100">
                  <DollarSign className="w-4 h-4 text-emerald-600" />
                  3. Default Pricing &amp; Food Menu
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Starting Monthly Rent (₹) *</label>
                    <input
                      type="number"
                      required
                      value={startingRent}
                      onChange={(e) => setStartingRent(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Security Deposit (₹) *</label>
                    <input
                      type="number"
                      required
                      value={securityDeposit}
                      onChange={(e) => setSecurityDeposit(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Maintenance Charges (₹/mo)</label>
                    <input
                      type="number"
                      value={maintenanceCharges}
                      onChange={(e) => setMaintenanceCharges(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                    />
                  </div>
                </div>

                {foodOption !== "NONE" && (
                  <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-3">
                    <div className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
                      <Utensils className="w-3.5 h-3.5 text-amber-600" />
                      <span>Daily Meal Menu (Comma-separated dishes shown to residents)</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">Breakfast</label>
                        <input
                          type="text"
                          value={menuBreakfast}
                          onChange={(e) => setMenuBreakfast(e.target.value)}
                          className="w-full bg-white border border-amber-200 rounded-xl px-3 py-2 text-xs text-slate-800"
                        />
                      </div>
                      {foodOption === "THREE_MEALS" && (
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">Lunch</label>
                          <input
                            type="text"
                            value={menuLunch}
                            onChange={(e) => setMenuLunch(e.target.value)}
                            className="w-full bg-white border border-amber-200 rounded-xl px-3 py-2 text-xs text-slate-800"
                          />
                        </div>
                      )}
                      {(foodOption === "THREE_MEALS" || foodOption === "TWO_MEALS") && (
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">Dinner</label>
                          <input
                            type="text"
                            value={menuDinner}
                            onChange={(e) => setMenuDinner(e.target.value)}
                            className="w-full bg-white border border-amber-200 rounded-xl px-3 py-2 text-xs text-slate-800"
                          />
                        </div>
                      )}
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">Evening Snacks &amp; Tea</label>
                        <input
                          type="text"
                          value={menuSnacks}
                          onChange={(e) => setMenuSnacks(e.target.value)}
                          className="w-full bg-white border border-amber-200 rounded-xl px-3 py-2 text-xs text-slate-800"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 4. Rooms, Beds & Room-Specific AC / Facilities */}
              <div className="pt-2 border-t border-slate-100">
                <RoomBuilderSection
                  rooms={rooms}
                  onChange={setRooms}
                  defaultRent={startingRent}
                  defaultDeposit={securityDeposit}
                  title="4. Rooms, Beds & Room-Specific Air Conditioning"
                  subtitle="Specify how many rooms you have, beds in each room, and toggle AC / Attached Bath / Balcony per room."
                />
              </div>

              {/* 5. Amenities */}
              <div className="space-y-4">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 pb-2 border-b border-slate-100">
                  <Compass className="w-4 h-4 text-purple-600" />
                  5. Property Amenities
                </h3>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {amenities.map((am) => {
                    const isChecked = selectedAmenityIds.includes(am.id);
                    return (
                      <label
                        key={am.id}
                        className={`p-3 rounded-xl border flex items-center gap-3 cursor-pointer transition-all ${
                          isChecked ? "bg-blue-50 border-blue-300 font-bold text-blue-900" : "bg-slate-50 border-slate-200 text-slate-700"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedAmenityIds([...selectedAmenityIds, am.id]);
                            } else {
                              setSelectedAmenityIds(selectedAmenityIds.filter((id) => id !== am.id));
                            }
                          }}
                          className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 w-4 h-4"
                        />
                        <span>{am.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* 6. Property Photos */}
              <div className="space-y-4">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 pb-2 border-b border-slate-100">
                  <Building className="w-4 h-4 text-amber-600" />
                  6. Property Photos (Upload at least 1 Photo or Add URL) *
                </h3>

                <MediaUploader
                  kind="PHOTO"
                  maxFiles={20}
                  onMediaChange={(items) => {
                    const uploadedUrls = items.map((m) => m.url).filter(Boolean);
                    if (uploadedUrls.length > 0) {
                      setImageUrls((prev) => Array.from(new Set([...uploadedUrls, ...prev])));
                    }
                  }}
                />

                <div className="space-y-2 pt-2">
                  {imageUrls.length === 0 && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between gap-2">
                      <span>Upload at least 1 real property photo above or paste an image URL below.</span>
                    </div>
                  )}
                  <div className="text-xs font-bold text-slate-600">Selected Photo URLs ({imageUrls.length}):</div>
                  {imageUrls.map((url, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="url"
                        value={url}
                        onChange={(e) => {
                          const updated = [...imageUrls];
                          updated[idx] = e.target.value;
                          setImageUrls(updated);
                        }}
                        className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono text-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() => setImageUrls(imageUrls.filter((_, i) => i !== idx))}
                        className="p-2 text-rose-600 hover:bg-rose-50 rounded-xl"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}

                  <div className="flex items-center gap-2 pt-2">
                    <input
                      type="url"
                      placeholder="Paste optional external image URL (Unsplash / Cloudinary / S3)"
                      value={newImageUrl}
                      onChange={(e) => setNewImageUrl(e.target.value)}
                      className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (newImageUrl) {
                          setImageUrls([...imageUrls, newImageUrl]);
                          setNewImageUrl("");
                        }
                      }}
                      className="px-4 py-2 bg-slate-800 text-white font-bold rounded-xl text-xs hover:bg-slate-700 cursor-pointer"
                    >
                      Add URL
                    </button>
                  </div>
                </div>
              </div>

              {/* Submit Button */}
              <div className="pt-6 border-t border-slate-200 flex justify-end gap-4">
                <Link
                  href="/owner/dashboard"
                  className="px-5 py-3 rounded-xl border border-slate-200 text-slate-600 hover:text-slate-900 font-bold"
                >
                  Cancel
                </Link>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold shadow-lg shadow-blue-600/30 flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Register & Submit for Verification</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
