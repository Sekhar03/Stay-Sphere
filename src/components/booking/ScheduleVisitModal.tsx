"use client";

import React, { useMemo, useState } from "react";
import { X, AlertCircle } from "lucide-react";
import { z } from "zod";
import { useDraftPersistence } from "@/hooks/useDraftPersistence";
import {
  focusFirstInvalidField,
  validateFieldsWithZod,
  type FieldErrors,
} from "@/lib/ui/formValidation";
import {
  DraftRestoredBanner,
  FormField,
  SuccessState,
} from "@/components/ui/states";

const visitSchema = z.object({
  name: z.string().trim().min(2, "Please enter your full name (at least 2 characters)."),
  phone: z
    .string()
    .trim()
    .regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number."),
  email: z
    .string()
    .trim()
    .email("Enter a valid email address.")
    .or(z.literal("")),
  visitDate: z.string().min(1, "Please select a preferred visit date."),
});

type VisitField = "name" | "phone" | "email" | "visitDate";

interface ScheduleVisitModalProps {
  isOpen: boolean;
  onClose: () => void;
  propertyId: string;
  propertyName: string;
  propertyAddress?: string;
}

function getDefaultVisitDate() {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return tomorrow.toISOString().split("T")[0];
}

export default function ScheduleVisitModal({
  isOpen,
  onClose,
  propertyId,
  propertyName,
  propertyAddress,
}: ScheduleVisitModalProps) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [visitDate, setVisitDate] = useState(getDefaultVisitDate);
  const [timeSlot, setTimeSlot] = useState<"MORNING" | "AFTERNOON" | "EVENING">("MORNING");
  const [sharingInterest, setSharingInterest] = useState<"SINGLE" | "DOUBLE" | "TRIPLE">("DOUBLE");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<VisitField>>({});
  const [success, setSuccess] = useState(false);

  const draftValue = useMemo(
    () => ({ name, phone, email, visitDate, timeSlot, sharingInterest, notes }),
    [name, phone, email, visitDate, timeSlot, sharingInterest, notes]
  );

  const {
    hasRestoredDraft,
    draftSavedAt,
    dismissRestoredNotice,
    discardDraft,
  } = useDraftPersistence({
    key: `schedule-visit:${propertyId}`,
    value: draftValue,
    enabled: isOpen && !success,
    onRestore: (draft) => {
      if (draft.name) setName(draft.name);
      if (draft.phone) setPhone(draft.phone);
      if (draft.email) setEmail(draft.email);
      if (draft.visitDate) setVisitDate(draft.visitDate);
      if (draft.timeSlot) setTimeSlot(draft.timeSlot);
      if (draft.sharingInterest) setSharingInterest(draft.sharingInterest);
      if (draft.notes) setNotes(draft.notes);
    },
  });

  if (!isOpen) return null;

  const clearFieldError = (field: VisitField) => {
    if (fieldErrors[field]) {
      setFieldErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const validation = validateFieldsWithZod(visitSchema, {
      name,
      phone,
      email,
      visitDate,
    });
    if (!validation.success) {
      setFieldErrors(validation.fieldErrors);
      focusFirstInvalidField(validation.fieldErrors);
      return;
    }
    setFieldErrors({});
    setLoading(true);

    try {
      const res = await fetch("/api/properties/visits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          propertyId,
          name: name.trim(),
          phone: phone.trim(),
          email: email.trim() || undefined,
          visitDate,
          timeSlot,
          sharingInterest,
          notes: notes.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to schedule visit");
      }

      discardDraft();
      setSuccess(true);
    } catch (err: any) {
      setError(err.message || "Failed to schedule visit. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    setSuccess(false);
    setError(null);
    setFieldErrors({});
    onClose();
  };

  return (
    <div className="overlay-enter fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
      <div
        className="modal-enter bg-white rounded-2xl max-w-md w-full border border-slate-200 shadow-xl overflow-hidden"
        style={{ transformOrigin: "center" }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50/50">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Schedule a Free In-Person Visit
            </h3>
            <p className="text-xs text-slate-500 line-clamp-1">{propertyName}</p>
          </div>
          <button
            type="button"
            onClick={handleReset}
            aria-label="Close modal"
            className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5">
          {success ? (
            <SuccessState
              title="Visit Scheduled"
              description={`Your visit to ${propertyName} has been registered. The property manager has been notified and will coordinate with you.`}
              details={[
                { label: "Date & Slot", value: `${visitDate} (${timeSlot.toLowerCase()})` },
                ...(propertyAddress ? [{ label: "Location", value: propertyAddress }] : []),
                { label: "Contact", value: phone },
              ]}
              nextStep={{
                label: "Explore Property Details",
                href: `/properties/${propertyId}`,
              }}
              secondaryAction={{
                label: "Done",
                onClick: handleReset,
              }}
              className="p-2"
            />
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-3">
              {hasRestoredDraft && (
                <DraftRestoredBanner
                  savedAt={draftSavedAt}
                  onDiscard={() => {
                    discardDraft();
                    setName("");
                    setPhone("");
                    setEmail("");
                    setNotes("");
                  }}
                  onDismiss={dismissRestoredNotice}
                />
              )}

              {error && (
                <div
                  role="alert"
                  className="p-2.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FormField
                  label="Your Full Name"
                  htmlFor="visit-name"
                  required
                  error={fieldErrors.name}
                >
                  <input
                    id="visit-name"
                    name="name"
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      clearFieldError("name");
                    }}
                    aria-invalid={Boolean(fieldErrors.name)}
                    aria-describedby={fieldErrors.name ? "visit-name-error" : undefined}
                    placeholder="e.g. Rahul Sharma"
                    className={`w-full bg-white border rounded-md px-3 py-1.5 text-xs text-slate-800 focus:outline-none ${
                      fieldErrors.name
                        ? "border-rose-400 focus:border-rose-500"
                        : "border-slate-200 focus:border-blue-500"
                    }`}
                  />
                </FormField>

                <FormField
                  label="Phone Number"
                  htmlFor="visit-phone"
                  required
                  error={fieldErrors.phone}
                >
                  <input
                    id="visit-phone"
                    name="phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      clearFieldError("phone");
                    }}
                    aria-invalid={Boolean(fieldErrors.phone)}
                    aria-describedby={fieldErrors.phone ? "visit-phone-error" : undefined}
                    placeholder="10-digit number"
                    className={`w-full bg-white border rounded-md px-3 py-1.5 text-xs text-slate-800 focus:outline-none ${
                      fieldErrors.phone
                        ? "border-rose-400 focus:border-rose-500"
                        : "border-slate-200 focus:border-blue-500"
                    }`}
                  />
                </FormField>
              </div>

              <FormField
                label="Email Address (Optional)"
                htmlFor="visit-email"
                error={fieldErrors.email}
              >
                <input
                  id="visit-email"
                  name="email"
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    clearFieldError("email");
                  }}
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? "visit-email-error" : undefined}
                  placeholder="For email visit confirmation"
                  className={`w-full bg-white border rounded-md px-3 py-1.5 text-xs text-slate-800 focus:outline-none ${
                    fieldErrors.email
                      ? "border-rose-400 focus:border-rose-500"
                      : "border-slate-200 focus:border-blue-500"
                  }`}
                />
              </FormField>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FormField
                  label="Preferred Date"
                  htmlFor="visit-date"
                  required
                  error={fieldErrors.visitDate}
                >
                  <input
                    id="visit-date"
                    name="visitDate"
                    type="date"
                    min={new Date().toISOString().split("T")[0]}
                    value={visitDate}
                    onChange={(e) => {
                      setVisitDate(e.target.value);
                      clearFieldError("visitDate");
                    }}
                    aria-invalid={Boolean(fieldErrors.visitDate)}
                    aria-describedby={fieldErrors.visitDate ? "visit-date-error" : undefined}
                    className={`w-full bg-white border rounded-md px-3 py-1.5 text-xs text-slate-800 focus:outline-none ${
                      fieldErrors.visitDate
                        ? "border-rose-400 focus:border-rose-500"
                        : "border-slate-200 focus:border-blue-500"
                    }`}
                  />
                </FormField>

                <div>
                  <label
                    htmlFor="visit-time-slot"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Time Window <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="visit-time-slot"
                    value={timeSlot}
                    onChange={(e) => setTimeSlot(e.target.value as any)}
                    className="w-full bg-white border border-slate-200 rounded-md px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-blue-500"
                  >
                    <option value="MORNING">Morning (9 AM - 12 PM)</option>
                    <option value="AFTERNOON">Afternoon (12 PM - 4 PM)</option>
                    <option value="EVENING">Evening (4 PM - 7 PM)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Preferred Room Sharing
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(["SINGLE", "DOUBLE", "TRIPLE"] as const).map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setSharingInterest(type)}
                      className={`py-1.5 text-xs font-medium rounded-md border text-center transition-colors cursor-pointer ${
                        sharingInterest === type
                          ? "bg-slate-900 border-slate-900 text-white"
                          : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {type === "SINGLE" ? "Single" : type === "DOUBLE" ? "Double" : "Triple"}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="visit-notes"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Specific Requests or Questions
                </label>
                <textarea
                  id="visit-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Need vehicle parking, working professional"
                  className="w-full bg-white border border-slate-200 rounded-md px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleReset}
                  className="px-3 py-1.5 rounded-md border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {loading ? "Scheduling..." : "Confirm Free Visit"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
