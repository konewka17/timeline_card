import { LeafletMapEngine } from "../ha-frontend/src/common/map/engines/leaflet-map-engine";
import type { TileLayer } from "leaflet";
import type { Imagery } from "./maplibre-map-engine";
import { animatePathDash, type StyledMapPath } from "./path-style";

export class StyledLeafletEngine extends LeafletMapEngine {
    private _imagery: Imagery | null = null;
    private _imageryLayer?: TileLayer;

    public setImagery(imagery: Imagery | null): void {
        if (imagery?.tiles === this._imagery?.tiles) return;
        this._imagery = imagery;
        this._imageryLayer?.remove();
        this._imageryLayer = imagery
            ? this.Leaflet!.tileLayer(imagery.tiles, {
                  maxNativeZoom: 19,
                  maxZoom: 20,
                  attribution: imagery.attribution,
                  pane: this._imageryPane(),
              }).addTo(this.leafletMap!)
            : undefined;
    }

    // Outside the tile pane, so HA's dark-mode filter on map tiles leaves the photos alone.
    private _imageryPane(): string {
        const pane = "timelineImagery";
        const map = this.leafletMap!;
        if (!map.getPane(pane)) {
            map.createPane(pane).style.zIndex = "250";
        }
        return pane;
    }

    private _drawPath(path: StyledMapPath) {
        const items = super._drawPath(path);
        const map = this.leafletMap!;
        const lines = items.filter((item) => item instanceof this.Leaflet!.Polyline);
        const markers = items.filter((item) => !lines.includes(item));

        const borders = path.border
            ? lines.map((line) =>
                  this.Leaflet!.polyline(line.getLatLngs(), {
                      color: path.border!.color,
                      weight: path.border!.width,
                      opacity: line.options.opacity,
                      interactive: false,
                  }).addTo(map),
              )
            : [];

        // Leaflet reads `interactive` when a layer is added, and this also puts the lines above their border.
        lines.forEach((line) => {
            line.remove();
            Object.assign(line.options, {
                weight: path.width ?? 3,
                dashArray: path.animated ? `${path.animated.dash} ${path.animated.gap}` : undefined,
                lineCap: path.animated ? "butt" : "round",
                interactive: Boolean(path.onClick),
            });
            line.addTo(map);
            if (path.onClick) {
                line.on("click", () => path.onClick!());
            }
        });
        markers.forEach((marker) => marker.bringToFront());

        const stopDash = path.animated
            ? animatePathDash(path.animated, (offset) =>
                  lines.forEach((line) => line.setStyle({ dashOffset: `${-offset}` })),
              )
            : undefined;

        return [...borders, ...items, { remove: () => stopDash?.() }];
    }
}
