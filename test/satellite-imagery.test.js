import {afterEach, describe, expect, test, vi} from "vitest";
import {location} from "./history.js";
import {mapOf, renderCard} from "./card.js";

vi.mock("../src/ha-extensions/timeline-map.ts", () => import("./timeline-map-stub.js"));

afterEach(() => {
    document.body.querySelectorAll("location-timeline-card").forEach((card) => card.remove());
    vi.useRealTimers();
});

describe("satellite imagery", () => {
    const history = {"person.a": [location(600), location(610, 500)]};
    const imagery = {tiles: "https://tiles.example/{z}/{x}/{y}.jpg", attribution: "Example"};

    test("has no switch without a tile URL", async () => {
        const card = await renderCard({entities: ["person.a"]}, history);
        expect(card.shadowRoot.getElementById("map-satellite").hidden).toBe(true);
    });

    test("switches the map between the map style and the imagery", async () => {
        const card = await renderCard(
            {entities: ["person.a"], satellite_tile_url: imagery.tiles, satellite_attribution: imagery.attribution},
            history,
        );
        const button = card.shadowRoot.getElementById("map-satellite");
        button.click();
        button.click();

        expect(button.hidden).toBe(false);
        expect(mapOf(card).setImagery.mock.calls).toEqual([[null], [imagery], [null]]);
    });
});
