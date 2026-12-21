"use client";

import React, { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { MapPin, LocateFixed, Search, Loader2, ExternalLink } from "lucide-react";

const OPENFREEMAP_VECTOR_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const OPENFREEMAP_VECTOR_FALLBACK_STYLE = "https://tiles.openfreemap.org/styles/bright";

interface LocationPickerMapProps {
  latitude: number;
  longitude: number;
  onChange: (lat: number, lng: number) => void;
  onAddressSuggest?: (addr: {
    addressLine1?: string;
    locality?: string;
    city?: string;
    state?: string;
    pincode?: string;
  }) => void;
  label?: string;
  heightClass?: string;
}

function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    (lat !== 0 || lng !== 0)
  );
}

export default function LocationPickerMap({
  latitude,
  longitude,
  onChange,
  onAddressSuggest,
  label = "Click anywhere on the map or drag the pin to set your exact property gate location",
  heightClass = "h-[260px]",
}: LocationPickerMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const onChangeRef = useRef(onChange);
  const onAddressSuggestRef = useRef(onAddressSuggest);
  onChangeRef.current = onChange;
  onAddressSuggestRef.current = onAddressSuggest;

  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const safeLat = isValidLatLng(latitude, longitude) ? latitude : 20.2961;
  const safeLng = isValidLatLng(latitude, longitude) ? longitude : 85.8245;

  const reverseGeocode = async (lat: number, lng: number) => {
    if (!onAddressSuggestRef.current) return;
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&addressdetails=1`,
        { headers: { Accept: "application/json" } }
      );
      if (!res.ok) return;
      const data = await res.json();
      const a = data?.address || {};
      const streetParts = [a.house_number, a.road].filter(Boolean);
      onAddressSuggestRef.current?.({
        addressLine1: streetParts.length > 0 ? streetParts.join(" ") : undefined,
        locality: a.suburb || a.neighbourhood || a.residential || a.village || undefined,
        city: a.city || a.town || a.state_district || undefined,
        state: a.state || undefined,
        pincode: a.postcode || undefined,
      });
    } catch {
      // Non-blocking reverse geocode
    }
  };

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

    const marker = new maplibregl.Marker({
      color: "#0071e3",
      draggable: true,
    })
      .setLngLat([safeLng, safeLat])
      .addTo(map);

    marker.on("dragend", () => {
      const pos = marker.getLngLat();
      const nextLat = Number(pos.lat.toFixed(6));
      const nextLng = Number(pos.lng.toFixed(6));
      onChangeRef.current(nextLat, nextLng);
      setStatusMsg(`Pinned at ${nextLat.toFixed(5)}, ${nextLng.toFixed(5)}`);
      reverseGeocode(nextLat, nextLng);
    });

    map.on("click", (e: maplibregl.MapMouseEvent) => {
      const nextLat = Number(e.lngLat.lat.toFixed(6));
      const nextLng = Number(e.lngLat.lng.toFixed(6));
      marker.setLngLat([nextLng, nextLat]);
      onChangeRef.current(nextLat, nextLng);
      setStatusMsg(`Pinned at ${nextLat.toFixed(5)}, ${nextLng.toFixed(5)}`);
      reverseGeocode(nextLat, nextLng);
    });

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

  // Sync external lat/lng changes (e.g. city presets or manual input) to marker & camera
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker || !isValidLatLng(latitude, longitude)) return;
    const cur = marker.getLngLat();
    if (Math.abs(cur.lat - latitude) > 0.00001 || Math.abs(cur.lng - longitude) > 0.00001) {
      marker.setLngLat([longitude, latitude]);
      map.flyTo({ center: [longitude, latitude], zoom: Math.max(map.getZoom(), 14), duration: 400 });
    }
  }, [latitude, longitude]);

  const handleSearch = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setStatusMsg(null);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&q=${encodeURIComponent(q)}`,
        { headers: { Accept: "application/json" } }
      );
      if (!res.ok) throw new Error("Search failed");
      const items = await res.json();
      if (!Array.isArray(items) || items.length === 0) {
        setStatusMsg("Location not found. Try adding city name or drag the pin.");
        return;
      }
      const nextLat = Number(Number(items[0].lat).toFixed(6));
      const nextLng = Number(Number(items[0].lon).toFixed(6));
      markerRef.current?.setLngLat([nextLng, nextLat]);
      mapRef.current?.flyTo({ center: [nextLng, nextLat], zoom: 16, duration: 500 });
      onChange(nextLat, nextLng);
      setStatusMsg(`Found: ${String(items[0].display_name || "").split(",").slice(0, 2).join(", ")}`);
      reverseGeocode(nextLat, nextLng);
    } catch {
      setStatusMsg("Could not search address right now. You can click/drag on the map.");
    } finally {
      setSearching(false);
    }
  };

  const handleUseMyGps = () => {
    if (!navigator.geolocation) {
      setStatusMsg("Geolocation is not supported by your browser.");
      return;
    }
    setLocating(true);
    setStatusMsg(null);

    const onSuccess = (pos: GeolocationPosition) => {
      const nextLat = Number(pos.coords.latitude.toFixed(6));
      const nextLng = Number(pos.coords.longitude.toFixed(6));
      markerRef.current?.setLngLat([nextLng, nextLat]);
      mapRef.current?.flyTo({ center: [nextLng, nextLat], zoom: 16, duration: 500 });
      onChange(nextLat, nextLng);
      setStatusMsg(`GPS locked (±${Math.round(pos.coords.accuracy)}m)`);
      reverseGeocode(nextLat, nextLng);
      setLocating(false);
    };

    navigator.geolocation.getCurrentPosition(
      onSuccess,
      () => {
        // Fallback to standard-accuracy network/Wi-Fi location if high-accuracy GPS times out on desktop
        navigator.geolocation.getCurrentPosition(
          onSuccess,
          () => {
            setLocating(false);
            setStatusMsg("Location permission denied. Click on the map to set your pin.");
          },
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
        );
      },
      { enableHighAccuracy: true, timeout: 7000, maximumAge: 30000 }
    );
  };

  return (
    <div className="rounded-xl overflow-hidden border border-slate-200 bg-white shadow-xs">
      <div className="p-2.5 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
        <div className="flex items-center gap-1.5 flex-1 min-w-0">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleSearch();
                }
              }}
              placeholder="Search street, landmark, or area (e.g. Patia, Bhubaneswar)"
              className="w-full bg-white border border-slate-200 rounded-lg pl-8 pr-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-blue-500"
            />
          </div>
          <button
            type="button"
            onClick={handleSearch}
            disabled={searching}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold shrink-0 cursor-pointer disabled:opacity-50"
          >
            {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Find"}
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleUseMyGps}
            disabled={locating}
            className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            {locating ? <Loader2 className="w-3 h-3 animate-spin" /> : <LocateFixed className="w-3 h-3" />}
            <span>Use My GPS</span>
          </button>
          <a
            href={`https://www.google.com/maps/search/?api=1&query=${safeLat},${safeLng}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] font-semibold text-blue-600 hover:underline inline-flex items-center gap-1"
          >
            <span>Verify</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      <div className={`relative w-full ${heightClass} bg-slate-100 cursor-crosshair`}>
        <div ref={containerRef} className="w-full h-full" style={{ width: "100%", height: "100%" }} />
      </div>

      <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
        <span className="flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0" />
          <span>{statusMsg || label}</span>
        </span>
        <span className="font-mono font-semibold text-slate-800">
          {safeLat.toFixed(6)}, {safeLng.toFixed(6)}
        </span>
      </div>
    </div>
  );
}
