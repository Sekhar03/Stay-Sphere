"use client";

import React, { useState, useRef } from "react";
import {
  UploadCloud,
  FileText,
  CheckCircle2,
  AlertCircle,
  X,
  Loader2,
  ExternalLink,
} from "lucide-react";
import { compressImage } from "@/lib/media/compress";

interface DocumentUploaderProps {
  label?: string;
  helperText?: string;
  value?: string;
  onChange: (url: string) => void;
  purpose?: "KYC" | "PROPERTY_DOCUMENT" | "AGREEMENT" | "TICKET" | "PROFILE" | "GENERAL";
  accept?: string;
  required?: boolean;
  theme?: "light" | "dark";
}

export default function DocumentUploader({
  label,
  helperText = "PDF, JPG, PNG or WebP up to 15MB",
  value,
  onChange,
  purpose = "KYC",
  accept = ".pdf,image/png,image/jpeg,image/webp,image/heic",
  required = false,
  theme = "light",
}: DocumentUploaderProps) {
  const isDark = theme === "dark";
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleUpload = async (rawFile: File) => {
    setError(null);
    setIsUploading(true);
    setFileName(rawFile.name);

    try {
      let fileToUpload: File = rawFile;
      // Compress large camera photos before hitting serverless 4.5MB payload caps
      if (rawFile.type.startsWith("image/") && rawFile.size > 2.5 * 1024 * 1024) {
        try {
          fileToUpload = await compressImage(rawFile, "KYC");
        } catch {
          fileToUpload = rawFile;
        }
      }

      const formData = new FormData();
      formData.append("file", fileToUpload, fileToUpload.name || rawFile.name);
      formData.append("purpose", purpose);

      const res = await fetch("/api/media/upload", {
        method: "POST",
        body: formData,
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        if (res.status === 413) {
          throw new Error("File exceeds server payload limit (~4MB). Please upload a smaller PDF or photo.");
        }
        throw new Error(data?.error || `Failed to upload document (HTTP ${res.status})`);
      }
      if (!data?.url) {
        throw new Error("Upload completed without a valid file URL.");
      }

      onChange(data.url);
    } catch (err: any) {
      console.error("Document upload error:", err);
      setError(err.message || "Failed to upload document");
      setFileName(null);
    } finally {
      setIsUploading(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleUpload(e.dataTransfer.files[0]);
    }
  };

  const handleRemove = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange("");
    setFileName(null);
    setError(null);
    if (inputRef.current) inputRef.current.value = "";
  };

  return (
    <div className="space-y-1.5">
      {label && (
        <label
          className={`block text-xs font-bold uppercase tracking-wider ${
            isDark ? "text-slate-300" : "text-slate-700"
          }`}
        >
          {label} {required && <span className="text-rose-500">*</span>}
        </label>
      )}

      {/* Hidden file input */}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files[0]) {
            handleUpload(e.target.files[0]);
          }
        }}
      />

      {value ? (
        /* Uploaded state pill / card */
        <div
          className={`flex items-center justify-between p-3 rounded-xl border transition-all ${
            isDark
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : "border-emerald-200 bg-emerald-50/70 text-emerald-900"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                isDark ? "bg-emerald-500/20 text-emerald-300" : "bg-emerald-100 text-emerald-700"
              }`}
            >
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold truncate max-w-[200px] sm:max-w-xs">
                  {fileName || "Document Uploaded ✓"}
                </span>
                <CheckCircle2
                  className={`w-3.5 h-3.5 shrink-0 ${isDark ? "text-emerald-400" : "text-emerald-600"}`}
                />
              </div>
              <a
                href={value}
                target="_blank"
                rel="noreferrer"
                className={`text-[10px] hover:underline flex items-center gap-1 mt-0.5 ${
                  isDark
                    ? "text-emerald-300 hover:text-emerald-100"
                    : "text-emerald-700 hover:text-emerald-900"
                }`}
              >
                <span>View Document</span>
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className={`text-[11px] font-bold px-2 py-1 rounded-lg border cursor-pointer ${
                isDark
                  ? "text-emerald-200 bg-white/5 border-white/10 hover:bg-white/10"
                  : "text-emerald-800 hover:text-emerald-950 bg-white border-emerald-200 shadow-xs hover:bg-emerald-50"
              }`}
            >
              Replace
            </button>
            <button
              type="button"
              onClick={handleRemove}
              className={`p-1 rounded-lg text-rose-500 cursor-pointer ${
                isDark ? "hover:bg-rose-500/15 hover:text-rose-300" : "hover:bg-rose-50 hover:text-rose-700"
              }`}
              title="Remove document"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      ) : (
        /* Dropzone / Upload box */
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => !isUploading && inputRef.current?.click()}
          className={`relative border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-all ${
            isDragging
              ? isDark
                ? "border-rose-500 bg-rose-500/10"
                : "border-blue-500 bg-blue-50/50"
              : isDark
              ? "border-white/15 hover:border-rose-500/50 bg-[#111113] hover:bg-[#18181b]"
              : "border-slate-200 hover:border-blue-400 bg-slate-50/70 hover:bg-slate-50"
          }`}
        >
          {isUploading ? (
            <div className="py-2 flex flex-col items-center justify-center gap-2">
              <Loader2 className={`w-6 h-6 animate-spin ${isDark ? "text-rose-400" : "text-blue-600"}`} />
              <div className={`text-xs font-semibold ${isDark ? "text-slate-200" : "text-slate-700"}`}>
                Uploading {fileName}...
              </div>
              <div className="text-[10px] text-slate-400">Please wait a moment</div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-1.5 py-1">
              <div
                className={`w-9 h-9 rounded-full flex items-center justify-center ${
                  isDark ? "bg-rose-500/10 text-rose-400" : "bg-blue-50 text-blue-600"
                }`}
              >
                <UploadCloud className="w-5 h-5" />
              </div>
              <div className={`text-xs font-medium ${isDark ? "text-slate-200" : "text-slate-700"}`}>
                <span className={`font-bold hover:underline ${isDark ? "text-rose-400" : "text-blue-600"}`}>
                  Click to upload
                </span>{" "}
                or drag and drop
              </div>
              <p className="text-[11px] text-slate-400">{helperText}</p>
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="flex items-center gap-1.5 text-rose-600 text-[11px] pt-1">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
