"use client";

import React, { useMemo, useState } from "react";
import {
  BedDouble,
  Plus,
  Trash2,
  Snowflake,
  Bath,
  Sun,
  Layers,
  Sparkles,
} from "lucide-react";

export interface RoomConfigItem {
  roomNumber: string;
  floorNumber: number;
  sharingType: "SINGLE" | "DOUBLE" | "TRIPLE" | "FOUR_PLUS";
  bedCount: number;
  monthlyRent: number;
  securityDeposit: number;
  hasAttachedBath: boolean;
  hasBalcony: boolean;
  hasAirCondition: boolean;
}

const SHARING_DEFAULT_BEDS: Record<RoomConfigItem["sharingType"], number> = {
  SINGLE: 1,
  DOUBLE: 2,
  TRIPLE: 3,
  FOUR_PLUS: 4,
};

interface RoomBuilderSectionProps {
  rooms: RoomConfigItem[];
  onChange: (nextRooms: RoomConfigItem[]) => void;
  defaultRent?: number;
  defaultDeposit?: number;
  title?: string;
  subtitle?: string;
  darkMode?: boolean;
}

function getNextNumericRoomStart(rooms: RoomConfigItem[]): number {
  const numeric = rooms
    .map((r) => parseInt(String(r.roomNumber || "").replace(/\D/g, ""), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (numeric.length === 0) return 101;
  return Math.max(...numeric) + 1;
}

export function RoomBuilderSection({
  rooms,
  onChange,
  defaultRent = 8500,
  defaultDeposit = 15000,
  title = "Rooms, Beds & Room-Specific Amenities",
  subtitle = "Configure exact room count, beds inside each room, and per-room AC, attached bath, or balcony options.",
}: RoomBuilderSectionProps) {
  const [bulkCount, setBulkCount] = useState<number>(3);
  const [bulkStartNumber, setBulkStartNumber] = useState<string>("101");
  const [bulkFloor, setBulkFloor] = useState<number>(1);
  const [bulkSharing, setBulkSharing] = useState<RoomConfigItem["sharingType"]>("DOUBLE");
  const [bulkBedCount, setBulkBedCount] = useState<number>(2);
  const [bulkRent, setBulkRent] = useState<string>(String(defaultRent || 8500));
  const [bulkDeposit, setBulkDeposit] = useState<string>(String(defaultDeposit || 15000));
  const [bulkAC, setBulkAC] = useState<boolean>(false);
  const [bulkBath, setBulkBath] = useState<boolean>(true);
  const [bulkBalcony, setBulkBalcony] = useState<boolean>(false);
  const [bulkFeedback, setBulkFeedback] = useState<string | null>(null);

  const summary = useMemo(() => {
    const totalRooms = rooms.length;
    const totalBeds = rooms.reduce((sum, r) => sum + Math.max(1, Number(r.bedCount) || 1), 0);
    const acRooms = rooms.filter((r) => r.hasAirCondition).length;
    const bathRooms = rooms.filter((r) => r.hasAttachedBath).length;
    const lowestRent =
      rooms.length > 0
        ? Math.min(...rooms.map((r) => Math.max(1, Number(r.monthlyRent) || defaultRent)))
        : defaultRent;
    return { totalRooms, totalBeds, acRooms, bathRooms, lowestRent };
  }, [rooms, defaultRent]);

  const handleBulkGenerate = () => {
    const count = Math.min(40, Math.max(1, Math.floor(Number(bulkCount) || 1)));
    const parsedStart = parseInt(bulkStartNumber.replace(/\D/g, ""), 10);
    let currentNum =
      Number.isFinite(parsedStart) && parsedStart > 0
        ? parsedStart
        : getNextNumericRoomStart(rooms);

    const existingNums = new Set(
      rooms.map((r) => String(r.roomNumber || "").trim().toUpperCase())
    );
    const created: RoomConfigItem[] = [];
    const parsedRent = Math.max(500, Number(bulkRent) || defaultRent || 8500);
    const parsedDeposit = Math.max(0, Number(bulkDeposit) || defaultDeposit || 0);
    const beds = Math.min(8, Math.max(1, Math.floor(Number(bulkBedCount) || 1)));

    let safety = 0;
    while (created.length < count && safety < 500) {
      safety++;
      const candidate = String(currentNum++);
      if (existingNums.has(candidate.toUpperCase())) continue;
      existingNums.add(candidate.toUpperCase());
      created.push({
        roomNumber: candidate,
        floorNumber: Math.max(0, Number(bulkFloor) || 0),
        sharingType: bulkSharing,
        bedCount: beds,
        monthlyRent: parsedRent,
        securityDeposit: parsedDeposit,
        hasAttachedBath: bulkBath,
        hasBalcony: bulkBalcony,
        hasAirCondition: bulkAC,
      });
    }

    onChange([...rooms, ...created]);
    setBulkStartNumber(String(currentNum));
    setBulkFeedback(
      `Added ${created.length} ${bulkAC ? "AC " : ""}${bulkSharing.toLowerCase()} room(s) (${beds} beds each)`
    );
    setTimeout(() => setBulkFeedback(null), 3500);
  };

  const handleAddSingleRoom = () => {
    const existingNums = new Set(
      rooms.map((r) => String(r.roomNumber || "").trim().toUpperCase())
    );
    let candidateNum = getNextNumericRoomStart(rooms);
    while (existingNums.has(String(candidateNum))) {
      candidateNum++;
    }
    onChange([
      ...rooms,
      {
        roomNumber: String(candidateNum),
        floorNumber: Math.floor(candidateNum / 100),
        sharingType: "DOUBLE",
        bedCount: 2,
        monthlyRent: Math.max(500, Number(bulkRent) || defaultRent || 8500),
        securityDeposit: Math.max(0, Number(bulkDeposit) || defaultDeposit || 0),
        hasAttachedBath: true,
        hasBalcony: false,
        hasAirCondition: false,
      },
    ]);
  };

  const updateRoom = (index: number, patch: Partial<RoomConfigItem>) => {
    onChange(rooms.map((rm, idx) => (idx === index ? { ...rm, ...patch } : rm)));
  };

  const removeRoom = (index: number) => {
    onChange(rooms.filter((_, idx) => idx !== index));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
            <BedDouble className="w-4 h-4 text-blue-600" />
            <span>{title}</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>
        <button
          type="button"
          onClick={handleAddSingleRoom}
          className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> Add 1 Room
        </button>
      </div>

      {/* Live Inventory Summary Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="p-2.5 rounded-xl bg-blue-50/70 border border-blue-100">
          <div className="text-[10px] font-bold uppercase tracking-wider text-blue-700">Total Rooms</div>
          <div className="text-lg font-extrabold text-slate-900">{summary.totalRooms}</div>
        </div>
        <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-100">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Total Beds</div>
          <div className="text-lg font-extrabold text-slate-900">{summary.totalBeds}</div>
        </div>
        <div className="p-2.5 rounded-xl bg-sky-50/80 border border-sky-100">
          <div className="text-[10px] font-bold uppercase tracking-wider text-sky-700 flex items-center gap-1">
            <Snowflake className="w-3 h-3" /> AC Rooms
          </div>
          <div className="text-lg font-extrabold text-slate-900">{summary.acRooms}</div>
        </div>
        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Lowest Rent</div>
          <div className="text-lg font-extrabold text-slate-900">
            ₹{Number(summary.lowestRent || 0).toLocaleString("en-IN")}
          </div>
        </div>
      </div>

      {/* Bulk Room Generator */}
      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
            <Layers className="w-3.5 h-3.5 text-blue-600" />
            <span>Quick Batch Room Generator</span>
          </div>
          <span className="text-[11px] text-slate-500">
            Generate multiple rooms at once (e.g., 5 AC + 5 Non-AC), then customize any room below
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">How Many Rooms</label>
            <input
              type="number"
              min={1}
              max={40}
              value={bulkCount}
              onChange={(e) => setBulkCount(Math.max(1, Math.min(40, Number(e.target.value) || 1)))}
              className="w-full px-2.5 py-2 rounded-xl bg-white border border-slate-200 font-bold text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Starting Room #</label>
            <input
              type="text"
              value={bulkStartNumber}
              onChange={(e) => setBulkStartNumber(e.target.value)}
              placeholder="101"
              className="w-full px-2.5 py-2 rounded-xl bg-white border border-slate-200 font-bold text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Floor</label>
            <select
              value={bulkFloor}
              onChange={(e) => setBulkFloor(Number(e.target.value))}
              className="w-full px-2.5 py-2 rounded-xl bg-white border border-slate-200 font-semibold text-slate-900"
            >
              <option value={0}>Ground (0)</option>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((fl) => (
                <option key={fl} value={fl}>Floor {fl}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Sharing Type</label>
            <select
              value={bulkSharing}
              onChange={(e) => {
                const nextType = e.target.value as RoomConfigItem["sharingType"];
                setBulkSharing(nextType);
                setBulkBedCount(SHARING_DEFAULT_BEDS[nextType]);
              }}
              className="w-full px-2.5 py-2 rounded-xl bg-white border border-slate-200 font-semibold text-slate-900"
            >
              <option value="SINGLE">Single (Private)</option>
              <option value="DOUBLE">2-Sharing (Double)</option>
              <option value="TRIPLE">3-Sharing (Triple)</option>
              <option value="FOUR_PLUS">4+ Dormitory</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Beds Per Room</label>
            <input
              type="number"
              min={1}
              max={8}
              value={bulkBedCount}
              onChange={(e) => setBulkBedCount(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
              className="w-full px-2.5 py-2 rounded-xl bg-white border border-slate-200 font-bold text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Rent / Bed (₹)</label>
            <input
              type="number"
              min={500}
              value={bulkRent}
              onChange={(e) => setBulkRent(e.target.value)}
              className="w-full px-2.5 py-2 rounded-xl bg-white border border-slate-200 font-bold text-slate-900"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[11px] font-bold text-slate-600">Batch Room Features:</span>
            <label className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer font-semibold transition-colors ${bulkAC ? "bg-sky-600 text-white border-sky-600" : "bg-white text-slate-700 border-slate-200"}`}>
              <input
                type="checkbox"
                checked={bulkAC}
                onChange={(e) => setBulkAC(e.target.checked)}
                className="sr-only"
              />
              <Snowflake className="w-3.5 h-3.5" /> Air Conditioning (AC)
            </label>
            <label className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer font-semibold transition-colors ${bulkBath ? "bg-teal-600 text-white border-teal-600" : "bg-white text-slate-700 border-slate-200"}`}>
              <input
                type="checkbox"
                checked={bulkBath}
                onChange={(e) => setBulkBath(e.target.checked)}
                className="sr-only"
              />
              <Bath className="w-3.5 h-3.5" /> Attached Bath
            </label>
            <label className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer font-semibold transition-colors ${bulkBalcony ? "bg-amber-500 text-white border-amber-500" : "bg-white text-slate-700 border-slate-200"}`}>
              <input
                type="checkbox"
                checked={bulkBalcony}
                onChange={(e) => setBulkBalcony(e.target.checked)}
                className="sr-only"
              />
              <Sun className="w-3.5 h-3.5" /> Balcony
            </label>
            <div className="flex items-center gap-1.5 ml-1">
              <span className="text-[11px] font-bold text-slate-600">Deposit ₹</span>
              <input
                type="number"
                min={0}
                value={bulkDeposit}
                onChange={(e) => setBulkDeposit(e.target.value)}
                className="w-24 px-2 py-1 rounded-lg bg-white border border-slate-200 text-xs font-bold"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleBulkGenerate}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" /> Generate {bulkCount} Room{bulkCount === 1 ? "" : "s"}
          </button>
        </div>

        {bulkFeedback && (
          <div className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl">
            {bulkFeedback}
          </div>
        )}
      </div>

      {/* Individual Room Editor Cards */}
      {rooms.length === 0 ? (
        <div className="p-6 text-center rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 text-xs text-slate-500 space-y-2">
          <div className="font-bold text-slate-700">No rooms added yet</div>
          <p>Use the Quick Batch Room Generator above or click &quot;Add 1 Room&quot; to specify rooms, beds per room, and AC.</p>
        </div>
      ) : (
        <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
          {rooms.map((rm, idx) => (
            <div
              key={`${rm.roomNumber}-${idx}`}
              className={`p-3.5 rounded-2xl border transition-colors ${
                rm.hasAirCondition
                  ? "bg-sky-50/40 border-sky-200"
                  : "bg-white border-slate-200"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-lg bg-slate-900 text-white">
                    Room #{idx + 1}
                  </span>
                  {rm.hasAirCondition && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 border border-sky-200 inline-flex items-center gap-1">
                      <Snowflake className="w-3 h-3" /> AC Room
                    </span>
                  )}
                  <span className="text-[11px] font-semibold text-slate-500">
                    {rm.bedCount} {rm.bedCount === 1 ? "bed" : "beds"} (Bed-A{rm.bedCount > 1 ? `..Bed-${String.fromCharCode(64 + Math.min(26, rm.bedCount))}` : ""})
                  </span>
                </div>

                {rooms.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeRoom(idx)}
                    aria-label={`Remove room ${rm.roomNumber}`}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 hover:bg-rose-50 px-2 py-1 rounded-lg cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remove
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Room No.</label>
                  <input
                    type="text"
                    value={rm.roomNumber}
                    onChange={(e) => updateRoom(idx, { roomNumber: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Floor</label>
                  <select
                    value={rm.floorNumber}
                    onChange={(e) => updateRoom(idx, { floorNumber: Number(e.target.value) })}
                    className="w-full px-2 py-1.5 rounded-lg bg-white border border-slate-200 font-semibold text-slate-800"
                  >
                    <option value={0}>Ground</option>
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((fl) => (
                      <option key={fl} value={fl}>Floor {fl}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Sharing Type</label>
                  <select
                    value={rm.sharingType}
                    onChange={(e) => {
                      const nextSharing = e.target.value as RoomConfigItem["sharingType"];
                      updateRoom(idx, {
                        sharingType: nextSharing,
                        bedCount: SHARING_DEFAULT_BEDS[nextSharing],
                      });
                    }}
                    className="w-full px-2 py-1.5 rounded-lg bg-white border border-slate-200 font-semibold text-slate-800"
                  >
                    <option value="SINGLE">Single</option>
                    <option value="DOUBLE">Double</option>
                    <option value="TRIPLE">Triple</option>
                    <option value="FOUR_PLUS">4+ Sharing</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Beds in Room</label>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={rm.bedCount}
                    onChange={(e) =>
                      updateRoom(idx, {
                        bedCount: Math.max(1, Math.min(8, Number(e.target.value) || 1)),
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Monthly Rent (₹)</label>
                  <input
                    type="number"
                    min={500}
                    value={rm.monthlyRent}
                    onChange={(e) =>
                      updateRoom(idx, { monthlyRent: Math.max(1, Number(e.target.value) || 0) })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-bold text-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Deposit (₹)</label>
                  <input
                    type="number"
                    min={0}
                    value={rm.securityDeposit}
                    onChange={(e) =>
                      updateRoom(idx, { securityDeposit: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-bold text-slate-800"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 mt-2.5 pt-2 border-t border-slate-100 text-[11px]">
                <button
                  type="button"
                  onClick={() => updateRoom(idx, { hasAirCondition: !rm.hasAirCondition })}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition-colors ${
                    rm.hasAirCondition
                      ? "bg-sky-600 text-white border-sky-600"
                      : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  <Snowflake className="w-3 h-3" />
                  {rm.hasAirCondition ? "AC Enabled" : "Non-AC (Click for AC)"}
                </button>
                <button
                  type="button"
                  onClick={() => updateRoom(idx, { hasAttachedBath: !rm.hasAttachedBath })}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition-colors ${
                    rm.hasAttachedBath
                      ? "bg-teal-600 text-white border-teal-600"
                      : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  <Bath className="w-3 h-3" />
                  {rm.hasAttachedBath ? "Attached Bath" : "Common Bath"}
                </button>
                <button
                  type="button"
                  onClick={() => updateRoom(idx, { hasBalcony: !rm.hasBalcony })}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition-colors ${
                    rm.hasBalcony
                      ? "bg-amber-500 text-white border-amber-500"
                      : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  <Sun className="w-3 h-3" />
                  {rm.hasBalcony ? "Balcony Included" : "No Balcony"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
