import {vi} from "vitest";
import "../src/card.js";
import {day} from "./history.js";

export async function renderCard(config, history) {
    vi.useFakeTimers({toFake: ["Date"], now: day.getTime() + 23 * 3600000});
    const card = document.createElement("location-timeline-card");
    card.setConfig(config);
    card.hass = {
        states: Object.fromEntries(config.entities.map((entityId) => [entityId, {
            entity_id: entityId, state: "not_home",
            attributes: {friendly_name: entityId, ...history[entityId].at(-1).a},
        }])),
        entities: {}, devices: {}, areas: {}, language: "en",
        locale: {language: "en", time_format: "24", time_zone: "local"},
        config: {latitude: 52, longitude: 5, time_zone: "UTC"},
        callWS: vi.fn(async () => history),
        connection: {
            subscribeMessage: async (callback) => {
                setTimeout(() => callback({states: history}));
                return async () => undefined;
            },
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
        },
    };
    document.body.append(card);
    await vi.waitFor(() => {
        if (!mapOf(card)?.setDaySegments.mock.calls.length) throw new Error("map not drawn");
    });
    return card;
}

export function mapOf(card) {
    return card.shadowRoot.querySelector("timeline-map");
}
