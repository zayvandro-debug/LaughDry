import React, { useEffect, useRef } from 'react';

interface AttendanceMapProps {
  lat: number;
  lng: number;
  branchLat: number;
  branchLng: number;
  radiusMeters?: number;
}

export default function AttendanceMap({
  lat,
  lng,
  branchLat,
  branchLng,
  radiusMeters = 2000
}: AttendanceMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);

  const safeRadius = Number.isFinite(radiusMeters) && radiusMeters > 0 ? radiusMeters : 2000;
  const formattedRadius =
    safeRadius >= 1000
      ? `${Number((safeRadius / 1000).toFixed(1))} KM`
      : `${Math.round(safeRadius)} M`;

  useEffect(() => {
    const hasValidCoords =
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      Number.isFinite(branchLat) &&
      Number.isFinite(branchLng);
    if (!hasValidCoords) return;

    let isMounted = true;
    let checkLInterval: ReturnType<typeof setInterval> | null = null;
    let pollAttempts = 0;
    const MAX_POLL_ATTEMPTS = 50; // 5 seconds max

    const initMapInstance = (L: any) => {
      if (!isMounted || !mapContainerRef.current) return;
      try {
        if (!mapRef.current) {
          mapRef.current = L.map(mapContainerRef.current, {
            zoomControl: false,
            attributionControl: false
          }).setView([lat, lng], 13);

          L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 18,
          }).addTo(mapRef.current);
        } else {
          mapRef.current.eachLayer((layer: any) => {
            if (layer instanceof L.Marker || layer instanceof L.Circle) {
              mapRef.current.removeLayer(layer);
            }
          });
        }

        const map = mapRef.current;

        const zoneColor = '#4f46e5';
        L.circle([branchLat, branchLng], {
          color: zoneColor,
          fillColor: '#818cf8',
          fillOpacity: 0.15,
          radius: safeRadius,
          weight: 1.5,
          dashArray: '5, 5'
        }).addTo(map);

        const branchMarker = L.marker([branchLat, branchLng]).addTo(map)
          .bindPopup(`<div style="font-family: sans-serif; font-size: 11px;"><strong style="color: #4f46e5;">Outlet Laundry</strong><br/>Koordinat Pusat Geofence</div>`);

        const employeeMarker = L.marker([lat, lng]).addTo(map)
          .bindPopup(`<div style="font-family: sans-serif; font-size: 11px;"><strong style="color: #64748b;">Lokasi Anda</strong><br/>Presensi Disini</div>`);

        const bounds = L.featureGroup([branchMarker, employeeMarker]).getBounds();
        map.fitBounds(bounds.pad(0.2));
      } catch (error) {
        console.error("Failed to render Leaflet map:", error);
      }
    };

    const loadLeaflet = () => {
      const globalL = (window as any).L;
      if (globalL) {
        initMapInstance(globalL);
        return;
      }

      if (!document.getElementById('leaflet-css-link')) {
        const link = document.createElement('link');
        link.id = 'leaflet-css-link';
        link.rel = 'stylesheet';
        link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
        link.crossOrigin = 'anonymous';
        document.head.appendChild(link);
      }

      if (!document.getElementById('leaflet-js-script')) {
        const script = document.createElement('script');
        script.id = 'leaflet-js-script';
        script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
        script.crossOrigin = 'anonymous';
        script.onload = () => {
          const loadedL = (window as any).L;
          if (loadedL && isMounted) {
            initMapInstance(loadedL);
          }
        };
        script.onerror = (e) => {
          console.error("Dynamic Leaflet loader script failed:", e);
        };
        document.head.appendChild(script);
      } else {
        checkLInterval = setInterval(() => {
          pollAttempts += 1;
          const polledL = (window as any).L;
          if (polledL) {
            if (checkLInterval) clearInterval(checkLInterval);
            if (isMounted) {
              initMapInstance(polledL);
            }
          } else if (pollAttempts >= MAX_POLL_ATTEMPTS) {
            if (checkLInterval) clearInterval(checkLInterval);
          }
        }, 100);
      }
    };

    loadLeaflet();

    return () => {
      isMounted = false;
      if (checkLInterval) clearInterval(checkLInterval);
      if (mapRef.current) {
        try {
          mapRef.current.remove();
        } catch (err) {
          console.warn('Leaflet cleanup skipped:', err);
        }
        mapRef.current = null;
      }
    };
  }, [lat, lng, branchLat, branchLng, safeRadius]);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-black uppercase text-slate-500 tracking-wider">Peta Visualisasi Radius Presensi (Leaflet Live)</span>
        <div className="flex items-center gap-1.5">
          <span className="inline-block w-2 h-2 rounded-full bg-indigo-500 animate-pulse"></span>
          <span className="text-[10px] font-bold text-indigo-600">Batas Toleransi: {formattedRadius}</span>
        </div>
      </div>
      <div className="relative rounded-2xl overflow-hidden border border-slate-200 shadow-sm bg-slate-100">
        <div ref={mapContainerRef} className="h-[210px] w-full" id="attendance-leaflet-view" />
        <div className="absolute bottom-2.5 left-2.5 bg-white/95 backdrop-blur-xs px-2.5 py-1 rounded-xl text-[9px] font-mono leading-none text-slate-800 font-extrabold border border-indigo-150 shadow-sm z-[1000] flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
          <span>Real-time GPS Tracking</span>
        </div>
      </div>
    </div>
  );
}
