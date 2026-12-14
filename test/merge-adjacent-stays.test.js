import {describe, expect, test} from "vitest";
import {location, minutesOf, segments} from "./history.js";

describe("back-to-back stays", () => {
    const stays = (secondNorth) => segments({
        "person.a": [
            ...[0, 5, 10, 15, 20].map((minute) => location(minute)),
            ...[25, 30, 35, 40].map((minute) => location(minute, secondNorth)),
        ],
    }).map((segment) => [segment.type, ...minutesOf(segment)]);

    test("merge when they are within twice the stay radius", () => {
        expect(stays(100)).toEqual([["stay", 0, 40]]);
    });

    test("stay apart when they are further", () => {
        expect(stays(300)).toEqual([["stay", 0, 25], ["stay", 25, 40]]);
    });
});
