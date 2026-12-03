import { useEffect, useRef, useState } from 'react';
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapPin } from 'lucide-react';
import { useFormContext, useWatch } from 'react-hook-form';
import type { FormValues } from '../domain/model';
const markerIcon = L.divIcon({
  className: 'map-marker',
  html: '<span></span>',
  iconSize: [28, 28],
  iconAnchor: [14, 28],
});
function MapInteraction({
  latitude,
  longitude,
  select,
}: {
  latitude: number | null;
  longitude: number | null;
  select: (lat: number, lng: number) => void;
}) {
  const map = useMap();
  useMapEvents({
    click(event) {
      select(event.latlng.lat, event.latlng.lng);
    },
  });
  useEffect(() => {
    if (
      latitude !== null &&
      longitude !== null &&
      Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      Math.abs(latitude) <= 90 &&
      Math.abs(longitude) <= 180
    )
      map.panTo([latitude, longitude]);
  }, [latitude, longitude, map]);
  if (
    latitude === null ||
    longitude === null ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  )
    return null;
  return (
    <Marker
      position={[latitude, longitude]}
      icon={markerIcon}
      draggable
      eventHandlers={{
        dragend: (event) => {
          const position = (event.target as L.Marker).getLatLng();
          select(position.lat, position.lng);
        },
      }}
    />
  );
}
export default function LocationPicker() {
  const {
    control,
    register,
    setValue,
    formState: { errors },
  } = useFormContext<FormValues>();
  const [latitude, longitude] = useWatch({ control, name: ['latitude', 'longitude'] });
  const [tileError, setTileError] = useState(false);
  const tiles = useRef<L.TileLayer>(null);
  const select = (lat: number, lng: number) => {
    setValue('latitude', Number(lat.toFixed(6)), { shouldDirty: true });
    setValue('longitude', Number(lng.toFixed(6)), { shouldDirty: true });
  };
  return (
    <div className="field location-field" data-field="latitude">
      <label>
        Indique en el mapa dónde se realizará la intervención.<span className="required"> *</span>
      </label>
      <p className="field-help">
        Haz clic para ubicar el proyecto. Puedes arrastrar el marcador o ingresar las coordenadas.
      </p>
      <div className="map-frame" aria-label="Mapa de ubicación de la intervención">
        <MapContainer
          center={[6.2442, -75.5812]}
          zoom={13}
          scrollWheelZoom={false}
          style={{ height: '100%', width: '100%' }}
        >
          <TileLayer
            ref={tiles}
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            eventHandlers={{ tileerror: () => setTileError(true) }}
          />
          <MapInteraction latitude={latitude} longitude={longitude} select={select} />
        </MapContainer>
        <div className="map-caption">
          <MapPin size={14} />
          {latitude !== null ? 'Ubicación seleccionada' : 'Selecciona el lugar de intervención'}
        </div>
      </div>
      {tileError && (
        <div className="field-help">
          No se pudieron cargar algunas partes del mapa. Puedes ingresar las coordenadas
          manualmente.{' '}
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setTileError(false);
              tiles.current?.redraw();
            }}
          >
            Reintentar mapa
          </button>
        </div>
      )}
      <div className="coordinate-grid">
        {(['latitude', 'longitude'] as const).map((name, index) => (
          <div key={name}>
            <label htmlFor={name}>{index === 0 ? 'Latitud' : 'Longitud'}</label>
            <input
              id={name}
              type="number"
              step="any"
              min={index === 0 ? -90 : -180}
              max={index === 0 ? 90 : 180}
              aria-required="true"
              value={(index === 0 ? latitude : longitude) ?? ''}
              aria-invalid={Boolean(errors.latitude)}
              aria-describedby={errors.latitude ? 'location-error' : undefined}
              onChange={(e) =>
                setValue(name, e.target.value === '' ? null : Number(e.target.value), {
                  shouldDirty: true,
                })
              }
              placeholder={index === 0 ? '6.244200' : '-75.581200'}
            />
          </div>
        ))}
      </div>
      {errors.latitude && (
        <p id="location-error" className="field-error" role="alert">
          {errors.latitude.message}
        </p>
      )}
      <label htmlFor="address">
        Dirección o referencia del lugar <span className="optional">(opcional)</span>
      </label>
      <input
        id="address"
        {...register('address')}
        placeholder="Ej. Carrera 52 con calle 44, Medellín"
      />
    </div>
  );
}
