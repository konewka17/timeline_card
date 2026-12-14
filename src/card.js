import css from "./card.css";
import {getSegmentedTracks, historyEntityIds, segmentTracks} from "./segmentation.js";
import {subscribeHistoryStatesTimeWindow} from "./ha-frontend/src/data/history";
import {deepEqual} from "./ha-frontend/src/common/util/deep-equal";
import {
    escapeHtml, formatDate, formatDateRange, formatErrorMessage, getTrackColor, isToday, startOfDay, today,
} from "./utils.js";
import "./ha-extensions/timeline-map.ts";
import {clearPersistentCache, clearReverseGeocodingQueue} from "./reverse-geocoding.js";
import {renderTimeline} from "./timeline.js";
import "./config-flow.js";
import {localize} from "./localize/localize.js";

const DEFAULT_CONFIG = {
    entities: [],
    osm_api_key: null,
    stay_radius_m: 75,
    min_stay_minutes: 10,
    max_reasonable_speed_kmh: 300,
    days: 1,
    theme_mode: "auto",
    map_height_px: 200,
    default_zoom: 14,
    default_fit: "current_location",
    animate_highlighted_path: true,
    distance_unit: "metric",
    hide_current_location: false,
    hide_unselected_on_map: false,
    show_zones: false,
    fit_zones: false,
    cluster: true,
    scale_ruler: false,
    current_location_marker: "default",
    hide_moving: false,
    reverse_timeline_order: false,
    collapsed: "none",
    timeline_use_entity_color: false,
    debug: false,
    activity_icon_map: {},
};

class TimelineCard extends HTMLElement {
    constructor() {
        super();
        this.attachShadow({mode: "open"});
        this._config = {...DEFAULT_CONFIG};
        this._cache = new Map();
        this._selectedDate = startOfDay(new Date());
        this._hass = null;
        this._rendered = false;
        this._touchStart = null;
        this._activeEntityIndex = 0;
        this._collapsed = false;
        this._teardownTimeout = null;
        this._resetMapFitMode();
        this._addEventListeners();
    }

    // noinspection JSUnusedGlobalSymbols
    setConfig(config) {
        this._config = {...DEFAULT_CONFIG, entities: config.entity, ...config};
        if (config.collapsed === undefined && config.collapse_timeline) {
            this._config.collapsed = "timeline";
        }
        this._checkConfig();

        this._unsubscribeToday();
        this._cache.clear();
        if (this._config.debug) {
            clearPersistentCache();
        }

        this._activeEntityIndex = 0;
        this._collapsed = this._config.collapsed !== "none";
        this._selectedDate = startOfDay(new Date());
        this._resetMapFitMode();
        this._mapCluster = this._config.cluster;
        this._mapView?.remove();
        this._mapView = null;
        this._renderEntitySelector(true);
        this._applyMapHeight();
        if (this._hass) {
            this._ensureRange();
        }
        this._render();
    }

    // noinspection JSUnusedGlobalSymbols
    set hass(hass) {
        this._hass = hass;
        this._renderEntitySelector();
        if (this._rangeDates().some((date) => !this._cache.has(formatDate(date)))) {
            this._ensureRange();
        }
        if (!this._rendered) {
            this._render();
            this._rendered = true;
        }
    }

    // noinspection JSUnusedGlobalSymbols
    set layout(layout) {
        this._layout = layout;
        this._applyLayout();
    }

    // noinspection JSUnusedGlobalSymbols
    static getConfigElement() {
        return Object.assign(document.createElement("location-timeline-card-editor"), {defaults: DEFAULT_CONFIG});
    }

    // noinspection JSUnusedGlobalSymbols
    getCardSize() {
        return 10;
    }

    // noinspection JSUnusedGlobalSymbols
    connectedCallback() {
        clearTimeout(this._teardownTimeout);
        this._teardownTimeout = null;
        if (!this._config) return;
        this._subscribeToday();
        // The first render attaches the initial map.
        if (this._rendered && !this._mapView) this._attachMapCard();
    }

    // noinspection JSUnusedGlobalSymbols
    disconnectedCallback() {
        // Deferred: a DOM move is a disconnect immediately followed by a reconnect.
        clearTimeout(this._teardownTimeout);
        this._teardownTimeout = setTimeout(() => {
            this._teardownTimeout = null;
            if (this.isConnected) return;
            this._unsubscribeToday();
            this._mapView?.remove();
            this._mapView = null;
        }, 0);
    }

    _checkConfig() {
        if (!Array.isArray(this._config.entities) || this._config.entities.length === 0) {
            throw new Error("entities must be a list with at least one entity");
        }
        if (this._config.places_entity?.length) {
            throw new Error("places_entity is now set per entity, see https://github.com/konewka17/timeline_card/blob/master/upgrading-from-v1.md",);
        }
        this._config.entities = this._config.entities.map((item) => (typeof item === "string" ? {entity: item} : item));
        if (!["metric", "imperial"].includes(this._config.distance_unit)) {
            throw new Error("distance_unit must be either 'metric' or 'imperial'");
        }
        if (!["auto", "light", "dark"].includes(this._config.theme_mode)) {
            throw new Error("theme_mode must be one of 'auto', 'light', or 'dark'");
        }
        if (!["none", "timeline", "map"].includes(this._config.collapsed)) {
            throw new Error("collapsed must be one of 'none', 'timeline', or 'map'");
        }
        if (!["current_location", "path"].includes(this._config.default_fit)) {
            throw new Error("default_fit must be either 'current_location' or 'path'");
        }
        if (!["default", "entity"].includes(this._config.current_location_marker)) {
            throw new Error("current_location_marker must be either 'default' or 'entity'");
        }
        if (!(this._config.default_zoom >= 1 && this._config.default_zoom <= 20)) {
            throw new Error("default_zoom must be a number between 1 and 20");
        }
    }

    _applyMapHeight() {
        const mapElement = this.shadowRoot?.getElementById("overview-map");
        if (!mapElement) return;
        if (this._layout === "panel") {
            mapElement.style.removeProperty("height");
        } else {
            mapElement.style.setProperty("height", `${this._config.map_height_px}px`, "important");
        }
    }

    _applyLayout() {
        if (!this._baseLayoutReady) return;
        this.classList.toggle("panel-layout", this._layout === "panel");
        this._applyMapHeight();
        this._updateCollapseButtons();
        this._applyOverviewSize();
    }

    // As hui-map-card: fits and map controls keep clear of the floating timeline.
    _overviewPadding() {
        const {width, height} = this.shadowRoot.getElementById("overview").getBoundingClientRect();
        if (!width || !height) return undefined;
        if (this._narrowCard()) return {bottom: height + 12};
        return this.matches(":dir(rtl)") ? {right: width + 24} : {left: width + 24};
    }

    _narrowCard() {
        return this.shadowRoot.querySelector(".card").clientWidth <= 660;
    }

    _applyOverviewSize() {
        const {width, height} = this.shadowRoot.getElementById("overview").getBoundingClientRect();
        const mapElement = this.shadowRoot.getElementById("overview-map");
        mapElement.style.setProperty("--overview-width", `${width}px`);
        mapElement.style.setProperty("--overview-height", `${height}px`);
        this._updateCollapseButtons();
        if (!this._mapView) return;
        this._mapView.zoomPosition = this._zoomPosition();
        const padding = this._overviewPadding();
        if (deepEqual(padding, this._mapView.fitPadding)) return;
        this._mapView.fitPadding = padding;
        this._mapView.fitMap();
    }

    _zoomPosition() {
        return this._layout === "panel" && !this.matches(":dir(rtl)") ? "topright" : "topleft";
    }

    // Actions
    _shiftDate(direction) {
        clearReverseGeocodingQueue();

        const today = startOfDay(new Date());
        if (direction > 0 && this._selectedDate >= today) {
            return;
        }

        const next = new Date(this._selectedDate);
        next.setDate(next.getDate() + direction * this._rangeDates().length);
        this._selectedDate = startOfDay(next > today ? today : next);
        this._resetMapFitMode();
        this._ensureRange().then(() => this._render());
    }

    _resetMapFitMode() {
        if (isToday(this._selectedDate) && !this._config.hide_current_location && this._config.default_fit === "current_location") {
            this._mapFitMode = "current_location";
        } else {
            this._mapFitMode = "selected_entity_path";
        }
    }

    _debugLog(message) {
        if (!this._config.debug) return;
        this._hass.callService("system_log", "write", {
            logger: "timeline_card", level: "warning", message: `[${new Date().toLocaleTimeString()}] ${message}`,
        });
    }

    _subscribeToday() {
        const day = today();
        if (!this._hass || !this.isConnected || this._liveDay?.getTime() === day.getTime()) return;
        this._unsubscribeToday();
        this._liveDay = day;

        const key = formatDate(day);
        let history;
        let isFirstMessage = true;
        const applyHistory = (live) => {
            this._liveTimeout = null;
            const tracks = segmentTracks(history, day, this._config, this._hass, () => this._render(true), this._cache.get(key)?.tracks,);
            this._cache.set(key, {loading: false, tracks, error: null});
            if (this._rangeDates().some((date) => formatDate(date) === key)) this._render(live);
        };

        const subscription = subscribeHistoryStatesTimeWindow(this._hass, (combinedHistory) => {
                if (this._liveSubscription !== subscription) return;
                if (!isToday(day)) {
                    this._unsubscribeToday();
                    return;
                }
                history = combinedHistory;
                if (isFirstMessage) {
                    isFirstMessage = false;
                    applyHistory(false);
                } else {
                    this._liveTimeout ??= setTimeout(() => applyHistory(true), 15000);
                }
            }, // Covers all of today, also on a 25-hour day; the rest is clamped off.
            25, historyEntityIds(this._config, this._hass), false, false, false,).catch((err) => {
            this._debugLog(`History subscription failed: ${err?.stack ?? err}`);
            this._liveDay = null;
            this._cache.set(key, {loading: false, tracks: null, error: formatErrorMessage(err)});
            this._render();
        });
        this._liveSubscription = subscription;
    }

    _unsubscribeToday() {
        clearTimeout(this._liveTimeout);
        this._liveTimeout = null;
        this._liveDay = null;
        this._liveSubscription?.then((unsubscribe) => unsubscribe?.()).catch(() => undefined);
        this._liveSubscription = null;
    }

    // Rendering
    _render(live = false) {
        if (!this.shadowRoot) return;
        this._ensureBaseLayout();

        const dayData = this._getCurrentDayData() || {
            loading: false, tracks: null, error: null,
        };

        this.shadowRoot.getElementById("timeline-date").textContent = formatDateRange(this._rangeDates()[0], this._selectedDate, this._hass?.locale);

        this.shadowRoot
            .querySelector("[data-action='next']")
            .toggleAttribute("disabled", this._selectedDate >= today());
        this._applyMapHeight();

        this._updateMapFitButton();
        this._updateCollapseButtons();

        const activeEntityColor = getTrackColor(this._activeEntityIndex, this._config.entities[this._activeEntityIndex].color,);
        if (this._config.timeline_use_entity_color) {
            this.shadowRoot.querySelector(".card")?.style.setProperty("--timeline-color", activeEntityColor);
        }

        const activeDayData = this._getCurrentTrackDayData(dayData);
        this.shadowRoot.getElementById("timeline-body").innerHTML = this._renderTimelineContent(activeDayData);

        this._attachMapCard();
        this._rendered = true;
        requestAnimationFrame(() => this._drawMapPaths(live));
    }

    _ensureBaseLayout() {
        if (this._baseLayoutReady) return;
        this._baseLayoutReady = true;

        this.shadowRoot.innerHTML = `
          <style>${css}</style>
          <ha-card>
            <div class="card">
              <div id="map-section" class="map-section">
              <div class="map-wrap">
                <div id="overview-map"></div>
                <div id="map-buttons">
                  <ha-icon-button id="map-cluster" data-action="toggle-map-cluster" label="Toggle grouping" hidden><ha-icon></ha-icon></ha-icon-button>
                  <ha-icon-button id="map-fit-mode" data-action="update-map-fit-mode"><ha-icon></ha-icon></ha-icon-button>
                </div>
                <ha-icon-button id="collapse-map" class="map-collapse" data-action="toggle-collapse" hidden>
                  <ha-icon></ha-icon>
                </ha-icon-button>
              </div>
              </div>
              <div id="overview">
              <div class="selector-row" id="selector-row" hidden>
                <ha-icon-button id="collapse-selector" class="selector-collapse" data-action="toggle-collapse">
                  <ha-icon></ha-icon>
                </ha-icon-button>
                <div id="entity-selector" class="entity-selector"></div>
              </div>
              <div id="timeline-section" class="timeline-section">
                <div class="timeline-content">
                <div class="header my-header">
                  <div class="header-actions">
                      <ha-icon-button id="collapse-header" class="nav-button" data-action="toggle-collapse" hidden><ha-icon></ha-icon></ha-icon-button>
                      <ha-icon-button class="nav-button" data-action="prev" label="${localize("card.labels.previous_day")}"><ha-icon icon="mdi:chevron-left"></ha-icon></ha-icon-button>
                      ${this._config.debug ? `<ha-icon-button class="nav-button" data-action="debug" label="${localize("card.labels.debug")}"><ha-icon icon="mdi:bug"></ha-icon></ha-icon-button>` : ""}
                  </div>
                  <div class="date-wrap">
                    <button class="date-trigger" data-action="open-date-picker" type="button" aria-label="${localize("card.labels.pick_date")}">
                      <span id="timeline-date" class="date"></span>
                      <ha-icon class="date-caret" icon="mdi:menu-down"></ha-icon>
                    </button>
                    <ha-date-input id="timeline-date-picker" class="date-picker-input"></ha-date-input>
                  </div>
                  <div class="header-actions">
                    <ha-icon-button class="nav-button" data-action="next" label="${localize("card.labels.next_day")}"><ha-icon icon="mdi:chevron-right"></ha-icon></ha-icon-button>
                  </div>
                </div>
                <div id="timeline-body" class="body"></div>
                </div>
              </div>
              </div>
            </div>
          </ha-card>
        `;

        const body = this.shadowRoot.getElementById("timeline-body");
        this._bindTimelineTouch(body);
        new ResizeObserver(() => this._applyOverviewSize()).observe(this.shadowRoot.getElementById("overview"));
        this._applyLayout();
    }

    // HA loads ha-date-input on demand; its date entity row brings it in.
    async _openDatePicker() {
        if (!customElements.get("ha-date-input")) {
            (await window.loadCardHelpers()).createRowElement({entity: "date.timeline_card"});
            await customElements.whenDefined("ha-date-input");
        }
        const input = this.shadowRoot.getElementById("timeline-date-picker");
        Object.assign(input, {
            locale: this._hass.locale, value: formatDate(this._selectedDate), max: formatDate(new Date()),
        });
        const params = await new Promise((resolve) => {
            input.addEventListener("show-dialog", (ev) => resolve(ev.detail.dialogParams), {once: true});
            input._openDialog();
        });

        // HA's dialog only applies the date on OK; apply it on the day click instead.
        const dialog = await this._datePickerDialog(params);
        await dialog.updateComplete;
        const applyDate = () => {
            if (dialog.params === params) dialog._setValue();
        };
        dialog.shadowRoot.querySelector("calendar-date").addEventListener("change", applyDate);
        dialog.shadowRoot.querySelector("calendar-date .heading ha-icon-button").addEventListener("click", applyDate);
    }

    // HA's dialog manager mounts its dialogs in the root element, and reuses them.
    _datePickerDialog(params) {
        const root = document.querySelector("home-assistant").shadowRoot;
        const find = () => [...root.querySelectorAll("ha-dialog-date-picker")].find((dialog) => dialog.params === params);
        return find() ?? new Promise((resolve) => {
            const observer = new MutationObserver(() => {
                const dialog = find();
                if (!dialog) return;
                observer.disconnect();
                resolve(dialog);
            });
            observer.observe(root, {childList: true});
        });
    }

    _updateMapFitButton() {
        const fitToggleBtn = this.shadowRoot?.getElementById("map-fit-mode");
        if (!fitToggleBtn) return;
        const icon = fitToggleBtn.querySelector("ha-icon");

        const darkMode = this._config.theme_mode === "dark" || (this._config.theme_mode === "auto" && Boolean(this._hass?.themes?.darkMode));
        this.shadowRoot.getElementById("map-buttons").style.color = darkMode ? "#ffffff" : "#000000";
        const clusterBtn = this.shadowRoot.getElementById("map-cluster");
        clusterBtn.toggleAttribute("hidden", this._getCurrentEntityLocations().length < 2);
        clusterBtn
            .querySelector("ha-icon")
            .setAttribute("icon", this._mapCluster ? "mdi:google-circles-communities" : "mdi:dots-hexagon");

        if (this._mapFitMode === "segment") {
            fitToggleBtn.toggleAttribute("hidden", false);
            icon.setAttribute("icon", "mdi:magnify-scan");
            fitToggleBtn.setAttribute("label", "Switch to full path fit");
        } else if (isToday(this._selectedDate) && !this._config.hide_current_location) {
            fitToggleBtn.toggleAttribute("hidden", false);
            if (this._mapFitMode === "current_location") {
                icon.setAttribute("icon", "mdi:magnify-scan");
                fitToggleBtn.setAttribute("label", "Switch to full path fit");
            } else {
                icon.setAttribute("icon", "mdi:crosshairs-gps");
                fitToggleBtn.setAttribute("label", "Switch to current location fit");
            }
        } else {
            fitToggleBtn.toggleAttribute("hidden", true);
        }
    }

    _attachMapCard() {
        const container = this.shadowRoot.getElementById("overview-map");
        if (!container || !this._hass || this._mapView) return;
        if (!this.isConnected || !container.isConnected) {
            requestAnimationFrame(() => this._attachMapCard());
            return;
        }

        this._mapView = Object.assign(document.createElement("timeline-map"), {
            themeMode: this._config.theme_mode, mapStyle: this._config.map_style, scaleRuler: this._config.scale_ruler,
            currentLocationMarker: this._config.current_location_marker, showZones: this._config.show_zones,
            fitZones: this._config.fit_zones, interactiveZones: true, clusterMarkers: this._mapCluster, zoom: this._config.default_zoom,
            zoomPosition: this._zoomPosition(), fitPadding: this._overviewPadding(),
        });
        container.append(this._mapView);
        this._drawMapPaths();
    }

    _drawMapPaths(live = false) {
        const dayData = this._getCurrentDayData();
        if (!dayData || dayData.loading || dayData.error || !this._mapView) return;

        try {
            const tracks = Array.isArray(dayData.tracks) ? dayData.tracks : [];
            this._mapView.setDaySegments(tracks, {
                activeEntityIndex: this._activeEntityIndex,
                onTrackClick: (entityIndex) => this._setActiveEntityIndex(entityIndex),
                colors: this._config.entities.map((entry, index) => getTrackColor(index, entry.color)),
                hideUnselected: this._config.hide_unselected_on_map,
                animateHighlightedPath: this._config.animate_highlighted_path,
                currentLocations: this._config.hide_current_location ? [] : this._getCurrentEntityLocations(), live,
            });
            this._updateMapFitButton();

            if (!live) {
                this._touchStart = null;
                this._fitMapToCurrentMode();
            } else if (this._mapFitMode === "current_location" && this._activeLocationKey() !== this._fittedLocationKey) {
                this._fitMapToCurrentMode();
            }
        } catch (err) {
            this._setCurrentDayError(err);
            this._render();
        }
    }

    _renderEntitySelector(force_rerender = false) {
        if (!this._baseLayoutReady) return;
        if (this._entitySelectorRendered && !force_rerender) return;
        this._entitySelectorRendered = true;

        const entities = this._config.entities;
        const selector = this.shadowRoot?.getElementById("entity-selector");
        const selectorRow = this.shadowRoot?.getElementById("selector-row");
        if (!selector || !selectorRow) return;
        if (entities.length < 2) {
            selectorRow.toggleAttribute("hidden", true);
            return;
        }

        selectorRow.toggleAttribute("hidden", false);
        selector.innerHTML = entities
            .map(({entity: entityId}, index) => {
                const state = this._hass?.states?.[entityId];
                const picture = state?.attributes?.entity_picture;
                const entityDef = this._config.entities[index];
                const icon = state?.attributes?.icon || "mdi:account-circle";
                const name = entityDef.name || state?.attributes?.friendly_name || entityId;
                const escapedName = escapeHtml(name);
                const escapedPicture = escapeHtml(picture || "");
                const escapedIcon = escapeHtml(icon);
                const trackColor = getTrackColor(index, entityDef.color);
                return `
              <button type="button" style="--entity-track-color:${trackColor};" class="entity-chip ${index === this._activeEntityIndex ? "active" : ""}" data-action="select-entity" data-entity-index="${index}">
                ${picture ? `<img src="${escapedPicture}" alt="${escapedName}">` : `<ha-icon class="entity-avatar-icon" icon="${escapedIcon}"></ha-icon>`}
                <span>${escapedName}</span>
              </button>
            `;
            })
            .join("");
        selector.toggleAttribute("hidden", this._config.entities.length < 2);
        this._updateCollapseButtons();
    }

    _updateCollapseButtons() {
        const selectorCollapseBtn = this.shadowRoot?.getElementById("collapse-selector");
        const mapCollapseBtn = this.shadowRoot?.getElementById("collapse-map");
        const headerCollapseBtn = this.shadowRoot?.getElementById("collapse-header");
        if (!selectorCollapseBtn || !mapCollapseBtn || !headerCollapseBtn) return;

        const panel = this._layout === "panel";
        const multiEntity = this._config.entities.length > 1;
        const collapseMap = this._config.collapsed === "map" && !panel;
        const foldsDown = panel && this._narrowCard();
        if (panel && !foldsDown && this._config.collapsed === "none") {
            this._collapsed = false;
        }
        const expandIcon = collapseMap ? "mdi:map-outline" : foldsDown ? "mdi:chevron-up" : "mdi:chevron-down";
        const icon = this._collapsed ? expandIcon : foldsDown ? "mdi:chevron-down" : "mdi:chevron-up";
        const label = `${this._collapsed ? "Expand" : "Collapse"} ${collapseMap ? "map" : "timeline"}`;

        selectorCollapseBtn.toggleAttribute("hidden", !multiEntity || panel);
        mapCollapseBtn.toggleAttribute("hidden", multiEntity || collapseMap || panel);
        headerCollapseBtn.toggleAttribute("hidden", !panel && (multiEntity || !collapseMap));

        for (const button of [selectorCollapseBtn, mapCollapseBtn, headerCollapseBtn]) {
            button.querySelector("ha-icon").setAttribute("icon", icon);
            button.setAttribute("label", label);
        }

        this.shadowRoot.getElementById("map-section").classList.toggle("collapsed", collapseMap && this._collapsed);
        this.shadowRoot.getElementById("timeline-section").classList.toggle("collapsed", !panel && !collapseMap && this._collapsed);
        const overview = this.shadowRoot.getElementById("overview");
        overview.classList.toggle("collapsed", panel && this._collapsed);
        overview.classList.toggle("collapsible", this._config.collapsed !== "none");
    }

    _renderTimelineContent(dayData) {
        if (dayData.loading || dayData.error) {
            const errorHtml = dayData.error ? `<div class="error">${dayData.error}</div>` : "";
            const loadingHtml = dayData.loading ? `<div class="loading">${localize("card.timeline.loading")}</div>` : "";
            return `${errorHtml}${loadingHtml}`;
        }

        try {
            return renderTimeline(dayData.segments, this._hass?.locale, this._config);
        } catch (err) {
            const message = formatErrorMessage(err);
            this._debugLog(`Timeline render failed: ${err?.stack ?? err}`);
            this._setCurrentDayError(err);
            return `<div class="error">${message}</div>`;
        }
    }

    // Functions
    async _ensureDay(date) {
        const key = formatDate(date);
        const existing = this._cache.get(key);
        const isCachedOrLoading = existing && (existing.tracks || existing.loading);
        if (!isCachedOrLoading) {
            this._cache.set(key, {loading: true, tracks: null, error: null});
        }
        if (isToday(date)) {
            this._subscribeToday();
            return;
        }
        if (isCachedOrLoading) return;

        try {
            const tracks = await getSegmentedTracks(date, this._config, this._hass, () => {
                this._render();
            });
            this._cache.set(key, {loading: false, tracks, error: null});
        } catch (err) {
            this._debugLog(`History fetch failed: ${err?.stack ?? err}`);
            this._cache.set(key, {
                loading: false, tracks: null, error: formatErrorMessage(err),
            });
        }
        this._render();
        requestAnimationFrame(() => this._drawMapPaths());
    }

    // The range ends on the selected date; with `days: 1` it is that date alone.
    _rangeDates() {
        return Array.from({length: Math.max(1, Math.trunc(this._config.days) || 1)}, (_, offset) => {
            const date = new Date(this._selectedDate);
            date.setDate(date.getDate() - offset);
            return startOfDay(date);
        }).reverse();
    }

    _ensureRange() {
        return Promise.all(this._rangeDates().map((date) => this._ensureDay(date)));
    }

    _getCurrentDayData() {
        const days = this._rangeDates().map((date) => this._cache.get(formatDate(date)));
        if (days.length === 1) return days[0];
        if (days.some((day) => !day || day.loading)) return {loading: true, tracks: null, error: null};
        const error = days.find((day) => day.error)?.error;
        if (error) return {loading: false, tracks: null, error};
        return {
            loading: false, error: null, tracks: this._config.entities.map((_, index) => {
                const dayTracks = days.map((day) => day.tracks[index]).filter(Boolean);
                return {
                    ...dayTracks.at(-1), segments: dayTracks.flatMap((track) => track.segments),
                    points: dayTracks.flatMap((track) => track.points),
                };
            }),
        };
    }

    _getCurrentTrackDayData(dayData = this._getCurrentDayData()) {
        const tracks = Array.isArray(dayData?.tracks) ? dayData.tracks : [];
        return (tracks[this._activeEntityIndex] || {
                segments: [], points: [], entityId: null, placeEntityId: null,
            });
    }

    _setActiveEntityIndex(index) {
        if (!Number.isInteger(index) || index < 0 || index >= this._config.entities.length || index === this._activeEntityIndex) {
            return;
        }
        this._activeEntityIndex = index;
        if (this._mapFitMode === "segment") {
            this._resetMapFitMode();
        }
        this._renderEntitySelector(true);
        this._render();
    }

    _activeLocationKey() {
        return this._getCurrentEntityLocations().find((location) => location.isActive)?.point.join();
    }

    _fitMapToCurrentMode() {
        this._fittedLocationKey = this._activeLocationKey();
        let bounds = null;
        if (isToday(this._selectedDate) && this._mapFitMode === "current_location") {
            bounds = this._getCurrentEntityLocations()
                         .filter((location) => location.isActive)
                         .map((location) => location.point);
        }
        this._mapView.fitTo(bounds);
    }

    _updateMapFitMode() {
        if (this._mapFitMode === "segment") {
            this._resetMapFitMode();
        } else {
            this._mapFitMode = this._mapFitMode === "current_location" ? "selected_entity_path" : "current_location";
        }
        this._updateMapFitButton();
        this._fitMapToCurrentMode();
    }

    _getCurrentEntityLocations() {
        if (!isToday(this._selectedDate)) {
            return [];
        }

        return this._config.entities
                   .map(({entity: entityId}, index) => {
                       if (this._config.hide_unselected_on_map && index !== this._activeEntityIndex) return null;

                       const state = this._hass?.states?.[entityId];
                       const lat = Number(state?.attributes?.latitude);
                       const lon = Number(state?.attributes?.longitude);
                       if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

                       return {
                           entityIndex: index, entityId, config: this._config.entities[index], point: [lat, lon],
                           color: getTrackColor(index, this._config.entities[index].color),
                           isActive: index === this._activeEntityIndex,
                       };
                   })
                   .filter(Boolean);
    }

    _setCurrentDayError(err) {
        const key = formatDate(this._selectedDate);
        const current = this._cache.get(key) || {
            loading: false, segments: null, points: null, error: null,
        };
        this._cache.set(key, {
            ...current, loading: false, error: formatErrorMessage(err),
        });
    }

    // Event listeners
    _addEventListeners() {
        this.shadowRoot.addEventListener("click", (event) => {
            const target = event.target.closest("[data-action]");
            if (!target) return;
            const action = target.dataset.action;
            if (action === "prev") {
                this._shiftDate(-1);
            } else if (action === "next") {
                this._shiftDate(1);
            } else if (action === "update-map-fit-mode") {
                this._updateMapFitMode();
            } else if (action === "toggle-map-cluster") {
                this._mapCluster = !this._mapCluster;
                if (this._mapView) this._mapView.clusterMarkers = this._mapCluster;
                this._updateMapFitButton();
            } else if (action === "debug") {
                this._debugLog(JSON.stringify(this._cache.get(formatDate(this._selectedDate))));
            } else if (action === "open-date-picker") {
                this._openDatePicker();
            } else if (action === "select-entity") {
                this._setActiveEntityIndex(Number(target.dataset.entityIndex));
            } else if (action === "toggle-collapse") {
                this._collapsed = !this._collapsed;
                this._updateCollapseButtons();
            }
        });

        this.shadowRoot.addEventListener("value-changed", (event) => {
            if (event.target.id !== "timeline-date-picker") return;
            this._selectedDate = startOfDay(new Date(`${event.detail.value}T00:00:00`));
            this._resetMapFitMode();
            this._ensureRange().then(() => this._render());
        });

        this.shadowRoot.addEventListener("mouseover", (e) => this._onSegmentEvent(e, (idx) => this._handleSegmentHoverStart(idx)),);
        this.shadowRoot.addEventListener("mouseout", (e) => this._onSegmentEvent(e, (idx) => this._clearHoverHighlight(idx)),);
        this.shadowRoot.addEventListener("click", (e) => this._onSegmentEvent(e, (idx) => this._handleSegmentClick(idx)),);
    }

    _onSegmentEvent(e, callback) {
        const entry = e.target.closest("[data-segment-index]");
        if (!entry || !this.shadowRoot.contains(entry)) return;
        if (entry.contains(e.relatedTarget)) return;
        callback(Number(entry.dataset.segmentIndex));
    }

    _handleSegmentHoverStart(segmentIndex) {
        if (!Number.isInteger(segmentIndex)) return;
        const dayData = this._getCurrentDayData();
        const track = this._getCurrentTrackDayData(dayData);
        if (!track || !Array.isArray(track.segments)) return;

        const segment = track.segments[segmentIndex];
        if (!segment || !this._mapView) return;

        this._touchStart = null;
        this._mapView.highlightSegment(segment);
    }

    _clearHoverHighlight() {
        if (!this._mapView) return;
        this._touchStart = null;
        this._mapView.clearHighlight();
    }

    _handleSegmentClick(segmentIndex) {
        if (!Number.isInteger(segmentIndex)) return;
        const dayData = this._getCurrentDayData();
        const track = this._getCurrentTrackDayData(dayData);
        if (!track || !Array.isArray(track.segments)) return;

        const segment = track.segments[segmentIndex];
        if (!segment) return;

        this._mapFitMode = "segment";
        this._updateMapFitButton();
        if (segment.type === "stay") {
            this._mapView?.fitTo([[segment.center.lat, segment.center.lon]]);
        } else if (segment.type === "move") {
            const segmentPoints = track.points.filter((point) => point.timestamp >= segment.start && point.timestamp <= segment.end,);
            if (segmentPoints.length < 2) return;
            this._mapView?.fitTo(segmentPoints.map((point) => point.point));
        }
    }

    _bindTimelineTouch(body) {
        if (!body || body.dataset.swipeBound === "true") return;
        body.dataset.swipeBound = "true";

        body.addEventListener("touchstart", (event) => {
            const touch = event.changedTouches?.[0];
            if (!touch) return;
            this._touchStart = {x: touch.clientX, y: touch.clientY};
        }, {passive: true},);

        body.addEventListener("touchend", (event) => {
            const touch = event.changedTouches?.[0];
            if (!touch || !this._touchStart) return;

            const deltaX = touch.clientX - this._touchStart.x;
            const deltaY = touch.clientY - this._touchStart.y;
            this._touchStart = null;

            if (Math.abs(deltaX) < 60 || Math.abs(deltaX) < Math.abs(deltaY)) {
                return;
            }

            this._shiftDate(deltaX > 0 ? -1 : 1);
        }, {passive: true},);
    }
}

customElements.define("location-timeline-card", TimelineCard);

window.customCards = window.customCards || [];
window.customCards.push({
    type: "location-timeline-card", name: "Location Timeline Card", description: localize("card.description"),
});
