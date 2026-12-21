"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import {
  Building2,
  Lock,
  Mail,
  User,
  Phone,
  Building,
  AlertCircle,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  CreditCard,
  FileText,
  CheckCircle2,
  Loader2,
  MapPin,
  Utensils,
  DollarSign,
  Plus,
  Trash2,
  Clock,
  Sparkles,
  Wifi,
  Wind,
  Zap,
  Shield,
  Coffee,
  Check,
  Image as ImageIcon,
  BedDouble,
  Layers,
  Bath,
  Star,
  ChevronDown,
  ChevronUp,
  X,
} from "lucide-react";
import MediaUploader, { UploadedMediaItem } from "@/components/media/MediaUploader";
import DocumentUploader from "@/components/ui/DocumentUploader";
import { RoomBuilderSection, RoomConfigItem } from "@/components/property/RoomBuilderSection";

const LocationPickerMap = dynamic(() => import("@/components/maps/LocationPickerMap"), {
  ssr: false,
  loading: () => (
    <div className="h-[260px] rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-xs text-slate-500">
      Loading interactive map picker...
    </div>
  ),
});
import { validateGovernmentIdNumber } from "@/lib/validators";

const INDIAN_STATES = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chandigarh",
  "Chhattisgarh",
  "Delhi",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jammu and Kashmir",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Puducherry",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
];

const ID_PLACEHOLDERS: Record<string, string> = {
  "Aadhaar Card": "e.g. 1234 5678 9012 (12 digits)",
  "PAN Card": "e.g. ABCDE1234F",
  Passport: "e.g. Z1234567",
  "Voter ID": "e.g. ABC1234567",
  "Driving License": "e.g. KA0120200012345",
  "College Student ID": "e.g. STUD-2026-0412",
};

const DEFAULT_AMENITIES = [
  { id: "wifi", name: "High-Speed Wi-Fi", icon: Wifi },
  { id: "ac", name: "Air Conditioning", icon: Wind },
  { id: "meals", name: "Three Homestyle Meals", icon: Utensils },
  { id: "power", name: "24/7 Power Backup", icon: Zap },
  { id: "cctv", name: "CCTV Surveillance & Guard", icon: Shield },
  { id: "ro", name: "Multi-Stage RO Water", icon: Coffee },
  { id: "laundry", name: "Washing Machine & Laundry", icon: Sparkles },
  { id: "housekeeping", name: "Daily Housekeeping", icon: Sparkles },
  { id: "parking", name: "Two-Wheeler & Car Parking", icon: Building },
  { id: "geyser", name: "24/7 Hot Water Geyser", icon: Zap },
];




function RegisterForm() {
  const searchParams = useSearchParams();
  const defaultRole = searchParams?.get("role") || "CUSTOMER_TENANT";

  // Role: CUSTOMER_TENANT | PG_OWNER
  const [role, setRole] = useState(defaultRole);

  // Synchronize role from query parameters
  useEffect(() => {
    const roleParam = searchParams?.get("role");
    if (roleParam === "PG_OWNER" || roleParam === "CUSTOMER_TENANT") {
      setRole(roleParam);
    }
  }, [searchParams]);

  // Dynamic step navigation (both roles use 3 setup steps + Step 4 Success screen):
  // Tenant: Step 1 (Personal Profile) -> Step 2 (Address & Guardian) -> Step 3 (KYC & Rules) -> Step 4 (Pending Approval)
  // Owner: Step 1 (Account) -> Step 2 (KYC & Bank) -> Step 3 (Rent Home & Photos) -> Step 4 (Pending Approval)
  const [step, setStep] = useState<number>(1);

  // STEP 1: Account Credentials
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [companyName, setCompanyName] = useState("");

  // STEP 2: Owner KYC & Banking Details
  const [panNumber, setPanNumber] = useState("");
  const [gstNumber, setGstNumber] = useState("");
  const [bankAccountName, setBankAccountName] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [bankIfscCode, setBankIfscCode] = useState("");
  const [kycDocUrl, setKycDocUrl] = useState("");

  // Tenant Personal, Address, Guardian & KYC Details
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [gender, setGender] = useState<"MALE" | "FEMALE" | "OTHER" | "PREFER_NOT_TO_SAY">("MALE");
  const [occupation, setOccupation] = useState<"STUDENT" | "WORKING_PROFESSIONAL" | "SELF_EMPLOYED" | "OTHER">("WORKING_PROFESSIONAL");
  const [organizationName, setOrganizationName] = useState("");
  const [tenantPhotoUrl, setTenantPhotoUrl] = useState("");
  const [emergencyContactName, setEmergencyContactName] = useState("");
  const [emergencyRelation, setEmergencyRelation] = useState("PARENT");
  const [emergencyContact, setEmergencyContact] = useState("");
  const [foodPreference, setFoodPreference] = useState<"VEG" | "NON_VEG" | "EGGETARIAN" | "JAIN" | "VEGAN" | "FLEXIBLE">("FLEXIBLE");
  const [preferredMoveInDate, setPreferredMoveInDate] = useState("");
  const [idProofType, setIdProofType] = useState("Aadhaar Card");
  const [idProofNumber, setIdProofNumber] = useState("");
  const [idProofDocUrl, setIdProofDocUrl] = useState("");

  // STEP 3 (Owner): Rent Home Property Details, Facilities & Photos
  const [propertyName, setPropertyName] = useState("");
  const [propertyDescription, setPropertyDescription] = useState("");
  const [propertyType, setPropertyType] = useState<"PG" | "FLAT" | "HOSTEL">("PG");
  const [genderPreference, setGenderPreference] = useState<"BOYS" | "GIRLS" | "COED">("COED");
  const [foodOption, setFoodOption] = useState<"NONE" | "BREAKFAST_ONLY" | "TWO_MEALS" | "THREE_MEALS">("THREE_MEALS");
  const [startingRent, setStartingRent] = useState(8500);
  const [securityDeposit, setSecurityDeposit] = useState(15000);
  const [maintenanceCharges, setMaintenanceCharges] = useState(0);
  const [electricityCharges, setElectricityCharges] = useState("As per sub-meter consumption");
  const [noticePeriodDays, setNoticePeriodDays] = useState(30);
  const [gateClosingTime, setGateClosingTime] = useState("22:30");

  // Address & Exact Map Location (GPS coordinates)
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [locality, setLocality] = useState("");
  const [city, setCity] = useState(defaultRole === "PG_OWNER" ? "Bangalore" : "");
  const [state, setState] = useState(defaultRole === "PG_OWNER" ? "Karnataka" : "");
  const [pincode, setPincode] = useState("");
  const [latitude, setLatitude] = useState(12.9352);
  const [longitude, setLongitude] = useState(77.6245);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [tcAccepted, setTcAccepted] = useState(false);

  // Quick City Coordinate presets for Owner signup map pin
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
      setPincode("560034");
    } else if (selectedCity === "Pune") {
      setLatitude(18.5912);
      setLongitude(73.7389);
      setState("Maharashtra");
      setPincode("411057");
    } else if (selectedCity === "Hyderabad") {
      setLatitude(17.4401);
      setLongitude(78.3489);
      setState("Telangana");
      setPincode("500081");
    } else if (selectedCity === "Gurgaon" || selectedCity === "Delhi NCR") {
      setLatitude(28.4950);
      setLongitude(77.0895);
      setState("Haryana");
      setPincode("122002");
    } else if (selectedCity === "Mumbai") {
      setLatitude(19.1136);
      setLongitude(72.8697);
      setState("Maharashtra");
      setPincode("400069");
    }
  };

  // Detect current GPS location & auto-fill empty address fields
  const handleDetectCurrentLocation = () => {
    if (!navigator.geolocation) {
      alert("Geolocation is not supported by your browser.");
      return;
    }
    setDetectingLocation(true);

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
          (err) => {
            console.warn("Geolocation error:", err);
            setDetectingLocation(false);
            alert("Could not access your location. Please check browser permissions or click on the map to set your pin.");
          },
          { timeout: 10000, enableHighAccuracy: false, maximumAge: 60000 }
        );
      },
      { timeout: 7000, enableHighAccuracy: true, maximumAge: 30000 }
    );
  };

  // Features & Facilities (Amenities)
  const [availableAmenities, setAvailableAmenities] = useState<any[]>(DEFAULT_AMENITIES);
  const [selectedAmenityIds, setSelectedAmenityIds] = useState<string[]>(["wifi", "ac", "meals", "power", "cctv", "ro"]);

  // Photos — managed by MediaUploader
  const [images, setImages] = useState<string[]>([]);
  const [uploadedMediaItems, setUploadedMediaItems] = useState<UploadedMediaItem[]>([]);
  const [propertyDocUrl, setPropertyDocUrl] = useState("");


  // Room & Bed Configuration (Owner Step 3)
  type RoomConfig = {
    roomNumber: string;
    floorNumber: number;
    sharingType: "SINGLE" | "DOUBLE" | "TRIPLE" | "FOUR_PLUS";
    bedCount: number;
    monthlyRent: number;
    securityDeposit: number;
    hasAttachedBath: boolean;
    hasBalcony: boolean;
    hasAirCondition: boolean;
  };
  const [rooms, setRooms] = useState<RoomConfigItem[]>([]);

  // Food Menu Configuration (Owner Step 3 - if food is available)
  const [menuItems, setMenuItems] = useState<{
    breakfast: string[];
    lunch: string[];
    dinner: string[];
    snacks: string[];
  }>({
    breakfast: ["Steamed Rice Cakes & Lentil Soup", "Crispy Crepes", "Flattened Rice / Semolina Upma", "Filter Coffee / Tea"],
    lunch: ["Steamed Rice", "Spiced Lentil Curry", "Seasonal Stir-fry Vegetables", "Fresh Flatbreads", "Yogurt & Pickle"],
    dinner: ["Soft Wheat Flatbreads", "Cottage Cheese Butter Curry", "Creamy Black Lentil Dal", "Cumin Rice", "Green Salad"],
    snacks: ["Evening Tea / Coffee", "Biscuits & Hot Snacks"],
  });
  const [newDishInput, setNewDishInput] = useState<{
    breakfast: string;
    lunch: string;
    dinner: string;
    snacks: string;
  }>({
    breakfast: "",
    lunch: "",
    dinner: "",
    snacks: "",
  });

  // UI States
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [registeredEmail, setRegisteredEmail] = useState("");

  // Fetch real amenities from database
  useEffect(() => {
    fetch("/api/amenities")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.amenities && data.amenities.length > 0) {
          setAvailableAmenities(data.amenities);
          setSelectedAmenityIds(data.amenities.slice(0, 6).map((a: any) => a.id));
        }
      })
      .catch(() => {});
  }, []);

  const totalSteps = 3;

  // Toggle amenity selection
  const toggleAmenity = (id: string) => {
    setSelectedAmenityIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };


  // Dish handlers
  const handleAddDish = (meal: "breakfast" | "lunch" | "dinner" | "snacks") => {
    const val = newDishInput[meal]?.trim();
    if (val && !menuItems[meal].includes(val)) {
      setMenuItems((prev) => ({
        ...prev,
        [meal]: [...prev[meal], val],
      }));
      setNewDishInput((prev) => ({ ...prev, [meal]: "" }));
    }
  };

  const handleRemoveDish = (meal: "breakfast" | "lunch" | "dinner" | "snacks", index: number) => {
    setMenuItems((prev) => ({
      ...prev,
      [meal]: prev[meal].filter((_, i) => i !== index),
    }));
  };


  // Step 1 Validation & Next
  const handleStep1Next = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim() || name.trim().length < 2) return setError("Please enter your full name (min 2 characters).");
    if (!email.trim() || !email.includes("@")) return setError("Please enter a valid email address.");
    const cleanedPhoneDigits = phone.replace(/\D/g, "");
    if (!phone.trim() || cleanedPhoneDigits.length < 10) {
      return setError("Please enter a valid 10-digit mobile number.");
    }
    if (password.length < 8) return setError("Password must be at least 8 characters long.");
    if (confirmPassword && password !== confirmPassword) {
      return setError("Password and confirm password do not match.");
    }

    if (role === "CUSTOMER_TENANT") {
      if (!dateOfBirth) return setError("Please enter your date of birth.");
      if (!organizationName.trim()) {
        return setError("Please enter your college, university, or employer/company name.");
      }
    }

    // Auto-fill bank account name if owner
    if (role === "PG_OWNER" && !bankAccountName) {
      setBankAccountName(name);
    }
    if (role === "PG_OWNER" && !propertyName) {
      setPropertyName(companyName ? `${companyName}` : `${name}'s Living Space`);
    }

    setStep(2);
  };

  // Step 2 Validation for Tenant (Permanent Address & Guardian)
  const handleTenantStep2Next = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!addressLine1.trim() || addressLine1.trim().length < 5) {
      return setError("Please enter your permanent house / street address (min 5 characters).");
    }
    if (!city.trim()) return setError("Please enter your permanent city / town.");
    if (!state.trim()) return setError("Please select your permanent state.");
    if (!/^[1-9][0-9]{5}$/.test(pincode.trim())) {
      return setError("Please enter a valid 6-digit Indian PIN code.");
    }
    if (!emergencyContactName.trim()) {
      return setError("Please enter an emergency guardian / parent contact name.");
    }
    const guardianDigits = emergencyContact.replace(/\D/g, "");
    if (!emergencyContact.trim() || guardianDigits.length < 10) {
      return setError("Please enter a valid 10-digit emergency contact mobile number.");
    }
    setStep(3);
  };

  // Step 2 Validation for Owner
  const handleOwnerStep2Next = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!panNumber.trim()) return setError("PAN Card Number is required for verification.");
    if (!bankAccountNumber.trim() || !bankIfscCode.trim()) {
      return setError("Bank Account Number and IFSC Code are required for rent payouts.");
    }
    setStep(3);
  };

  // Step 3 Submission for Tenant (Final for Tenant)
  const handleTenantFinalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const idError = validateGovernmentIdNumber(idProofType, idProofNumber);
    if (idError) return setError(idError);
    if (!idProofDocUrl.trim()) {
      return setError("Please upload a scanned image or PDF of your Government ID Proof document.");
    }
    if (!tcAccepted) {
      return setError("Please review and accept the Terms & Conditions and Resident House Rules to continue.");
    }

    setLoading(true);
    try {
      const payload = {
        fullProfile: true,
        name: name.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
        password,
        role: "CUSTOMER_TENANT",
        dateOfBirth,
        gender,
        occupation,
        organizationName: organizationName.trim(),
        photoUrl: tenantPhotoUrl.trim() || undefined,
        addressLine1: addressLine1.trim(),
        addressLine2: addressLine2.trim() || undefined,
        city: city.trim(),
        state: state.trim(),
        pincode: pincode.trim(),
        emergencyContactName: emergencyContactName.trim(),
        emergencyRelation,
        emergencyContact: emergencyContact.trim(),
        foodPreference,
        preferredMoveInDate: preferredMoveInDate || undefined,
        idProofType,
        idProofNumber: idProofNumber.trim(),
        idProofDocumentUrl: idProofDocUrl.trim(),
        tcAccepted: true,
        tcVersion: "v1.0-2026",
      };

      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to register account.");
      }

      setRegisteredEmail(email.trim());
      // Advance to Step 4 Pending Approval screen
      setStep(4);
    } catch (err: any) {
      setError(err.message || "Registration failed. Please check your information.");
    } finally {
      setLoading(false);
    }
  };

  // Step 3 Submission for Owner (Final for Owner)
  const handleOwnerFinalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (propertyName.trim().length < 3) return setError("Rent home / PG name must be at least 3 characters.");
    if (addressLine1.trim().length < 5) return setError("Street address must be at least 5 characters.");
    if (locality.trim().length < 2 || city.trim().length < 2 || state.trim().length < 2) {
      return setError("Property locality, city, and state are required.");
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
      return setError("Valid GPS map latitude and longitude coordinates are required.");
    }
    if (!Number.isFinite(startingRent) || Number(startingRent) <= 0) {
      return setError("Starting monthly rent must be greater than 0.");
    }
    if (rooms.length > 0) {
      const seenRooms = new Set<string>();
      for (const rm of rooms) {
        const num = rm.roomNumber.trim().toLowerCase();
        if (!num) return setError("Every configured room must have a room number.");
        if (seenRooms.has(num)) return setError(`Duplicate room number "${rm.roomNumber}" found.`);
        seenRooms.add(num);
      }
    }
    if (images.length === 0) {
      return setError("Please add at least 1 rent home photo.");
    }

    const effectiveStartingRent =
      rooms.length > 0
        ? Math.min(Number(startingRent), ...rooms.map((r) => Number(r.monthlyRent) || Number(startingRent)))
        : Number(startingRent);

    setLoading(true);
    try {
      const payload = {
        name: name.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim() || undefined,
        password,
        role: "PG_OWNER",
        companyName: companyName.trim() || propertyName.trim(),
        // Owner KYC
        panNumber: panNumber.trim().toUpperCase(),
        gstNumber: gstNumber.trim().toUpperCase() || undefined,
        bankAccountName: bankAccountName.trim() || name.trim(),
        bankAccountNumber: bankAccountNumber.trim(),
        bankIfscCode: bankIfscCode.trim().toUpperCase(),
        kycDocUrl: kycDocUrl.trim() || propertyDocUrl.trim() || undefined,
        // Property details
        propertyName: propertyName.trim(),
        propertyDescription: propertyDescription.trim() || undefined,
        propertyType,
        genderPreference,
        foodOption,
        startingRent: effectiveStartingRent,
        securityDeposit: Number(securityDeposit),
        maintenanceCharges: Number(maintenanceCharges),
        electricityCharges,
        noticePeriodDays: Number(noticePeriodDays),
        gateClosingTime,
        addressLine1: addressLine1.trim(),
        addressLine2: addressLine2.trim() || undefined,
        locality: locality.trim(),
        city: city.trim(),
        state: state.trim(),
        pincode: pincode.trim(),
        latitude: Number(latitude),
        longitude: Number(longitude),
        amenityIds: selectedAmenityIds,
        images,
        propertyDocUrl: propertyDocUrl.trim() || undefined,
        rooms: rooms.length > 0 ? rooms : undefined,
        menuItems: foodOption !== "NONE" ? menuItems : undefined,
      };

      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to submit property and owner registration.");
      }

      setRegisteredEmail(email.trim());
      // Advance to success pending approval screen
      setStep(4);
    } catch (err: any) {
      setError(err.message || "Registration failed. Please check your entries.");
    } finally {
      setLoading(false);
    }
  };

  // SUCCESS SCREEN (Pending Admin Approval)
  const isSuccessScreen = step === 4;

  if (isSuccessScreen) {
    return (
      <div className="max-w-xl w-full bg-white border border-slate-200 rounded-3xl p-8 sm:p-10 shadow-2xl shadow-slate-200/50 text-center space-y-6">
        <div className="w-16 h-16 rounded-full bg-emerald-100 border-2 border-emerald-500/20 text-emerald-600 flex items-center justify-center mx-auto shadow-lg shadow-emerald-500/10">
          <CheckCircle2 className="w-10 h-10" />
        </div>

        <div className="space-y-2">
          <span className="inline-block px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold uppercase tracking-wider border border-emerald-200">
            Application Received Successfully
          </span>
          <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            Account Submitted for Admin Approval
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
            All your registration details and KYC documentation have been submitted to the StaySphere verification desk.
          </p>
        </div>

        {/* Verification Timeline Card */}
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 text-left space-y-3.5">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900 uppercase tracking-wide">
            <Clock className="w-4 h-4 text-blue-600" />
            <span>What happens next?</span>
          </div>

          <div className="space-y-3 text-xs text-slate-600">
            <div className="flex items-start gap-3">
              <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 font-bold flex items-center justify-center text-[10px] shrink-0 mt-0.5">
                1
              </span>
              <div>
                <strong className="text-slate-900">Admin Document Review:</strong> Our administrative compliance team inspects your identity proofs, {role === "PG_OWNER" ? "banking payout details, rent home photos, and property features" : "permanent residential address, guardian contact, and uploaded ID documentation"}.
              </div>
            </div>

            <div className="flex items-start gap-3">
              <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 font-bold flex items-center justify-center text-[10px] shrink-0 mt-0.5">
                2
              </span>
              <div>
                <strong className="text-slate-900">Login Details Sent to Email:</strong> Once approved, an official activation confirmation containing your login details and direct portal access will be delivered to:
                <div className="mt-1 font-mono font-bold text-blue-600 bg-white border border-blue-200 rounded-lg px-2.5 py-1 text-xs inline-block">
                  {registeredEmail || email}
                </div>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 font-bold flex items-center justify-center text-[10px] shrink-0 mt-0.5">
                3
              </span>
              <div>
                <strong className="text-slate-900">Full Platform Access:</strong> You can then sign in securely to {role === "PG_OWNER" ? "your Owner Portal to manage beds and payouts" : "your Resident Dashboard to book stays and pay rent"}.
              </div>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
          <Link
            href={role === "PG_OWNER" ? "/owner" : "/tenant"}
            className="w-full sm:w-auto px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs transition-colors shadow-sm text-center"
          >
            {role === "PG_OWNER" ? "Go to Owner Sign In" : "Go to Tenant Sign In"}
          </Link>
          <Link
            href="/"
            className="w-full sm:w-auto px-6 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-colors text-center"
          >
            Return to Homepage
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl w-full apple-card p-6 sm:p-10 space-y-6 modal-enter">
      {/* Top Header */}
      <div className="text-center space-y-2.5">
        <div className="w-12 h-12 rounded-2xl bg-slate-900 flex items-center justify-center text-white mx-auto shadow-sm">
          {step === 1 ? (
            <Building2 className="w-6 h-6 text-white" />
          ) : step === 2 ? (
            <ShieldCheck className="w-6 h-6 text-white" />
          ) : (
            <Building className="w-6 h-6 text-white" />
          )}
        </div>

        <h2 className="text-2xl font-bold text-slate-900 tracking-tight">
          {step === 1
            ? role === "CUSTOMER_TENANT"
              ? "Resident Account & Personal Profile"
              : "Create a Host Account"
            : step === 2
            ? role === "PG_OWNER"
              ? "Owner KYC & Banking Setup"
              : "Permanent Address & Guardian Details"
            : role === "PG_OWNER"
            ? "Rent Home Details, Facilities & Photos"
            : "Government ID KYC & Terms Agreement"}
        </h2>

        <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
          {step === 1
            ? role === "CUSTOMER_TENANT"
              ? "Step 1 of 3: Account login details, personal background, and resident profile"
              : "Step 1 of 3: Join StaySphere for verified coliving property management"
            : step === 2
            ? role === "PG_OWNER"
              ? "Step 2 of 3: Submit identity & payout bank credentials for administrator approval"
              : "Step 2 of 3: Permanent residential address and emergency guardian contact"
            : role === "PG_OWNER"
            ? "Step 3 of 3: Provide rent home photos, facility features & pricing"
            : "Step 3 of 3: Upload verified Government ID document & accept resident guidelines"}
        </p>

        {/* Progress Bar - Apple Segmented Style */}
        <div className="pt-2 flex items-center justify-center">
          <div className="inline-flex items-center gap-1.5 p-1 bg-black/[0.04] rounded-full text-xs font-semibold">
            <div className={`flex items-center gap-1.5 px-3 py-1 rounded-full transition-all ${
              step >= 1 ? "bg-white text-slate-900 shadow-sm" : "text-slate-400"
            }`}>
              <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${
                step >= 1 ? "bg-blue-600 text-white" : "bg-black/10 text-slate-600"
              }`}>
                1
              </span>
              <span>{role === "CUSTOMER_TENANT" ? "Personal" : "Account"}</span>
            </div>

            <div className={`flex items-center gap-1.5 px-3 py-1 rounded-full transition-all ${
              step >= 2 ? "bg-white text-slate-900 shadow-sm" : "text-slate-400"
            }`}>
              <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${
                step >= 2 ? "bg-blue-600 text-white" : "bg-black/10 text-slate-600"
              }`}>
                2
              </span>
              <span>{role === "CUSTOMER_TENANT" ? "Address & Guardian" : "KYC"}</span>
            </div>

            <div className={`flex items-center gap-1.5 px-3 py-1 rounded-full transition-all ${
              step >= 3 ? "bg-white text-slate-900 shadow-sm" : "text-slate-400"
            }`}>
              <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${
                step >= 3 ? "bg-blue-600 text-white" : "bg-black/10 text-slate-600"
              }`}>
                3
              </span>
              <span>{role === "PG_OWNER" ? "Rent Home" : "KYC & Rules"}</span>
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {/* ========================================================= */}
      {/* STEP 1: BASIC ACCOUNT FORM (Both Roles)                   */}
      {/* ========================================================= */}
      {step === 1 && (
        <form onSubmit={handleStep1Next} className="space-y-4">
          {/* Role selection Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setRole("CUSTOMER_TENANT");
                setError(null);
              }}
              className={`p-4 rounded-2xl border text-left transition-all duration-200 cursor-pointer flex flex-col justify-between gap-3 btn-press ${
                role === "CUSTOMER_TENANT"
                  ? "border-blue-600/40 bg-blue-50/50 shadow-sm ring-1 ring-blue-500/20 text-blue-950"
                  : "border-black/[0.08] bg-black/[0.02] hover:bg-white text-slate-700"
              }`}
            >
              <div className="flex items-center justify-between w-full">
                <div
                  className={`p-2.5 rounded-xl transition-colors ${
                    role === "CUSTOMER_TENANT" ? "bg-blue-600 text-white" : "bg-black/[0.06] text-slate-600"
                  }`}
                >
                  <User className="w-4 h-4" />
                </div>
                {role === "CUSTOMER_TENANT" && (
                  <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 bg-blue-100/80 px-2 py-0.5 rounded-full">
                    Selected
                  </span>
                )}
              </div>
              <div>
                <p className="font-bold text-sm text-slate-900 tracking-tight">I'm looking for a PG</p>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                  Explore verified rooms, take 360° tours & book instantly.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setRole("PG_OWNER");
                setError(null);
                if (!city) setCity("Bangalore");
                if (!state) setState("Karnataka");
              }}
              className={`p-4 rounded-2xl border text-left transition-all duration-200 cursor-pointer flex flex-col justify-between gap-3 btn-press ${
                role === "PG_OWNER"
                  ? "border-blue-600/40 bg-blue-50/50 shadow-sm ring-1 ring-blue-500/20 text-blue-950"
                  : "border-black/[0.08] bg-black/[0.02] hover:bg-white text-slate-700"
              }`}
            >
              <div className="flex items-center justify-between w-full">
                <div
                  className={`p-2.5 rounded-xl transition-colors ${
                    role === "PG_OWNER" ? "bg-blue-600 text-white" : "bg-black/[0.06] text-slate-600"
                  }`}
                >
                  <Building2 className="w-4 h-4" />
                </div>
                {role === "PG_OWNER" && (
                  <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 bg-blue-100/80 px-2 py-0.5 rounded-full">
                    Selected
                  </span>
                )}
              </div>
              <div>
                <p className="font-bold text-sm text-slate-900 tracking-tight">I own a PG / Rent Home</p>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                  List properties, upload photos, manage occupancy & payouts.
                </p>
              </div>
            </button>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Full Name *
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Rohit Sharma"
                className="w-full bg-black/[0.03] border border-black/[0.08] rounded-xl pl-10 pr-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all duration-200"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Email Address *
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="rohit@example.com"
                className="w-full bg-black/[0.03] border border-black/[0.08] rounded-xl pl-10 pr-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all duration-200"
              />
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              Your login approval notification and credentials will be sent to this email address.
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Mobile Number *
            </label>
            <div className="relative">
              <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full bg-black/[0.03] border border-black/[0.08] rounded-xl pl-10 pr-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all duration-200"
              />
            </div>
          </div>

          {role === "CUSTOMER_TENANT" && (
            <div className="space-y-4 pt-1 border-t border-slate-100">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Date of Birth *
                  </label>
                  <input
                    type="date"
                    required
                    value={dateOfBirth}
                    max={new Date(Date.now() - 15 * 365 * 24 * 60 * 60 * 1000).toISOString().split("T")[0]}
                    onChange={(e) => setDateOfBirth(e.target.value)}
                    className="w-full bg-black/[0.03] border border-black/[0.08] rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Gender *
                  </label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value as any)}
                    className="w-full bg-black/[0.03] border border-black/[0.08] rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all"
                  >
                    <option value="MALE">Male</option>
                    <option value="FEMALE">Female</option>
                    <option value="OTHER">Other</option>
                    <option value="PREFER_NOT_TO_SAY">Prefer not to say</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Occupation / Status *
                  </label>
                  <select
                    value={occupation}
                    onChange={(e) => setOccupation(e.target.value as any)}
                    className="w-full bg-black/[0.03] border border-black/[0.08] rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all"
                  >
                    <option value="WORKING_PROFESSIONAL">Working Professional</option>
                    <option value="STUDENT">College Student</option>
                    <option value="SELF_EMPLOYED">Self-Employed / Freelancer</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    {occupation === "STUDENT" ? "College / University Name *" : "Employer / Organization Name *"}
                  </label>
                  <input
                    type="text"
                    required
                    value={organizationName}
                    onChange={(e) => setOrganizationName(e.target.value)}
                    placeholder={occupation === "STUDENT" ? "e.g. Christ University, Bangalore" : "e.g. Infosys / TCS / Startup"}
                    className="w-full bg-black/[0.03] border border-black/[0.08] rounded-xl px-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all"
                  />
                </div>
              </div>

              <DocumentUploader
                label="Resident Passport Photo / Selfie (Recommended)"
                helperText="Upload a clear JPG, PNG or WebP face photo (up to 15MB)"
                accept="image/png,image/jpeg,image/webp,image/heic"
                value={tenantPhotoUrl}
                onChange={setTenantPhotoUrl}
                purpose="PROFILE"
              />
            </div>
          )}

          {role === "PG_OWNER" && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                PG / Business Brand Name
              </label>
              <div className="relative">
                <Building className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="e.g. Royal Orchid Living & Coliving"
                  className="w-full bg-black/[0.03] border border-black/[0.08] rounded-xl pl-10 pr-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all duration-200"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                Password (Min 8 Chars) *
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full bg-black/[0.03] border border-black/[0.08] rounded-xl pl-10 pr-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all duration-200"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                Confirm Password *
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full bg-black/[0.03] border border-black/[0.08] rounded-xl pl-10 pr-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all duration-200"
                />
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="apple-btn-primary w-full py-3 px-4 rounded-full text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer mt-2"
          >
            <span>{role === "CUSTOMER_TENANT" ? "Continue to Address & Guardian Details" : "Continue to Owner KYC & Bank Setup"}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      )}

      {/* ========================================================= */}
      {/* STEP 2: TENANT PERMANENT ADDRESS & EMERGENCY GUARDIAN     */}
      {/* ========================================================= */}
      {step === 2 && role === "CUSTOMER_TENANT" && (
        <form onSubmit={handleTenantStep2Next} className="space-y-4">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-700 text-xs flex items-start gap-2">
            <MapPin className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <span>
              PG properties require a verified permanent residential address and local/parent emergency contact under resident police verification guidelines.
            </span>
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider border-b border-slate-100 pb-1">
              Permanent / Home Address
            </h3>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                House / Flat No., Building & Street Address *
              </label>
              <input
                type="text"
                required
                value={addressLine1}
                onChange={(e) => setAddressLine1(e.target.value)}
                placeholder="e.g. Flat 304, Sai Krupa Residency, MG Road"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                Area / Locality / Landmark
              </label>
              <input
                type="text"
                value={addressLine2}
                onChange={(e) => setAddressLine2(e.target.value)}
                placeholder="e.g. Near Metro Station, Sector 12"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  City / District *
                </label>
                <input
                  type="text"
                  required
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="e.g. Pune / Jaipur"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  State *
                </label>
                <select
                  required
                  value={state}
                  onChange={(e) => setState(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-blue-500"
                >
                  <option value="">Select state</option>
                  {INDIAN_STATES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  6-Digit PIN Code *
                </label>
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={pincode}
                  onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="e.g. 560034"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-900 focus:bg-white focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </div>

          <div className="space-y-3 pt-2">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider border-b border-slate-100 pb-1">
              Emergency / Parent Guardian Contact
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Guardian / Parent Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={emergencyContactName}
                  onChange={(e) => setEmergencyContactName(e.target.value)}
                  placeholder="e.g. Rajesh Sharma"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Relationship *
                </label>
                <select
                  value={emergencyRelation}
                  onChange={(e) => setEmergencyRelation(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-blue-500"
                >
                  <option value="PARENT">Parent (Father / Mother)</option>
                  <option value="GUARDIAN">Legal Guardian</option>
                  <option value="SPOUSE">Spouse</option>
                  <option value="SIBLING">Sibling</option>
                  <option value="FRIEND">Local Emergency Contact / Friend</option>
                  <option value="OTHER">Other Relative</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                Emergency Contact Mobile Number *
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="tel"
                  required
                  value={emergencyContact}
                  onChange={(e) => setEmergencyContact(e.target.value)}
                  placeholder="+91 94371 11222"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-3.5 py-2.5 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </div>

          <div className="space-y-3 pt-2">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider border-b border-slate-100 pb-1">
              Stay Preferences (Optional)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Dietary / Meal Preference
                </label>
                <select
                  value={foodPreference}
                  onChange={(e) => setFoodPreference(e.target.value as any)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-blue-500"
                >
                  <option value="FLEXIBLE">Flexible (All PG Meals)</option>
                  <option value="VEG">Pure Vegetarian</option>
                  <option value="NON_VEG">Non-Vegetarian</option>
                  <option value="EGGETARIAN">Eggetarian</option>
                  <option value="JAIN">Jain Food</option>
                  <option value="VEGAN">Vegan</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Expected Move-in Date
                </label>
                <input
                  type="date"
                  value={preferredMoveInDate}
                  onChange={(e) => setPreferredMoveInDate(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </div>

          <div className="pt-2 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="py-3 px-4 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>

            <button
              type="submit"
              className="apple-btn-primary flex-1 py-3 px-4 rounded-full text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>Continue to Government ID KYC</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      )}

      {/* ========================================================= */}
      {/* STEP 3: TENANT GOVERNMENT ID KYC & AGREEMENT              */}
      {/* ========================================================= */}
      {step === 3 && role === "CUSTOMER_TENANT" && (
        <form onSubmit={handleTenantFinalSubmit} className="space-y-4">
          <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-blue-900 text-xs flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <span>
              Your Government ID, permanent address ({city}, {pincode}), and guardian contact ({emergencyContactName}) will be sent directly to the StaySphere Admin Panel for verification &amp; account activation.
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                Government ID Proof Type *
              </label>
              <select
                value={idProofType}
                onChange={(e) => setIdProofType(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:outline-none focus:border-blue-500"
              >
                <option value="Aadhaar Card">Aadhaar Card</option>
                <option value="PAN Card">PAN Card</option>
                <option value="Passport">Passport</option>
                <option value="Voter ID">Voter ID</option>
                <option value="Driving License">Driving License</option>
                <option value="College Student ID">College Student ID</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                ID Proof Document Number *
              </label>
              <div className="relative">
                <CreditCard className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={idProofNumber}
                  onChange={(e) => setIdProofNumber(e.target.value)}
                  placeholder={ID_PLACEHOLDERS[idProofType] || "Enter ID Number"}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-3 py-2.5 text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-500 transition-colors"
                />
              </div>
            </div>
          </div>

          <DocumentUploader
            label="Upload Government ID Proof Document (Front / PDF)"
            helperText="Required — Upload PDF, JPG, PNG or WebP document (up to 15MB)"
            value={idProofDocUrl}
            onChange={setIdProofDocUrl}
            purpose="KYC"
            required
          />

          {/* Terms & Conditions Acceptance Checkbox */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                required
                checked={tcAccepted}
                onChange={(e) => setTcAccepted(e.target.checked)}
                className="mt-0.5 w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer"
              />
              <span className="text-xs text-slate-700 leading-relaxed">
                I confirm that all personal, address, guardian, and ID details provided are accurate, and I accept the{" "}
                <Link
                  href="/terms"
                  target="_blank"
                  className="font-bold text-blue-600 hover:underline"
                >
                  StaySphere Terms &amp; Conditions
                </Link>{" "}
                and Coliving Resident Rules for administrator verification and activation.
              </span>
            </label>
            <div className="flex items-center gap-1.5 text-[10px] text-slate-400 pl-6">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              <span>Digital agreement timestamp &amp; version will be logged for admin &amp; owner verification.</span>
            </div>
          </div>

          <div className="pt-2 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="py-3 px-4 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>

            <button
              type="submit"
              disabled={loading}
              className="flex-1 py-3 px-4 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Submitting Application...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>Submit Registration for Admin Approval</span>
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {/* ========================================================= */}
      {/* STEP 2: OWNER KYC & BANKING FORM                          */}
      {/* ========================================================= */}
      {step === 2 && role === "PG_OWNER" && (
        <form onSubmit={handleOwnerStep2Next} className="space-y-4">
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              StaySphere requires verified PAN and bank account credentials for compliant rent payouts and automated billing.
            </span>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
              Owner PAN Card Number *
            </label>
            <div className="relative">
              <CreditCard className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                maxLength={10}
                value={panNumber}
                onChange={(e) => setPanNumber(e.target.value.toUpperCase())}
                placeholder="e.g. ABCDE1234F"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-3 py-2.5 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-blue-500 transition-colors"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
              GSTIN (Optional)
            </label>
            <input
              type="text"
              maxLength={15}
              value={gstNumber}
              onChange={(e) => setGstNumber(e.target.value.toUpperCase())}
              placeholder="e.g. 29ABCDE1234F1Z5"
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-500 transition-colors"
            />
          </div>

          <div className="pt-2 border-t border-slate-100">
            <h4 className="text-xs font-bold text-slate-900 mb-2">Bank Details for Direct Rent Payouts</h4>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Account Beneficiary Name *
                </label>
                <input
                  type="text"
                  required
                  value={bankAccountName}
                  onChange={(e) => setBankAccountName(e.target.value)}
                  placeholder="Name as per bank passbook"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500 transition-colors"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Bank Account Number *
                  </label>
                  <input
                    type="text"
                    required
                    value={bankAccountNumber}
                    onChange={(e) => setBankAccountNumber(e.target.value)}
                    placeholder="11-16 digits"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Bank IFSC Code *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={11}
                    value={bankIfscCode}
                    onChange={(e) => setBankIfscCode(e.target.value.toUpperCase())}
                    placeholder="e.g. HDFC0001234"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                </div>
              </div>
            </div>
          </div>

          <DocumentUploader
            label="Upload Owner ID / Electricity Bill Proof Document"
            helperText="Upload PDF, JPG, PNG or WebP document (up to 15MB)"
            value={kycDocUrl}
            onChange={setKycDocUrl}
            purpose="KYC"
          />

          <div className="pt-2 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="py-3 px-4 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>

            <button
              type="submit"
              className="flex-1 py-3 px-4 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>Continue to Rent Home Details & Photos</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      )}

      {/* ========================================================= */}
      {/* STEP 3: OWNER RENT HOME DETAILS, PHOTOS & FACILITIES     */}
      {/* ========================================================= */}
      {step === 3 && role === "PG_OWNER" && (
        <form onSubmit={handleOwnerFinalSubmit} className="space-y-5">
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900 text-xs flex items-start gap-2">
            <Building className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              All rent home photos, documentation, and facility features submitted here will be displayed in detail in the Admin Panel for approval.
            </span>
          </div>

          {/* Section 1: Property Identity */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider border-b border-slate-100 pb-1">
              1. Rent Home / PG Basic Details
            </h3>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Property / Rent Home Name *
              </label>
              <input
                type="text"
                required
                value={propertyName}
                onChange={(e) => setPropertyName(e.target.value)}
                placeholder="e.g. Royal Orchid Luxury PG & Coliving"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Property Type</label>
                <select
                  value={propertyType}
                  onChange={(e) => setPropertyType(e.target.value as any)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                >
                  <option value="PG">PG (Paying Guest)</option>
                  <option value="FLAT">Flat / Apartment</option>
                  <option value="HOSTEL">Hostel</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Gender Allowed</label>
                <select
                  value={genderPreference}
                  onChange={(e) => setGenderPreference(e.target.value as any)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                >
                  <option value="COED">Co-Ed (All)</option>
                  <option value="BOYS">Boys Only</option>
                  <option value="GIRLS">Girls Only</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Food Facility</label>
                <select
                  value={foodOption}
                  onChange={(e) => setFoodOption(e.target.value as any)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                >
                  <option value="THREE_MEALS">Three Meals (Breakfast, Lunch, Dinner)</option>
                  <option value="TWO_MEALS">Two Meals (Breakfast & Dinner)</option>
                  <option value="BREAKFAST_ONLY">Breakfast Only</option>
                  <option value="NONE">Self Cooking / None</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Property Description
              </label>
              <textarea
                rows={2}
                value={propertyDescription}
                onChange={(e) => setPropertyDescription(e.target.value)}
                placeholder="Mention nearby tech parks, colleges, metro stations and highlights..."
                className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-900 focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Food Menu Section if Food is Available */}
            {foodOption !== "NONE" && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4 space-y-3 shadow-xs">
                <div className="flex items-center justify-between border-b border-amber-200/60 pb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-700">
                      <Utensils className="w-3.5 h-3.5" />
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-amber-950 uppercase tracking-wide">
                        Daily Food &amp; Dining Menu
                      </h4>
                      <p className="text-[10px] text-amber-700">
                        Specify dishes served to residents for each meal · Shown to admin and prospective tenants
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] font-bold text-amber-800 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-full">
                    {foodOption === "THREE_MEALS"
                      ? "3 Meals + Snacks"
                      : foodOption === "TWO_MEALS"
                      ? "Breakfast & Dinner"
                      : "Breakfast Only"}
                  </span>
                </div>

                <div className="space-y-3">
                  {(
                    [
                      {
                        key: "breakfast" as const,
                        title: "Breakfast Menu",
                        emoji: "",
                        time: "7:30 AM – 9:30 AM",
                        presets: ["Steamed Rice Cakes & Lentil Soup", "Crispy Crepes", "Flattened Rice Flakes", "Fried Bread with Potato Curry", "Stuffed Flatbread", "Tea & Coffee"],
                      },
                      ...(foodOption === "THREE_MEALS"
                        ? [
                            {
                              key: "lunch" as const,
                              title: "Lunch Menu",
                              emoji: "",
                              time: "12:30 PM – 2:30 PM",
                              presets: ["Steamed Rice", "Yellow Lentil Curry", "Flatbreads", "Mixed Vegetable Curry", "Fresh Yogurt", "Pickle"],
                            },
                          ]
                        : []),
                      ...(foodOption === "THREE_MEALS" || foodOption === "TWO_MEALS"
                        ? [
                            {
                              key: "dinner" as const,
                              title: "Dinner Menu",
                              emoji: "",
                              time: "7:30 PM – 9:30 PM",
                              presets: ["Fresh Whole Wheat Flatbreads", "Cottage Cheese Curry", "Black Lentil Stew", "Cumin Rice", "Salad"],
                            },
                          ]
                        : []),
                      {
                        key: "snacks" as const,
                        title: "Evening Snacks & Beverages",
                        emoji: "",
                        time: "4:30 PM – 5:30 PM",
                        presets: ["Evening Tea / Coffee", "Biscuits", "Savory Pastries", "Crispy Vegetable Fritters", "Potato Sliders"],
                      },
                    ]
                  ).map((meal) => (
                    <div
                      key={meal.key}
                      className="rounded-xl border border-amber-200/80 bg-white p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                          <span>{meal.emoji}</span>
                          <span>{meal.title}</span>
                          <span className="text-[10px] font-normal text-slate-500">({meal.time})</span>
                        </span>
                        <span className="text-[10px] font-semibold text-amber-800">
                          {menuItems[meal.key].length} item{menuItems[meal.key].length !== 1 ? "s" : ""}
                        </span>
                      </div>

                      {/* Dish chips */}
                      <div className="flex flex-wrap gap-1.5 min-h-6">
                        {menuItems[meal.key].map((dish, dIdx) => (
                          <span
                            key={dIdx}
                            className="inline-flex items-center gap-1 bg-amber-50 text-amber-900 border border-amber-200 rounded-lg px-2 py-0.5 text-xs font-medium"
                          >
                            <span>{dish}</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveDish(meal.key, dIdx)}
                              className="text-amber-600 hover:text-rose-600 p-0.5 rounded transition-colors cursor-pointer"
                              title="Remove dish"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                        {menuItems[meal.key].length === 0 && (
                          <span className="text-[11px] text-slate-400 italic">No dishes added yet</span>
                        )}
                      </div>

                      {/* Add dish input & Quick presets */}
                      <div className="flex gap-2 pt-1">
                        <input
                          type="text"
                          value={newDishInput[meal.key]}
                          onChange={(e) =>
                            setNewDishInput((prev) => ({ ...prev, [meal.key]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleAddDish(meal.key);
                            }
                          }}
                          placeholder={`Add dish to ${meal.title.toLowerCase()}...`}
                          className="flex-1 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-amber-500"
                        />
                        <button
                          type="button"
                          onClick={() => handleAddDish(meal.key)}
                          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Add</span>
                        </button>
                      </div>

                      {/* Quick Add Presets */}
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        <span className="text-[10px] text-slate-400">Quick add:</span>
                        {meal.presets.map((preset) => {
                          const alreadyAdded = menuItems[meal.key].includes(preset);
                          if (alreadyAdded) return null;
                          return (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => {
                                setMenuItems((prev) => ({
                                  ...prev,
                                  [meal.key]: [...prev[meal.key], preset],
                                }));
                              }}
                              className="text-[10px] bg-slate-100 hover:bg-amber-100 text-slate-600 hover:text-amber-800 rounded px-1.5 py-0.5 border border-slate-200 transition-colors cursor-pointer"
                            >
                              + {preset}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Section 2: Address & Location */}
          <div className="space-y-3 pt-2">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider border-b border-slate-100 pb-1">
              2. Complete Location & Address
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Street / Address Line 1 *</label>
                <input
                  type="text"
                  required
                  value={addressLine1}
                  onChange={(e) => setAddressLine1(e.target.value)}
                  placeholder="#124, 5th Cross, 7th Main"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Locality / Landmark *</label>
                <input
                  type="text"
                  required
                  value={locality}
                  onChange={(e) => setLocality(e.target.value)}
                  placeholder="Koramangala 4th Block, Near Forum"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">City *</label>
                <input
                  type="text"
                  required
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Bangalore"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">State & PIN Code</label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={state}
                    onChange={(e) => setState(e.target.value)}
                    placeholder="Karnataka"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                  />
                  <input
                    type="text"
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value)}
                    placeholder="560034"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono text-slate-900"
                  />
                </div>
              </div>
            </div>

            {/* Exact Google Map Location & GPS Coordinates */}
            <div className="rounded-2xl border border-blue-200 bg-gradient-to-br from-blue-50/60 to-indigo-50/40 p-4 space-y-3.5 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-blue-200/60 pb-2.5">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-xs">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-slate-900">Exact Google Map Location &amp; GPS Pinpoint *</h4>
                    <p className="text-[11px] text-slate-500">
                      Helps tenants calculate commute distance and navigate directly to your PG gate via Google Maps.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleDetectCurrentLocation}
                  disabled={detectingLocation}
                  className="self-start sm:self-auto px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {detectingLocation ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Detecting GPS...</span>
                    </>
                  ) : (
                    <>
                      <MapPin className="w-3.5 h-3.5" />
                      <span>Pin Current Location</span>
                    </>
                  )}
                </button>
              </div>

              {/* Quick City Presets */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-600 mr-1">Quick City Coordinates:</span>
                {["Bhubaneswar", "Bangalore", "Pune", "Hyderabad", "Gurgaon", "Mumbai"].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => handleCityPreset(c)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      city.toLowerCase() === c.toLowerCase()
                        ? "bg-blue-600 text-white shadow-xs"
                        : "bg-white text-slate-700 border border-slate-200 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-300"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>

              {/* Exact Lat / Lng Inputs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Latitude (e.g. 12.9352) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={latitude}
                    onChange={(e) => setLatitude(Number(e.target.value))}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-blue-500 shadow-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Longitude (e.g. 77.6245) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={longitude}
                    onChange={(e) => setLongitude(Number(e.target.value))}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-blue-500 shadow-xs"
                  />
                </div>
              </div>

              {/* Live Interactive Map Pin Picker (Vector Map) */}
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
          </div>

          {/* Section 3: Pricing & Terms */}
          <div className="space-y-3 pt-2">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider border-b border-slate-100 pb-1">
              3. Pricing & Terms
            </h3>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Starting Rent (₹/mo) *</label>
                <input
                  type="number"
                  required
                  value={startingRent}
                  onChange={(e) => setStartingRent(Number(e.target.value))}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Security Deposit (₹) *</label>
                <input
                  type="number"
                  required
                  value={securityDeposit}
                  onChange={(e) => setSecurityDeposit(Number(e.target.value))}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notice Period (Days)</label>
                <input
                  type="number"
                  value={noticePeriodDays}
                  onChange={(e) => setNoticePeriodDays(Number(e.target.value))}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Gate Closing</label>
                <input
                  type="text"
                  value={gateClosingTime}
                  onChange={(e) => setGateClosingTime(e.target.value)}
                  placeholder="22:30"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                />
              </div>
            </div>
          </div>

          {/* Section 4: Room, Bed & AC Configuration */}
          <div className="pt-2">
            <RoomBuilderSection
              rooms={rooms}
              onChange={setRooms}
              defaultRent={Number(startingRent) || 8500}
              defaultDeposit={Number(securityDeposit) || 15000}
              title="4. Rooms, Beds & Room-Specific Air Conditioning"
              subtitle="Add rooms singly or generate a batch with exact bed counts, rent, AC, attached bath, and balcony."
            />
          </div>

          {/* Section 5: Features & Facilities (Amenities) */}
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between border-b border-slate-100 pb-1">
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                5. Features &amp; Facilities (Select all that apply)
              </h3>
              <span className="text-[11px] font-semibold text-blue-600">
                {selectedAmenityIds.length} selected
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {availableAmenities.map((amenity) => {
                const isSelected = selectedAmenityIds.includes(amenity.id);
                return (
                  <button
                    key={amenity.id}
                    type="button"
                    onClick={() => toggleAmenity(amenity.id)}
                    className={`flex items-center gap-2 p-2.5 rounded-xl border text-left text-xs transition-all cursor-pointer ${
                      isSelected
                        ? "border-blue-600 bg-blue-50 text-blue-900 font-semibold"
                        : "border-slate-200 bg-slate-50 hover:bg-white text-slate-700"
                    }`}
                  >
                    <div
                      className={`w-4 h-4 rounded-md flex items-center justify-center shrink-0 text-white ${
                        isSelected ? "bg-blue-600" : "bg-slate-300"
                      }`}
                    >
                      {isSelected ? <Check className="w-3 h-3" /> : null}
                    </div>
                    <span className="truncate">{amenity.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 6: Rent Home Photos — Real Upload */}
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between border-b border-slate-100 pb-1">
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                <ImageIcon className="w-4 h-4 text-blue-600" />
                <span>6. Rent Home Photos ({uploadedMediaItems.length} uploaded)</span>
              </h3>
              <span className="text-[10px] text-slate-500">First uploaded photo becomes Cover Photo</span>
            </div>

            <MediaUploader
              kind="PHOTO"
              maxFiles={30}
              onMediaChange={(items) => {
                setUploadedMediaItems(items);
                // Keep cover image first so backend creates the chosen photo as cover
                const sorted = [...items].sort((a, b) =>
                  a.isCover === b.isCover ? 0 : a.isCover ? -1 : 1
                );
                setImages(sorted.map((m) => m.url).filter(Boolean) as string[]);
              }}
            />
          </div>


          {/* Section 7: Property Documentation Proof */}
          <div className="pt-2">
            <DocumentUploader
              label="7. Property Ownership / Rent Agreement / Electricity Bill Document"
              helperText="Upload PDF or scanned document proof (up to 15MB)"
              value={propertyDocUrl}
              onChange={setPropertyDocUrl}
              purpose="PROPERTY_DOCUMENT"
            />
          </div>

          {/* Action Buttons */}
          <div className="pt-3 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="py-3 px-4 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>

            <button
              type="submit"
              disabled={loading}
              className="flex-1 py-3 px-4 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Submitting Owner Application & Property Details...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>Submit Owner & Property for Admin Review</span>
                </>
              )}
            </button>
          </div>
        </form>
      )}

      <p className="text-center text-xs text-slate-500 pt-2 border-t border-slate-100">
        Already have an account?{" "}
        <Link
          href={role === "PG_OWNER" ? "/owner" : "/tenant"}
          className="text-blue-600 hover:underline font-bold"
        >
          {role === "PG_OWNER" ? "Sign in to Owner Portal" : "Sign in to Tenant Portal"}
        </Link>
      </p>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <div className="min-h-[85vh] flex items-center justify-center px-4 py-12 bg-[#f5f5f7]">
      <Suspense fallback={<div className="text-xs text-slate-500">Loading registration...</div>}>
        <RegisterForm />
      </Suspense>
    </div>
  );
}
