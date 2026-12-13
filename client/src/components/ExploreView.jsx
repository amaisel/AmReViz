import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { motion as Motion, AnimatePresence } from 'framer-motion';
import Map from './Map';
import EventCard from './EventCard';
import DataInterludeCard from './DataInterludeCard';
import SearchBar from './SearchBar';
import MobileBottomSheet from './MobileBottomSheet';
import { interludes } from '../data/interludes';
import { EVENT_TYPES, typeTheme, SIDES } from '../constants/palette';

// Interleave data interludes into the event sequence after their anchor events
function buildStoryItems(events) {
  const items = [];
  for (const event of events) {
    items.push({ kind: 'event', key: `event-${event.id}`, event });
    for (const interlude of interludes) {
      if (interlude.afterEventId === event.id) {
        items.push({ kind: 'interlude', key: interlude.id, interlude, anchor: event });
      }
    }
  }
  return items;
}

function FilterIcon({ type }) {
  switch (type) {
    case 'battle':
      return <svg viewBox="0 0 16 16" width="14" height="14"><line x1="4" y1="4" x2="12" y2="12" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/><line x1="12" y1="4" x2="4" y2="12" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/></svg>;
    case 'political':
      return <svg viewBox="0 0 16 16" width="14" height="14"><rect x="3.5" y="2" width="9" height="12" rx="1" stroke="currentColor" strokeWidth="1.6" fill="none"/><line x1="5.5" y1="5.5" x2="10.5" y2="5.5" stroke="currentColor" strokeWidth="1.2"/><line x1="5.5" y1="8" x2="10.5" y2="8" stroke="currentColor" strokeWidth="1.2"/></svg>;
    case 'diplomatic':
      return <svg viewBox="0 0 16 16" width="14" height="14"><circle cx="8" cy="8" r="5" stroke="currentColor" strokeWidth="1.6" fill="none"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>;
    case 'military':
      return <svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2L13 5V10C13 12.5 10.5 14.5 8 15C5.5 14.5 3 12.5 3 10V5L8 2Z" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinejoin="round"/></svg>;
    default:
      return null;
  }
}

function FilterBar({ activeFilters, onToggle, darkMode }) {
  return (
    <div className="filter-bar" role="group" aria-label="Filter events by type">
      {Object.entries(EVENT_TYPES).map(([id, meta]) => {
        const theme = typeTheme(id, darkMode);
        const isActive = activeFilters.has(id);
        return (
          <button
            key={id}
            type="button"
            className={`filter-btn ${isActive ? 'active' : ''}`}
            onClick={() => onToggle(id)}
            // Three custom properties, not one: the border and the active fill
            // want the hue, the active label wants the foreground that passes
            // against it, and the inactive label wants the on-surface ink.
            style={{
              '--filter-color': theme.bg,
              '--filter-fg': theme.fg,
              '--filter-ink': theme.ink,
            }}
            aria-pressed={isActive}
          >
            <span className="filter-icon"><FilterIcon type={id} /></span>
            {meta.plural}
          </button>
        );
      })}
    </div>
  );
}

const SPEED_PRESETS = [
  { label: '1x', ms: 4000 },
  { label: '1.5x', ms: 2500 },
  { label: '2x', ms: 1500 },
];

export default function ExploreView({
  events,
  colonyBoundaries,
  darkMode,
  onExitToWelcome,
  initialEventId,
  onConsumeInitialEvent,
  onEventChange, // New prop to sync URL
  routeEventId, // the event the address bar currently names, or null
}) {
  const [activeFilters, setActiveFilters] = useState(
    new Set(['battle', 'political', 'diplomatic', 'military'])
  );
  // Turning points are a judgement, not a type: the events after which the
  // war's direction, its aims, or the balance of forces measurably changed.
  // The preset used to be `battle + diplomatic`, which is every engagement
  // plus the four treaties — 28 of 47 events, and a strict superset of the
  // battles preset beside it. `turningPoint` on the event carries the
  // judgement, and the reason it was made, so the set can be argued with.
  const [turningPointsOnly, setTurningPointsOnly] = useState(false);

  // Filters drive the story, not only the map. Hiding a marker while the
  // reader steps through every card regardless is a filter that does not
  // filter: with the battles alone chosen the story walked straight on into the
  // next political and diplomatic events, and the counter went on reading /51.
  const filteredEvents = useMemo(
    () => events.filter(event => (
      activeFilters.has(event.type) && (!turningPointsOnly || Boolean(event.turningPoint))
    )),
    [events, activeFilters, turningPointsOnly]
  );
  const storyItems = useMemo(() => buildStoryItems(filteredEvents), [filteredEvents]);

  // Where the reader is, by event rather than by position: a filter change
  // renumbers every step, so the index alone means nothing across one.
  const anchorIdRef = useRef(null);

  // Seed from the deep-linked event so the mount-time URL sync doesn't
  // clobber the requested event with event 0
  const [currentIndex, setCurrentIndex] = useState(() => {
    if (initialEventId != null) {
      const idx = storyItems.findIndex(it => it.kind === 'event' && it.event.id === initialEventId);
      if (idx !== -1) return idx;
    }
    return 0;
  });
  const [isPlaying, setIsPlaying] = useState(false);
  // Timeline feature disabled for now; downstream layout props still expect it
  const timelineOpen = false;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [playSpeed, setPlaySpeed] = useState(4000);
  const [fillColonies, setFillColonies] = useState(false);
  const [isMobile, setIsMobile] = useState(
    () => window.matchMedia('(max-width: 768px)').matches
  );
  const [viewMode, setViewMode] = useState('map'); // 'map' | 'cards'

  const toggleViewMode = useCallback(() => {
    setViewMode((prev) => (prev === 'map' ? 'cards' : 'map'));
  }, []);

  // Derive the current story item; interludes anchor to the event before them
  // so the map, year chip, and URL stay on the last real event
  const currentItem = storyItems[currentIndex];
  const isInterlude = currentItem?.kind === 'interlude';
  const currentEvent = isInterlude ? currentItem.anchor : currentItem?.event;

  // Record where the reader is — but not on the render that follows a filter
  // change. The story is renumbered by then, so `currentEvent` is whatever now
  // sits at the old index: narrowing to political events and widening again
  // recorded that stranger and restored to it, landing the reader on the
  // British evacuation of Boston instead of the resignation they were reading.
  const knownStoryRef = useRef(storyItems);
  useEffect(() => {
    if (knownStoryRef.current !== storyItems) {
      knownStoryRef.current = storyItems;
      return; // the restore below owns this pass
    }
    if (currentEvent?.id != null) anchorIdRef.current = currentEvent.id;
  }, [currentEvent, storyItems]);

  // Sync current event to URL when the selected event changes
  const lastSyncedEventId = useRef(null);
  useEffect(() => {
    if (!currentEvent || currentEvent.id === lastSyncedEventId.current) return;
    lastSyncedEventId.current = currentEvent.id;
    onEventChange?.(currentEvent.id);
  }, [currentEvent, onEventChange]);

  // The explore route should always name the event on screen. It can end up
  // naming nothing — the router strips a malformed sub-part like
  // `#/explore/abc`, and arriving from the Data view sets no id at all —
  // while the effect above stays quiet, because the event itself did not
  // change. Safe to re-announce here: a URL that names no event has no jump
  // in flight to clobber, which is why this is gated on `initialEventId` too.
  useEffect(() => {
    if (routeEventId != null || initialEventId != null || !currentEvent) return;
    lastSyncedEventId.current = currentEvent.id;
    onEventChange?.(currentEvent.id);
  }, [routeEventId, initialEventId, currentEvent, onEventChange]);

  useEffect(() => {
    if (initialEventId == null) return undefined;

    const frame = window.requestAnimationFrame(() => {
      // Interludes share their anchor event's URL — if the current item already
      // anchors to the requested event, the deep link is satisfied and jumping
      // would yank us off the interlude.
      if (currentEvent?.id !== initialEventId) {
        const idx = storyItems.findIndex(it => it.kind === 'event' && it.event.id === initialEventId);
        const excluded = idx === -1
          && events.find(event => event.id === initialEventId
            && (!activeFilters.has(event.type) || (turningPointsOnly && !event.turningPoint)));
        if (idx !== -1) {
          setCurrentIndex(idx);
          setIsPlaying(false);
        } else if (excluded) {
          // A link to an event the current filters exclude — a shared URL, or
          // Back into one after narrowing the story. Turn its type back on and
          // let the next pass land on it, rather than answering a link to
          // Yorktown with wherever the reader happened to be.
          anchorIdRef.current = initialEventId;
          setIsPlaying(false);
          setActiveFilters(prev => new Set(prev).add(excluded.type));
          if (!excluded.turningPoint) setTurningPointsOnly(false);
          return; // not consumed: the jump happens once it is in the story
        } else if (currentEvent) {
          // A well-formed id that names no event — #/explore/99999. The story
          // stays where it is, so the address bar has to come back to it:
          // otherwise the URL claims one event while the screen shows another,
          // and copying the link hands someone else the wrong thing. Clearing
          // the sync marker is what lets the effect below re-announce an id it
          // has already reported once.
          lastSyncedEventId.current = null;
          onEventChange?.(currentEvent.id);
        }
      }
      onConsumeInitialEvent?.();
    });

    return () => window.cancelAnimationFrame(frame);
  }, [currentEvent, initialEventId, onConsumeInitialEvent, onEventChange, storyItems, events, activeFilters, turningPointsOnly]);

  const viewRef = useRef(null);
  const mapContainerRef = useRef(null);
  const desktopCardRef = useRef(null);
  const isScrolling = useRef(false);
  const accumulatedDelta = useRef(0);
  const accumulatedDeltaX = useRef(0);

  // Each story step starts at the top, even if the previous card was scrolled.
  useEffect(() => {
    if (desktopCardRef.current) {
      desktopCardRef.current.scrollTop = 0;
    }
  }, [currentIndex, viewMode]);

  const currentYear = currentEvent?.year || 1773;
  const progress = ((currentIndex + 1) / storyItems.length) * 100;

  // id -> position in the canonical order, so the "everything up to here"
  // slice below is a lookup instead of an indexOf scan per candidate.
  // (Plain object, not a Map — `Map` is the map component in this module.)
  const eventOrder = useMemo(() => {
    const order = Object.create(null);
    events.forEach((event, index) => { order[event.id] = index; });
    return order;
  }, [events]);

  const anchorEventIndex = currentEvent ? eventOrder[currentEvent.id] ?? 0 : 0;

  // Memoized so the map isn't handed a new array identity on every render —
  // it redraws 30+ markers and 140 paths when this changes.
  //
  // The event on screen is always on the map, whatever the filters say. The
  // filters thin the markers; they do not change which step the story is on.
  // Without this, filtering to battles while the card showed the Declaration
  // left the map with no active marker, flew it back to the default centre,
  // and — because the map reads the active event from this list — flipped
  // the cartouche back to "The British Colonies" and dropped the Atlantic
  // frame under the Treaty of Paris.
  const mapEvents = useMemo(() => {
    const shown = filteredEvents.filter(event => (eventOrder[event.id] ?? 0) <= anchorEventIndex);
    if (!currentEvent || shown.some(event => event.id === currentEvent.id)) return shown;
    return [...shown, currentEvent].sort((a, b) => eventOrder[a.id] - eventOrder[b.id]);
  }, [filteredEvents, eventOrder, anchorEventIndex, currentEvent]);

  const mapActiveId = currentEvent?.id;

  const speedIndex = SPEED_PRESETS.findIndex(s => s.ms === playSpeed);
  const speedLabel = SPEED_PRESETS[speedIndex]?.label || '1x';

  const togglePlayback = useCallback(() => {
    if (currentIndex >= storyItems.length - 1) {
      setIsPlaying(false);
      return;
    }
    setIsPlaying(prev => !prev);
  }, [currentIndex, storyItems.length]);

  // --- Play/Pause auto-advance (interludes hold 1.5x longer for reading) ---
  useEffect(() => {
    const lastIndex = storyItems.length - 1;
    if (!isPlaying || currentIndex >= lastIndex) return undefined;

    const nextIndex = Math.min(currentIndex + 1, lastIndex);
    const delay = storyItems[currentIndex]?.kind === 'interlude' ? playSpeed * 1.5 : playSpeed;
    const timer = setTimeout(() => {
      setCurrentIndex(nextIndex);
      if (nextIndex >= lastIndex) setIsPlaying(false);
    }, delay);
    return () => clearTimeout(timer);
  }, [isPlaying, playSpeed, currentIndex, storyItems]);

  useEffect(() => {
    const mql = window.matchMedia('(max-width: 768px)');
    const onChange = (e) => {
      setIsMobile(e.matches);
      // Cards focus is desktop-only. Without this, narrowing the window while
      // it is active leaves the map hidden and removes the only control that
      // could bring it back.
      if (e.matches) setViewMode('map');
    };
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  // --- Speed cycle ---
  const cycleSpeed = useCallback(() => {
    setPlaySpeed(prev => {
      const idx = SPEED_PRESETS.findIndex(s => s.ms === prev);
      const next = (idx + 1) % SPEED_PRESETS.length;
      return SPEED_PRESETS[next].ms;
    });
  }, []);

  // --- Filter toggle ---
  const toggleFilter = useCallback((type) => {
    // Reaching for a type chip is a different question from "show me the
    // turning points", so it drops back to filtering by type.
    setTurningPointsOnly(false);
    setActiveFilters(prev => {
      const next = new Set(prev);
      if (next.has(type)) {
        if (next.size > 1) next.delete(type);
      } else {
        next.add(type);
      }
      return next;
    });
  }, []);

  // --- Preset filters ---
  const ALL_TYPES = ['battle', 'political', 'diplomatic', 'military'];
  // No "Major Battles" preset. It selected every event of type `battle` and
  // called them major — Kettle Creek weighing the same as Yorktown — and the
  // Battles chip in the row below already does exactly what it did, without
  // the claim. A preset earns its place by expressing something the chips
  // cannot: a curated set, or a combination.
  const FILTER_PRESETS = [
    { label: 'All Events', filters: ALL_TYPES },
    { label: 'Political Milestones', filters: ['political'] },
    // Every type, narrowed to the flagged events — the set spans battles,
    // a declaration, a treaty and a vote in the Commons, so no union of
    // types describes it.
    { label: 'Turning Points', filters: ALL_TYPES, turningPoints: true },
  ];

  const applyPreset = useCallback((filterIds, turningPoints = false) => {
    setActiveFilters(new Set(filterIds));
    setTurningPointsOnly(turningPoints);
  }, []);

  // --- Wheel navigation ---
  useEffect(() => {
    const THRESHOLD_X = 30;
    const THRESHOLD_Y = 50;
    const LOCKOUT_MS = 350;

    const handleWheel = (e) => {
      if (viewMode === 'cards' || e.target.closest?.('.search-results, .sheet-controls-panel')) return;

      const isVerticalGesture = Math.abs(e.deltaY) >= Math.abs(e.deltaX);

      // Horizontal moves the story; vertical reads the card. A trackpad in a
      // narrow window is the only way to send a wheel to the sheet, and it must
      // behave like the vertical swipe it stands in for — never navigating,
      // including at peek where the entry cannot scroll and nothing happens.
      if (isMobile && isVerticalGesture) return;

      // Let vertically scrollable story and filter panels consume the wheel
      // until they reach an edge; only then resume timeline navigation.
      const scrollPanel = e.target.closest?.('.desktop-event-card, .filters-panel, .bottom-sheet-content');
      if (scrollPanel && isVerticalGesture && scrollPanel.scrollHeight > scrollPanel.clientHeight + 1) {
        const atTop = scrollPanel.scrollTop <= 1;
        const atBottom =
          scrollPanel.scrollTop + scrollPanel.clientHeight >= scrollPanel.scrollHeight - 1;
        const canContinueScrolling =
          (e.deltaY < 0 && !atTop) || (e.deltaY > 0 && !atBottom);

        if (canContinueScrolling) return;
      }

      e.preventDefault();
      if (isScrolling.current) return;

      const useHorizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY) * 0.5;

      if (useHorizontal) {
        accumulatedDeltaX.current += e.deltaX;
        accumulatedDelta.current = 0;
      } else {
        accumulatedDelta.current += e.deltaY;
        accumulatedDeltaX.current = 0;
      }

      const triggered = useHorizontal
        ? Math.abs(accumulatedDeltaX.current) >= THRESHOLD_X
        : Math.abs(accumulatedDelta.current) >= THRESHOLD_Y;

      if (triggered) {
        isScrolling.current = true;
        setIsPlaying(false);
        const delta = useHorizontal ? accumulatedDeltaX.current : accumulatedDelta.current;

        if (delta > 0) {
          setCurrentIndex(prev => Math.min(prev + 1, storyItems.length - 1));
        } else {
          setCurrentIndex(prev => Math.max(prev - 1, 0));
        }

        accumulatedDelta.current = 0;
        accumulatedDeltaX.current = 0;
        setTimeout(() => { isScrolling.current = false; }, LOCKOUT_MS);
      }
    };

    const el = viewRef.current;
    if (!el) return;
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [storyItems.length, viewMode, isMobile]);

  // --- Keyboard navigation ---
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
      // Chords belong to the browser and the OS. Cmd+C is how a reader copies
      // a passage from the card; Cmd+1 switches tabs; Alt+→ and Cmd+← are
      // Forward and Back. Every one of them used to be read as its bare key.
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if ((e.key === 'c' || e.key === 'C') && !isMobile) {
        e.preventDefault();
        toggleViewMode();
        return;
      }

      if (e.key === 'Escape' && viewMode === 'cards') {
        e.preventDefault();
        setViewMode('map');
        return;
      }

      if (e.key === ' ') {
        // Space is how a button is pressed. With a button focused — Next,
        // Filter, a map marker — it activates that button and nothing else;
        // claiming it here meant no control in the story could be pressed
        // with Space at all, and a focused marker both jumped and started
        // playback. Shift+Space is the browser's page-up.
        if (e.shiftKey) return;
        if (e.target instanceof Element && e.target.closest('button, a[href], [role="button"], [role="option"], summary')) return;
        e.preventDefault();
        togglePlayback();
        return;
      }

      // Left/right walk the timeline; up/down are reserved for reading the
      // card. Binding both axes to navigation meant a long entry could not be
      // scrolled with the keyboard at all.
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        isScrolling.current = true;
        setCurrentIndex(prev => Math.min(prev + 1, storyItems.length - 1));
        setTimeout(() => { isScrolling.current = false; }, 300);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsPlaying(false);
        isScrolling.current = true;
        setCurrentIndex(prev => Math.max(prev - 1, 0));
        setTimeout(() => { isScrolling.current = false; }, 300);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        // Drive the story panel explicitly rather than relying on focus: the
        // card is a plain scroll container, and after a map click or a swipe
        // focus is rarely inside it.
        const panel = desktopCardRef.current;
        if (!panel || panel.scrollHeight <= panel.clientHeight + 1) return;
        e.preventDefault();
        panel.scrollBy({ top: e.key === 'ArrowDown' ? 120 : -120, behavior: 'smooth' });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [storyItems.length, togglePlayback, viewMode, toggleViewMode, isMobile]);

  // Put them back after a filter change: on the same event if it survived,
  // otherwise on the nearest one that did, so narrowing to battles from a
  // political event lands on the fighting either side of it rather than at
  // 1765 again.
  useEffect(() => {
    const id = anchorIdRef.current;
    if (id == null) return;

    const exact = storyItems.findIndex(item => item.kind === 'event' && item.event.id === id);
    if (exact !== -1) {
      setCurrentIndex(exact);
      return;
    }

    const position = eventOrder[id] ?? 0;
    let nearest = 0;
    let distance = Infinity;
    storyItems.forEach((item, index) => {
      if (item.kind !== 'event') return;
      const gap = Math.abs((eventOrder[item.event.id] ?? 0) - position);
      if (gap < distance) { distance = gap; nearest = index; }
    });
    setCurrentIndex(nearest);
    // Deliberately keyed on the shape of the story rather than on the anchor:
    // the anchor changes with every step, and depending on it would pull the
    // reader back to it. The ref is read, not subscribed to.
  }, [storyItems, eventOrder]);

  // --- Jump to an event by id (map, timeline, search, interlude charts) ---
  const jumpToEvent = useCallback((id) => {
    setIsPlaying(false);
    const idx = storyItems.findIndex(it => it.kind === 'event' && it.event.id === id);
    if (idx !== -1) {
      setCurrentIndex(idx);
      return;
    }
    // Search, the map and the data view can all name an event the current
    // filters exclude. Answering with silence would be the worst of both:
    // turn its type back on and let the effect above land on it.
    const target = events.find(event => event.id === id);
    if (!target) return;
    anchorIdRef.current = id;
    setActiveFilters(prev => (prev.has(target.type) ? prev : new Set(prev).add(target.type)));
    if (!target.turningPoint) setTurningPointsOnly(false);
  }, [storyItems, events]);

  const handleMapEventClick = jumpToEvent;
  const handleSearchSelect = jumpToEvent;

  // --- Onboarding hint (first visit) ---
  const [showHint, setShowHint] = useState(() => {
    try {
      return !sessionStorage.getItem('amreviz-hint-dismissed');
    } catch { return true; }
  });

  const dismissHint = useCallback(() => {
    setShowHint(false);
    try {
      sessionStorage.setItem('amreviz-hint-dismissed', '1');
    } catch {
      // Session storage can be unavailable in privacy-restricted contexts.
    }
  }, []);

  useEffect(() => {
    if (!showHint) return;
    const timer = setTimeout(dismissHint, 6000);
    return () => clearTimeout(timer);
  }, [showHint, dismissHint]);

  // --- Prev/Next handlers ---
  const handlePrevEvent = useCallback(() => {
    dismissHint();
    setIsPlaying(false);
    setCurrentIndex(prev => Math.max(prev - 1, 0));
  }, [dismissHint]);

  const handleNextEvent = useCallback(() => {
    dismissHint();
    setIsPlaying(false);
    setCurrentIndex(prev => Math.min(prev + 1, storyItems.length - 1));
  }, [dismissHint, storyItems.length]);

  const handleReplay = useCallback(() => {
    setCurrentIndex(0);
    setIsPlaying(true);
  }, []);

  // Rebuilt only when the step changes, so an unrelated re-render cannot make
  // the region re-announce the same event.
  const stepAnnouncement = useMemo(() => {
    if (!currentItem) return '';
    const position = `Step ${currentIndex + 1} of ${storyItems.length}`;
    if (currentItem.kind === 'interlude') {
      return `${position}. ${currentItem.interlude.title}, a data interlude.`;
    }
    const event = currentItem.event;
    return `${position}. ${event.title}, ${event.year}. ${event.location.split('\n').join(', ')}.`;
  }, [currentItem, currentIndex, storyItems.length]);

  const activeFilterCount = activeFilters.size;
  const isAtEnd = currentIndex === storyItems.length - 1;
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex < storyItems.length - 1;

  const cardContent = isInterlude ? (
    <DataInterludeCard
      interlude={currentItem.interlude}
      darkMode={darkMode}
      timelineOpen={timelineOpen}
      onPrev={handlePrevEvent}
      onNext={handleNextEvent}
      hasPrev={hasPrev}
      hasNext={hasNext}
      onBattleClick={jumpToEvent}
    />
  ) : (
    <EventCard
      event={currentEvent}
      darkMode={darkMode}
      timelineOpen={timelineOpen}
      onPrev={handlePrevEvent}
      onNext={handleNextEvent}
      hasPrev={hasPrev}
      hasNext={hasNext}
    />
  );

  const filtersPanelContent = (
    <>
      <div className="filter-presets">
        {FILTER_PRESETS.map((preset) => {
          const isActive = preset.filters.length === activeFilters.size &&
            preset.filters.every(f => activeFilters.has(f)) &&
            Boolean(preset.turningPoints) === turningPointsOnly;
          return (
            <button
              key={preset.label}
              className={`filter-preset-chip ${isActive ? 'active' : ''}`}
              onClick={() => applyPreset(preset.filters, preset.turningPoints)}
            >
              {preset.label}
            </button>
          );
        })}
      </div>
      <FilterBar activeFilters={activeFilters} onToggle={toggleFilter} darkMode={darkMode} />
      {viewMode === 'map' && (
        <label className="checkbox-label" style={{ marginTop: '0.5rem' }}>
          <input
            type="checkbox"
            checked={fillColonies}
            onChange={() => setFillColonies(!fillColonies)}
          />
          Color colonies
        </label>
      )}
      {viewMode === 'map' && (
        <div className="filters-legend-section">
          <h4 className="filters-legend-title">Map Legend</h4>
          <div className="filters-legend-rows">
            <span className="filters-legend-item">
              <span className="legend-dot" style={{ background: SIDES.american }} />
              American
            </span>
            <span className="filters-legend-item">
              <span className="legend-dot" style={{ background: SIDES.british }} />
              British
            </span>
          </div>
        </div>
      )}
    </>
  );

  const playbackButton = (
    <button
      className={`explore-btn playback-btn ${isPlaying ? 'active' : ''}`}
      onClick={togglePlayback}
      // Nothing left to play at the last step; Replay lives in the end card.
      disabled={isAtEnd}
    >
      {isPlaying ? (
        <>
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
          Pause
        </>
      ) : (
        <>
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="5 3 19 12 5 21 5 3"/></svg>
          Play
        </>
      )}
    </button>
  );

  const speedButton = (
    <button className="speed-indicator" onClick={cycleSpeed}>
      {speedLabel}
    </button>
  );

  const searchField = (
    <SearchBar
      events={events}
      onEventSelect={handleSearchSelect}
      darkMode={darkMode}
    />
  );

  const filterToggleButton = (
    <button
      aria-label="Filter"
      aria-expanded={filtersOpen}
      className={`explore-btn filter-toggle-btn ${filtersOpen ? 'active' : ''}`}
      onClick={() => setFiltersOpen(prev => !prev)}
    >
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>
      Filter
      {turningPointsOnly ? (
        <span className="filter-count-badge">TP</span>
      ) : activeFilterCount < 4 && (
        <span className="filter-count-badge">{activeFilterCount}</span>
      )}
    </button>
  );

  const viewModeButton = (
    <button
      type="button"
      className={`explore-btn view-mode-toggle-btn ${viewMode === 'cards' ? 'active' : ''}`}
      onClick={toggleViewMode}
      aria-label={viewMode === 'map' ? 'Focus cards' : 'Show map'}
    >
      {viewMode === 'map' ? (
        <>
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="4 14 4 20 10 20" />
            <polyline points="20 10 20 4 14 4" />
            <line x1="14" y1="10" x2="21" y2="3" />
            <line x1="3" y1="21" x2="10" y2="14" />
          </svg>
          <span>Focus cards</span>
        </>
      ) : (
        <>
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6" />
            <line x1="8" y1="2" x2="8" y2="18" />
            <line x1="16" y1="6" x2="16" y2="22" />
          </svg>
          <span>Show map</span>
        </>
      )}
    </button>
  );

  // Desktop rail: unchanged in content from the single row it replaces.
  const controlsContent = (
    <>
      {playbackButton}
      {speedButton}
      <span className="controls-divider" />
      {filterToggleButton}
      {searchField}
      <span className="controls-divider" />
      {viewModeButton}
    </>
  );

  // Mobile: one flat panel behind the sheet's control button. No Filter
  // toggle — the panel is already the disclosure, so the chips sit in it
  // directly rather than behind a second one.
  const sheetPanelContent = (
    <>
      <div className="sheet-panel-playback">
        {playbackButton}
        {speedButton}
      </div>
      {searchField}
      {filtersPanelContent}
    </>
  );

  return (
    <div className={`scrollytelling-view ${darkMode ? 'dark' : ''} view-mode-${viewMode}`} ref={viewRef}>
      {/* Full-screen Map — CSS-hidden in cards mode; never unmount */}
      {/* `inert` both hides this from assistive tech and pulls its contents
          out of the tab order; aria-hidden alone left Leaflet's controls
          focusable inside a hidden subtree. A boolean, not `''`: React 19
          treats an empty string as false, logs an error, and drops the
          attribute — so it was never actually applied. */}
      <div
        className="scrolly-map-container"
        ref={mapContainerRef}
        inert={viewMode === 'cards'}
      >
        <Map
          events={mapEvents}
          colonyBoundaries={colonyBoundaries}
          activeEventId={mapActiveId}
          onEventClick={handleMapEventClick}
          showColonies={true}
          fillColonies={fillColonies}
          darkMode={darkMode}
          hideFutureEvents={false}
          scrollWheelZoom={false}
          mapVisible={viewMode === 'map'}
        />
      </div>

      {/* Moving through the story repaints the map and swaps the card with
          nothing said out loud. Announce the step politely, so it lands after
          whatever the reader was already listening to. */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {stepAnnouncement}
      </div>

      {/* Compact status chip — year + progress merged */}
      <div className="explore-status-chip">
        <Motion.span
          className="status-chip-year"
          key={currentYear}
          initial={{ opacity: 0.6 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.2 }}
        >
          {currentYear}
        </Motion.span>
        <div className="status-chip-progress">
          <div className="status-chip-track">
            <Motion.div
              className="status-chip-fill"
              animate={{ width: `${progress}%` }}
              transition={{ duration: 0.3 }}
            />
          </div>
          <span className="status-chip-counter">{currentIndex + 1}/{storyItems.length}</span>
        </div>
      </div>

      {/* Desktop: absolute-positioned controls (the sheet carries them on mobile) */}
      {!isMobile && (
        <div className={`explore-controls desktop-controls ${timelineOpen ? 'timeline-open' : ''}`}>
          {controlsContent}
        </div>
      )}

      {/* Filters panel — floating above controls on desktop, inside the sheet on mobile */}
      <AnimatePresence>
        {filtersOpen && !isMobile && (
          <Motion.div
            className={`filters-panel ${timelineOpen ? 'timeline-open' : ''}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.2 }}
          >
            {filtersPanelContent}
          </Motion.div>
        )}
      </AnimatePresence>

      {/* Desktop: event or interlude story panel. Mounted only off-mobile —
          the bottom sheet renders the same card, and keeping both in the DOM
          duplicated every card, chart and search field behind display:none. */}
      {!isMobile && (
        <div
          className={`desktop-event-card ${timelineOpen ? 'timeline-open' : ''}`}
          ref={desktopCardRef}
          // A scroll container has to be reachable by keyboard on its own,
          // not only through the global arrow handler.
          tabIndex={0}
          role="region"
          aria-label="Event details"
        >
          {cardContent}
        </div>
      )}

      {/* Mobile/Tablet: draggable bottom sheet */}
      {isMobile && (
        <MobileBottomSheet
          eventId={currentItem?.key}
          darkMode={darkMode}
          onPrev={handlePrevEvent}
          onNext={handleNextEvent}
          hasPrev={hasPrev}
          hasNext={hasNext}
          isPlaying={isPlaying}
          onTogglePlayback={togglePlayback}
          onInteract={dismissHint}
          panelContent={sheetPanelContent}
        >
          {cardContent}
        </MobileBottomSheet>
      )}

      {/* Onboarding hint */}
      <AnimatePresence>
        {showHint && (
          <Motion.div
            className="explore-onboarding-hint"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.4 }}
          >
            <span>
              {isMobile
                ? 'Swipe left or right to move through events'
                : 'Use ← → , scroll, or Play to move through events'}
            </span>
            <button className="hint-dismiss" onClick={dismissHint} aria-label="Dismiss hint">
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="4" y1="4" x2="12" y2="12"/><line x1="12" y1="4" x2="4" y2="12"/></svg>
            </button>
          </Motion.div>
        )}
      </AnimatePresence>

      {/* End of Timeline overlay */}
      {isAtEnd && (
        <Motion.div
          className="story-end"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.5 }}
        >
          <p>End of Timeline</p>
          <div className="story-end-actions">
            <button className="explore-btn" onClick={handleReplay}>Replay</button>
            <button className="explore-btn" onClick={onExitToWelcome}>Start Over</button>
          </div>
        </Motion.div>
      )}
    </div>
  );
}
