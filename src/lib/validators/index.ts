import { z } from "zod";

/**
 * Accepts only http(s) URLs or single-leading-slash relative paths.
 * Explicitly blocks javascript:, data:, vbscript:, file:, and protocol-relative // URLs.
 */
export function isSafeHttpOrRelativeUrl(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export const safeUrlSchema = z
  .string()
  .trim()
  .refine(isSafeHttpOrRelativeUrl, "URL must use https://, http://, or a relative / path");

// SQLite doesn't support Prisma enums, so we define them as string literal unions
const GenderPreference = { BOYS: "BOYS", GIRLS: "GIRLS", COED: "COED" } as const;
const FoodOption = { NONE: "NONE", BREAKFAST_ONLY: "BREAKFAST_ONLY", TWO_MEALS: "TWO_MEALS", THREE_MEALS: "THREE_MEALS" } as const;
const SharingType = { SINGLE: "SINGLE", DOUBLE: "DOUBLE", TRIPLE: "TRIPLE", FOUR_PLUS: "FOUR_PLUS" } as const;
const TicketCategory = { PLUMBING: "PLUMBING", ELECTRICAL: "ELECTRICAL", WIFI_INTERNET: "WIFI_INTERNET", CLEANING: "CLEANING", FOOD_QUALITY: "FOOD_QUALITY", SECURITY: "SECURITY", OTHER: "OTHER" } as const;

export function validateGovernmentIdNumber(idProofType?: string | null, rawNumber?: string | null): string | null {
  const num = (rawNumber || "").trim();
  if (!num) return "Government ID number is required";

  const type = (idProofType || "Aadhaar Card").toLowerCase();
  if (type.includes("aadhaar")) {
    const cleaned = num.replace(/[\s-]/g, "");
    if (!/^\d{12}$/.test(cleaned)) {
      return "Enter a valid 12-digit Aadhaar number";
    }
    return null;
  }
  if (type.includes("pan")) {
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(num.toUpperCase())) {
      return "Enter a valid 10-character PAN (e.g. ABCDE1234F)";
    }
    return null;
  }
  if (type.includes("passport")) {
    if (!/^[A-Z0-9]{7,12}$/i.test(num.replace(/\s+/g, ""))) {
      return "Enter a valid Passport number (7-12 alphanumeric characters)";
    }
    return null;
  }
  if (type.includes("voter")) {
    if (!/^[A-Z0-9]{8,15}$/i.test(num.replace(/[\s/]/g, ""))) {
      return "Enter a valid Voter ID (EPIC) number";
    }
    return null;
  }
  if (type.includes("driving")) {
    if (!/^[A-Z0-9-]{8,20}$/i.test(num.replace(/\s+/g, ""))) {
      return "Enter a valid Driving License number (8-20 characters)";
    }
    return null;
  }
  if (num.length < 4 || num.length > 30) {
    return "ID number must be between 4 and 30 characters";
  }
  return null;
}

// Auth schemas
export const registerSchema = z.object({
  name: z.string().min(2, "Name must be at least 2 characters").max(60),
  email: z.string().email("Invalid email address"),
  phone: z.string().regex(/^[0-9+()-\s]{10,15}$/, "Invalid phone number format").optional(),
  password: z.string().min(8, "Password must be at least 8 characters long"),
  role: z.enum(["CUSTOMER_TENANT", "PG_OWNER"]).default("CUSTOMER_TENANT"),
  companyName: z.string().optional(),
  fullProfile: z.boolean().optional(),

  // Tenant personal, demographic & KYC details
  dateOfBirth: z.string().optional(),
  gender: z.enum(["MALE", "FEMALE", "OTHER", "PREFER_NOT_TO_SAY"]).optional(),
  occupation: z.enum(["STUDENT", "WORKING_PROFESSIONAL", "SELF_EMPLOYED", "OTHER"]).optional(),
  organizationName: z.string().max(120).optional(),
  emergencyContactName: z.string().max(80).optional(),
  emergencyRelation: z.string().max(40).optional(),
  emergencyContact: z.string().optional(),
  foodPreference: z.enum(["VEG", "NON_VEG", "EGGETARIAN", "JAIN", "VEGAN", "FLEXIBLE"]).optional(),
  preferredMoveInDate: z.string().optional(),
  photoUrl: safeUrlSchema.optional().or(z.literal("")),
  idProofType: z.string().optional(),
  idProofNumber: z.string().optional(),
  idProofDocumentUrl: safeUrlSchema.optional().or(z.literal("")),
  tcAccepted: z.boolean().optional(),
  tcVersion: z.string().optional(),
  tcAcceptedAt: z.string().optional(),

  // Owner KYC details
  panNumber: z.string().optional(),
  gstNumber: z.string().optional(),
  bankAccountName: z.string().optional(),
  bankAccountNumber: z.string().optional(),
  bankIfscCode: z.string().optional(),
  kycDocUrl: safeUrlSchema.optional().or(z.literal("")),

  // Shared address & Owner Rent home Property Details
  propertyName: z.string().optional(),
  propertyDescription: z.string().optional(),
  propertyType: z.enum(["PG", "FLAT", "HOSTEL"]).default("PG"),
  genderPreference: z.enum(["BOYS", "GIRLS", "COED"]).default("COED"),
  foodOption: z.enum(["NONE", "BREAKFAST_ONLY", "TWO_MEALS", "THREE_MEALS"]).default("THREE_MEALS"),
  noticePeriodDays: z.number().int().min(0).max(90).optional().default(30),
  gateClosingTime: z.string().optional().default("22:30"),
  startingRent: z.number().positive("Starting rent must be greater than 0").optional().default(7500),
  securityDeposit: z.number().nonnegative("Security deposit cannot be negative").optional().default(10000),
  maintenanceCharges: z.number().nonnegative("Maintenance charges cannot be negative").optional().default(0),
  electricityCharges: z.string().optional().default("As per sub-meter consumption"),
  addressLine1: z.string().max(200).optional(),
  addressLine2: z.string().max(200).optional(),
  landmark: z.string().optional(),
  locality: z.string().optional(),
  area: z.string().optional(),
  city: z.string().max(80).optional(),
  state: z.string().max(80).optional(),
  pincode: z.string().optional(),
  latitude: z.number().min(-90).max(90).optional().default(12.9716),
  longitude: z.number().min(-180).max(180).optional().default(77.5946),
  amenityIds: z.array(z.string()).optional().default([]),
  images: z.array(safeUrlSchema).optional().default([]),
  propertyDocUrl: safeUrlSchema.optional().or(z.literal("")),
  rooms: z
    .array(
      z.object({
        roomNumber: z.string().min(1, "Room number is required"),
        floorNumber: z.number().int().default(0),
        sharingType: z.enum(["SINGLE", "DOUBLE", "TRIPLE", "FOUR_PLUS"]).default("DOUBLE"),
        bedCount: z.number().int().min(1).max(20).default(2),
        monthlyRent: z.number().positive("Monthly rent must be positive"),
        securityDeposit: z.number().nonnegative().optional().default(0),
        hasAttachedBath: z.boolean().default(false),
        hasBalcony: z.boolean().default(false),
        hasAirCondition: z.boolean().default(false),
      })
    )
    .optional(),
  menuItems: z
    .object({
      breakfast: z.array(z.string()).optional().default([]),
      lunch: z.array(z.string()).optional().default([]),
      dinner: z.array(z.string()).optional().default([]),
      snacks: z.array(z.string()).optional().default([]),
    })
    .optional(),
}).superRefine((data, ctx) => {
  if (data.pincode && data.pincode.trim() !== "" && !/^[1-9][0-9]{5}$/.test(data.pincode.trim())) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["pincode"], message: "Enter a valid 6-digit Indian PIN code" });
  }
  if (data.idProofNumber && data.idProofNumber.trim() !== "") {
    const idErr = validateGovernmentIdNumber(data.idProofType, data.idProofNumber);
    if (idErr) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["idProofNumber"], message: idErr });
    }
  }
  if (data.role === "CUSTOMER_TENANT" && data.fullProfile) {
    if (!data.phone?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["phone"], message: "Mobile number is required" });
    }
    if (!data.dateOfBirth?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["dateOfBirth"], message: "Date of birth is required" });
    }
    if (!data.gender) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["gender"], message: "Gender selection is required" });
    }
    if (!data.occupation) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["occupation"], message: "Occupation / resident status is required" });
    }
    if (!data.organizationName?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["organizationName"], message: "College or employer name is required" });
    }
    if (!data.addressLine1?.trim() || data.addressLine1.trim().length < 5) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["addressLine1"], message: "Permanent house/street address (min 5 chars) is required" });
    }
    if (!data.city?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["city"], message: "Permanent city is required" });
    }
    if (!data.state?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["state"], message: "Permanent state is required" });
    }
    if (!data.pincode?.trim() || !/^[1-9][0-9]{5}$/.test(data.pincode.trim())) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["pincode"], message: "Valid 6-digit Indian PIN code is required" });
    }
    if (!data.emergencyContactName?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["emergencyContactName"], message: "Emergency / guardian contact name is required" });
    }
    if (!data.emergencyRelation?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["emergencyRelation"], message: "Emergency contact relationship is required" });
    }
    if (!data.emergencyContact?.trim() || !/^[0-9+()-\s]{10,15}$/.test(data.emergencyContact.trim())) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["emergencyContact"], message: "Valid emergency guardian phone number is required" });
    }
    const idErr = validateGovernmentIdNumber(data.idProofType, data.idProofNumber);
    if (idErr) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["idProofNumber"], message: idErr });
    }
    if (!data.idProofDocumentUrl?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["idProofDocumentUrl"], message: "Uploading your Government ID proof document is required" });
    }
    if (!data.tcAccepted) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["tcAccepted"], message: "You must accept Terms & Conditions and Resident Rules" });
    }
  }
});

export const adminCreateUserSchema = z.object({
  name: z.string().trim().min(2, "Full name must be at least 2 characters").max(60),
  email: z.string().trim().email("Invalid email address"),
  phone: z.string().trim().regex(/^[0-9+()-\s]{10,15}$/, "Enter a valid 10-15 digit phone number").optional().or(z.literal("")),
  password: z.string().min(8, "Password must be at least 8 characters long"),
  role: z.enum(["CUSTOMER_TENANT", "PG_OWNER", "PG_STAFF", "SUPER_ADMIN"]).default("CUSTOMER_TENANT"),
  activateImmediately: z.boolean().default(true),
  verifyKycImmediately: z.boolean().default(true),
  sendCredentialsEmail: z.boolean().default(true),

  // Tenant details
  dateOfBirth: z.string().optional(),
  gender: z.enum(["MALE", "FEMALE", "OTHER", "PREFER_NOT_TO_SAY"]).optional(),
  occupation: z.enum(["STUDENT", "WORKING_PROFESSIONAL", "SELF_EMPLOYED", "OTHER"]).optional(),
  organizationName: z.string().max(120).optional(),
  addressLine1: z.string().max(200).optional(),
  addressLine2: z.string().max(200).optional(),
  city: z.string().max(80).optional(),
  state: z.string().max(80).optional(),
  pincode: z.string().optional(),
  emergencyContactName: z.string().max(80).optional(),
  emergencyRelation: z.string().max(40).optional(),
  emergencyContact: z.string().optional(),
  foodPreference: z.enum(["VEG", "NON_VEG", "EGGETARIAN", "JAIN", "VEGAN", "FLEXIBLE"]).optional(),
  preferredMoveInDate: z.string().optional(),
  photoUrl: safeUrlSchema.optional().or(z.literal("")),
  idProofType: z.string().optional(),
  idProofNumber: z.string().optional(),
  idProofDocumentUrl: safeUrlSchema.optional().or(z.literal("")),

  // Owner details
  companyName: z.string().max(120).optional(),
  panNumber: z.string().optional(),
  gstNumber: z.string().optional(),
  bankAccountName: z.string().max(120).optional(),
  bankAccountNumber: z.string().optional(),
  bankIfscCode: z.string().optional(),
  kycDocUrl: safeUrlSchema.optional().or(z.literal("")),

  // Staff details
  ownerId: z.string().optional(),
  propertyId: z.string().optional().nullable(),
  staffRole: z.string().optional(),
  permissions: z.array(z.string()).optional(),
});

export const loginSchema = z.object({
  email: z.string().min(3, "Email or Mobile number is required"),
  password: z.string().min(1, "Password is required"),
});

// Room input shared between standalone room creation and initial property setup
export const propertyRoomInputSchema = z.object({
  roomNumber: z.string().trim().min(1, "Room number is required"),
  floorNumber: z.number().int().min(0).max(50).default(0),
  sharingType: z.nativeEnum(SharingType),
  monthlyRent: z.number().positive("Room rent must be greater than 0"),
  securityDeposit: z.number().nonnegative().default(0),
  hasAttachedBath: z.boolean().default(false),
  hasBalcony: z.boolean().default(false),
  hasAirCondition: z.boolean().default(false),
  bedCount: z.number().int().min(1).max(8),
});

export const menuItemsSchema = z.union([
  z.string(),
  z.record(z.string(), z.array(z.string())),
]);

// Property schemas
export const createPropertySchema = z.object({
  name: z.string().min(3, "Property name must be at least 3 characters").max(100),
  description: z.string().min(20, "Please provide a detailed description (min 20 characters)"),
  propertyType: z.enum(["PG", "FLAT", "HOSTEL"]).default("PG"),
  genderPreference: z.nativeEnum(GenderPreference),
  foodOption: z.nativeEnum(FoodOption).default(FoodOption.NONE),
  menuItems: menuItemsSchema.optional(),
  noticePeriodDays: z.number().int().min(0).max(90).default(30),
  gateClosingTime: z.string().optional(),
  rules: z.array(z.string()).default([]),
  startingRent: z.number().positive("Starting rent must be greater than 0"),
  securityDeposit: z.number().nonnegative(),
  maintenanceCharges: z.number().nonnegative().default(0),
  electricityCharges: z.string().default("As per sub-meter consumption"),
  address: z.object({
    addressLine1: z.string().min(5),
    addressLine2: z.string().optional(),
    landmark: z.string().optional(),
    locality: z.string().min(2),
    area: z.string().optional(),
    city: z.string().min(2),
    state: z.string().min(2),
    pincode: z.string().regex(/^[1-9][0-9]{5}$/, "Enter a valid 6-digit Indian PIN code"),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    googlePlaceId: z.string().optional(),
  }),
  amenityIds: z.array(z.string()).default([]),
  images: z.array(safeUrlSchema).min(1, "At least 1 property photo is required"),
  rooms: z.array(propertyRoomInputSchema).optional(),
});

// Room and Bed schema
export const createRoomSchema = propertyRoomInputSchema.extend({
  propertyId: z.string(),
});

export const updateRoomSchema = z.object({
  roomNumber: z.string().min(1).max(30).optional(),
  floorNumber: z.number().int().min(0).max(50).optional(),
  sharingType: z.nativeEnum(SharingType).optional(),
  monthlyRent: z.number().positive("Monthly rent must be greater than 0").optional(),
  securityDeposit: z.number().nonnegative().optional(),
  hasAttachedBath: z.boolean().optional(),
  hasBalcony: z.boolean().optional(),
  hasAirCondition: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

// Partial update / resubmit property schema for Owner / Admin
export const updatePropertySchema = z.object({
  name: z.string().min(3, "Property name must be at least 3 characters").max(100).optional(),
  description: z.string().min(20, "Please provide a detailed description (min 20 characters)").optional(),
  propertyType: z.enum(["PG", "FLAT", "HOSTEL"]).optional(),
  genderPreference: z.nativeEnum(GenderPreference).optional(),
  foodOption: z.nativeEnum(FoodOption).optional(),
  menuItems: menuItemsSchema.optional(),
  noticePeriodDays: z.number().int().min(0).max(90).optional(),
  gateClosingTime: z.string().optional(),
  rules: z.array(z.string()).optional(),
  startingRent: z.number().positive("Starting rent must be greater than 0").optional(),
  securityDeposit: z.number().nonnegative().optional(),
  maintenanceCharges: z.number().nonnegative().optional(),
  electricityCharges: z.string().optional(),
  address: z
    .object({
      addressLine1: z.string().min(5),
      addressLine2: z.string().optional(),
      landmark: z.string().optional(),
      locality: z.string().min(2),
      area: z.string().optional(),
      city: z.string().min(2),
      state: z.string().min(2),
      pincode: z.string().regex(/^[1-9][0-9]{5}$/, "Enter a valid 6-digit Indian PIN code"),
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
      googlePlaceId: z.string().optional(),
    })
    .optional(),
  amenityIds: z.array(z.string()).optional(),
  images: z.array(safeUrlSchema).min(1, "At least 1 property photo is required").optional(),
  resubmit: z.boolean().optional(),
});

// Virtual Tour schema
export const createVirtualTourSchema = z.object({
  propertyId: z.string(),
  roomId: z.string().optional(),
  title: z.string().min(2),
  assetType: z.enum(["PANORAMA_360", "GLTF_3D"]),
  assetUrl: safeUrlSchema,
  hotspotsJson: z.any().optional(),
});

export const updateVirtualTourSchema = z.object({
  roomId: z.string().nullable().optional(),
  title: z.string().min(2).max(120).optional(),
  assetType: z.enum(["PANORAMA_360", "GLTF_3D"]).optional(),
  assetUrl: safeUrlSchema.optional(),
  hotspotsJson: z.any().optional(),
  sortOrder: z.number().int().min(0).optional(),
});

// Booking schema
export const createBookingSchema = z.object({
  propertyId: z.string(),
  roomId: z.string(),
  bedId: z.string().optional(),
  checkInDate: z.string().refine((val) => !isNaN(Date.parse(val)), {
    message: "Valid ISO check-in date is required",
  }),
});

// Payment order & verify schemas
export const createPaymentOrderSchema = z.object({
  bookingId: z.string().optional(),
  invoiceId: z.string().optional(),
  rentScheduleId: z.string().optional(),
  amount: z.number().positive(),
  customerMobile: z.string().optional(),
  paymentType: z.enum([
    "BOOKING_ADVANCE",
    "SECURITY_DEPOSIT",
    "MONTHLY_RENT",
    "MAINTENANCE_FEE",
    "PENALTY",
  ]),
});

export const verifyPaymentSchema = z.object({
  upiOrderReference: z.string(),
  bookingId: z.string().optional(),
  invoiceId: z.string().optional(),
});

// Distance calculation schema
export const calculateDistanceSchema = z.object({
  originLat: z.number().min(-90).max(90),
  originLng: z.number().min(-180).max(180),
  destLat: z.number().min(-90).max(90),
  destLng: z.number().min(-180).max(180),
  mode: z.enum(["driving", "walking", "transit", "bicycling"]).default("driving"),
});

// Maintenance Request schema
export const createMaintenanceRequestSchema = z.object({
  propertyId: z.string().optional(),
  category: z.nativeEnum(TicketCategory).or(z.string()),
  title: z.string().min(2),
  description: z.string().min(2),
  photos: z.array(safeUrlSchema).default([]),
});

// Review schema
export const createReviewSchema = z.object({
  propertyId: z.string(),
  rating: z.number().int().min(1).max(5),
  comment: z.string().min(10),
  photos: z.array(safeUrlSchema).default([]),
});

export function normalizeIndianPhone(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return trimmed;
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `+91${digits.slice(1)}`;
  return `+${digits}`;
}

export function buildPhoneCandidates(raw?: string | null): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const digits = trimmed.replace(/\D/g, "");
  const set = new Set<string>([trimmed]);
  if (digits) {
    set.add(digits);
    set.add(`+${digits}`);
    if (digits.length >= 10) {
      const last10 = digits.slice(-10);
      set.add(last10);
      set.add(`+91${last10}`);
      set.add(`+91 ${last10}`);
    }
  }
  const canonical = normalizeIndianPhone(trimmed);
  if (canonical) set.add(canonical);
  return Array.from(set).filter(Boolean);
}
