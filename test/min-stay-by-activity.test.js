import {describe, expect, test} from "vitest";
import {activity, location, segments} from "./history.js";

describe("min_stay_minutes_by_activity", () => {
    const walk = [0, 4, 8, 12, 16, 20].map((minute) => location(minute, minute * 80));
    const pause = [22, 24, 26, 27].map((minute) => location(minute, 1600, minute % 2));
    const walkOn = [28, 32, 36].map((minute) => location(minute, 1600 + (minute - 27) * 80));
    const hasStay = (activities, byActivity) => segments(
        {"person.a": [...walk, ...pause, ...walkOn], "sensor.activity": activities},
        {min_stay_minutes: 5, min_stay_minutes_by_activity: byActivity},
    ).some((segment) => segment.type === "stay");

    test("keeps a short pause in a walk as part of the walk", () => {
        const activities = [activity(0, "Walking"), activity(21, "Still"), activity(28, "Walking")];
        expect(hasStay(activities, {Walking: 10})).toBe(false);
    });

    test("waits for an activity sensor that reports the resumed walk late", () => {
        const activities = [activity(0, "Walking"), activity(21, "Still"), activity(31, "Walking")];
        expect(hasStay(activities, {Walking: 10})).toBe(false);
    });

    test("keeps the general minimum for a stop between different activities", () => {
        const activities = [activity(0, "Driving"), activity(21, "Still"), activity(28, "Walking")];
        expect(hasStay(activities, {Walking: 10})).toBe(true);
    });

    test("keeps the general minimum without the option", () => {
        const activities = [activity(0, "Walking"), activity(21, "Still"), activity(28, "Walking")];
        expect(hasStay(activities, null)).toBe(true);
    });
});
