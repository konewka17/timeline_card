import {describe, expect, test} from "vitest";
import {location, segments} from "./history.js";

describe("max_gps_accuracy_m", () => {
    const history = {
        "person.a": [
            ...[0, 5, 10, 15].map((minute) => location(minute)),
            location(20, 500, 0, {gps_accuracy: 400}),
            ...[25, 30, 35, 40].map((minute) => location(minute)),
        ],
    };
    const types = (maxAccuracy) => segments(history, {max_gps_accuracy_m: maxAccuracy}).map((segment) => segment.type);

    test("ignores a point reported less accurately than the limit", () => {
        expect(types(100)).toEqual(["stay"]);
    });

    test("keeps every point when set to 0", () => {
        expect(types(0)).toEqual(["stay", "move", "stay"]);
    });
});
