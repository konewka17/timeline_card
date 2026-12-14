import {beforeEach, describe, expect, test, vi} from "vitest";
import {clearPersistentCache} from "../src/reverse-geocoding.js";
import {segmentTracks} from "../src/segmentation.js";
import {day, location} from "./history.js";

beforeEach(() => clearPersistentCache());

describe("google_places", () => {
    const history = {"person.a": [0, 5, 10, 15, 20].map((minute) => location(600 + minute, minute % 2))};
    const config = {
        stay_radius_m: 75, min_stay_minutes: 10, activity_icon_map: {}, entities: [{entity: "person.a"}],
    };
    const stayName = async (googlePlaces, callWS) => {
        const hass = {states: {}, entities: {}, callWS};
        const updated = new Promise((resolve) => {
            const fullConfig = {...config, google_places: googlePlaces};
            const [track] = segmentTracks(history, day, fullConfig, hass, () => resolve(track));
            if (!googlePlaces) resolve(track);
        });
        const [stay] = (await updated).segments;
        return [stay.placeName, stay.placeAddress];
    };

    test("names a stay by the nearest Google place", async () => {
        const callWS = vi.fn(async () => ({name: "City Park", address: "1 Park Lane"}));

        expect(await stayName(true, callWS)).toEqual(["City Park", "1 Park Lane"]);
        expect(callWS).toHaveBeenCalledWith({
            type: "google_places/nearby", latitude: expect.closeTo(52, 4), longitude: expect.closeTo(5, 4),
        });
    });

    test("falls back to the other sources when Google finds nothing", async () => {
        expect(await stayName(true, async () => null)).toEqual(["Unknown location", undefined]);
    });

    test("falls back when the integration is missing", async () => {
        expect(await stayName(true, async () => Promise.reject(new Error("Unknown command.")))).toEqual(
            ["Unknown location", undefined],
        );
    });

    test("leaves Google alone unless enabled", async () => {
        const callWS = vi.fn();

        expect(await stayName(false, callWS)).toEqual(["Unknown location", undefined]);
        expect(callWS).not.toHaveBeenCalled();
    });
});
