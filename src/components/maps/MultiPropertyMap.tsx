"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  MapPin,
  LocateFixed,
  Loader2,
  ExternalLink,
  ArrowRight,
  Navigation,
  Crosshair,
} from "lucide-react";
import { estimateCommute } from "@/lib/maps/landmarks";

export interface MapPropertyItem {
  id: string;
  name: string;
  locality?: string | null;
  city: string;
  addressLine1?: string | null;
  startingPrice: number;
  featuredImage?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  genderCategory?: string | null;
  propertyType?: string | null;
}

export type GeolocationStatus =
  | "idle"
  | "requesting"
  | "granted"
  | "denied"
  | "unavailable";

interface MultiPropertyMapProps {
  properties: MapPropertyItem[];
  selectedPropertyId?: string | null;
  onSelectProperty: (property: MapPropertyItem) => void;
  userLocation?: {
    lat: number;
    lng: number;
    accuracy?: number;
    source?: "gps" | "manual";
  } | null;
  locationStatus?: GeolocationStatus;
  onRequestLocation?: () => void;
  onSetCustomLocation?: (lat: number, lng: number) => void;
  heightClass?: string;
}

function hasValidCoords(
  lat?: number | null,
  lng?: number | null
): lat is number {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    (lat !== 0 || lng !== 0)
  );
}

function createPriceIcon(price: number, isSelected: boolean): L.DivIcon {
  const priceText = `₹${Number(price || 0).toLocaleString("en-IN")}`;
  const bg = isSelected ? "#0071e3" : "#ffffff";
  const fg = isSelected ? "#ffffff" : "#0f172a";
  const border = isSelected ? "#005bb5" : "#cbd5e1";
  const pinColor = isSelected ? "#ffffff" : "#ef4444";
  const scale = isSelected ? "scale(1.08)" : "scale(1)";

  return L.divIcon({
    className: "staysphere-price-pin",
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;transform:${scale};transform-origin:bottom center;transition:transform 120ms ease;">
        <button type="button" style="display:inline-flex;align-items:center;gap:4px;padding:4px 8px;border-radius:9999px;background:${bg};color:${fg};border:1.5px solid ${border};font-size:11px;font-weight:700;line-height:1.2;white-space:nowrap;box-shadow:0 4px 12px rgba(15,23,42,0.2);cursor:pointer;">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="${pinColor}" stroke="${pinColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3" fill="${bg}" stroke="none"/></svg>
          <span>${priceText}</span>
        </button>
        <div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:6px solid ${border};margin-top:-1px;"></div>
      </div>`,
    iconSize: [88, 34],
    iconAnchor: [44, 34],
  });
}

export default function MultiPropertyMap({
  properties,
  selectedPropertyId,
  onSelectProperty,
  userLocation,
  locationStatus = "idle",
  onRequestLocation,
  onSetCustomLocation,
  heightClass = "h-[360px] lg:h-[62vh]",
}: MultiPropertyMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const userLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const propertyMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const routeCacheRef = useRef<
    Map<
      string,
      {
        distanceKm: number;
        durationMinutes: number;
        source: string;
        polyline: [number, number][];
      }
    >
  >(new Map());
  const lastBoundsKeyRef = useRef<string>("");
  const lastFittedCoordsRef = useRef<{ lat: number; lng: number; source?: string } | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const prevSelectedIdRef = useRef<string | null>(null);
  const [pickMode, setPickMode] = useState(false);
  const [activeRoute, setActiveRoute] = useState<{
    distanceKm: number;
    durationMinutes: number;
    source: string;
    polyline: [number, number][];
  } | null>(null);
  const pickModeRef = useRef(false);
  pickModeRef.current = pickMode;
  const onSelectRef = useRef(onSelectProperty);
  onSelectRef.current = onSelectProperty;
  const onSetCustomLocationRef = useRef(onSetCustomLocation);
  onSetCustomLocationRef.current = onSetCustomLocation;

  const mappableProperties = useMemo(
    () =>
      properties.filter(
        (p) => hasValidCoords(p.latitude, p.longitude) && typeof p.latitude === "number" && typeof p.longitude === "number"
      ),
    [properties]
  );

  const mappableById = useMemo(
    () => new Map(mappableProperties.map((p) => [p.id, p])),
    [mappableProperties]
  );

  const selectedProperty = useMemo(
    () =>
      (selectedPropertyId ? mappableById.get(selectedPropertyId) : undefined) ||
      mappableProperties[0] ||
      properties[0] ||
      null,
    [mappableById, mappableProperties, properties, selectedPropertyId]
  );
  selectedIdRef.current = selectedProperty?.id ?? null;

  const selectedDistance = useMemo(() => {
    if (
      !userLocation ||
      !selectedProperty ||
      !hasValidCoords(selectedProperty.latitude, selectedProperty.longitude)
    ) {
      return null;
    }
    return estimateCommute(
      userLocation.lat,
      userLocation.lng,
      selectedProperty.latitude!,
      selectedProperty.longitude!
    );
  }, [userLocation, selectedProperty]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [20.2961, 85.8245], // Bhubaneswar fallback center
      zoom: 12,
      zoomControl: true,
      scrollWheelZoom: true,
    });

    const mapTilerKey = process.env.NEXT_PUBLIC_MAPTILER_KEY;
    const hasMapTilerKey = Boolean(mapTilerKey && !mapTilerKey.includes("ReplaceWithYours"));

    // Free-tier Leaflet tiles: MapTiler (when key set) -> CARTO Voyager Retina -> OpenStreetMap fallback
    const primaryLayer = hasMapTilerKey
      ? L.tileLayer(
          `https://api.maptiler.com/maps/streets-v2/256/{z}/{x}/{y}.png?key=${mapTilerKey}`,
          {
            attribution:
              '&copy; <a href="https://www.maptiler.com/copyright/">MapTiler</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
            maxZoom: 20,
          }
        ).addTo(map)
      : L.tileLayer(
          "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
          {
            subdomains: "abcd",
            attribution:
              '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
            maxZoom: 20,
          }
        ).addTo(map);

    // Fallback cleanly to standard OpenStreetMap tiles if primary provider fails or is throttled
    let fellBackToOsm = false;
    primaryLayer.on("tileerror", () => {
      if (fellBackToOsm) return;
      fellBackToOsm = true;
      map.removeLayer(primaryLayer);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 19,
      }).addTo(map);
    });

    const routeLayer = L.layerGroup().addTo(map);
    const layerGroup = L.layerGroup().addTo(map);
    const userLayer = L.layerGroup().addTo(map);
    mapRef.current = map;
    routeLayerRef.current = routeLayer;
    markersLayerRef.current = layerGroup;
    userLayerRef.current = userLayer;

    // Only drop manual pin when the user explicitly toggles Adjust pin mode
    map.on("click", (e: L.LeafletMouseEvent) => {
      if (!pickModeRef.current) return;
      setPickMode(false);
      onSetCustomLocationRef.current?.(e.latlng.lat, e.latlng.lng);
    });

    // Ensure proper tile sizing inside dynamic/flex containers
    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 120);
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => map.invalidateSize())
        : null;
    observer?.observe(containerRef.current);

    return () => {
      window.clearTimeout(resizeTimer);
      observer?.disconnect();
      map.remove();
      mapRef.current = null;
      routeLayerRef.current = null;
      markersLayerRef.current = null;
      userLayerRef.current = null;
    };
  }, []);

  // Re-render property markers ONLY when mappableProperties changes (zero DOM teardown on GPS ticks)
  useEffect(() => {
    const map = mapRef.current;
    const layerGroup = markersLayerRef.current;
    if (!map || !layerGroup) return;

    layerGroup.clearLayers();
    propertyMarkersRef.current.clear();

    mappableProperties.forEach((pg) => {
      const lat = pg.latitude!;
      const lng = pg.longitude!;

      const isSelected = selectedIdRef.current === pg.id;
      const marker = L.marker([lat, lng], {
        icon: createPriceIcon(pg.startingPrice, isSelected),
        zIndexOffset: isSelected ? 800 : 200,
      });

      marker.on("click", (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e);
        onSelectRef.current(pg);
      });

      marker.addTo(layerGroup);
      propertyMarkersRef.current.set(pg.id, marker);
    });
  }, [mappableProperties]);

  // Update ONLY user pin + accuracy halo + bounds fitting in O(1) when userLocation updates
  useEffect(() => {
    const map = mapRef.current;
    const userLayer = userLayerRef.current;
    if (!map || !userLayer) return;

    userLayer.clearLayers();
    const boundsPoints: [number, number][] = mappableProperties.map((pg) => [
      pg.latitude!,
      pg.longitude!,
    ]);

    if (userLocation) {
      const userLatLng: [number, number] = [userLocation.lat, userLocation.lng];
      const haloRadius =
        typeof userLocation.accuracy === "number" && userLocation.accuracy > 0
          ? Math.min(Math.max(userLocation.accuracy, 80), 2500)
          : 500;
      L.circle(userLatLng, {
        radius: haloRadius,
        color: "#0071e3",
        fillColor: "#0071e3",
        fillOpacity: 0.12,
        weight: 1.5,
      }).addTo(userLayer);

      const userIcon = L.divIcon({
        className: "staysphere-user-pin",
        html: `
          <div style="display:flex;flex-direction:column;align-items:center;">
            <span style="padding:2px 8px;border-radius:9999px;background:#0071e3;color:#ffffff;font-size:10px;font-weight:700;line-height:1.2;white-space:nowrap;box-shadow:0 2px 8px rgba(0,113,227,0.45);border:1.5px solid #ffffff;margin-bottom:2px;">You</span>
            <div style="width:15px;height:15px;border-radius:9999px;background:#0071e3;border:3px solid #ffffff;box-shadow:0 0 0 4px rgba(0,113,227,0.22);"></div>
          </div>`,
        iconSize: [44, 36],
        iconAnchor: [22, 29],
      });

      const tooltipText =
        userLocation.source === "manual"
          ? "Your selected location"
          : typeof userLocation.accuracy === "number"
          ? `Your live location (±${Math.round(userLocation.accuracy)}m)`
          : "Your live location";

      L.marker(userLatLng, { icon: userIcon, zIndexOffset: 1000 })
        .bindTooltip(tooltipText, { direction: "top", offset: [0, -24] })
        .addTo(userLayer);
    }

    // Include user location in bounds if reasonably nearby (<= 150km from nearest stay)
    let nearestStayKm = Infinity;
    if (userLocation && boundsPoints.length > 0) {
      nearestStayKm = Math.min(
        ...mappableProperties.map((pg) =>
          estimateCommute(
            userLocation.lat,
            userLocation.lng,
            pg.latitude!,
            pg.longitude!
          ).distanceKm
        )
      );
      if (nearestStayKm <= 150) {
        boundsPoints.push([userLocation.lat, userLocation.lng]);
      }
    } else if (userLocation && boundsPoints.length === 0) {
      boundsPoints.push([userLocation.lat, userLocation.lng]);
    }

    const propsKey = mappableProperties.map((p) => p.id).join(",");
    const prevCoords = lastFittedCoordsRef.current;
    const movedSignificantly = Boolean(
      userLocation &&
        (!prevCoords ||
          prevCoords.source !== userLocation.source ||
          Math.abs(prevCoords.lat - userLocation.lat) > 0.005 ||
          Math.abs(prevCoords.lng - userLocation.lng) > 0.005)
    );
    const shouldRefit = propsKey !== lastBoundsKeyRef.current || movedSignificantly;

    let fitTimer: number | undefined;

    if (shouldRefit) {
      lastBoundsKeyRef.current = propsKey;
      if (userLocation) {
        lastFittedCoordsRef.current = {
          lat: userLocation.lat,
          lng: userLocation.lng,
          source: userLocation.source,
        };
      } else {
        lastFittedCoordsRef.current = null;
      }

      if (userLocation) {
        map.setView([userLocation.lat, userLocation.lng], 14, { animate: true });

        if (mappableProperties.length > 0 && userLocation.source !== "manual" && nearestStayKm <= 150) {
          const combined = L.latLngBounds(boundsPoints);
          fitTimer = window.setTimeout(() => {
            map.fitBounds(combined, {
              padding: [42, 42],
              maxZoom: 14,
              animate: true,
            });
          }, 550);
        }
      } else if (boundsPoints.length === 1) {
        map.setView(boundsPoints[0], 14, { animate: true });
      } else if (boundsPoints.length > 1) {
        map.fitBounds(L.latLngBounds(boundsPoints), {
          padding: [42, 42],
          maxZoom: 14,
          animate: true,
        });
      }
    }

    return () => {
      if (fitTimer) window.clearTimeout(fitTimer);
    };
  }, [mappableProperties, userLocation]);

  // O(1) selected pin update (only previous + current selected markers)
  useEffect(() => {
    const prevId = prevSelectedIdRef.current;
    const nextId = selectedProperty?.id ?? null;

    if (prevId && prevId !== nextId) {
      const prevPg = mappableById.get(prevId);
      const prevMarker = propertyMarkersRef.current.get(prevId);
      if (prevPg && prevMarker) {
        prevMarker.setIcon(createPriceIcon(prevPg.startingPrice, false));
        prevMarker.setZIndexOffset(200);
      }
    }

    if (nextId) {
      const nextPg = mappableById.get(nextId);
      const nextMarker = propertyMarkersRef.current.get(nextId);
      if (nextPg && nextMarker) {
        nextMarker.setIcon(createPriceIcon(nextPg.startingPrice, true));
        nextMarker.setZIndexOffset(800);
      }
    }

    prevSelectedIdRef.current = nextId;
  }, [mappableById, selectedProperty?.id]);

  // Draw real shortest-path road route polyline between userLocation and selectedProperty
  useEffect(() => {
    const routeLayer = routeLayerRef.current;
    if (!routeLayer) return;
    routeLayer.clearLayers();

    if (
      !userLocation ||
      !selectedProperty ||
      !hasValidCoords(selectedProperty.latitude, selectedProperty.longitude)
    ) {
      setActiveRoute(null);
      return;
    }

    const drawPolyline = (pts: [number, number][]) => {
      routeLayer.clearLayers();
      if (pts.length < 2) return;
      L.polyline(pts, {
        color: "#0071e3",
        weight: 4,
        opacity: 0.85,
        lineJoin: "round",
        lineCap: "round",
      }).addTo(routeLayer);
    };

    // Immediate local A* road-graph preview while OSRM/Google Maps street route resolves
    if (selectedDistance?.polyline && selectedDistance.polyline.length >= 2) {
      drawPolyline(selectedDistance.polyline);
    }

    const cacheKey = `${userLocation.lat.toFixed(3)},${userLocation.lng.toFixed(3)}->${selectedProperty.id}`;
    const cached = routeCacheRef.current.get(cacheKey);
    if (cached) {
      setActiveRoute(cached);
      drawPolyline(cached.polyline);
      return;
    }

    const controller = new AbortController();
    fetch("/api/maps/distance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        originLat: userLocation.lat,
        originLng: userLocation.lng,
        destLat: selectedProperty.latitude!,
        destLng: selectedProperty.longitude!,
        mode: "driving",
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (!res?.success || !res?.data) return;
        const routeInfo = {
          distanceKm: Number(res.data.distanceKm),
          durationMinutes: Number(res.data.durationMinutes),
          source: String(res.data.source || "ASTAR_ROAD_GRAPH"),
          polyline: Array.isArray(res.data.polyline) ? res.data.polyline : [],
        };
        routeCacheRef.current.set(cacheKey, routeInfo);
        if (routeCacheRef.current.size > 80) {
          const oldest = routeCacheRef.current.keys().next().value;
          if (oldest) routeCacheRef.current.delete(oldest);
        }
        setActiveRoute(routeInfo);
        drawPolyline(routeInfo.polyline);
      })
      .catch(() => {
        // Keep A* road-graph polyline silently if aborted or offline
      });

    return () => controller.abort();
  }, [userLocation, selectedProperty, selectedDistance]);

  const directionsHref =
    selectedProperty && hasValidCoords(selectedProperty.latitude, selectedProperty.longitude)
      ? userLocation
        ? `https://www.google.com/maps/dir/?api=1&origin=${userLocation.lat},${userLocation.lng}&destination=${selectedProperty.latitude},${selectedProperty.longitude}&travelmode=driving`
        : `https://www.google.com/maps/dir/?api=1&destination=${selectedProperty.latitude},${selectedProperty.longitude}`
      : selectedProperty
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          [selectedProperty.name, selectedProperty.locality, selectedProperty.city]
            .filter(Boolean)
            .join(", ")
        )}`
      : null;

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs relative isolate z-0">
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-white">
        <div className="flex items-center gap-2 min-w-0">
          <MapPin className="w-4 h-4 text-[#0071e3] shrink-0" />
          <div className="min-w-0">
            <h4 className="text-xs font-semibold text-slate-900 truncate">
              {userLocation
                ? `Nearest stays (${mappableProperties.length} pinned)`
                : `${mappableProperties.length} stays on map`}
            </h4>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onSetCustomLocation && (
            <button
              type="button"
              onClick={() => setPickMode((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                pickMode
                  ? "bg-slate-900 border-slate-900 text-white"
                  : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
              title="Click map to place or adjust your location pin"
            >
              <Crosshair className="w-3 h-3" />
              {pickMode ? "Click map..." : "Adjust pin"}
            </button>
          )}
          {onRequestLocation && (
            <button
              type="button"
              onClick={onRequestLocation}
              disabled={locationStatus === "requesting"}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer shrink-0 ${
                locationStatus === "granted"
                  ? "bg-blue-50 border-blue-200 text-[#0071e3]"
                  : locationStatus === "denied"
                  ? "bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100"
                  : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
              }`}
            >
              {locationStatus === "requesting" ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Locating...
                </>
              ) : (
                <>
                  <LocateFixed className="w-3 h-3" />
                  {locationStatus === "granted"
                    ? "Live pin active"
                    : locationStatus === "denied" || locationStatus === "unavailable"
                    ? "Retry location"
                    : "Near me"}
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Interactive Multi-Pin Map Canvas */}
      <div className={`relative w-full ${heightClass} min-h-[340px] bg-slate-100 ${pickMode ? "cursor-crosshair" : ""}`}>
        <div ref={containerRef} className="w-full h-full z-0" style={{ width: "100%", height: "100%" }} />

        {pickMode && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[500] px-3 py-1.5 rounded-full bg-slate-900/90 text-white shadow-md text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap">
            <Crosshair className="w-3.5 h-3.5" />
            Click anywhere on the map to set your pin
          </div>
        )}

        {locationStatus === "requesting" && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[500] px-3 py-1.5 rounded-full bg-white/95 backdrop-blur-md border border-slate-200 shadow-md text-[11px] font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0071e3]" />
            Detecting your location...
          </div>
        )}

        {userLocation && (
          <div className="absolute top-3 right-3 z-[500] flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                mapRef.current?.setView([userLocation.lat, userLocation.lng], 14, {
                  animate: true,
                });
              }}
              className="px-2.5 py-1 rounded-full bg-white/95 hover:bg-white text-[#0071e3] border border-slate-200 shadow-sm text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <LocateFixed className="w-3 h-3" />
              My pin
            </button>
            {mappableProperties.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const pts: [number, number][] = mappableProperties.map((p) => [
                    p.latitude!,
                    p.longitude!,
                  ]);
                  if (pts.length === 1) {
                    mapRef.current?.setView(pts[0], 14, { animate: true });
                  } else {
                    mapRef.current?.fitBounds(L.latLngBounds(pts), {
                      padding: [42, 42],
                      maxZoom: 14,
                      animate: true,
                    });
                  }
                }}
                className="px-2.5 py-1 rounded-full bg-white/95 hover:bg-white text-slate-700 border border-slate-200 shadow-sm text-[11px] font-medium cursor-pointer transition-colors"
              >
                All pins
              </button>
            )}
          </div>
        )}

        {/* Selected Stay Overlay Preview Card */}
        {selectedProperty && (
          <div className="absolute bottom-3 left-3 right-3 z-[500] pointer-events-none">
            <div className="pointer-events-auto bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-xl p-2.5 shadow-lg flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <span className="truncate font-medium">
                    {selectedProperty.locality
                      ? `${selectedProperty.locality}, ${selectedProperty.city}`
                      : selectedProperty.city}
                  </span>
                  {(activeRoute || selectedDistance) && (
                    <span className="inline-flex items-center gap-1 text-[#0071e3] font-semibold shrink-0">
                      <Navigation className="w-2.5 h-2.5" />
                      {(activeRoute ?? selectedDistance)!.distanceKm} km · ~
                      {(activeRoute ?? selectedDistance)!.durationMinutes} min
                      {activeRoute?.source === "OSRM_ROAD_GRAPH"
                        ? " (Road)"
                        : activeRoute?.source === "GOOGLE_MAPS_API"
                        ? " (Google)"
                        : " (A*)"}
                    </span>
                  )}
                </div>
                <p className="text-xs font-semibold text-slate-900 truncate mt-0.5">
                  {selectedProperty.name}
                </p>
                <p className="text-xs font-bold text-slate-900 tabular-nums mt-0.5">
                  ₹{Number(selectedProperty.startingPrice || 0).toLocaleString("en-IN")}
                  <span className="text-[11px] font-normal text-slate-500"> / mo</span>
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {directionsHref && (
                  <a
                    href={directionsHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open directions in Google Maps"
                    className="p-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                <Link
                  href={`/properties/${selectedProperty.id}`}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0071e3] hover:bg-[#0077ed] text-white text-[11px] font-semibold transition-colors"
                >
                  <span>View</span>
                  <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
