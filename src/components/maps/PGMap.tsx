"use client";

import React, { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { MapPin, ExternalLink } from "lucide-react";

const OPENFREEMAP_VECTOR_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const OPENFREEMAP_VECTOR_FALLBACK_STYLE = "https://tiles.openfreemap.org/styles/bright";

interface PGMapProps {
  latitude?: number | null;
  longitude?: number | null;
  name: string;
  address: string;
  city: string;
  heightClass?: string;
}

export default function PGMap({
  latitude,
  longitude,
  name,
  address,
  city,
  heightClass = "h-[320px]",
}: PGMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);

  const hasCoords =
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    (latitude !== 0 || longitude !== 0);

  const safeLat = hasCoords ? latitude! : 20.2961;
  const safeLng = hasCoords ? longitude! : 85.8245;

  const query = hasCoords
    ? `${latitude},${longitude}`
    : encodeURIComponent([name, address, city].filter(Boolean).join(", "));

  const directionsUrl = hasCoords
    ? `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`
    : `https://www.google.com/maps/search/?api=1&query=${query}`;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const mapTilerKey = process.env.NEXT_PUBLIC_MAPTILER_KEY;
    const hasMapTilerKey = Boolean(mapTilerKey && !mapTilerKey.includes("ReplaceWithYours"));
    const primaryStyle = hasMapTilerKey
      ? `https://api.maptiler.com/maps/streets-v2/style.json?key=${mapTilerKey}`
      : OPENFREEMAP_VECTOR_STYLE;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: primaryStyle,
      center: [safeLng, safeLat],
      zoom: 15,
      attributionControl: false,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");
    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution: "OpenFreeMap · OpenStreetMap",
      }),
      "bottom-right"
    );

    let primaryStyleLoaded = false;
    let switchedToFallback = false;
    map.on("style.load", () => {
      primaryStyleLoaded = true;
    });
    map.on("error", (ev: any) => {
      const isStyleFailure = !primaryStyleLoaded && !ev?.sourceId && !ev?.tile;
      if (!isStyleFailure || switchedToFallback) return;
      switchedToFallback = true;
      try {
        map.setStyle(OPENFREEMAP_VECTOR_FALLBACK_STYLE);
      } catch {
        // ignore
      }
    });

    const marker = new maplibregl.Marker({ color: "#0071e3" })
      .setLngLat([safeLng, safeLat])
      .addTo(map);

    mapRef.current = map;
    markerRef.current = marker;

    const timer = window.setTimeout(() => map.resize(), 150);
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => map.resize())
        : null;
    observer?.observe(containerRef.current);

    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
      marker.remove();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapRef.current || !markerRef.current || !hasCoords) return;
    markerRef.current.setLngLat([safeLng, safeLat]);
    mapRef.current.flyTo({ center: [safeLng, safeLat], zoom: 15, duration: 400 });
  }, [hasCoords, safeLat, safeLng]);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
      <div className="p-4 border-b border-slate-200 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <MapPin className="w-4 h-4 text-blue-600" />
          <h4 className="text-xs font-bold text-slate-900">{name} Location</h4>
        </div>
        <a
          href={directionsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-blue-600 hover:text-blue-700 font-semibold flex items-center gap-1.5 transition-colors"
        >
          <span>Open in Google Maps</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>

      <div className={`relative w-full ${heightClass} bg-slate-100`}>
        <div ref={containerRef} className="w-full h-full" style={{ width: "100%", height: "100%" }} />
      </div>

      <div className="p-3 bg-slate-50 text-xs text-slate-600 flex items-center justify-between border-t border-slate-200">
        <span className="truncate mr-4">{[address, city].filter(Boolean).join(", ")}</span>
        <span className="font-mono text-[11px] text-slate-400 shrink-0">
          {hasCoords ? `${Number(latitude).toFixed(4)}, ${Number(longitude).toFixed(4)}` : city}
        </span>
      </div>
    </div>
  );
}
