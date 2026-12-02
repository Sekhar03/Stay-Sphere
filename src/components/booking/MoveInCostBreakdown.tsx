"use client";

import React from "react";
import { ShieldCheck, Info } from "lucide-react";

interface MoveInCostBreakdownProps {
  monthlyRent: number;
  securityDeposit: number;
  tokenAmount?: number;
  sharingType?: string;
  foodIncluded?: boolean;
}

function formatSharingLabel(sharingType?: string): string {
  if (!sharingType) return "Room";
  const cleaned = sharingType
    .replace(/_/g, " ")
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
  const lower = cleaned.toLowerCase();
  if (lower.includes("sharing") || lower === "room") return cleaned;
  return `${cleaned} sharing`;
}

export default function MoveInCostBreakdown({
  monthlyRent,
  securityDeposit,
  tokenAmount = 2000,
  sharingType,
}: MoveInCostBreakdownProps) {
  const totalMoveIn = monthlyRent + securityDeposit;
  const remainingAtCheckin = Math.max(0, totalMoveIn - tokenAmount);
  const sharingLabel = formatSharingLabel(sharingType);

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3.5">
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80">
        <h4 className="text-xs font-semibold text-slate-900">
          Move-in breakdown
        </h4>
        <span className="text-[11px] font-medium text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded-md">
          Zero brokerage
        </span>
      </div>

      <div className="space-y-2 text-xs">
        <div className="flex items-center justify-between gap-3">
          <span className="text-slate-600">
            First month rent ({sharingLabel})
          </span>
          <span className="font-medium text-slate-900 tabular-nums shrink-0">
            ₹{monthlyRent?.toLocaleString("en-IN")}
          </span>
        </div>

        <div className="flex items-center justify-between gap-3">
          <span className="text-slate-600 inline-flex items-center gap-1.5">
            <span>Refundable deposit</span>
            <span
              title="100% refundable upon move-out subject to notice period"
              className="text-slate-400 hover:text-slate-600 cursor-help inline-flex items-center"
            >
              <Info className="w-3.5 h-3.5" />
            </span>
          </span>
          <span className="font-medium text-slate-900 tabular-nums shrink-0">
            ₹{securityDeposit?.toLocaleString("en-IN")}
          </span>
        </div>

        <div className="flex items-center justify-between gap-3">
          <span className="text-slate-600">Brokerage &amp; platform fee</span>
          <span className="font-medium text-slate-900 tabular-nums shrink-0">₹0</span>
        </div>

        <div className="pt-2.5 border-t border-slate-200 flex items-center justify-between gap-3">
          <span className="font-semibold text-slate-900">Total move-in cost</span>
          <span className="text-sm font-semibold text-slate-900 tabular-nums shrink-0">
            ₹{totalMoveIn?.toLocaleString("en-IN")}
          </span>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-1.5">
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="font-semibold text-slate-900">Due today to reserve</span>
          <span className="font-bold text-[#0071e3] tabular-nums shrink-0">
            ₹{tokenAmount.toLocaleString("en-IN")}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 text-[11px] text-slate-500">
          <span>Balance on possession</span>
          <span className="font-medium text-slate-700 tabular-nums shrink-0">
            ₹{remainingAtCheckin.toLocaleString("en-IN")}
          </span>
        </div>
      </div>

      <div className="flex items-start gap-2 text-[11px] text-slate-500 leading-snug">
        <ShieldCheck className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
        <span>Deposit protected under StaySphere resident agreement</span>
      </div>
    </div>
  );
}
