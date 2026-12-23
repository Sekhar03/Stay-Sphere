"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  Building,
  MapPin,
  DollarSign,
  Loader2,
  CheckCircle,
  AlertCircle,
} from "lucide-react";
import MediaUploader from "@/components/media/MediaUploader";
import PropertyInventoryManager, {
  type EditableRoom,
  type EditableVirtualTour,
} from "@/components/owner/PropertyInventoryManager";

const LocationPickerMap = dynamic(() => import("@/components/maps/LocationPickerMap"), {
  ssr: false,
  loading: () => (
    <div className="h-[260px] rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-xs text-slate-500">
      Loading interactive map picker...
    </div>
  ),
});

export default function EditPropertyPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const propertyId = params?.id;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detectingLocation, setDetectingLocation] = useState(false);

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
  const [verificationStatus, setVerificationStatus] = useState<string>("APPROVED");

  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [landmark, setLandmark] = useState("");
  const [locality, setLocality] = useState("");
  const [area, setArea] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [pincode, setPincode] = useState("");
  const [latitude, setLatitude] = useState(20.2961);
  const [longitude, setLongitude] = useState(85.8245);

  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [availableAmenities, setAvailableAmenities] = useState<{ id: string; name: string; category?: string | null }[]>([]);
  const [selectedAmenityIds, setSelectedAmenityIds] = useState<string[]>([]);
  const [rooms, setRooms] = useState<EditableRoom[]>([]);
  const [virtualTours, setVirtualTours] = useState<EditableVirtualTour[]>([]);

  useEffect(() => {
    if (!propertyId) return;
    let active = true;
    setLoading(true);
    Promise.all([
      fetch(`/api/properties/${propertyId}`).then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.property) {
          throw new Error(data?.error || "Failed to load property details");
        }
        return data.property;
      }),
      fetch("/api/amenities")
        .then((res) => (res.ok ? res.json() : { amenities: [] }))
        .catch(() => ({ amenities: [] })),
    ])
      .then(([p, amenitiesData]) => {
        if (!active) return;
        setAvailableAmenities(Array.isArray(amenitiesData?.amenities) ? amenitiesData.amenities : []);
        setName(p.name || "");
        setDescription(p.description || "");
        setPropertyType(p.propertyType || "PG");
        setGenderPreference(p.genderPreference || "COED");
        setFoodOption(p.foodOption || "THREE_MEALS");
        setNoticePeriodDays(Number(p.noticePeriodDays ?? 30));
        setGateClosingTime(p.gateClosingTime || "22:30");
        setStartingRent(Number(p.startingRent ?? 8500));
        setSecurityDeposit(Number(p.securityDeposit ?? 0));
        setMaintenanceCharges(Number(p.maintenanceCharges ?? 0));
        setElectricityCharges(p.electricityCharges || "As per sub-meter consumption");
        setVerificationStatus(p.verificationStatus || "APPROVED");

        if (p.address) {
          setAddressLine1(p.address.addressLine1 || "");
          setAddressLine2(p.address.addressLine2 || "");
          setLandmark(p.address.landmark || "");
          setLocality(p.address.locality || "");
          setArea(p.address.area || "");
          setCity(p.address.city || "");
          setState(p.address.state || "");
          setPincode(p.address.pincode || "");
          if (typeof p.address.latitude === "number") setLatitude(p.address.latitude);
          if (typeof p.address.longitude === "number") setLongitude(p.address.longitude);
        }

        const urls = Array.isArray(p.media) ? p.media.map((m: any) => m.url).filter(Boolean) : [];
        setImageUrls(urls);
        const propAmenityIds = Array.isArray(p.propertyAmenities)
          ? p.propertyAmenities.map((pa: any) => pa.amenityId || pa.amenity?.id).filter(Boolean)
          : [];
        setSelectedAmenityIds(propAmenityIds);
        setRooms(Array.isArray(p.rooms) ? p.rooms : []);
        setVirtualTours(Array.isArray(p.virtualTours) ? p.virtualTours : []);
      })
      .catch((err) => {
        if (active) setError(err?.message || "Could not load property");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [propertyId]);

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
        // non-blocking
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
            setError("Could not detect your location. Please click on the map to set your pin.");
          },
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
        );
      },
      { enableHighAccuracy: true, timeout: 7000, maximumAge: 30000 }
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (name.trim().length < 3) return setError("Property name must be at least 3 characters.");
    if (description.trim().length < 20) return setError("Description must be at least 20 characters.");
    if (addressLine1.trim().length < 5) return setError("Street address must be at least 5 characters.");
    if (locality.trim().length < 2 || city.trim().length < 2 || state.trim().length < 2) {
      return setError("Locality, city, and state are required.");
    }
    if (!/^[1-9][0-9]{5}$/.test(pincode.trim())) {
      return setError("Please enter a valid 6-digit Indian PIN code.");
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
      return setError("Please set a valid GPS location on the map.");
    }
    if (imageUrls.length === 0) {
      return setError("Please keep at least 1 property photo.");
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/properties/${propertyId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          propertyType,
          genderPreference,
          foodOption,
          noticePeriodDays: Number(noticePeriodDays),
          gateClosingTime: gateClosingTime.trim(),
          startingRent: Number(startingRent),
          securityDeposit: Number(securityDeposit),
          maintenanceCharges: Number(maintenanceCharges),
          electricityCharges: electricityCharges.trim(),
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
          images: imageUrls,
          amenityIds: selectedAmenityIds,
          resubmit: verificationStatus === "REJECTED",
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || "Failed to update property");
      }
      setSuccess(true);
      setTimeout(() => router.push("/owner/dashboard"), 1000);
    } catch (err: any) {
      setError(err?.message || "Failed to save changes");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f5f5f7] flex items-center justify-center p-6">
        <div className="flex items-center gap-2 text-sm text-slate-600">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Loading property editor...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f5f5f7] py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <Link
            href="/owner/dashboard"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Owner Dashboard</span>
          </Link>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-6 sm:p-8 space-y-6">
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 flex items-center gap-2">
              <Building className="w-5 h-5 text-blue-600" />
              <span>Edit Property &amp; Map Location</span>
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Update your property details, exact GPS pin, photos, and pricing.
            </p>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs flex items-center gap-2">
              <CheckCircle className="w-4 h-4 shrink-0" />
              <span>Property updated successfully! Redirecting...</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-8 text-xs">
            {/* 1. Basic Info */}
            <div className="space-y-4">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
                1. Basic Information
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">Property Name *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-semibold"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">Description *</label>
                  <textarea
                    rows={3}
                    required
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Property Type</label>
                  <select
                    value={propertyType}
                    onChange={(e) => setPropertyType(e.target.value as "PG" | "FLAT" | "HOSTEL")}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                  >
                    <option value="PG">PG Living</option>
                    <option value="HOSTEL">Hostel</option>
                    <option value="FLAT">Flat / Apartment</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Gender Preference</label>
                  <select
                    value={genderPreference}
                    onChange={(e) => setGenderPreference(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                  >
                    <option value="BOYS">Boys Only</option>
                    <option value="GIRLS">Girls Only</option>
                    <option value="COED">Unisex / Co-living</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Food Option</label>
                  <select
                    value={foodOption}
                    onChange={(e) => setFoodOption(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                  >
                    <option value="THREE_MEALS">3 Meals Included</option>
                    <option value="TWO_MEALS">2 Meals Included</option>
                    <option value="BREAKFAST_ONLY">Breakfast Only</option>
                    <option value="NONE">No Food</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Gate Closing Time</label>
                  <input
                    type="text"
                    value={gateClosingTime}
                    onChange={(e) => setGateClosingTime(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800"
                  />
                </div>
              </div>
            </div>

            {/* 2. Address & Map Pin */}
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-emerald-600" />
                  <span>2. Exact Map Location &amp; Address</span>
                </h2>
                <button
                  type="button"
                  onClick={handleDetectCurrentLocation}
                  disabled={detectingLocation}
                  className="self-start sm:self-auto px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {detectingLocation ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MapPin className="w-3.5 h-3.5" />}
                  <span>Detect Current Location</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Address Line 1 *</label>
                  <input
                    type="text"
                    required
                    value={addressLine1}
                    onChange={(e) => setAddressLine1(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Address Line 2</label>
                  <input
                    type="text"
                    value={addressLine2}
                    onChange={(e) => setAddressLine2(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Locality *</label>
                  <input
                    type="text"
                    required
                    value={locality}
                    onChange={(e) => setLocality(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">City *</label>
                  <input
                    type="text"
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">State *</label>
                  <input
                    type="text"
                    required
                    value={state}
                    onChange={(e) => setState(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">6-Digit PIN Code *</label>
                  <input
                    type="text"
                    required
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-mono text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Latitude *</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={latitude}
                    onChange={(e) => setLatitude(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-mono text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Longitude *</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={longitude}
                    onChange={(e) => setLongitude(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-mono text-slate-800"
                  />
                </div>
              </div>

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

            {/* 3. Pricing */}
            <div className="space-y-4">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-2">
                <DollarSign className="w-4 h-4 text-emerald-600" />
                <span>3. Pricing &amp; Charges</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Starting Rent (₹)</label>
                  <input
                    type="number"
                    required
                    value={startingRent}
                    onChange={(e) => setStartingRent(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-mono text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Security Deposit (₹)</label>
                  <input
                    type="number"
                    required
                    value={securityDeposit}
                    onChange={(e) => setSecurityDeposit(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-mono text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Maintenance (₹)</label>
                  <input
                    type="number"
                    value={maintenanceCharges}
                    onChange={(e) => setMaintenanceCharges(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-mono text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Notice Period (Days)</label>
                  <input
                    type="number"
                    value={noticePeriodDays}
                    onChange={(e) => setNoticePeriodDays(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-mono text-slate-800"
                  />
                </div>
              </div>
            </div>

            {/* 4. Amenities */}
            {availableAmenities.length > 0 && (
              <div className="space-y-3">
                <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
                  4. Property Amenities
                </h2>
                <div className="flex flex-wrap gap-2">
                  {availableAmenities.map((amenity) => {
                    const checked = selectedAmenityIds.includes(amenity.id);
                    return (
                      <button
                        key={amenity.id}
                        type="button"
                        onClick={() =>
                          setSelectedAmenityIds((prev) =>
                            checked
                              ? prev.filter((id) => id !== amenity.id)
                              : [...prev, amenity.id]
                          )
                        }
                        className={`px-3 py-1.5 rounded-full border text-xs font-semibold transition cursor-pointer ${
                          checked
                            ? "bg-blue-600 border-blue-600 text-white"
                            : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {amenity.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 5. Photos */}
            <div className="space-y-4">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
                5. Property Photos
              </h2>
              <MediaUploader
                propertyId={propertyId}
                existingMedia={imageUrls.map((url, idx) => ({
                  id: `existing_${idx}`,
                  url,
                  isCover: idx === 0,
                  sortOrder: idx,
                }))}
                onMediaChange={(items) => setImageUrls(items.map((x) => x.url).filter(Boolean))}
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
              <Link
                href="/owner/dashboard"
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-semibold hover:bg-slate-50"
              >
                Cancel
              </Link>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{verificationStatus === "REJECTED" ? "Save & Resubmit" : "Save Changes"}</span>
              </button>
            </div>
          </form>
        </div>

        {propertyId && (
          <PropertyInventoryManager
            propertyId={propertyId}
            initialRooms={rooms}
            initialTours={virtualTours}
            defaultDeposit={securityDeposit}
          />
        )}
      </div>
    </div>
  );
}
