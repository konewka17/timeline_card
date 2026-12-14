import {vi} from "vitest";

class TimelineMapStub extends HTMLElement {
    setDaySegments = vi.fn();
    fitMap = vi.fn();
    fitTo = vi.fn();
    highlightSegment = vi.fn();
    clearHighlight = vi.fn();
    setImagery = vi.fn();
}

customElements.define("timeline-map", TimelineMapStub);
