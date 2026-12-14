import {expect, test} from "vitest";
import {activity, location, segments} from "./history.js";

const tripActivity = (sensorActivity, kmh) => {
    const trip = Array.from({length: 16}, (_, index) => location(index * 2, index * 2 * kmh * 1000 / 60));
    const [move] = segments({"person.a": trip, "sensor.activity": [activity(0, sensorActivity)]});
    return move.activityName;
};

test.each([
    ["a fast walk shows as a drive", "Walking", 40, "Driving"],
    ["a fast bike ride stays a bike ride", "Bike", 25, "Bike"],
    ["a slow drive loses its activity", "Driving", 3, undefined],
    ["a drive at driving speed stays a drive", "Driving", 40, "Driving"],
    ["a walk at walking speed stays a walk", "Walking", 5, "Walking"],
])("%s", (_, sensorActivity, kmh, shown) => {
    expect(tripActivity(sensorActivity, kmh)).toBe(shown);
});
