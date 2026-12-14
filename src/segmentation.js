import {endOfDay, haversineMeters, resolvePlacesChildEntity, startOfDay, toLatLon, toPoint} from "./utils.js";
import {PLACES_CHILD_KEYS, resolveStaySegments} from "./reverse-geocoding.js";
import {resolveActivities} from "./activity.js";

export function segmentTimeline(points, config, zones, activityStates) {
    if (!Array.isArray(points) || points.length === 0) return [];
    const sorted = [...points].sort((a, b) => a.timestamp - b.timestamp);
    const stays = detectStays(sorted, config, activityStates);

    const segments = [];
    let cursor = 0;
    let previousStay = null;

    stays.forEach((stay) => {
        if (cursor < stay.startIndex) {
            const move = buildMoveSegment(sorted.slice(cursor, stay.startIndex + 1), previousStay, stay.start);
            if (move) segments.push(move);
        }
        segments.push(buildStaySegment(stay, zones));
        cursor = stay.endIndex + 1;
        previousStay = {...stay, endpoint: sorted[stay.endIndex]};
    });

    if (cursor < sorted.length) {
        const move = buildMoveSegment(sorted.slice(cursor), previousStay, null);
        if (move) segments.push(move);
    }
    return segments;
}

function filterSpeedOutliers(points, maxSpeed) {
    if (points.length < 3 || maxSpeed === 0) {
        return points;
    }
    const filtered = [points[0]];
    let index = 1;
    while (index < points.length) {
        const a = filtered[filtered.length - 1];
        const b = points[index];
        const c = points[index + 1];

        if (!(b && c && speedBetweenPoints(a, b) > maxSpeed && speedBetweenPoints(a, c) <= maxSpeed)) {
            filtered.push(b);
        }
        index += 1;
    }
    return filtered;
}

function speedBetweenPoints(a, b) {
    const distanceKm = haversineMeters(toLatLon(a), toLatLon(b)) / 1000;
    const durationH = (b.timestamp - a.timestamp) / (60 * 60 * 1000);
    return distanceKm / durationH;
}

function detectStays(points, config, activityStates) {
    const stayRadius = Math.max(10, config.stay_radius_m || 75);
    const minStayMs = Math.max(1, config.min_stay_minutes || 10) * 60000;
    const activityAt = (point) => activityStates.findLast((state) => state.lu * 1000 <= point.timestamp)?.s;

    // How long the person spent inside the stop between `inside` and the neighbouring `outside` point, assuming they
    // covered the rest of the gap at a driving or walking pace.
    const gapCrossingMs = (outside, inside, center) => {
        if (!outside) return 0;
        const gapMs = Math.abs(outside.timestamp - inside.timestamp);
        const driving = activityAt(outside) === "Driving" || activityAt(inside) === "Driving";
        const travelMs = (haversineMeters(toLatLon(outside), center) / (driving ? 13.9 : 1.4)) * 1000;
        return Math.max(0, gapMs - travelMs);
    };

    const stays = [];
    let i = 0;
    while (i < points.length - 1) {
        const cluster = [toLatLon(points[i])];
        let center = toLatLon(points[i]);
        let lastInIndex = i;
        let outlierUsed = false;

        for (let j = i + 1; j < points.length; j += 1) {
            const candidate = toLatLon(points[j]);
            const distance = haversineMeters(center, candidate);
            if (distance <= stayRadius) {
                cluster.push(candidate);
                center = meanCenter(cluster);
                lastInIndex = j;
                outlierUsed = false;
                continue;
            }
            if (!outlierUsed && distance <= stayRadius * 2) {
                outlierUsed = true;
                continue;
            }
            break;
        }

        // Phones report seldom while driving, so the first and last points inside a stop can be minutes away from the
        // actual arrival and departure; estimate both from the distance to the points outside it.
        const arrive = lastInIndex > i
            ? Math.max(+points[i].timestamp - gapCrossingMs(points[i - 1], points[i], center), +(stays.at(-1)?.end ?? 0))
            : +points[i].timestamp;
        const depart = lastInIndex > i
            ? +points[lastInIndex].timestamp + gapCrossingMs(points[lastInIndex + 1], points[lastInIndex], center)
            : +points[lastInIndex].timestamp;
        if (depart - arrive >= minStayMs) {
            stays.push({
                startIndex: i, endIndex: lastInIndex, start: new Date(arrive), end: new Date(depart), center,
                radius: maxDistance(center, cluster),
            });
            i = lastInIndex + 1;
        } else {
            i += 1;
        }
    }
    return stays;
}

function meanCenter(cluster) {
    const sum = cluster.reduce((acc, point) => {
        acc.lat += point.lat;
        acc.lon += point.lon;
        return acc;
    }, {lat: 0, lon: 0},);
    return {lat: sum.lat / cluster.length, lon: sum.lon / cluster.length};
}

function maxDistance(center, cluster) {
    let max = 0;
    for (const point of cluster) {
        const distance = haversineMeters(center, point);
        if (distance > max) max = distance;
    }
    return max;
}

function buildStaySegment(stay, zones) {
    const zone = resolveZone(stay.center, zones);
    return {
        type: "stay", start: stay.start, end: stay.end, durationMs: stay.end - stay.start, center: stay.center,
        radius: stay.radius, zoneName: zone ? zone.name : null, zoneIcon: zone ? zone.icon : null,
    };
}

// A move runs from the previous stay's departure to the next stay's arrival, so the two never overlap.
function buildMoveSegment(points, previousStay, nextStayStart) {
    if (!points || points.length < 2) return null;
    const startPoint = previousStay?.endpoint;
    let distance = 0;
    if (startPoint) distance += haversineMeters(toLatLon(startPoint), toLatLon(points[0]));
    for (let i = 1; i < points.length; i += 1) {
        distance += haversineMeters(toLatLon(points[i - 1]), toLatLon(points[i]));
    }
    const start = previousStay?.end ?? points[0].timestamp;
    const end = nextStayStart ?? points[points.length - 1].timestamp;
    return {
        type: "move", start, end, durationMs: end - start, distanceM: distance,
        points: startPoint ? [startPoint, ...points] : points,
    };
}

function resolveZone(center, zones) {
    if (!Array.isArray(zones)) return null;
    let match = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const zone of zones) {
        const distance = haversineMeters(center, zone);
        if (distance <= zone.radius && distance < bestDistance) {
            match = zone;
            bestDistance = distance;
        }
    }
    return match;
}

function collectZones(hass) {
    if (!hass || !hass.states) return [];
    const states = Object.values(hass.states);
    return states
        .filter((state) => state.entity_id?.startsWith("zone.") && state.attributes?.passive !== true)
        .map((state) => ({
            id: state.entity_id.replace("zone.", ""), name: state.attributes?.friendly_name || state.entity_id,
            icon: state.attributes?.icon || null, lat: Number(state.attributes?.latitude),
            lon: Number(state.attributes?.longitude), radius: Number(state.attributes?.radius) || 100,
        }))
        .filter((zone) => Number.isFinite(zone.lat) && Number.isFinite(zone.lon));
}

export function historyEntityIds(config, hass) {
    const entityIds = config.entities.flatMap(({entity, places_entity, activity_entity}) => [entity, places_entity,
        ...PLACES_CHILD_KEYS.map((key) => resolvePlacesChildEntity(hass, places_entity, key)), activity_entity,]);
    return [...new Set(entityIds.filter(Boolean))];
}

function clampHistoryToDay(states, date) {
    const start = startOfDay(date);
    const end = endOfDay(date);

    const currentDayStates = [];
    let previousState = null;
    let previousTimestamp = null;
    let nextState = null;
    let nextTimestamp = null;

    for (const state of states) {
        const timestamp = state.lu * 1000;
        if (timestamp < start) {
            if (previousTimestamp === null || timestamp > previousTimestamp) {
                previousState = state;
                previousTimestamp = timestamp;
            }
        } else if (timestamp > end) {
            if (nextTimestamp === null || timestamp < nextTimestamp) {
                nextState = state;
                nextTimestamp = timestamp;
            }
        } else {
            currentDayStates.push(state);
        }
    }

    if (previousState) {
        currentDayStates.unshift({...previousState, lu: start / 1000, lc: start / 1000,});
    }
    if (nextState) {
        currentDayStates.push({...nextState, lu: end / 1000, lc: end / 1000,});
    }
    return currentDayStates;
}


export async function getSegmentedTracks(date, config, hass, onQueueUpdate) {
    const historyPadding = 6 * 60 * 60 * 1000;
    const history = await hass.callWS({
        type: "history/history_during_period",
        start_time: new Date(startOfDay(date).getTime() - historyPadding).toISOString(),
        end_time: new Date(endOfDay(date).getTime() + historyPadding).toISOString(),
        entity_ids: historyEntityIds(config, hass), minimal_response: false, no_attributes: false,
        significant_changes_only: false,
    });
    return segmentTracks(history, date, config, hass, onQueueUpdate);
}

export function segmentTracks(history, date, config, hass, onQueueUpdate, previousTracks) {
    const zones = collectZones(hass);
    const dayStates = (entityId) => clampHistoryToDay(history[entityId] ?? [], date);

    return config.entities.map((entry, index) => {
        const entityId = entry.entity;
        const rawPoints = dayStates(entityId).map((state) => toPoint(state)).filter(Boolean)
                                             .filter((p) => p.point[0] !== 0 || p.point[1] !== 0);
        const points = filterSpeedOutliers(rawPoints, config.max_reasonable_speed_kmh);

        const placeEntityId = entry.places_entity || null;
        const activityEntityId = entry.activity_entity || null;
        const placeStates = dayStates(placeEntityId);
        const placesChildStates = Object.fromEntries(PLACES_CHILD_KEYS.map((key) => [key,
            dayStates(resolvePlacesChildEntity(hass, placeEntityId, key))]));

        const activityStates = dayStates(activityEntityId);
        const baseSegments = segmentTimeline(points, config, zones, activityStates);
        resolveStaySegments(baseSegments, placeStates, placesChildStates, config.osm_api_key, onQueueUpdate, previousTracks?.[index].segments);
        const segments = resolveActivities(baseSegments, activityStates, date, config.activity_icon_map, zones);
        return {entityId, placeEntityId, activityEntityId, points, segments};
    });
}
