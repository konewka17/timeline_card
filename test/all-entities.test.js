import {afterEach, expect, test, vi} from "vitest";
import {location} from "./history.js";
import {mapOf, renderCard} from "./card.js";

vi.mock("../src/ha-extensions/timeline-map.ts", () => import("./timeline-map-stub.js"));

afterEach(() => {
    document.body.querySelectorAll("location-timeline-card").forEach((card) => card.remove());
    vi.useRealTimers();
});

const stop = (north) => [0, 10, 20, 30].map((minute) => location(600 + minute, north));
const history = {"person.a": stop(0), "person.b": stop(3000)};
const shown = (card) => ({
    chips: [...card.shadowRoot.querySelectorAll(".entity-chip.active")].map((chip) => chip.textContent.trim()),
    onMap: mapOf(card).setDaySegments.mock.lastCall[1].activeEntityIndices,
    headers: [...card.shadowRoot.querySelectorAll(".entity-header")].map((header) => header.textContent),
    entries: [...card.shadowRoot.querySelectorAll("#timeline-body .entry")].map((entry) => entry.dataset.entityIndex),
});
const click = async (card, selector) => {
    const draws = mapOf(card).setDaySegments.mock.calls.length;
    card.shadowRoot.querySelector(selector).click();
    await vi.waitFor(() => expect(mapOf(card).setDaySegments.mock.calls.length).toBeGreaterThan(draws));
};

test("shows everyone at first, with a timeline per person", async () => {
    const card = await renderCard({entities: ["person.a", "person.b"]}, history);

    expect(shown(card)).toEqual({
        chips: ["All"], onMap: [0, 1], headers: ["person.a", "person.b"], entries: ["0", "1"],
    });
});

test("shows one person when picked, and everyone again from the All chip", async () => {
    const card = await renderCard({entities: ["person.a", "person.b"]}, history);

    await click(card, "[data-entity-index='1']");
    expect(shown(card)).toEqual({chips: ["person.b"], onMap: [1], headers: [], entries: ["1"]});

    await click(card, "[data-action='select-all']");
    expect(shown(card).onMap).toEqual([0, 1]);
});

test("has no All chip for a single person", async () => {
    const card = await renderCard({entities: ["person.a"]}, history);

    expect(card.shadowRoot.getElementById("selector-row").hidden).toBe(true);
    expect(shown(card).onMap).toEqual([0]);
});
