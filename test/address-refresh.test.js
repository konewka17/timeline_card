import {afterEach, expect, test, vi} from "vitest";
import {location} from "./history.js";
import {mapOf, renderCard} from "./card.js";

vi.mock("../src/ha-extensions/timeline-map.ts", () => import("./timeline-map-stub.js"));

afterEach(() => {
    document.body.querySelectorAll("location-timeline-card").forEach((card) => card.remove());
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

test("shows a looked-up address without redrawing the map", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
        ok: true, json: async () => ({features: [{properties: {geocoding: {name: "Corner Bakery"}}}]}),
    })));
    const stop = [0, 10, 20, 30].map((minute) => location(600 + minute, 0, minute % 2));
    const card = await renderCard({entities: ["person.a"], osm_api_key: "me@example.com"}, {"person.a": stop});

    const timeline = card.shadowRoot.getElementById("timeline-body");
    await vi.waitFor(() => expect(timeline.textContent).toContain("Corner Bakery"));
    await new Promise((resolve) => requestAnimationFrame(resolve));

    expect(mapOf(card).setDaySegments).toHaveBeenCalledTimes(1);
});
