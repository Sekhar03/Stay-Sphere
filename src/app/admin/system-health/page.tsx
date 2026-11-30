import React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import LiveSystemDiagram from "@/components/admin/LiveSystemDiagram";

export default function AdminSystemHealthPage() {
  return (
    <div className="min-h-screen bg-[#000000] text-slate-100 p-4 sm:p-8">
      <div className="max-w-7xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <Link
            href="/admin?tab=system"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Admin Console
          </Link>
        </div>
        <LiveSystemDiagram />
      </div>
    </div>
  );
}
