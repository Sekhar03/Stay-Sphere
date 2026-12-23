"use client";

import React, { useState } from "react";
import {
  BedDouble,
  Plus,
  Trash2,
  Save,
  Loader2,
  Eye,
  Compass,
  CheckCircle,
  AlertCircle,
  Sparkles,
} from "lucide-react";

export interface EditableBed {
  id: string;
  bedNumber: string;
  status: string;
}

export interface EditableRoom {
  id: string;
  roomNumber: string;
  floorNumber: number;
  sharingType: "SINGLE" | "DOUBLE" | "TRIPLE" | "FOUR_PLUS";
  monthlyRent: number;
  securityDeposit: number;
  hasAttachedBath: boolean;
  hasBalcony: boolean;
  hasAirCondition: boolean;
  isActive: boolean;
  beds: EditableBed[];
}

export interface EditableVirtualTour {
  id: string;
  roomId?: string | null;
  title: string;
  assetType: "PANORAMA_360" | "GLTF_3D";
  assetUrl: string;
  hotspotsJson?: string | null;
}

interface HotspotItem {
  yaw: number;
  pitch: number;
  text: string;
}

interface PropertyInventoryManagerProps {
  propertyId: string;
  initialRooms: EditableRoom[];
  initialTours: EditableVirtualTour[];
  defaultDeposit?: number;
}

function parseHotspots(raw?: string | null): HotspotItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function PropertyInventoryManager({
  propertyId,
  initialRooms,
  initialTours,
  defaultDeposit = 10000,
}: PropertyInventoryManagerProps) {
  const [rooms, setRooms] = useState<EditableRoom[]>(initialRooms);
  const [tours, setTours] = useState<EditableVirtualTour[]>(initialTours);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(
    null
  );

  // Room form state
  const [addingRoom, setAddingRoom] = useState(false);
  const [savingRoomId, setSavingRoomId] = useState<string | null>(null);
  const [deletingRoomId, setDeletingRoomId] = useState<string | null>(null);
  const [newRoom, setNewRoom] = useState({
    roomNumber: "",
    floorNumber: 1,
    sharingType: "DOUBLE" as EditableRoom["sharingType"],
    monthlyRent: 9500,
    securityDeposit: defaultDeposit,
    hasAttachedBath: true,
    hasBalcony: false,
    hasAirCondition: false,
  });

  // Virtual tour form state
  const [addingTour, setAddingTour] = useState(false);
  const [deletingTourId, setDeletingTourId] = useState<string | null>(null);
  const [savingTourId, setSavingTourId] = useState<string | null>(null);
  const [newTour, setNewTour] = useState({
    title: "",
    roomId: "",
    assetType: "PANORAMA_360" as "PANORAMA_360" | "GLTF_3D",
    assetUrl: "",
  });
  const [newHotspot, setNewHotspot] = useState<Record<string, { yaw: string; pitch: string; text: string }>>({});

  const notify = (type: "success" | "error", message: string) => {
    setFeedback({ type, message });
    setTimeout(() => setFeedback(null), 4000);
  };

  const handleAddRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoom.roomNumber.trim()) {
      return notify("error", "Please enter a room number (e.g. 101).");
    }
    setAddingRoom(true);
    try {
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          propertyId,
          roomNumber: newRoom.roomNumber.trim(),
          floorNumber: Number(newRoom.floorNumber),
          sharingType: newRoom.sharingType,
          monthlyRent: Number(newRoom.monthlyRent),
          securityDeposit: Number(newRoom.securityDeposit),
          hasAttachedBath: newRoom.hasAttachedBath,
          hasBalcony: newRoom.hasBalcony,
          hasAirCondition: newRoom.hasAirCondition,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.room) {
        throw new Error(data?.error || "Failed to add room");
      }
      setRooms((prev) => [...prev, data.room]);
      setNewRoom((prev) => ({ ...prev, roomNumber: "" }));
      notify("success", `Room ${data.room.roomNumber} created with beds.`);
    } catch (err: any) {
      notify("error", err?.message || "Could not create room");
    } finally {
      setAddingRoom(false);
    }
  };

  const handleUpdateRoom = async (room: EditableRoom) => {
    setSavingRoomId(room.id);
    try {
      const res = await fetch(`/api/rooms/${room.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomNumber: room.roomNumber,
          floorNumber: Number(room.floorNumber),
          monthlyRent: Number(room.monthlyRent),
          securityDeposit: Number(room.securityDeposit),
          hasAttachedBath: room.hasAttachedBath,
          hasBalcony: room.hasBalcony,
          hasAirCondition: room.hasAirCondition,
          isActive: room.isActive,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.room) {
        throw new Error(data?.error || "Failed to update room");
      }
      setRooms((prev) => prev.map((r) => (r.id === room.id ? data.room : r)));
      notify("success", `Room ${room.roomNumber} updated.`);
    } catch (err: any) {
      notify("error", err?.message || "Could not update room");
    } finally {
      setSavingRoomId(null);
    }
  };

  const handleDeleteRoom = async (room: EditableRoom) => {
    setDeletingRoomId(room.id);
    try {
      const res = await fetch(`/api/rooms/${room.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || "Failed to delete room");
      }
      setRooms((prev) => prev.filter((r) => r.id !== room.id));
      notify("success", `Room ${room.roomNumber} deleted.`);
    } catch (err: any) {
      notify("error", err?.message || "Could not delete room");
    } finally {
      setDeletingRoomId(null);
    }
  };

  const handleAddTour = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTour.title.trim() || !newTour.assetUrl.trim()) {
      return notify("error", "Tour title and 360° image/model URL are required.");
    }
    setAddingTour(true);
    try {
      const res = await fetch("/api/virtual-tours", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          propertyId,
          roomId: newTour.roomId || undefined,
          title: newTour.title.trim(),
          assetType: newTour.assetType,
          assetUrl: newTour.assetUrl.trim(),
          hotspotsJson: [],
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.virtualTour) {
        throw new Error(data?.error || "Failed to add virtual tour");
      }
      setTours((prev) => [...prev, data.virtualTour]);
      setNewTour({ title: "", roomId: "", assetType: "PANORAMA_360", assetUrl: "" });
      notify("success", "360° Virtual Tour added.");
    } catch (err: any) {
      notify("error", err?.message || "Could not add virtual tour");
    } finally {
      setAddingTour(false);
    }
  };

  const handleAddHotspotToTour = async (tour: EditableVirtualTour) => {
    const draft = newHotspot[tour.id] || { yaw: "0", pitch: "0", text: "" };
    if (!draft.text.trim()) {
      return notify("error", "Enter a hotspot label (e.g. Attached Balcony).");
    }
    const existing = parseHotspots(tour.hotspotsJson);
    const updatedHotspots = [
      ...existing,
      {
        yaw: Number(draft.yaw) || 0,
        pitch: Number(draft.pitch) || 0,
        text: draft.text.trim(),
      },
    ];
    setSavingTourId(tour.id);
    try {
      const res = await fetch(`/api/virtual-tours/${tour.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hotspotsJson: updatedHotspots }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.virtualTour) {
        throw new Error(data?.error || "Failed to save hotspot");
      }
      setTours((prev) => prev.map((t) => (t.id === tour.id ? data.virtualTour : t)));
      setNewHotspot((prev) => ({ ...prev, [tour.id]: { yaw: "0", pitch: "0", text: "" } }));
      notify("success", "Hotspot added to 360° tour.");
    } catch (err: any) {
      notify("error", err?.message || "Could not save hotspot");
    } finally {
      setSavingTourId(null);
    }
  };

  const handleRemoveHotspot = async (tour: EditableVirtualTour, idx: number) => {
    const existing = parseHotspots(tour.hotspotsJson);
    const updatedHotspots = existing.filter((_, i) => i !== idx);
    setSavingTourId(tour.id);
    try {
      const res = await fetch(`/api/virtual-tours/${tour.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hotspotsJson: updatedHotspots }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.virtualTour) {
        throw new Error(data?.error || "Failed to remove hotspot");
      }
      setTours((prev) => prev.map((t) => (t.id === tour.id ? data.virtualTour : t)));
    } catch (err: any) {
      notify("error", err?.message || "Could not update hotspots");
    } finally {
      setSavingTourId(null);
    }
  };

  const handleDeleteTour = async (tourId: string) => {
    setDeletingTourId(tourId);
    try {
      const res = await fetch(`/api/virtual-tours/${tourId}`, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || "Failed to delete virtual tour");
      }
      setTours((prev) => prev.filter((t) => t.id !== tourId));
      notify("success", "Virtual tour removed.");
    } catch (err: any) {
      notify("error", err?.message || "Could not delete virtual tour");
    } finally {
      setDeletingTourId(null);
    }
  };

  return (
    <div className="space-y-6 text-xs">
      {feedback && (
        <div
          className={`p-3 rounded-xl border flex items-center gap-2 ${
            feedback.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-700"
              : "bg-rose-50 border-rose-200 text-rose-700"
          }`}
        >
          {feedback.type === "success" ? (
            <CheckCircle className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Rooms & Beds Section */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-6 sm:p-8 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <BedDouble className="w-4 h-4 text-blue-600" />
              <span>Rooms &amp; Beds Inventory ({rooms.length})</span>
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Update per-room rent, deposits, amenities, or add new rooms. Occupied rooms cannot be deleted.
            </p>
          </div>
        </div>

        {rooms.length === 0 ? (
          <p className="text-slate-500 py-2">No rooms added yet. Add your first room below.</p>
        ) : (
          <div className="space-y-3">
            {rooms.map((room) => {
              const availableBeds = room.beds.filter((b) => b.status === "AVAILABLE").length;
              return (
                <div
                  key={room.id}
                  className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-extrabold text-sm text-slate-900">
                        Room {room.roomNumber}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-semibold text-[11px]">
                        {room.sharingType}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold text-[11px]">
                        {availableBeds}/{room.beds.length} beds free
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleUpdateRoom(room)}
                        disabled={savingRoomId === room.id}
                        className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {savingRoomId === room.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        <span>Save</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteRoom(room)}
                        disabled={deletingRoomId === room.id}
                        className="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {deletingRoomId === room.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Room No.
                      </label>
                      <input
                        type="text"
                        value={room.roomNumber}
                        onChange={(e) =>
                          setRooms((prev) =>
                            prev.map((r) =>
                              r.id === room.id ? { ...r, roomNumber: e.target.value } : r
                            )
                          )
                        }
                        className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Floor
                      </label>
                      <input
                        type="number"
                        value={room.floorNumber}
                        onChange={(e) =>
                          setRooms((prev) =>
                            prev.map((r) =>
                              r.id === room.id ? { ...r, floorNumber: Number(e.target.value) } : r
                            )
                          )
                        }
                        className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Monthly Rent (₹)
                      </label>
                      <input
                        type="number"
                        value={room.monthlyRent}
                        onChange={(e) =>
                          setRooms((prev) =>
                            prev.map((r) =>
                              r.id === room.id ? { ...r, monthlyRent: Number(e.target.value) } : r
                            )
                          )
                        }
                        className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Deposit (₹)
                      </label>
                      <input
                        type="number"
                        value={room.securityDeposit}
                        onChange={(e) =>
                          setRooms((prev) =>
                            prev.map((r) =>
                              r.id === room.id
                                ? { ...r, securityDeposit: Number(e.target.value) }
                                : r
                            )
                          )
                        }
                        className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 font-mono"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-4 pt-1">
                    <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={room.hasAttachedBath}
                        onChange={(e) =>
                          setRooms((prev) =>
                            prev.map((r) =>
                              r.id === room.id ? { ...r, hasAttachedBath: e.target.checked } : r
                            )
                          )
                        }
                      />
                      <span>Attached Bath</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={room.hasBalcony}
                        onChange={(e) =>
                          setRooms((prev) =>
                            prev.map((r) =>
                              r.id === room.id ? { ...r, hasBalcony: e.target.checked } : r
                            )
                          )
                        }
                      />
                      <span>Balcony</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={room.hasAirCondition}
                        onChange={(e) =>
                          setRooms((prev) =>
                            prev.map((r) =>
                              r.id === room.id ? { ...r, hasAirCondition: e.target.checked } : r
                            )
                          )
                        }
                      />
                      <span>AC</span>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Add New Room Form */}
        <form
          onSubmit={handleAddRoom}
          className="border border-dashed border-slate-300 rounded-xl p-4 bg-slate-50/40 space-y-3"
        >
          <h3 className="font-bold text-slate-800 flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-blue-600" />
            <span>Add New Room</span>
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <input
              type="text"
              placeholder="Room No. (e.g. 204)"
              value={newRoom.roomNumber}
              onChange={(e) => setNewRoom((p) => ({ ...p, roomNumber: e.target.value }))}
              className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
            />
            <select
              value={newRoom.sharingType}
              onChange={(e) =>
                setNewRoom((p) => ({
                  ...p,
                  sharingType: e.target.value as EditableRoom["sharingType"],
                }))
              }
              className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
            >
              <option value="SINGLE">Single</option>
              <option value="DOUBLE">Double</option>
              <option value="TRIPLE">Triple</option>
              <option value="FOUR_PLUS">4+ Sharing</option>
            </select>
            <input
              type="number"
              placeholder="Floor"
              value={newRoom.floorNumber}
              onChange={(e) => setNewRoom((p) => ({ ...p, floorNumber: Number(e.target.value) }))}
              className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-800 font-mono"
            />
            <input
              type="number"
              placeholder="Rent (₹)"
              value={newRoom.monthlyRent}
              onChange={(e) => setNewRoom((p) => ({ ...p, monthlyRent: Number(e.target.value) }))}
              className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-800 font-mono"
            />
            <input
              type="number"
              placeholder="Deposit (₹)"
              value={newRoom.securityDeposit}
              onChange={(e) =>
                setNewRoom((p) => ({ ...p, securityDeposit: Number(e.target.value) }))
              }
              className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-800 font-mono"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-4">
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newRoom.hasAttachedBath}
                  onChange={(e) => setNewRoom((p) => ({ ...p, hasAttachedBath: e.target.checked }))}
                />
                <span>Attached Bath</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newRoom.hasBalcony}
                  onChange={(e) => setNewRoom((p) => ({ ...p, hasBalcony: e.target.checked }))}
                />
                <span>Balcony</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newRoom.hasAirCondition}
                  onChange={(e) => setNewRoom((p) => ({ ...p, hasAirCondition: e.target.checked }))}
                />
                <span>AC</span>
              </label>
            </div>
            <button
              type="submit"
              disabled={addingRoom}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {addingRoom ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              <span>Create Room &amp; Beds</span>
            </button>
          </div>
        </form>
      </div>

      {/* 360° Virtual Tours & Hotspots Section */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-6 sm:p-8 space-y-5">
        <div className="border-b border-slate-100 pb-3">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <Compass className="w-4 h-4 text-indigo-600" />
            <span>360° Virtual Tours &amp; Hotspots ({tours.length})</span>
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Attach equirectangular 360° panorama URLs and interactive room hotspots for Three.js viewing.
          </p>
        </div>

        {tours.length > 0 && (
          <div className="space-y-4">
            {tours.map((tour) => {
              const hotspots = parseHotspots(tour.hotspotsJson);
              const draft = newHotspot[tour.id] || { yaw: "0", pitch: "0", text: "" };
              return (
                <div
                  key={tour.id}
                  className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                        <Eye className="w-4 h-4 text-indigo-600" />
                        <span>{tour.title}</span>
                      </p>
                      <p className="text-[11px] text-slate-500 truncate max-w-md">{tour.assetUrl}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteTour(tour.id)}
                      disabled={deletingTourId === tour.id}
                      className="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {deletingTourId === tour.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      <span>Remove</span>
                    </button>
                  </div>

                  {/* Hotspots */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold text-slate-600 flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                      <span>Hotspots ({hotspots.length})</span>
                    </p>
                    {hotspots.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {hotspots.map((hs, idx) => (
                          <span
                            key={`${tour.id}-hs-${idx}`}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-slate-200 text-slate-700"
                          >
                            <span>
                              {hs.text} (yaw {hs.yaw}°, pitch {hs.pitch}°)
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveHotspot(tour, idx)}
                              className="text-rose-500 hover:text-rose-700 font-bold cursor-pointer"
                              aria-label="Remove hotspot"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
                      <input
                        type="text"
                        placeholder="Label (e.g. Study Desk)"
                        value={draft.text}
                        onChange={(e) =>
                          setNewHotspot((prev) => ({
                            ...prev,
                            [tour.id]: { ...draft, text: e.target.value },
                          }))
                        }
                        className="sm:col-span-2 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                      />
                      <div className="flex gap-2">
                        <input
                          type="number"
                          placeholder="Yaw"
                          value={draft.yaw}
                          onChange={(e) =>
                            setNewHotspot((prev) => ({
                              ...prev,
                              [tour.id]: { ...draft, yaw: e.target.value },
                            }))
                          }
                          className="w-1/2 bg-white border border-slate-200 rounded-lg px-2 py-1.5 font-mono"
                        />
                        <input
                          type="number"
                          placeholder="Pitch"
                          value={draft.pitch}
                          onChange={(e) =>
                            setNewHotspot((prev) => ({
                              ...prev,
                              [tour.id]: { ...draft, pitch: e.target.value },
                            }))
                          }
                          className="w-1/2 bg-white border border-slate-200 rounded-lg px-2 py-1.5 font-mono"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAddHotspotToTour(tour)}
                        disabled={savingTourId === tour.id}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {savingTourId === tour.id ? "Saving..." : "+ Add Hotspot"}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <form
          onSubmit={handleAddTour}
          className="border border-dashed border-slate-300 rounded-xl p-4 bg-slate-50/40 space-y-3"
        >
          <h3 className="font-bold text-slate-800 flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-indigo-600" />
            <span>Add 360° Virtual Tour</span>
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              placeholder="Tour Title (e.g. Double Sharing Room 101)"
              value={newTour.title}
              onChange={(e) => setNewTour((p) => ({ ...p, title: e.target.value }))}
              className="bg-white border border-slate-200 rounded-lg px-3 py-2"
            />
            <select
              value={newTour.roomId}
              onChange={(e) => setNewTour((p) => ({ ...p, roomId: e.target.value }))}
              className="bg-white border border-slate-200 rounded-lg px-3 py-2"
            >
              <option value="">General Property Tour</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  Room {r.roomNumber} ({r.sharingType})
                </option>
              ))}
            </select>
            <input
              type="url"
              placeholder="Panorama Image URL (https://... or /uploads/...)"
              value={newTour.assetUrl}
              onChange={(e) => setNewTour((p) => ({ ...p, assetUrl: e.target.value }))}
              className="bg-white border border-slate-200 rounded-lg px-3 py-2"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={addingTour}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {addingTour ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              <span>Add Virtual Tour</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
