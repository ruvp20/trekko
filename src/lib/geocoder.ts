export interface GeocodedPlace {
  lat: number;
  lon: number;
  displayName: string;
  country: string;
  precision: "exact" | "city" | "country";
}

export interface CitySuggestion {
  id: string;
  name: string;
  displayName: string;
  subtitle: string;
  country: string;
  lat: number;
  lon: number;
  source: "gazetteer" | "online" | "cache";
}

const GEOCODE_CACHE_KEY = "trekko-geocode-cache-v1";
const SUGGEST_CACHE_KEY = "trekko-city-suggest-v1";

interface GazetteerEntry {
  lat: number;
  lon: number;
  country: string;
  precision?: "city" | "country";
}

// Comprehensive offline gazetteer so PWA remains fast & accurate even without connectivity.
const GAZETTEER: Record<string, GazetteerEntry> = {
  // India
  goa: { lat: 15.2993, lon: 74.124, country: "India" },
  panaji: { lat: 15.4909, lon: 73.8278, country: "India" },
  mumbai: { lat: 19.076, lon: 72.8777, country: "India" },
  delhi: { lat: 28.6139, lon: 77.209, country: "India" },
  "new delhi": { lat: 28.6139, lon: 77.209, country: "India" },
  bengaluru: { lat: 12.9716, lon: 77.5946, country: "India" },
  bangalore: { lat: 12.9716, lon: 77.5946, country: "India" },
  chennai: { lat: 13.0827, lon: 80.2707, country: "India" },
  hyderabad: { lat: 17.385, lon: 78.4867, country: "India" },
  kolkata: { lat: 22.5726, lon: 88.3639, country: "India" },
  pune: { lat: 18.5204, lon: 73.8567, country: "India" },
  ahmedabad: { lat: 23.0225, lon: 72.5714, country: "India" },
  jaipur: { lat: 26.9124, lon: 75.7873, country: "India" },
  udaipur: { lat: 24.5854, lon: 73.7125, country: "India" },
  jodhpur: { lat: 26.2389, lon: 73.0243, country: "India" },
  jaisalmer: { lat: 26.9157, lon: 70.9083, country: "India" },
  pushkar: { lat: 26.4897, lon: 74.5511, country: "India" },
  manali: { lat: 32.2432, lon: 77.1892, country: "India" },
  shimla: { lat: 31.1048, lon: 77.1734, country: "India" },
  kasol: { lat: 32.01, lon: 77.315, country: "India" },
  spiti: { lat: 32.2461, lon: 78.0349, country: "India" },
  dharamshala: { lat: 32.219, lon: 76.3234, country: "India" },
  mcleodganj: { lat: 32.2426, lon: 76.3213, country: "India" },
  ladakh: { lat: 34.1526, lon: 77.5771, country: "India" },
  leh: { lat: 34.1526, lon: 77.5771, country: "India" },
  srinagar: { lat: 34.0837, lon: 74.7973, country: "India" },
  gulmarg: { lat: 34.0484, lon: 74.3805, country: "India" },
  rishikesh: { lat: 30.0869, lon: 78.2676, country: "India" },
  haridwar: { lat: 29.9457, lon: 78.1642, country: "India" },
  nainital: { lat: 29.3919, lon: 79.4542, country: "India" },
  mussoorie: { lat: 30.4598, lon: 78.0644, country: "India" },
  varanasi: { lat: 25.3176, lon: 82.9739, country: "India" },
  agra: { lat: 27.1767, lon: 78.0081, country: "India" },
  amritsar: { lat: 31.634, lon: 74.8723, country: "India" },
  darjeeling: { lat: 27.041, lon: 88.2663, country: "India" },
  gangtok: { lat: 27.3314, lon: 88.6138, country: "India" },
  shillong: { lat: 25.5788, lon: 91.8933, country: "India" },
  guwahati: { lat: 26.1445, lon: 91.7362, country: "India" },
  kerala: { lat: 9.9312, lon: 76.2673, country: "India" },
  kochi: { lat: 9.9312, lon: 76.2673, country: "India" },
  munnar: { lat: 10.0889, lon: 77.0595, country: "India" },
  alleppey: { lat: 9.4981, lon: 76.3388, country: "India" },
  varkala: { lat: 8.7379, lon: 76.7163, country: "India" },
  coorg: { lat: 12.3375, lon: 75.8069, country: "India" },
  ooty: { lat: 11.4102, lon: 76.695, country: "India" },
  kodaikanal: { lat: 10.2381, lon: 77.4892, country: "India" },
  pondicherry: { lat: 11.9416, lon: 79.8083, country: "India" },
  puducherry: { lat: 11.9416, lon: 79.8083, country: "India" },
  hampi: { lat: 15.335, lon: 76.46, country: "India" },
  gokarna: { lat: 14.5479, lon: 74.3188, country: "India" },
  andaman: { lat: 11.6234, lon: 92.7265, country: "India" },
  "port blair": { lat: 11.6234, lon: 92.7265, country: "India" },
  lakshadweep: { lat: 10.5667, lon: 72.6417, country: "India" },
  chandigarh: { lat: 30.7333, lon: 76.7794, country: "India" },
  surat: { lat: 21.1702, lon: 72.8311, country: "India" },
  indore: { lat: 22.7196, lon: 75.8577, country: "India" },
  lucknow: { lat: 26.8467, lon: 80.9462, country: "India" },
  bhopal: { lat: 23.2599, lon: 77.4126, country: "India" },

  // Asia-Pacific
  tokyo: { lat: 35.6762, lon: 139.6503, country: "Japan" },
  kyoto: { lat: 35.0116, lon: 135.7681, country: "Japan" },
  osaka: { lat: 34.6937, lon: 135.5023, country: "Japan" },
  sapporo: { lat: 43.0618, lon: 141.3545, country: "Japan" },
  seoul: { lat: 37.5665, lon: 126.978, country: "South Korea" },
  busan: { lat: 35.1796, lon: 129.0756, country: "South Korea" },
  taipei: { lat: 25.033, lon: 121.5654, country: "Taiwan" },
  "hong kong": { lat: 22.3193, lon: 114.1694, country: "China" },
  beijing: { lat: 39.9042, lon: 116.4074, country: "China" },
  shanghai: { lat: 31.2304, lon: 121.4737, country: "China" },
  bangkok: { lat: 13.7563, lon: 100.5018, country: "Thailand" },
  phuket: { lat: 7.8804, lon: 98.3923, country: "Thailand" },
  "chiang mai": { lat: 18.7883, lon: 98.9853, country: "Thailand" },
  krabi: { lat: 8.0863, lon: 98.9063, country: "Thailand" },
  singapore: { lat: 1.3521, lon: 103.8198, country: "Singapore" },
  "kuala lumpur": { lat: 3.139, lon: 101.6869, country: "Malaysia" },
  bali: { lat: -8.3405, lon: 115.092, country: "Indonesia" },
  ubud: { lat: -8.5069, lon: 115.2625, country: "Indonesia" },
  jakarta: { lat: -6.2088, lon: 106.8456, country: "Indonesia" },
  hanoi: { lat: 21.0278, lon: 105.8342, country: "Vietnam" },
  "ho chi minh": { lat: 10.8231, lon: 106.6297, country: "Vietnam" },
  danang: { lat: 16.0544, lon: 108.2022, country: "Vietnam" },
  "da nang": { lat: 16.0544, lon: 108.2022, country: "Vietnam" },
  manila: { lat: 14.5995, lon: 120.9842, country: "Philippines" },
  kathmandu: { lat: 27.7172, lon: 85.324, country: "Nepal" },
  pokhara: { lat: 28.2096, lon: 83.9856, country: "Nepal" },
  paro: { lat: 27.4286, lon: 89.4167, country: "Bhutan" },
  thimphu: { lat: 27.4728, lon: 89.639, country: "Bhutan" },
  colombo: { lat: 6.9271, lon: 79.8612, country: "Sri Lanka" },
  ella: { lat: 6.8667, lon: 81.0466, country: "Sri Lanka" },
  maldives: { lat: 3.2028, lon: 73.2207, country: "Maldives" },
  male: { lat: 4.1755, lon: 73.5093, country: "Maldives" },
  sydney: { lat: -33.8688, lon: 151.2093, country: "Australia" },
  melbourne: { lat: -37.8136, lon: 144.9631, country: "Australia" },
  brisbane: { lat: -27.4698, lon: 153.0251, country: "Australia" },
  perth: { lat: -31.9505, lon: 115.8605, country: "Australia" },
  auckland: { lat: -36.8509, lon: 174.7645, country: "New Zealand" },
  queenstown: { lat: -45.0312, lon: 168.6626, country: "New Zealand" },

  // Middle East & Africa
  dubai: { lat: 25.2048, lon: 55.2708, country: "UAE" },
  "abu dhabi": { lat: 24.4539, lon: 54.3773, country: "UAE" },
  doha: { lat: 25.2854, lon: 51.531, country: "Qatar" },
  muscat: { lat: 23.588, lon: 58.3829, country: "Oman" },
  petra: { lat: 30.3285, lon: 35.4444, country: "Jordan" },
  amman: { lat: 31.9454, lon: 35.9284, country: "Jordan" },
  cairo: { lat: 30.0444, lon: 31.2357, country: "Egypt" },
  marrakech: { lat: 31.6295, lon: -7.9811, country: "Morocco" },
  casablanca: { lat: 33.5731, lon: -7.5898, country: "Morocco" },
  nairobi: { lat: -1.2921, lon: 36.8219, country: "Kenya" },
  zanzibar: { lat: -6.1659, lon: 39.2026, country: "Tanzania" },
  "cape town": { lat: -33.9249, lon: 18.4241, country: "South Africa" },
  mauritius: { lat: -20.3484, lon: 57.5522, country: "Mauritius" },

  // Europe
  london: { lat: 51.5072, lon: -0.1276, country: "UK" },
  edinburgh: { lat: 55.9533, lon: -3.1883, country: "UK" },
  dublin: { lat: 53.3498, lon: -6.2603, country: "Ireland" },
  paris: { lat: 48.8566, lon: 2.3522, country: "France" },
  nice: { lat: 43.7102, lon: 7.262, country: "France" },
  lisbon: { lat: 38.7223, lon: -9.1393, country: "Portugal" },
  porto: { lat: 41.1579, lon: -8.6291, country: "Portugal" },
  madrid: { lat: 40.4168, lon: -3.7038, country: "Spain" },
  barcelona: { lat: 41.3874, lon: 2.1686, country: "Spain" },
  seville: { lat: 37.3891, lon: -5.9845, country: "Spain" },
  rome: { lat: 41.9028, lon: 12.4964, country: "Italy" },
  milan: { lat: 45.4642, lon: 9.19, country: "Italy" },
  venice: { lat: 45.4408, lon: 12.3155, country: "Italy" },
  florence: { lat: 43.7696, lon: 11.2558, country: "Italy" },
  amalfi: { lat: 40.634, lon: 14.6027, country: "Italy" },
  amsterdam: { lat: 52.3676, lon: 4.9041, country: "Netherlands" },
  brussels: { lat: 50.8503, lon: 4.3517, country: "Belgium" },
  zurich: { lat: 47.3769, lon: 8.5417, country: "Switzerland" },
  geneva: { lat: 46.2044, lon: 6.1432, country: "Switzerland" },
  interlaken: { lat: 46.6863, lon: 7.8632, country: "Switzerland" },
  zermatt: { lat: 46.0207, lon: 7.7491, country: "Switzerland" },
  munich: { lat: 48.1351, lon: 11.582, country: "Germany" },
  berlin: { lat: 52.52, lon: 13.405, country: "Germany" },
  vienna: { lat: 48.2082, lon: 16.3738, country: "Austria" },
  prague: { lat: 50.0755, lon: 14.4378, country: "Czechia" },
  budapest: { lat: 47.4979, lon: 19.0402, country: "Hungary" },
  athens: { lat: 37.9838, lon: 23.7275, country: "Greece" },
  santorini: { lat: 36.3932, lon: 25.4615, country: "Greece" },
  istanbul: { lat: 41.0082, lon: 28.9784, country: "Turkey" },
  cappadocia: { lat: 38.6431, lon: 34.8289, country: "Turkey" },
  reykjavik: { lat: 64.1466, lon: -21.9426, country: "Iceland" },
  oslo: { lat: 59.9139, lon: 10.7522, country: "Norway" },
  bergen: { lat: 60.3913, lon: 5.3221, country: "Norway" },
  stockholm: { lat: 59.3293, lon: 18.0686, country: "Sweden" },
  copenhagen: { lat: 55.6761, lon: 12.5683, country: "Denmark" },
  helsinki: { lat: 60.1699, lon: 24.9384, country: "Finland" },

  // Americas
  "new york": { lat: 40.7128, lon: -74.006, country: "USA" },
  newyork: { lat: 40.7128, lon: -74.006, country: "USA" },
  nyc: { lat: 40.7128, lon: -74.006, country: "USA" },
  "san francisco": { lat: 37.7749, lon: -122.4194, country: "USA" },
  "los angeles": { lat: 34.0522, lon: -118.2437, country: "USA" },
  seattle: { lat: 47.6062, lon: -122.3321, country: "USA" },
  chicago: { lat: 41.8781, lon: -87.6298, country: "USA" },
  miami: { lat: 25.7617, lon: -80.1918, country: "USA" },
  boston: { lat: 42.3601, lon: -71.0589, country: "USA" },
  "las vegas": { lat: 36.1699, lon: -115.1398, country: "USA" },
  hawaii: { lat: 21.3069, lon: -157.8583, country: "USA" },
  honolulu: { lat: 21.3069, lon: -157.8583, country: "USA" },
  toronto: { lat: 43.6532, lon: -79.3832, country: "Canada" },
  vancouver: { lat: 49.2827, lon: -123.1207, country: "Canada" },
  montreal: { lat: 45.5017, lon: -73.5673, country: "Canada" },
  banff: { lat: 51.1784, lon: -115.5708, country: "Canada" },
  "mexico city": { lat: 19.4326, lon: -99.1332, country: "Mexico" },
  cancun: { lat: 21.1619, lon: -86.8515, country: "Mexico" },
  "rio de janeiro": { lat: -22.9068, lon: -43.1729, country: "Brazil" },
  "sao paulo": { lat: -23.5505, lon: -46.6333, country: "Brazil" },
  "buenos aires": { lat: -34.6037, lon: -58.3816, country: "Argentina" },
  cusco: { lat: -13.5319, lon: -71.9675, country: "Peru" },
  "machu picchu": { lat: -13.1631, lon: -72.545, country: "Peru" },
  lima: { lat: -12.0464, lon: -77.0428, country: "Peru" },
  santiago: { lat: -33.4489, lon: -70.6693, country: "Chile" },

  // Country centroids (lower priority than specific city matches)
  india: { lat: 20.5937, lon: 78.9629, country: "India", precision: "country" },
  japan: { lat: 36.2048, lon: 138.2529, country: "Japan", precision: "country" },
  thailand: { lat: 15.87, lon: 100.9925, country: "Thailand", precision: "country" },
  indonesia: { lat: -0.7893, lon: 113.9213, country: "Indonesia", precision: "country" },
  vietnam: { lat: 14.0583, lon: 108.2772, country: "Vietnam", precision: "country" },
  france: { lat: 46.2276, lon: 2.2137, country: "France", precision: "country" },
  italy: { lat: 41.8719, lon: 12.5674, country: "Italy", precision: "country" },
  spain: { lat: 40.4637, lon: -3.7492, country: "Spain", precision: "country" },
  switzerland: { lat: 46.8182, lon: 8.2275, country: "Switzerland", precision: "country" },
  iceland: { lat: 64.9631, lon: -19.0208, country: "Iceland", precision: "country" },
  norway: { lat: 60.472, lon: 8.4689, country: "Norway", precision: "country" },
  uk: { lat: 55.3781, lon: -3.436, country: "UK", precision: "country" },
  "united kingdom": { lat: 55.3781, lon: -3.436, country: "UK", precision: "country" },
  usa: { lat: 39.8283, lon: -98.5795, country: "USA", precision: "country" },
  "united states": { lat: 39.8283, lon: -98.5795, country: "USA", precision: "country" },
  canada: { lat: 56.1304, lon: -106.3468, country: "Canada", precision: "country" },
  australia: { lat: -25.2744, lon: 133.7751, country: "Australia", precision: "country" },
  "new zealand": { lat: -40.9006, lon: 174.886, country: "New Zealand", precision: "country" },
  greece: { lat: 39.0742, lon: 21.8243, country: "Greece", precision: "country" },
  turkey: { lat: 38.9637, lon: 35.2433, country: "Turkey", precision: "country" },
  egypt: { lat: 26.8206, lon: 30.8025, country: "Egypt", precision: "country" },
  brazil: { lat: -14.235, lon: -51.9253, country: "Brazil", precision: "country" },
  peru: { lat: -9.19, lon: -75.0152, country: "Peru", precision: "country" },
  mexico: { lat: 23.6345, lon: -102.5528, country: "Mexico", precision: "country" },
  nepal: { lat: 28.3949, lon: 84.124, country: "Nepal", precision: "country" },
  bhutan: { lat: 27.5142, lon: 90.4336, country: "Bhutan", precision: "country" },
};

function readCache(): Record<string, GeocodedPlace> {
  try {
    const raw = window.localStorage.getItem(GEOCODE_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, GeocodedPlace>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeCache(key: string, value: GeocodedPlace): void {
  try {
    const cache = readCache();
    cache[key] = value;
    window.localStorage.setItem(GEOCODE_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota errors
  }
}

function normalizeKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

function parseDirectLatLon(raw: string): GeocodedPlace | null {
  const m = raw.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return null;
  }
  return {
    lat,
    lon,
    displayName: `${lat.toFixed(2)}, ${lon.toFixed(2)}`,
    country: "",
    precision: "exact",
  };
}

/**
 * Synchronous best-effort resolver using direct lat/lon, runtime cache, and built-in gazetteer.
 * Never returns random/fabricated coordinates.
 */
export function resolvePlaceSync(raw: string): GeocodedPlace | null {
  const clean = normalizeKey(raw);
  if (!clean || clean === "home") return null;

  const direct = parseDirectLatLon(raw);
  if (direct) return direct;

  const cached = readCache()[clean];
  if (cached) return cached;

  const parts = clean
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  // First try exact city/token match before country centroids
  for (const part of parts) {
    const entry = GAZETTEER[part];
    if (entry && entry.precision !== "country") {
      return {
        lat: entry.lat,
        lon: entry.lon,
        displayName: raw.trim(),
        country: entry.country,
        precision: "city",
      };
    }
  }

  for (const [key, entry] of Object.entries(GAZETTEER)) {
    if (entry.precision === "country") continue;
    const regex = new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    if (regex.test(clean)) {
      return {
        lat: entry.lat,
        lon: entry.lon,
        displayName: raw.trim(),
        country: entry.country,
        precision: "city",
      };
    }
  }

  // Country-level match as offline fallback
  for (const part of parts) {
    const entry = GAZETTEER[part];
    if (entry) {
      return {
        lat: entry.lat,
        lon: entry.lon,
        displayName: raw.trim(),
        country: entry.country,
        precision: entry.precision ?? "country",
      };
    }
  }

  return null;
}

interface OpenMeteoGeoResult {
  name?: string;
  latitude?: number;
  longitude?: number;
  country?: string;
  admin1?: string;
}

/**
 * Runtime geocoder using Open-Meteo Geocoding API + OpenStreetMap Nominatim fallback,
 * persisted locally for offline reuse.
 */
export async function resolvePlaceAsync(
  raw: string,
  signal?: AbortSignal
): Promise<GeocodedPlace | null> {
  const clean = normalizeKey(raw);
  if (!clean || clean === "home") return null;

  const sync = resolvePlaceSync(raw);
  if (sync && (sync.precision === "exact" || sync.precision === "city")) {
    return sync;
  }

  const parts = raw
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  const cityQuery = parts[0] ?? raw.trim();
  const countryHint = parts.length > 1 ? parts[parts.length - 1].toLowerCase() : "";

  try {
    const omUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityQuery)}&count=6&language=en&format=json`;
    const res = await fetch(omUrl, { signal });
    if (res.ok) {
      const data = (await res.json()) as { results?: OpenMeteoGeoResult[] };
      const list = data.results ?? [];
      const match =
        (countryHint
          ? list.find(
              (r) =>
                r.country?.toLowerCase().includes(countryHint) ||
                r.admin1?.toLowerCase().includes(countryHint)
            )
          : undefined) ?? list[0];
      if (
        match &&
        typeof match.latitude === "number" &&
        typeof match.longitude === "number"
      ) {
        const resolved: GeocodedPlace = {
          lat: match.latitude,
          lon: match.longitude,
          displayName: [match.name, match.country].filter(Boolean).join(", "),
          country: match.country ?? "",
          precision: "exact",
        };
        writeCache(clean, resolved);
        return resolved;
      }
    }
  } catch {
    // Fallback to Nominatim or offline gazetteer
  }

  try {
    const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(raw.trim())}`;
    const res = await fetch(nomUrl, {
      signal,
      headers: { Accept: "application/json" },
    });
    if (res.ok) {
      const list = (await res.json()) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
      }>;
      const hit = list[0];
      const lat = hit?.lat ? Number(hit.lat) : NaN;
      const lon = hit?.lon ? Number(hit.lon) : NaN;
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        const segments = (hit.display_name ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const resolved: GeocodedPlace = {
          lat,
          lon,
          displayName: raw.trim(),
          country: segments[segments.length - 1] ?? "",
          precision: "exact",
        };
        writeCache(clean, resolved);
        return resolved;
      }
    }
  } catch {
    // Offline fallback below
  }

  return sync;
}

const POPULAR_CITIES = [
  "goa",
  "mumbai",
  "new delhi",
  "bengaluru",
  "udaipur",
  "manali",
  "jaipur",
  "tokyo",
  "paris",
  "dubai",
  "london",
  "bali",
  "zermatt",
  "singapore",
];

function toCityTitle(raw: string): string {
  return raw
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function readSuggestCache(): Record<string, CitySuggestion[]> {
  try {
    const raw = window.localStorage.getItem(SUGGEST_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CitySuggestion[]>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeSuggestCache(key: string, items: CitySuggestion[]): void {
  try {
    const cache = readSuggestCache();
    cache[key] = items.slice(0, 10);
    const keys = Object.keys(cache);
    if (keys.length > 80) {
      delete cache[keys[0]];
    }
    window.localStorage.setItem(SUGGEST_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota errors
  }
}

export function cacheResolvedPlace(label: string, place: GeocodedPlace): void {
  const clean = normalizeKey(label);
  if (!clean) return;
  writeCache(clean, place);
}

/**
 * Returns instant city suggestions from cached global lookups + the built-in gazetteer.
 */
export function searchOfflineCities(query: string, limit = 8): CitySuggestion[] {
  const clean = normalizeKey(query);

  if (!clean) {
    return POPULAR_CITIES.slice(0, limit)
      .map((key): CitySuggestion | null => {
        const entry = GAZETTEER[key];
        if (!entry) return null;
        const name = toCityTitle(key);
        return {
          id: `gz-${key}`,
          name,
          displayName: `${name}, ${entry.country}`,
          subtitle: entry.country,
          country: entry.country,
          lat: entry.lat,
          lon: entry.lon,
          source: "gazetteer",
        };
      })
      .filter((x): x is CitySuggestion => Boolean(x));
  }

  const results: CitySuggestion[] = [];
  const seen = new Set<string>();
  const addItem = (item: CitySuggestion) => {
    const sig = `${item.name.toLowerCase()}|${item.country.toLowerCase()}`;
    if (seen.has(sig)) return;
    seen.add(sig);
    results.push(item);
  };

  // Cached exact query or prefix queries first
  const cachedMap = readSuggestCache();
  if (cachedMap[clean]) {
    for (const item of cachedMap[clean]) {
      addItem({ ...item, source: "cache" });
    }
  }
  for (const [key, place] of Object.entries(readCache())) {
    if (key.includes(clean)) {
      const name = place.displayName.split(",")[0]?.trim() || toCityTitle(key);
      addItem({
        id: `gc-${key}`,
        name,
        displayName: place.displayName,
        subtitle: place.country || "Saved destination",
        country: place.country,
        lat: place.lat,
        lon: place.lon,
        source: "cache",
      });
    }
  }

  const scored: { score: number; item: CitySuggestion }[] = [];
  for (const [key, entry] of Object.entries(GAZETTEER)) {
    if (entry.precision === "country" && clean.length < 3) continue;
    const countryLower = entry.country.toLowerCase();
    let score = 0;
    if (key === clean) score = 100;
    else if (key.startsWith(clean)) score = entry.precision === "country" ? 65 : 85;
    else if (key.includes(clean)) score = entry.precision === "country" ? 45 : 65;
    else if (countryLower.startsWith(clean)) score = 40;
    else if (countryLower.includes(clean)) score = 25;
    if (score === 0) continue;

    const name = toCityTitle(key);
    scored.push({
      score,
      item: {
        id: `gz-${key}`,
        name,
        displayName: entry.precision === "country" ? name : `${name}, ${entry.country}`,
        subtitle: entry.precision === "country" ? "Country / Region" : entry.country,
        country: entry.country,
        lat: entry.lat,
        lon: entry.lon,
        source: "gazetteer",
      },
    });
  }

  scored
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
    .forEach((s) => addItem(s.item));

  return results.slice(0, limit);
}

/**
 * Fetches worldwide city suggestions via Open-Meteo Geocoding API (all cities, towns,
 * and regions worldwide) and merges cleanly with offline gazetteer results.
 */
export async function searchCitySuggestions(
  query: string,
  signal?: AbortSignal,
  limit = 10
): Promise<CitySuggestion[]> {
  const clean = normalizeKey(query);
  const offline = searchOfflineCities(query, limit);
  if (clean.length < 2) return offline;
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return offline;
  }

  const cachedMap = readSuggestCache();
  if (cachedMap[clean] && cachedMap[clean].length > 0) {
    const merged = [...cachedMap[clean], ...offline];
    const dedup = new Map<string, CitySuggestion>();
    for (const item of merged) {
      const sig = `${item.name.toLowerCase()}|${item.country.toLowerCase()}|${item.lat.toFixed(1)}`;
      if (!dedup.has(sig)) dedup.set(sig, item);
    }
    return Array.from(dedup.values()).slice(0, limit);
  }

  const cityQuery = query.split(",")[0]?.trim() || query.trim();
  const countryFilter = query.includes(",")
    ? query.split(",").slice(1).join(",").trim().toLowerCase()
    : "";

  const remoteResults: CitySuggestion[] = [];
  try {
    const omUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityQuery)}&count=12&language=en&format=json`;
    const res = await fetch(omUrl, { signal });
    if (res.ok) {
      const data = (await res.json()) as { results?: OpenMeteoGeoResult[] };
      for (const hit of data.results ?? []) {
        if (
          !hit.name ||
          typeof hit.latitude !== "number" ||
          typeof hit.longitude !== "number"
        ) {
          continue;
        }
        const subParts = [hit.admin1, hit.country].filter(
          (p): p is string => Boolean(p && p.trim() && p.trim() !== hit.name)
        );
        const subtitle = subParts.join(", ") || hit.country || "Location";
        const displayName = hit.country
          ? `${hit.name}, ${hit.country}`
          : hit.name;
        if (
          countryFilter &&
          !displayName.toLowerCase().includes(countryFilter) &&
          !subtitle.toLowerCase().includes(countryFilter)
        ) {
          continue;
        }
        remoteResults.push({
          id: `om-${hit.name}-${hit.latitude.toFixed(3)}-${hit.longitude.toFixed(3)}`,
          name: hit.name,
          displayName,
          subtitle,
          country: hit.country ?? "",
          lat: hit.latitude,
          lon: hit.longitude,
          source: "online",
        });
      }
    }
  } catch {
    // Fallback gracefully to offline results
  }

  if (remoteResults.length > 0) {
    writeSuggestCache(clean, remoteResults);
  }

  const combined = new Map<string, CitySuggestion>();
  for (const item of [...remoteResults, ...offline]) {
    const sig = `${item.name.toLowerCase()}|${item.country.toLowerCase()}|${item.lat.toFixed(1)}`;
    if (!combined.has(sig)) combined.set(sig, item);
  }
  return Array.from(combined.values()).slice(0, limit);
}
