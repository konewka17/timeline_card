import {afterEach, expect, test, vi} from "vitest";
import {location} from "./history.js";
import {mapOf, renderCard} from "./card.js";

vi.mock("../src/ha-extensions/timeline-map.ts", () => import("./timeline-map-stub.js"));

afterEach(() => {
    document.body.querySelectorAll("location-timeline-card").forEach((card) => card.remove());
    vi.useRealTimers();
});

test("draws the day's track on the map and lists its stays", async () => {
    const walk = [0, 5, 10, 15, 20].map((minute) => location(600 + minute, minute * 80));
    const stop = [25, 30, 35, 40].map((minute) => location(600 + minute, 1600));
    const card = await renderCard({entities: ["person.a"]}, {"person.a": [...walk, ...stop]});

    const [tracks] = mapOf(card).setDaySegments.mock.lastCall;
    expect(tracks[0].segments.map((segment) => segment.type)).toEqual(["move", "stay"]);
    const entries = card.shadowRoot.querySelectorAll("#timeline-body .entry");
    expect([...entries].map((entry) => entry.dataset.segmentType)).toEqual(["move", "stay"]);
});
