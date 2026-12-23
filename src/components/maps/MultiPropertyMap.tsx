"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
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

export interface MapBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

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
  onSearchThisArea?: (bounds: MapBounds) => void;
  isAreaFiltered?: boolean;
  onClearAreaFilter?: () => void;
  heightClass?: string;
}

const OPENFREEMAP_VECTOR_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const OPENFREEMAP_VECTOR_FALLBACK_STYLE = "https://tiles.openfreemap.org/styles/bright";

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

function buildCircleFeatureCollection(
  lng: number,
  lat: number,
  radiusMeters: number
): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  const points = 40;
  const earthRadius = 6378137;
  const latRad = (lat * Math.PI) / 180;
  const dLat = (radiusMeters / earthRadius) * (180 / Math.PI);
  const dLng =
    (radiusMeters / (earthRadius * Math.max(0.1, Math.cos(latRad)))) *
    (180 / Math.PI);

  const coordinates: [number, number][] = [];
  for (let i = 0; i <= points; i++) {
    const theta = (i / points) * 2 * Math.PI;
    coordinates.push([
      lng + dLng * Math.cos(theta),
      lat + dLat * Math.sin(theta),
    ]);
  }

  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "Polygon",
          coordinates: [coordinates],
        },
      },
    ],
  };
}

function buildRouteFeatureCollection(
  pts: [number, number][]
): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  if (pts.length < 2) {
    return { type: "FeatureCollection", features: [] };
  }
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          coordinates: pts.map(([lat, lng]) => [lng, lat]),
        },
      },
    ],
  };
}

function buildPricePinHtml(price: number, isSelected: boolean): string {
  const priceText = `₹${Number(price || 0).toLocaleString("en-IN")}`;
  const bg = isSelected ? "#0071e3" : "#ffffff";
  const fg = isSelected ? "#ffffff" : "#0f172a";
  const border = isSelected ? "#005bb5" : "#cbd5e1";
  const pinColor = isSelected ? "#ffffff" : "#ef4444";
  const scale = isSelected ? "scale(1.08)" : "scale(1)";

  return `
    <div style="display:flex;flex-direction:column;align-items:center;transform:${scale};transform-origin:bottom center;transition:transform 120ms ease;">
      <button type="button" style="display:inline-flex;align-items:center;gap:4px;padding:4px 8px;border-radius:9999px;background:${bg};color:${fg};border:1.5px solid ${border};font-size:11px;font-weight:700;line-height:1.2;white-space:nowrap;box-shadow:0 4px 12px rgba(15,23,42,0.2);cursor:pointer;">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="${pinColor}" stroke="${pinColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3" fill="${bg}" stroke="none"/></svg>
        <span>${priceText}</span>
      </button>
      <div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:6px solid ${border};margin-top:-1px;"></div>
    </div>`;
}

function buildUserPinHtml(): string {
  return `
    <div style="display:flex;flex-direction:column;align-items:center;">
      <span style="padding:2px 8px;border-radius:9999px;background:#0071e3;color:#ffffff;font-size:10px;font-weight:700;line-height:1.2;white-space:nowrap;box-shadow:0 2px 8px rgba(0,113,227,0.45);border:1.5px solid #ffffff;margin-bottom:2px;">You</span>
      <div style="width:15px;height:15px;border-radius:9999px;background:#0071e3;border:3px solid #ffffff;box-shadow:0 0 0 4px rgba(0,113,227,0.22);"></div>
    </div>`;
}

export default function MultiPropertyMap({
  properties,
  selectedPropertyId,
  onSelectProperty,
  userLocation,
  locationStatus = "idle",
  onRequestLocation,
  onSetCustomLocation,
  onSearchThisArea,
  isAreaFiltered = false,
  onClearAreaFilter,
  heightClass = "h-[360px] lg:h-[62vh]",
}: MultiPropertyMapProps) {
  const [mapMoved, setMapMoved] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const propertyMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const accuracyGeoRef = useRef<GeoJSON.FeatureCollection<GeoJSON.Polygon>>({
    type: "FeatureCollection",
    features: [],
  });
  const routeGeoRef = useRef<GeoJSON.FeatureCollection<GeoJSON.LineString>>({
    type: "FeatureCollection",
    features: [],
  });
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
  const [mapError, setMapError] = useState(false);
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
        (p) =>
          hasValidCoords(p.latitude, p.longitude) &&
          typeof p.latitude === "number" &&
          typeof p.longitude === "number"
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

  // Ensure GeoJSON overlay sources/layers exist on whichever style is loaded
  const syncOverlayLayers = (map: maplibregl.Map) => {
    if (!map.getStyle()) return;

    if (!map.getSource("staysphere-user-accuracy")) {
      map.addSource("staysphere-user-accuracy", {
        type: "geojson",
        data: accuracyGeoRef.current,
      });
      map.addLayer({
        id: "staysphere-user-accuracy-fill",
        type: "fill",
        source: "staysphere-user-accuracy",
        paint: {
          "fill-color": "#0071e3",
          "fill-opacity": 0.12,
        },
      });
      map.addLayer({
        id: "staysphere-user-accuracy-line",
        type: "line",
        source: "staysphere-user-accuracy",
        paint: {
          "line-color": "#0071e3",
          "line-width": 1.5,
          "line-opacity": 0.5,
        },
      });
    } else {
      const src = map.getSource("staysphere-user-accuracy") as maplibregl.GeoJSONSource | undefined;
      src?.setData(accuracyGeoRef.current);
    }

    if (!map.getSource("staysphere-commute-route")) {
      map.addSource("staysphere-commute-route", {
        type: "geojson",
        data: routeGeoRef.current,
      });
      map.addLayer({
        id: "staysphere-commute-route-line",
        type: "line",
        source: "staysphere-commute-route",
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": "#0071e3",
          "line-width": 4,
          "line-opacity": 0.85,
        },
      });
    } else {
      const src = map.getSource("staysphere-commute-route") as maplibregl.GeoJSONSource | undefined;
      src?.setData(routeGeoRef.current);
    }
  };

  // Initialize MapLibre GL vector map once (zero API keys, zero PNG tile dependencies)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const mapTilerKey = process.env.NEXT_PUBLIC_MAPTILER_KEY;
    const hasMapTilerKey = Boolean(
      mapTilerKey && !mapTilerKey.includes("ReplaceWithYours")
    );
    const primaryStyle = hasMapTilerKey
      ? `https://api.maptiler.com/maps/streets-v2/style.json?key=${mapTilerKey}`
      : OPENFREEMAP_VECTOR_STYLE;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: primaryStyle,
        center: [85.8245, 20.2961], // [lng, lat] Bhubaneswar fallback center
        zoom: 12,
        attributionControl: false,
      });
    } catch {
      setMapError(true);
      return;
    }

    map.addControl(
      new maplibregl.NavigationControl({ showCompass: false }),
      "top-left"
    );
    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution: "OpenFreeMap · OpenStreetMap contributors",
      }),
      "bottom-right"
    );

    let primaryStyleLoaded = false;
    let switchedToFallbackStyle = false;
    map.on("style.load", () => {
      primaryStyleLoaded = true;
      syncOverlayLayers(map);
    });

    map.on("error", (ev: any) => {
      // Ignore transient tile/source aborts during pan/zoom; only swap vector style if the style JSON itself fails
      const isStyleLoadFailure = !primaryStyleLoaded && !ev?.sourceId && !ev?.tile;
      if (!isStyleLoadFailure || switchedToFallbackStyle) return;
      switchedToFallbackStyle = true;
      try {
        map.setStyle(OPENFREEMAP_VECTOR_FALLBACK_STYLE);
      } catch {
        // Keep markers visible even if style swap throws during unmount
      }
    });

    map.on("click", (e: maplibregl.MapMouseEvent) => {
      if (!pickModeRef.current) return;
      setPickMode(false);
      onSetCustomLocationRef.current?.(e.lngLat.lat, e.lngLat.lng);
    });

    map.on("dragend", () => setMapMoved(true));
    map.on("zoomend", (e: any) => {
      if (e?.originalEvent) setMapMoved(true);
    });

    mapRef.current = map;

    const resizeTimer = window.setTimeout(() => map.resize(), 120);
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => map.resize())
        : null;
    observer?.observe(containerRef.current);

    return () => {
      window.clearTimeout(resizeTimer);
      observer?.disconnect();
      propertyMarkersRef.current.forEach((m) => m.remove());
      propertyMarkersRef.current.clear();
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Re-render property price markers when mappableProperties change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    propertyMarkersRef.current.forEach((m) => m.remove());
    propertyMarkersRef.current.clear();

    mappableProperties.forEach((pg) => {
      const lat = pg.latitude!;
      const lng = pg.longitude!;
      const isSelected = selectedIdRef.current === pg.id;

      const el = document.createElement("div");
      el.className = "staysphere-price-pin";
      el.style.zIndex = isSelected ? "20" : "5";
      el.innerHTML = buildPricePinHtml(pg.startingPrice, isSelected);
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onSelectRef.current(pg);
      });

      const marker = new maplibregl.Marker({
        element: el,
        anchor: "bottom",
      })
        .setLngLat([lng, lat])
        .addTo(map);

      propertyMarkersRef.current.set(pg.id, marker);
    });
  }, [mappableProperties]);

  // Update ONLY user pin + accuracy halo + bounds fitting when userLocation updates
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    userMarkerRef.current?.remove();
    userMarkerRef.current = null;

    const boundsPoints: [number, number][] = mappableProperties.map((pg) => [
      pg.longitude!,
      pg.latitude!,
    ]);

    if (userLocation) {
      const haloRadius =
        typeof userLocation.accuracy === "number" && userLocation.accuracy > 0
          ? Math.min(Math.max(userLocation.accuracy, 80), 2500)
          : 500;

      accuracyGeoRef.current = buildCircleFeatureCollection(
        userLocation.lng,
        userLocation.lat,
        haloRadius
      );

      const userEl = document.createElement("div");
      userEl.className = "staysphere-user-pin";
      userEl.style.zIndex = "30";
      userEl.title =
        userLocation.source === "manual"
          ? "Your selected location"
          : typeof userLocation.accuracy === "number"
          ? `Your live location (±${Math.round(userLocation.accuracy)}m)`
          : "Your live location";
      userEl.innerHTML = buildUserPinHtml();

      userMarkerRef.current = new maplibregl.Marker({
        element: userEl,
        anchor: "bottom",
      })
        .setLngLat([userLocation.lng, userLocation.lat])
        .addTo(map);
    } else {
      accuracyGeoRef.current = { type: "FeatureCollection", features: [] };
    }

    if (map.isStyleLoaded()) {
      const src = map.getSource("staysphere-user-accuracy") as maplibregl.GeoJSONSource | undefined;
      src?.setData(accuracyGeoRef.current);
    }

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
        boundsPoints.push([userLocation.lng, userLocation.lat]);
      }
    } else if (userLocation && boundsPoints.length === 0) {
      boundsPoints.push([userLocation.lng, userLocation.lat]);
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
        map.flyTo({
          center: [userLocation.lng, userLocation.lat],
          zoom: 14,
          duration: 450,
        });

        if (mappableProperties.length > 0 && userLocation.source !== "manual" && nearestStayKm <= 150) {
          const bounds = new maplibregl.LngLatBounds();
          boundsPoints.forEach((pt) => bounds.extend(pt));
          fitTimer = window.setTimeout(() => {
            map.fitBounds(bounds, {
              padding: 48,
              maxZoom: 14,
              duration: 500,
            });
          }, 550);
        }
      } else if (boundsPoints.length === 1) {
        map.flyTo({ center: boundsPoints[0], zoom: 14, duration: 450 });
      } else if (boundsPoints.length > 1) {
        const bounds = new maplibregl.LngLatBounds();
        boundsPoints.forEach((pt) => bounds.extend(pt));
        map.fitBounds(bounds, {
          padding: 48,
          maxZoom: 14,
          duration: 450,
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
        const el = prevMarker.getElement();
        el.style.zIndex = "5";
        el.innerHTML = buildPricePinHtml(prevPg.startingPrice, false);
      }
    }

    if (nextId) {
      const nextPg = mappableById.get(nextId);
      const nextMarker = propertyMarkersRef.current.get(nextId);
      if (nextPg && nextMarker) {
        const el = nextMarker.getElement();
        el.style.zIndex = "20";
        el.innerHTML = buildPricePinHtml(nextPg.startingPrice, true);
      }
    }

    prevSelectedIdRef.current = nextId;
  }, [mappableById, selectedProperty?.id]);

  // Draw real shortest-path road route polyline between userLocation and selectedProperty
  useEffect(() => {
    const map = mapRef.current;
    const updateRouteSource = (pts: [number, number][]) => {
      routeGeoRef.current = buildRouteFeatureCollection(pts);
      if (map && map.isStyleLoaded()) {
        const src = map.getSource("staysphere-commute-route") as maplibregl.GeoJSONSource | undefined;
        src?.setData(routeGeoRef.current);
      }
    };

    if (
      !userLocation ||
      !selectedProperty ||
      !hasValidCoords(selectedProperty.latitude, selectedProperty.longitude)
    ) {
      setActiveRoute(null);
      updateRouteSource([]);
      return;
    }

    // Immediate local A* road-graph preview while OSRM/Google Maps street route resolves
    if (selectedDistance?.polyline && selectedDistance.polyline.length >= 2) {
      updateRouteSource(selectedDistance.polyline);
    }

    const cacheKey = `${userLocation.lat.toFixed(3)},${userLocation.lng.toFixed(3)}->${selectedProperty.id}`;
    const cached = routeCacheRef.current.get(cacheKey);
    if (cached) {
      setActiveRoute(cached);
      updateRouteSource(cached.polyline);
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
      .then(async (res) => {
        if (!res?.success || !res?.data) return;
        let routeInfo = {
          distanceKm: Number(res.data.distanceKm),
          durationMinutes: Number(res.data.durationMinutes),
          source: String(res.data.source || "ASTAR_ROAD_GRAPH"),
          polyline: Array.isArray(res.data.polyline) ? res.data.polyline : [],
        };

        // If server fell back to coarse local graph / geodesic line, try browser-side OSRM road geometry
        if (
          routeInfo.source !== "OSRM_ROAD_GRAPH" &&
          routeInfo.polyline.length <= 20
        ) {
          try {
            const osrmRes = await fetch(
              `https://router.project-osrm.org/route/v1/driving/${userLocation.lng},${userLocation.lat};${selectedProperty.longitude},${selectedProperty.latitude}?overview=full&geometries=geojson`,
              { signal: controller.signal }
            );
            if (osrmRes.ok) {
              const osrmData = await osrmRes.json();
              const r0 = osrmData?.routes?.[0];
              if (osrmData?.code === "Ok" && Array.isArray(r0?.geometry?.coordinates)) {
                routeInfo = {
                  distanceKm: parseFloat((Number(r0.distance ?? 0) / 1000).toFixed(1)),
                  durationMinutes: Math.max(1, Math.ceil(Number(r0.duration ?? 0) / 60)),
                  source: "OSRM_ROAD_GRAPH",
                  polyline: r0.geometry.coordinates.map(([lng, lat]: [number, number]) => [
                    lat,
                    lng,
                  ]),
                };
              }
            }
          } catch {
            // keep existing routeInfo
          }
        }

        if (routeInfo.source === "OSRM_ROAD_GRAPH" || routeInfo.source === "GOOGLE_MAPS_API") {
          routeCacheRef.current.set(cacheKey, routeInfo);
          if (routeCacheRef.current.size > 80) {
            const oldest = routeCacheRef.current.keys().next().value;
            if (oldest) routeCacheRef.current.delete(oldest);
          }
        }
        setActiveRoute(routeInfo);
        updateRouteSource(routeInfo.polyline);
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

      {/* Interactive Multi-Pin Vector Map Canvas */}
      <div className={`relative w-full ${heightClass} min-h-[340px] bg-slate-100 ${pickMode ? "cursor-crosshair" : ""}`}>
        {mapError ? (
          <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-xs text-slate-500 gap-2">
            <MapPin className="w-6 h-6 text-slate-400" />
            <p className="font-semibold text-slate-700">Interactive map preview unavailable on this device.</p>
            <p>Select any stay card to inspect exact address and directions.</p>
          </div>
        ) : (
          <div ref={containerRef} className="w-full h-full z-0" style={{ width: "100%", height: "100%" }} />
        )}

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

        {!mapError && onSearchThisArea && (mapMoved || isAreaFiltered) && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[500] flex items-center gap-1.5">
            {mapMoved && (
              <button
                type="button"
                onClick={() => {
                  const b = mapRef.current?.getBounds();
                  if (!b) return;
                  setMapMoved(false);
                  onSearchThisArea({
                    north: b.getNorth(),
                    south: b.getSouth(),
                    east: b.getEast(),
                    west: b.getWest(),
                  });
                }}
                className="px-3 py-1.5 rounded-full bg-slate-900/95 hover:bg-slate-900 text-white shadow-md text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <MapPin className="w-3 h-3" />
                Search this area
              </button>
            )}
            {isAreaFiltered && onClearAreaFilter && (
              <button
                type="button"
                onClick={() => {
                  setMapMoved(false);
                  onClearAreaFilter();
                }}
                className="px-2.5 py-1.5 rounded-full bg-white/95 hover:bg-white text-slate-700 border border-slate-200 shadow-md text-[11px] font-semibold cursor-pointer transition-colors"
              >
                Reset area
              </button>
            )}
          </div>
        )}

        {userLocation && !mapError && (
          <div className="absolute top-3 right-3 z-[500] flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                mapRef.current?.flyTo({
                  center: [userLocation.lng, userLocation.lat],
                  zoom: 14,
                  duration: 450,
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
                    p.longitude!,
                    p.latitude!,
                  ]);
                  if (pts.length === 1) {
                    mapRef.current?.flyTo({ center: pts[0], zoom: 14, duration: 450 });
                  } else {
                    const bounds = new maplibregl.LngLatBounds();
                    pts.forEach((pt) => bounds.extend(pt));
                    mapRef.current?.fitBounds(bounds, {
                      padding: 48,
                      maxZoom: 14,
                      duration: 450,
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
