import {expect, test} from "vitest";
import {location, minutesOf, segments} from "./history.js";

test("a stop between two walks becomes a stay", () => {
    const walkThere = [0, 5, 10, 15, 20].map((minute) => location(minute, minute * 80));
    const stop = [25, 30, 35, 40].map((minute) => location(minute, 1600, minute % 2));
    const walkBack = [45, 50, 55].map((minute) => location(minute, 1600 + (minute - 40) * 80));

    const timeline = segments({"person.a": [...walkThere, ...stop, ...walkBack]});

    expect(timeline.map((segment) => [segment.type, ...minutesOf(segment).map(Math.round)])).toEqual([
        ["move", 0, 20],
        ["stay", 20, 40],
        ["move", 40, 55],
    ]);
});
