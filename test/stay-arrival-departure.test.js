import {describe, expect, test} from "vitest";
import {activity, location, minutesOf, segments} from "./history.js";

describe("stay arrival and departure", () => {
    test("a trip starts when the stay before it ends", () => {
        const stop = [0, 10, 20, 30].map((minute) => location(minute, minute % 2));
        const walkAway = [35, 40].map((minute) => location(minute, (minute - 30) * 80));

        const [stay, move] = segments({"person.a": [...stop, ...walkAway]});

        expect(+stay.end).toBe(+move.start);
        expect(minutesOf(stay)[1]).toBeLessThan(35);
    });

    test("keeps a short stop that a driving phone reported only twice", () => {
        const drive = [location(0, -5000), location(10, 0), location(11, 0, 5), location(20, 5000)];
        const activities = [activity(0, "Driving")];

        const timeline = segments({"person.a": drive, "sensor.activity": activities}, {min_stay_minutes: 5});

        const stay = timeline.find((segment) => segment.type === "stay");
        expect(minutesOf(stay).map(Math.round)).toEqual([6, 14]);
    });
});
