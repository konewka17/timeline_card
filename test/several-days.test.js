import {afterEach, expect, test, vi} from "vitest";
import {location} from "./history.js";
import {mapOf, renderCard} from "./card.js";

vi.mock("../src/ha-extensions/timeline-map.ts", () => import("./timeline-map-stub.js"));

afterEach(() => {
    document.body.querySelectorAll("location-timeline-card").forEach((card) => card.remove());
    vi.useRealTimers();
});

const dayAt = (dayOffset) => [0, 10, 20, 30].map(
    (minute) => location(dayOffset * 1440 + 600 + minute, dayOffset * 1000),
);
const history = {"person.a": [...dayAt(-3), ...dayAt(-2), ...dayAt(-1), ...dayAt(0)]};

test("shows the days ending on the selected date together", async () => {
    const card = await renderCard({entities: ["person.a"], days: 3}, history);

    await vi.waitFor(() => expect(card.shadowRoot.querySelectorAll(".day-header")).toHaveLength(3));
    const headers = [...card.shadowRoot.querySelectorAll(".day-header")].map((header) => header.textContent);
    expect(headers).toEqual(["Sun, Mar 8, 2026", "Mon, Mar 9, 2026", "Tue, Mar 10, 2026"]);
    expect(card.shadowRoot.getElementById("timeline-date").textContent).toBe("Mar 8\u2009–\u200910");
    const [tracks] = mapOf(card).setDaySegments.mock.lastCall;
    expect(tracks[0].segments.filter((segment) => segment.type === "stay")).toHaveLength(3);
});

test("steps back by the whole range", async () => {
    const card = await renderCard({entities: ["person.a"], days: 3}, history);

    card.shadowRoot.querySelector("[data-action='prev']").click();

    const dateLabel = card.shadowRoot.getElementById("timeline-date");
    await vi.waitFor(() => expect(dateLabel.textContent).toBe("Mar 5\u2009–\u20097"));
});

test("shows a single day without day headers", async () => {
    const card = await renderCard({entities: ["person.a"]}, history);

    expect(card.shadowRoot.querySelectorAll(".day-header")).toHaveLength(0);
    expect(card.shadowRoot.getElementById("timeline-date").textContent).toBe("Tue, Mar 10, 2026");
});
