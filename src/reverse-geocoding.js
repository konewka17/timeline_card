import {sleep} from "./utils.js";

const UNKNOWN_LOCATION = "Unknown location";
const LOADING_LOCATION = "Loading address...";
const PERSISTENT_CACHE_KEY = "location_timeline_reverse_geocode_cache_v1";
const MAX_PERSISTENT_CACHE_ENTRIES = 300;

// Attributes that only Places v2 puts on the main sensor. Places v3 moved all of them
// to child sensors, leaving the main sensor with just coordinates.
const V2_ADDRESS_ATTRIBUTES = ["place_name", "street", "street_number", "city", "formatted_address", "formatted_place", "devicetracker_entityid"];

// A single display-option field rendered raw by Places: an OSM token (`not_home`, `house`,
// `secondary`, `charging_station`) or a bare house number (`13`, `2a`).
const RAW_OPTION_TOKEN = /^([a-z][a-z0-9]*(_[a-z0-9]+)*|\d+[a-z]?)$/;

// Places appends this when its `show_time` option is on, swapping the time for a date
// once the state is over a day old. Both forms are plain f-strings in the integration,
// never translated, so matching `since` literally is safe. Same pattern as Places' own
// `helpers.clear_since_from_state`; the `[:/]` class is what covers the date form.
const SINCE_SUFFIX = /\s*\(since \d\d[:/]\d\d\)$/;

// Places v3 child sensors, matched by translation_key. All but place_name and city are disabled by default.
export const PLACES_CHILD_KEYS = ["place_name", "street", "street_number", "postal_code", "city"];

let reverseGeocodingConfig = {
    nominatim_reverse_url: "https://nominatim.openstreetmap.org/reverse",
    request_interval_ms: 1000,
};
const queuedRequests = [];
let queuedSegments = new WeakSet();
let queueRunning = false;
let lastRequestAt = 0;
let queueSession = 0;
const persistentCache = loadPersistentCache();
// Google answers by rounded coordinate and keeps its own persistent cache in the integration; these only spare
// repeat websocket calls across renders.
const googleLookups = new Map();
const googlePlaces = new Map();

export function clearReverseGeocodingQueue() {
    queueSession += 1;

    const callbacks = new Set();
    for (const request of queuedRequests) {
        request.segment.placeName = UNKNOWN_LOCATION;
        request.segment.reverseGeocoding = null;
        callbacks.add(request.onUpdate);
    }

    queuedRequests.length = 0;
    queuedSegments = new WeakSet();

    for (const callback of callbacks) {
        callback();
    }
}

export function resolveStaySegments(
    segments, placeStates, placesChildStates, osmApiKey, onUpdate, previousSegments, hass,
) {
    const intervals = buildPlaceIntervals(placeStates, placesChildStates);
    const resolveLocally = (segment) => resolveFromHistory(segment, intervals, osmApiKey, onUpdate, previousSegments);

    for (const segment of segments) {
        if (segment.type !== "stay" || segment.zoneName) continue;
        if (!hass) {
            resolveLocally(segment);
            continue;
        }

        // The center of an ongoing stay drifts with every point; ask Google once per stay.
        const previous = previousSegments?.find((other) => other.type === "stay" && other.googlePlace !== undefined
            && +other.start === +segment.start);
        const key = `${segment.center.lat.toFixed(4)},${segment.center.lon.toFixed(4)}`;
        const known = previous ? previous.googlePlace : googlePlaces.get(key);
        if (known !== undefined) {
            applyGooglePlace(segment, known, resolveLocally);
            continue;
        }

        segment.placeName = LOADING_LOCATION;
        lookupGooglePlace(hass, segment.center, key).then((place) => {
            applyGooglePlace(segment, place, resolveLocally);
            onUpdate();
        });
    }
}

function applyGooglePlace(segment, place, resolveLocally) {
    segment.googlePlace = place;
    if (!place) {
        resolveLocally(segment);
        return;
    }
    segment.placeName = place.name;
    segment.placeAddress = place.address;
}

function lookupGooglePlace(hass, center, key) {
    if (!googleLookups.has(key)) {
        const request = hass.callWS({type: "google_places/nearby", latitude: center.lat, longitude: center.lon})
            // A missing integration or a failed lookup leaves the stay to the other sources for this session.
            .catch(() => null)
            .then((place) => {
                googlePlaces.set(key, place);
                return place;
            });
        googleLookups.set(key, request);
    }
    return googleLookups.get(key);
}

function resolveFromHistory(segment, intervals, osmApiKey, onUpdate, previousSegments) {
    const place = pickPlace(intervals, segment.start, segment.end);
    if (place) {
        segment.placeName = place.name;
        segment.placeAddress = place.address;
        return;
    }

    // The center of an ongoing stay drifts with every point; name it once.
    const previous = previousSegments?.find((other) => other.type === "stay" && other.reverseGeocoding
        && +other.start === +segment.start);
    if (previous) {
        applyNominatimResult(segment, previous.placeName, previous.reverseGeocoding);
        return;
    }

    const segmentKey = toPersistentCacheKey(segment);
    const cached = persistentCache.get(segmentKey);
    if (cached?.placeName === UNKNOWN_LOCATION) {
        persistentCache.delete(segmentKey);
    } else if (cached?.placeName) {
        applyNominatimResult(segment, cached.placeName, cached.reverseGeocoding);
        return;
    }

    if (osmApiKey) {
        segment.placeName = LOADING_LOCATION;
        enqueueReverseLookup(segment, segmentKey, osmApiKey, onUpdate);
        return;
    }

    segment.placeName = UNKNOWN_LOCATION;
}

function applyNominatimResult(segment, name, result) {
    segment.placeName = name;
    segment.reverseGeocoding = result;
    const geocoding = result?.features?.[0]?.properties?.geocoding;
    segment.placeAddress = geocoding?.name
        ? formatAddress(geocoding.street, geocoding.housenumber, geocoding.postcode, geocoding.city)
        : null;
}

function enqueueReverseLookup(segment, segmentKey, osmApiKey, onUpdate) {
    if (queuedSegments.has(segment)) return;
    queuedSegments.add(segment);
    queuedRequests.push({segment, segmentKey, osmApiKey, onUpdate, retriesLeft: 3});
    processQueue();
}

async function processQueue() {
    if (queueRunning) return;
    queueRunning = true;
    const sessionAtStart = queueSession;

    try {
        while (queuedRequests.length && sessionAtStart === queueSession) {
            const waitMs = reverseGeocodingConfig.request_interval_ms - (Date.now() - lastRequestAt);
            if (waitMs > 0) await sleep(waitMs);

            const request = queuedRequests.shift();
            if (!request) continue;
            lastRequestAt = Date.now();
            await resolveQueuedRequest(request, sessionAtStart);
        }
    } finally {
        queueRunning = false;
    }
}

async function resolveQueuedRequest(request, sessionAtStart) {
    if (!request) return;
    const {segment, segmentKey, osmApiKey, onUpdate, retriesLeft} = request;
    if (sessionAtStart !== queueSession) return;
    let name = UNKNOWN_LOCATION;
    let result = null;

    try {
        const url = new URL(reverseGeocodingConfig.nominatim_reverse_url);
        url.searchParams.set("format", "geocodejson");
        url.searchParams.set("lat", String(segment.center.lat));
        url.searchParams.set("lon", String(segment.center.lon));
        url.searchParams.set("email", osmApiKey);

        const response = await fetch(url.toString());

        if (!response.ok) {
            if (retriesLeft > 0) {
                queuedRequests.push({...request, retriesLeft: retriesLeft - 1});
                return;
            }
        } else {
            result = await response.json();
            const features = result.features?.[0]?.properties?.geocoding || {};
            const houseNumber = features.housenumber ? ` ${features.housenumber}` : "";
            const formatted_address = features.street ? `${features.street}${houseNumber}, ${features.city}` : null;
            const formatted_locality = features.locality ? `${features.locality}, ${features.city}` : null;
            name = features.name || formatted_address || formatted_locality || features.label || UNKNOWN_LOCATION;
        }
    } catch (error) {
        if (retriesLeft > 0) {
            queuedRequests.push({...request, retriesLeft: retriesLeft - 1});
            return;
        }
    }

    if (sessionAtStart !== queueSession) return;

    queuedSegments.delete(segment);
    applyNominatimResult(segment, name, result);
    if (name !== UNKNOWN_LOCATION) {
        setPersistentCache(segmentKey, segment.placeName, segment.reverseGeocoding);
    }
    onUpdate();
}

// Places refreshes all its sensors at once, so each change yields one consistent name and address.
function buildPlaceIntervals(placeStates, placesChildStates) {
    const series = {place: placeStates, ...placesChildStates};
    const times = [...new Set(Object.values(series).flat().map((state) => state.lu))].sort((a, b) => a - b);
    return times.map((time, index) => {
        const value = (key, toValue = childSensorValue) => {
            const state = series[key].findLast((other) => other.lu <= time);
            return state ? toValue(state) : null;
        };
        return {
            start: time * 1000,
            end: (times[index + 1] ?? Infinity) * 1000,
            // v3 main sensor state = display-options string; child sensor wins.
            name: value("place_name") || value("place", placeDisplayName),
            address: formatAddress(value("street"), value("street_number"), value("postal_code"), value("city")),
        };
    });
}

function pickPlace(intervals, start, end) {
    const durations = new Map();
    for (const interval of intervals) {
        const overlapMs = Math.min(end, interval.end) - Math.max(start, interval.start);
        if (overlapMs <= 0 || !interval.name) continue;
        const key = `${interval.name}|${interval.address}`;
        durations.set(key, {interval, ms: (durations.get(key)?.ms || 0) + overlapMs});
    }
    return [...durations.values()].reduce((best, entry) => (entry.ms > (best?.ms || 0) ? entry : best), null)?.interval;
}

function formatAddress(street, streetNumber, postalCode, city) {
    if (!street) return null;
    return [[street, streetNumber].filter(Boolean).join(" "), [postalCode, city].filter(Boolean).join(" ")]
        .filter(Boolean).join(", ");
}

function placeDisplayName(state) {
    const attrs = state.a || {};
    // Stripped up front so both branches are free of it: `show_time` is a Places option,
    // not a v3 one, so a v2 sensor falling through to its state carries the suffix too.
    const sensorState = stripSinceSuffix(state.s);

    if (V2_ADDRESS_ATTRIBUTES.some((key) => attrs[key])) {
        const streetAddress = [attrs.street, attrs.street_number].filter(Boolean).join(" ");
        const formatted_address = streetAddress ? [streetAddress, attrs.city].filter(Boolean).join(", ") : null;
        return attrs.place_name || formatted_address || sensorState || attrs.formatted_address || null;
    }

    // Places v3: no address attributes left, so the state is whatever the user's display
    // options render. With `formatted_place` that is a readable name, but a plain field
    // list yields raw OSM tokens ("not_home, house, 13, Beatrixstraat"), which must not be
    // shown as an address — fall through to the place_name sensor or reverse geocoding.
    return cleanDisplayOptionsState(sensorState);
}

function stripSinceSuffix(value) {
    if (typeof value !== "string") return value;
    return value.trim().replace(SINCE_SUFFIX, "");
}

function cleanDisplayOptionsState(value) {
    const text = normalizeSensorState(value);
    if (!text || looksLikeRawDisplayOptions(text)) return null;
    return text.split(",").map((part) => part.trim()).filter(Boolean).join(", ");
}

function looksLikeRawDisplayOptions(name) {
    const parts = String(name).split(",").map((part) => part.trim()).filter(Boolean);
    return !parts.length || parts.some((part) => RAW_OPTION_TOKEN.test(part));
}

function childSensorValue(state) {
    return normalizeSensorState(state.s);
}

function normalizeSensorState(value) {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text || text === "unknown" || text === "unavailable" || text === "none") return null;
    return text;
}

function toPersistentCacheKey(segment) {
    const lat = Number(segment?.center?.lat);
    const lon = Number(segment?.center?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return `${lat.toFixed(5)},${lon.toFixed(5)}`;
}

function loadPersistentCache() {
    try {
        const raw = localStorage.getItem(PERSISTENT_CACHE_KEY);
        if (!raw) return new Map();
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return new Map();
        // Drop entries cached before raw Places v3 display-options strings were rejected,
        // otherwise those names keep being served from the cache forever.
        return new Map(parsed.filter(([, value]) => !looksLikeRawDisplayOptions(value?.placeName || "")));
    } catch {
        return new Map();
    }
}

function setPersistentCache(key, placeName, reverseGeocoding) {
    if (!key) return;
    persistentCache.set(key, {placeName, reverseGeocoding});

    while (persistentCache.size > MAX_PERSISTENT_CACHE_ENTRIES) {
        const firstKey = persistentCache.keys().next().value;
        if (firstKey === undefined) break;
        persistentCache.delete(firstKey);
    }

    try {
        localStorage.setItem(PERSISTENT_CACHE_KEY, JSON.stringify([...persistentCache.entries()]));
    } catch {
        // ignore storage errors
    }
}

export function clearPersistentCache() {
    localStorage.removeItem(PERSISTENT_CACHE_KEY);
    googleLookups.clear();
    googlePlaces.clear();
}
