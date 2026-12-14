import {segmentTracks} from "../src/segmentation.js";

export const day = new Date(2026, 2, 10);

export function location(minute, north = 0, east = 0, attributes = {}) {
    return {
        lu: (day.getTime() + minute * 60000) / 1000,
        a: {latitude: 52 + north / 111320, longitude: 5 + east / 68535, ...attributes},
    };
}

export function activity(minute, name) {
    return {lu: (day.getTime() + minute * 60000) / 1000, s: name};
}

export function segments(history, config = {}) {
    const entity = {entity: "person.a", activity_entity: history["sensor.activity"] && "sensor.activity"};
    const fullConfig = {
        stay_radius_m: 75, min_stay_minutes: 10, max_reasonable_speed_kmh: 300, activity_icon_map: {},
        entities: [entity], ...config,
    };
    return segmentTracks(history, day, fullConfig, {states: {}, entities: {}}, () => undefined)[0].segments;
}

export function minutesOf(segment) {
    return [segment.start, segment.end].map((time) => (time - day) / 60000);
}
