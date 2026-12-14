import {afterEach, expect, test, vi} from "vitest";
import {resolveStaySegments} from "../src/reverse-geocoding.js";

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const stay = (lat) => ({
    type: "stay", center: {lat, lon: 5}, start: new Date(lat * 1000), end: new Date(lat * 1000 + 1),
});

test("looks up the day on screen before the days stepped past", async () => {
    vi.useFakeTimers();
    const looked = [];
    vi.stubGlobal("fetch", vi.fn(async (url) => {
        looked.push(Number(new URL(url).searchParams.get("lat")));
        return {ok: true, json: async () => ({features: [{properties: {geocoding: {name: "Shop"}}}]})};
    }));

    resolveStaySegments([stay(51), stay(52), stay(53)], [], {}, "me@example.com", () => undefined);
    resolveStaySegments([stay(54)], [], {}, "me@example.com", () => undefined);
    await vi.runAllTimersAsync();

    expect(looked.indexOf(54)).toBeLessThan(Math.min(looked.indexOf(52), looked.indexOf(53)));
});

test("retries a failed lookup after the others", async () => {
    vi.useFakeTimers();
    const looked = [];
    vi.stubGlobal("fetch", vi.fn(async (url) => {
        const lat = Number(new URL(url).searchParams.get("lat"));
        looked.push(lat);
        const failing = lat === 63 && looked.filter((other) => other === 63).length === 1;
        return {ok: !failing, json: async () => ({features: [{properties: {geocoding: {name: "Shop"}}}]})};
    }));

    resolveStaySegments([stay(61), stay(62), stay(63)], [], {}, "me@example.com", () => undefined);
    await vi.runAllTimersAsync();

    expect(looked).toHaveLength(4);
    expect(looked.at(-1)).toBe(63);
});

test("names a stay near a place looked up before without asking again", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => ({
        ok: true, json: async () => ({features: [{properties: {geocoding: {name: "Bakery"}}}]}),
    }));
    vi.stubGlobal("fetch", fetch);
    const first = stay(71);
    const nearby = stay(71.0003);
    const queuedNearby = stay(71.0004);

    resolveStaySegments([first], [], {}, "me@example.com", () => undefined);
    resolveStaySegments([queuedNearby], [], {}, "me@example.com", () => undefined);
    await vi.runAllTimersAsync();
    resolveStaySegments([nearby], [], {}, "me@example.com", () => undefined);

    expect(fetch).toHaveBeenCalledTimes(1);
    expect([first, queuedNearby, nearby].map((segment) => segment.placeName)).toEqual(["Bakery", "Bakery", "Bakery"]);
});
