import {expect, test} from "vitest";
import {travelDirection} from "../src/ha-extensions/timeline-map.ts";

test("points halfway along a trip the way it went", () => {
    const northEast = [[52, 5], [52.001, 5.001], [52.002, 5.002], [52.003, 5.003]];

    const {location, degrees} = travelDirection(northEast);

    expect(location).toEqual([expect.closeTo(52.0015, 6), expect.closeTo(5.0015, 6)]);
    expect(degrees).toBeCloseTo(31.6, 1);
});

test("follows the middle of the trip, not its ends", () => {
    const southThenWest = [[52.01, 5], [52, 5], [52, 4.99], [52, 4.98], [52, 4.97], [52.01, 4.97]];

    expect(travelDirection(southThenWest).degrees).toBeCloseTo(-90, 0);
});

test("has no direction for a trip that never moves", () => {
    expect(travelDirection([[52, 5], [52, 5]])).toBeNull();
});
