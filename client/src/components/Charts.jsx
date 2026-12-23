import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  Cell,
  Legend,
  ReferenceLine,
  LabelList,
  useActiveTooltipLabel,
  usePlotArea,
} from 'recharts';
import { useState, useEffect, useRef, useCallback, useId } from 'react';
import { motion as Motion } from 'framer-motion';
import { chartSeries, chartInk } from '../constants/palette';
import useReducedMotion from '../hooks/useReducedMotion';

// The entry rise-and-fade, or nothing at all when motion is reduced. The
// charts were the one place that still animated regardless of preference —
// and with everything else at rest, a title mid-fade is what an accessibility
// scan of the data view kept catching.
function entrance(reduceMotion, delay = 0) {
  if (reduceMotion) return { initial: false };
  return {
    initial: { opacity: 0, y: 20 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.5, delay },
  };
}

// Legend labels and tooltip rows in body ink, with the series colour carried by
// a swatch beside them.
//
// Recharts paints both in the series colour by default, which is how the gold
// line — perfectly legible as a stroke — ended up as 2.41:1 text in light
// mode, and the navy as 1.15:1 text in dark. Separating the two jobs means the
// series colours only have to satisfy the 3:1 graphic threshold.
const legendLabel = (value, entry, darkMode) => (
  <span style={{ color: chartInk(darkMode).body }}>{value}</span>
);

// A table of the same numbers, for readers who cannot see the chart at all.
// An SVG in a labelled region announces that a chart exists and then offers
// nothing; this is the chart's content.
const ChartTable = ({ caption, columns, rows }) => (
  <table className="sr-only">
    <caption>{caption}</caption>
    <thead>
      <tr>{columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr>
    </thead>
    <tbody>
      {rows.map((cells) => (
        <tr key={String(cells[0])}>
          <th scope="row">{cells[0]}</th>
          {cells.slice(1).map((cell, i) => <td key={columns[i + 1]}>{cell}</td>)}
        </tr>
      ))}
    </tbody>
  </table>
);

const REGION_NAMES = { north: 'Northern', mid: 'Mid-Atlantic', south: 'Southern' };

// Shared chronological scale for the stacked troop curve + campaign bars.
// Both charts plot years as offsets from 1775 so a BarChart (which insists
// on including 0) and an AreaChart share one numeric domain. 7 is the right
// fence — the end of 1781. Army points stop at 1781 (offset 6).
const SHARED_YEAR_ORIGIN = 1775;
const SHARED_AXIS_DOMAIN = [0, 7];
const SHARED_AXIS_TICKS = [0, 1, 2, 3, 4, 5, 6];
const SHARED_TIME_MARGIN = { top: 20, right: 16, left: 4, bottom: 4 };
const SHARED_Y_AXIS_WIDTH = 120;
// One size for the shared year axis. The troop curve drew it at 11px and the
// campaign bars at 12px, so a pair meant to read as one axis rendered the same
// years at two sizes — invisible until the scale below multiplied the gap.
const SHARED_AXIS_TICK_SIZE = 12;

// Seven year labels want about 230px of plot between them. On a phone they had
// nothing like it: the campaign axis gives 120px of its width to the region
// names, and what was left ran the labels into each other by up to 9.6px —
// 1775 through 1781 rendered as one unbroken string of digits. `interval={0}`
// is why Recharts did not drop any of its own: the two charts share a scale
// and a tick that vanished from one but not the other would break the
// alignment the shared axis exists for.
//
// So they thin together instead, on the same threshold and to the same
// subset. Stacked in one column they are always the same width, so both reach
// the same answer; the endpoints a reader needs to place the war — 1775 and
// 1781 — survive either way.
const SHARED_AXIS_TICKS_SPARSE = [0, 2, 4, 6];
const SHARED_AXIS_DENSE_MIN_WIDTH = 380;

// Everything inside a chart — tick type, the label gutter, the row height, the
// plot itself — is set in pixels through Recharts props, so none of it can be
// scaled from the stylesheet the way the story panel's prose is. On a display
// wide enough for a 1760px column the axes were still 11px and the plot still
// 280px tall: a letterbox of tiny type across a very wide card.
//
// The steps are keyed to the chart's own width rather than the viewport's,
// because a chart in a narrow panel on a wide screen is still a narrow chart.
// Below 1200px nothing changes, which keeps every layout at or under a 1600px
// viewport exactly where it was.
const CHART_SCALE_STEPS = [
  { from: 2000, scale: 1.5 },
  { from: 1600, scale: 1.35 },
  { from: 1200, scale: 1.2 },
];

const chartScaleFor = (width) => CHART_SCALE_STEPS.find((step) => width >= step.from)?.scale ?? 1;

function useChartMetrics() {
  const ref = useRef(null);
  const [metrics, setMetrics] = useState({ ticks: SHARED_AXIS_TICKS, scale: 1 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => {
      const { width } = el.getBoundingClientRect();
      if (!width) return;
      const ticks = width < SHARED_AXIS_DENSE_MIN_WIDTH ? SHARED_AXIS_TICKS_SPARSE : SHARED_AXIS_TICKS;
      const scale = chartScaleFor(width);
      setMetrics((prev) => (prev.ticks === ticks && prev.scale === scale ? prev : { ticks, scale }));
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    // The chart inside sizes itself a frame after mount.
    const frame = requestAnimationFrame(measure);
    return () => {
      observer?.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  return [ref, metrics];
}

function utcYearFraction(iso) {
  const date = new Date(iso);
  const year = date.getUTCFullYear();
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1);
  return year + (date.getTime() - start) / (end - start);
}

function yearToAxis(year) {
  return year - SHARED_YEAR_ORIGIN;
}

function formatYearTick(value) {
  return String(Math.round(value + SHARED_YEAR_ORIGIN));
}

// Reports the year the tooltip is on, whether a pointer or the arrow keys put
// it there. Recharts moves a keyboard reader along the chart but has no event
// for it, and its own Enter only hides the tooltip.
function ActiveLabelProbe({ onChange }) {
  const label = useActiveTooltipLabel();
  useEffect(() => { onChange(label); }, [label, onChange]);
  return null;
}

// The Crown's hatch as a CSS background, for tooltip swatches that cannot
// reference the chart's SVG pattern.
const hatchSwatch = (hue) => `repeating-linear-gradient(135deg, ${hue} 0 2px, ${hue}55 2px 4px)`;

const excludedLabel = ({ uncounted }, side) => (uncounted?.side === side ? uncounted.label : null);

const CustomTooltip = ({ active, payload, label, darkMode, hatchHue }) => {
  const excluded = payload?.[0]?.payload?.uncounted;
  if (active && payload && payload.length) {
    return (
      <div style={{
        background: darkMode ? 'rgba(22, 27, 34, 0.95)' : 'rgba(255, 255, 255, 0.95)',
        border: `1px solid ${darkMode ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)'}`,
        backdropFilter: 'blur(8px)',
        padding: '10px 14px',
        fontFamily: 'var(--font-body)',
        borderRadius: '8px',
        fontSize: '13px',
        boxShadow: '0 4px 12px rgba(0,0,0,0.15)'
      }}>
        <p style={{
          margin: '0 0 6px 0',
          fontWeight: 'bold',
          color: darkMode ? '#E6EDF5' : '#0A244A'
        }}>
          {label}
        </p>
        {payload.map((entry, index) => (
          <p key={index} style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            margin: '3px 0',
            // The row reads in body ink; the swatch carries the series colour.
            // Painting the text itself in the series colour is what made the
            // gold row 2.41:1 and the dark-mode navy row 1.15:1.
            color: darkMode ? '#E6EDF5' : '#1A1A1A'
          }}>
            <span
              aria-hidden="true"
              style={{
                width: '9px',
                height: '9px',
                borderRadius: '2px',
                background: String(entry.color).startsWith('url(') ? hatchSwatch(hatchHue) : entry.color,
                flexShrink: 0
              }}
            />
            {entry.name}: {typeof entry.value === 'number'
              ? entry.value.toLocaleString(undefined, entry.value < 100
                ? { maximumFractionDigits: 3 }
                : undefined)
              : entry.value}
            {excluded && entry.dataKey === `${excluded.side}Casualties` && ` (excludes ${excluded.label})`}
          </p>
        ))}
      </div>
    );
  }
  return null;
};

const ChartSource = ({ source, note }) => (
  <div className="chart-source-row">
    {note && <span>{note}</span>}
    {source && (
      <a className="chart-source" href={source.url} target="_blank" rel="noreferrer">
        Source: {source.label} ↗
      </a>
    )}
  </div>
);

// A compact chart takes its height from CSS — `--compact-chart-height` — so the
// story panel can scale it with the viewport the way it scales the type; the
// fallback is the fixed height each chart had before. Recharts sizes its
// container from props alone, so the height has to live on a frame around it
// with the chart filling that frame.
function CompactFrame({ compact, fallback, children }) {
  if (!compact) return children;
  return (
    <div className="chart-compact-frame" style={{ height: `var(--compact-chart-height, ${fallback}px)` }}>
      {children}
    </div>
  );
}

// A vertical scroll frame that says so. The compact casualties chart keeps a
// readable row per engagement and scrolls when the list outgrows its frame,
// but a frame that scrolls silently is a chart that ends early: at the Full
// Ledger, 1440x900 showed nine battles of twenty-three, stopping in 1777 with
// Yorktown — the interlude's own anchor — below the fold and nothing to say
// so. The frame marks itself while there is more below, and the CSS draws a
// fade over that edge.
function ScrollFrame({ className, label, children }) {
  const ref = useRef(null);
  const [more, setMore] = useState(false);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const remaining = el.scrollHeight - el.clientHeight - el.scrollTop;
    setMore((prev) => {
      const next = remaining > 2;
      return prev === next ? prev : next;
    });
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    // The chart inside sizes itself a frame after mount.
    const frame = requestAnimationFrame(measure);
    return () => {
      observer?.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [measure, children]);

  return (
    <div
      ref={ref}
      className={`chart-scroll-frame chart-scroll-frame--y ${more ? 'has-more' : ''} ${className ?? ''}`}
      tabIndex={0}
      role="group"
      aria-label={label}
      onScroll={measure}
    >
      {children}
    </div>
  );
}

export function ArmyChart({
  data,
  darkMode,
  onYearClick,
  source,
  compact = false,
  sharedTimeAxis = false,
}) {
  const ink = chartInk(darkMode);
  const textColor = ink.muted;
  const continental = chartSeries('american', darkMode);
  const militia = chartSeries('militia', darkMode);
  const reduceMotion = useReducedMotion();
  const timeMargin = sharedTimeAxis
    ? SHARED_TIME_MARGIN
    : { top: 20, right: 30, left: 0, bottom: 0 };
  const plotData = sharedTimeAxis
    ? data.map((d) => ({ ...d, axisYear: yearToAxis(d.year) }))
    : data;
  const [chartRef, { ticks: sharedTicks, scale }] = useChartMetrics();
  const px = (size) => Math.round(size * scale);

  const activeYear = useRef(null);
  const trackYear = useCallback((label) => {
    activeYear.current = label == null ? null : Number(label) + (sharedTimeAxis ? SHARED_YEAR_ORIGIN : 0);
  }, [sharedTimeAxis]);
  // Captured, so Recharts does not also take Enter as "hide the tooltip".
  const handleKeyDown = (event) => {
    if (!onYearClick || (event.key !== 'Enter' && event.key !== ' ')) return;
    if (!event.target.closest?.('.recharts-surface') || activeYear.current == null) return;
    event.preventDefault();
    event.stopPropagation();
    onYearClick(activeYear.current);
  };

  return (
    <Motion.div
      ref={chartRef}
      className={`chart-container ${compact ? 'compact' : ''}`}
      {...entrance(reduceMotion)}
      role="region"
      aria-label="American Troops Furnished by Year Chart"
      onKeyDownCapture={handleKeyDown}
    >
      {!compact && (
        <>
          <h3 className="chart-title">American Troops Furnished by Year</h3>
          <p className="chart-takeaway">
            These annual service totals are higher than the army present at any one time because
            short enlistments, militia tours, and reenlistments could count the same person again.
            {sharedTimeAxis
              ? ' The campaign bars below share these years.'
              : ''}
            {' '}Click a year to open it in the story, or select the chart and use the arrow
            keys and Enter.
          </p>
        </>
      )}
      <CompactFrame compact={compact} fallback={200}>
      <ResponsiveContainer
        width="100%"
        height={compact ? '100%' : px(280)}
        minWidth={0}
        initialDimension={{ width: 320, height: compact ? 200 : 280 }}
      >
        {/* The click handler belongs on the chart, not on the two <Area>s.
            Recharts 3 fires an Area's onClick for the filled shape only — not
            for the dots the `cursor: pointer` was advertising — so a click on
            a year's marker reached nothing at all. On the chart it also means
            the whole column is the target, rather than an 11px dot. */}
        <AreaChart
          aria-label={`American troops furnished by year. Left and right arrows move between years${onYearClick ? '; Enter opens the year in the story' : ''}.`}
          data={plotData}
          margin={timeMargin}
          onClick={(state) => {
            const index = Number(state?.activeIndex);
            const datum = Number.isInteger(index) ? data[index] : undefined;
            if (datum?.year != null) onYearClick?.(datum.year);
          }}
          style={onYearClick ? { cursor: 'pointer' } : undefined}
        >
          <ActiveLabelProbe onChange={trackYear} />
          <defs>
            <linearGradient id="colorContinental" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={continental.hue} stopOpacity={0.8} />
              <stop offset="95%" stopColor={continental.hue} stopOpacity={0.1} />
            </linearGradient>
            <linearGradient id="colorMilitia" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={militia.hue} stopOpacity={0.75} />
              <stop offset="95%" stopColor={militia.hue} stopOpacity={0.15} />
            </linearGradient>
          </defs>
          <XAxis
            type={sharedTimeAxis ? 'number' : 'category'}
            dataKey={sharedTimeAxis ? 'axisYear' : 'year'}
            domain={sharedTimeAxis ? SHARED_AXIS_DOMAIN : undefined}
            ticks={sharedTimeAxis ? sharedTicks : undefined}
            tickFormatter={sharedTimeAxis ? formatYearTick : undefined}
            allowDecimals={false}
            interval={sharedTimeAxis ? 0 : undefined}
            minTickGap={sharedTimeAxis ? 0 : undefined}
            padding={sharedTimeAxis ? { left: 0, right: 0 } : undefined}
            stroke={textColor}
            tick={{ fontSize: px(sharedTimeAxis ? SHARED_AXIS_TICK_SIZE : 12), fill: textColor }}
            axisLine={{ stroke: textColor, strokeOpacity: 0.4 }}
            tickLine={{ stroke: textColor, strokeOpacity: 0.3 }}
            label={sharedTimeAxis ? undefined : {
              value: 'Year',
              position: 'insideBottomRight',
              offset: -5,
              fontSize: 11,
              fill: textColor,
            }}
          />
          <YAxis
            width={sharedTimeAxis ? px(SHARED_Y_AXIS_WIDTH) : undefined}
            stroke={textColor}
            tick={{ fontSize: px(12), fill: textColor }}
            tickFormatter={(value) => `${value / 1000}k`}
            axisLine={{ stroke: textColor, strokeOpacity: 0.4 }}
            tickLine={{ stroke: textColor, strokeOpacity: 0.3 }}
            label={{ value: 'Troops furnished', angle: -90, position: 'insideLeft', offset: 15, fontSize: px(11), fill: textColor }}
          />
          <Tooltip
            content={(props) => (
              <CustomTooltip
                {...props}
                label={sharedTimeAxis && props.label != null
                  ? formatYearTick(props.label)
                  : props.label}
                darkMode={darkMode}
              />
            )}
          />
          <Legend
            wrapperStyle={{ paddingTop: '20px', fontSize: `${px(13)}px` }}
            formatter={(value, entry) => legendLabel(value, entry, darkMode)}
          />
          <ReferenceLine
            x={sharedTimeAxis ? yearToAxis(1778) : 1778}
            stroke={ink.body}
            strokeDasharray="3 3"
            label={{
              value: 'Valley Forge',
              position: 'top',
              fontSize: 11,
              fill: ink.body,
              fontWeight: 600
            }}
          />
          <Area
            type="monotone"
            dataKey="continentalPay"
            name="In Continental pay"
            stroke={continental.hue}
            fill="url(#colorContinental)"
            strokeWidth={3}
            stackId="troops"
            dot={{ fill: continental.hue, r: 4 }}
            activeDot={{ r: 6, cursor: 'pointer' }}
          />
          <Area
            type="monotone"
            dataKey="militia"
            name="Militia & short-term troops"
            stroke={militia.hue}
            // Dashed as well as gold. Under deuteranopia the two series sit
            // close enough that colour alone is a weak signal.
            strokeDasharray={militia.dash}
            fill="url(#colorMilitia)"
            strokeWidth={3}
            stackId="troops"
            dot={{ fill: militia.hue, r: 4 }}
            activeDot={{ r: 6, cursor: 'pointer' }}
          />
        </AreaChart>
      </ResponsiveContainer>
      </CompactFrame>
      <ChartTable
        caption="American troops furnished by year"
        columns={['Year', 'In Continental pay', 'Militia & short-term troops']}
        rows={data.map((d) => [
          d.year,
          d.continentalPay.toLocaleString(),
          d.militia.toLocaleString(),
        ])}
      />
      {!compact && (
        <ChartSource
          source={source}
          note="Militia records are fragmentary; the source labels part of this series conjectural."
        />
      )}
    </Motion.div>
  );
}

export function TradeChart({ data, darkMode, source, compact = false }) {
  const ink = chartInk(darkMode);
  const textColor = ink.muted;
  const exports_ = chartSeries('american', darkMode);
  const imports_ = chartSeries('british', darkMode);
  const peakImports = data.find(entry => entry.year === 1771)?.colonialImports ?? 0;
  const finalImports = data.find(entry => entry.year === 1776)?.colonialImports ?? 0;
  const importDrop = peakImports
    ? ((1 - finalImports / peakImports) * 100).toFixed(1)
    : '0.0';
  const reduceMotion = useReducedMotion();
  const [chartRef, { scale }] = useChartMetrics();
  const px = (size) => Math.round(size * scale);

  return (
    <Motion.div
      ref={chartRef}
      className={`chart-container ${compact ? 'compact' : ''}`}
      {...entrance(reduceMotion, compact ? 0 : 0.15)}
      role="region"
      aria-label="Colonial Trade Chart"
    >
      {!compact && (
        <>
          <h3 className="chart-title">Colonial Trade Impact</h3>
          <p className="chart-takeaway">
            Recorded imports from England fell {importDrop}% between 1771 and 1776 as boycotts and
            war severed trade. Official customs values in millions of pounds sterling (£).
          </p>
        </>
      )}
      <CompactFrame compact={compact} fallback={200}>
      <ResponsiveContainer
        width="100%"
        height={compact ? '100%' : px(280)}
        minWidth={0}
        initialDimension={{ width: 320, height: compact ? 200 : 280 }}
      >
        <LineChart aria-label="Colonial trade with England by year. Left and right arrows move between years." data={data} margin={{ top: 20, right: 30, left: 0, bottom: 0 }}>
          <XAxis
            dataKey="year"
            stroke={textColor}
            tick={{ fontSize: px(12), fill: textColor }}
            axisLine={{ stroke: textColor, strokeOpacity: 0.4 }}
            tickLine={{ stroke: textColor, strokeOpacity: 0.3 }}
          />
          <YAxis
            stroke={textColor}
            tick={{ fontSize: px(12), fill: textColor }}
            axisLine={{ stroke: textColor, strokeOpacity: 0.4 }}
            tickLine={{ stroke: textColor, strokeOpacity: 0.3 }}
            label={{ value: 'Value (£m)', angle: -90, position: 'insideLeft', offset: 15, fontSize: px(11), fill: textColor }}
          />
          <Tooltip content={<CustomTooltip darkMode={darkMode} />} />
          <Legend
            wrapperStyle={{ paddingTop: '20px', fontSize: `${px(13)}px` }}
            formatter={(value, entry) => legendLabel(value, entry, darkMode)}
          />
          <ReferenceLine
            x={1775}
            stroke={ink.body}
            strokeDasharray="3 3" 
            label={{ 
              value: 'War Begins', 
              position: 'top', 
              fontSize: 11, 
              fill: textColor,
              fontWeight: 600
            }} 
          />
          <Line
            type="monotone"
            dataKey="colonialExports"
            name="Exports to England"
            stroke={exports_.hue}
            strokeWidth={3}
            dot={{ fill: exports_.hue, r: 5 }}
            activeDot={{ r: 7 }}
          />
          <Line
            type="monotone"
            dataKey="colonialImports"
            name="Imports from England"
            stroke={imports_.hue}
            // The two trade lines cross repeatedly, and navy against red is
            // the pairing protanopia flattens hardest. The dash tells them
            // apart where the colour cannot.
            strokeDasharray={imports_.dash}
            strokeWidth={3}
            dot={{ fill: imports_.hue, r: 5 }}
            activeDot={{ r: 7 }}
          />
        </LineChart>
      </ResponsiveContainer>
      </CompactFrame>
      <ChartTable
        caption="Colonial trade with England by year, in millions of pounds"
        columns={['Year', 'Exports to England (£m)', 'Imports from England (£m)']}
        // Two decimals: the raw series carries six, which a screen reader
        // reads out digit by digit as "one point zero one five five three
        // five" for a chart whose axis is labelled in millions.
        rows={data.map((d) => [
          d.year,
          d.colonialExports.toFixed(2),
          d.colonialImports.toFixed(2),
        ])}
      />
      {!compact && (
        <ChartSource
          source={source}
          note="The Census recommends these official values as a relative trade index, not current market values."
        />
      )}
    </Motion.div>
  );
}

function wrapTitle(title, maxChars) {
  if (!title || title.length <= maxChars) return [title];
  const idx = title.lastIndexOf(' ', maxChars);
  if (idx < 6) return [title];
  const rest = title.slice(idx + 1);
  return [title.slice(0, idx), ...wrapTitle(rest, maxChars)];
}

function CampaignNameTick({ x, y, payload, darkMode, compact, scale = 1 }) {
  const ink = chartInk(darkMode);
  const px = (size) => Math.round(size * scale);
  // One line when compact. The compact chart gives each campaign ~21px, and
  // a two-line label at 11px per line is 22px: in the Full Ledger "New England
  // Campaign" and "New York & New Jersey" were printed over each other.
  const lines = compact ? [payload.value] : wrapTitle(payload.value, 14);
  const fontSize = px(compact ? 10 : 11);
  const lineH = px(compact ? 11 : 13);
  const startY = -((lines.length - 1) * lineH) / 2 + px(4);

  return (
    <g transform={`translate(${x},${y})`}>
      {lines.map((line, i) => (
        <text
          key={`${line}-${i}`}
          x={-px(6)}
          y={startY + i * lineH}
          textAnchor="end"
          fill={ink.body}
          fontSize={fontSize}
          fontFamily="var(--font-body)"
        >
          {line}
        </text>
      ))}
    </g>
  );
}

// Label column plus a fixed mark gutter to the left of every battle name.
// The mark must not sit on the plot origin — that docks it to the bar start
// and collides with short values.
const CASUALTY_LABEL_WIDTH = { compact: 88, full: 120 };
const CASUALTY_MARK_GUTTER = { compact: 14, full: 16 };

function casualtyAxisWidth(compact, scale = 1) {
  const key = compact ? 'compact' : 'full';
  return Math.round((CASUALTY_LABEL_WIDTH[key] + CASUALTY_MARK_GUTTER[key]) * scale);
}

function CasualtyAxisTick({
  x,
  y,
  payload,
  year,
  darkMode,
  compact,
  marked,
  markColor,
  scale = 1,
}) {
  const ink = chartInk(darkMode);
  const px = (size) => Math.round(size * scale);
  // The wrap width is in characters, so it holds as the type grows: a wider
  // gutter carries the same words at a larger size rather than more of them.
  const lines = wrapTitle(payload.value, compact ? 11 : 14);
  const fontSize = px(compact ? 10 : 12);
  const lineH = px(compact ? 11 : 13);
  const extra = compact || year == null ? 0 : px(12);
  const blockH = lines.length * lineH + extra;
  const startY = -blockH / 2 + lineH * 0.75;
  const key = compact ? 'compact' : 'full';
  // Fixed column: left edge of the label block, same x on every row.
  const markX = -casualtyAxisWidth(compact, scale) + (CASUALTY_MARK_GUTTER[key] * scale) / 2;

  return (
    <g transform={`translate(${x},${y})`}>
      {marked && (
        <circle
          className="casualty-row-mark"
          cx={markX}
          cy={0}
          r={px(compact ? 3 : 3.5) || 3}
          fill={markColor}
        />
      )}
      {lines.map((line, i) => (
        <text
          key={`${line}-${i}`}
          x={-6}
          y={startY + i * lineH}
          textAnchor="end"
          fill={ink.body}
          fontSize={fontSize}
          fontFamily="var(--font-body)"
        >
          {line}
        </text>
      ))}
      {!compact && year != null && (
        <text
          x={-px(6)}
          y={startY + lines.length * lineH + 1}
          textAnchor="end"
          fill={ink.muted}
          fontSize={px(10)}
          fontFamily="var(--font-body)"
        >
          {year}
        </text>
      )}
    </g>
  );
}

// Printed at the end of a bar whose total leaves something out: without it Fort
// Washington, where some 2,800 Americans were captured, reads as the costlier
// day for the Crown.
function ExcludedLabel({ x, y, width, height, index, data, side, compact, size, fill }) {
  const plot = usePlotArea();
  const label = data[index] && excludedLabel(data[index], side);
  if (!label) return null;
  const left = Number(x) + Number(width) + 5;
  const middle = Number(y) + Number(height) / 2 + size * 0.35;
  const whole = `excl. ${label}`;
  // Two lines when the bar leaves too little room for one, as Saratoga's does
  // on the narrowest phones. Half an em a character is close enough to tell.
  const fits = !plot || left + whole.length * size * 0.5 <= plot.x + plot.width + 12;
  // Compact rows are tight: lift the upper bar's label off the bar below it.
  const lift = compact && side === 'american' ? 2 : 0;
  return (
    <text className="casualty-excluded" fill={fill} fontSize={size} fontFamily="var(--font-body)">
      {fits ? (
        <tspan x={left} y={middle - lift}>{whole}</tspan>
      ) : (
        <>
          <tspan x={left} y={middle - size * 0.55}>excl.</tspan>
          <tspan x={left} y={middle + size * 0.55}>{label}</tspan>
        </>
      )}
    </text>
  );
}

export function CasualtiesChart({
  data,
  darkMode,
  onBattleClick,
  onBattleSelect,
  selectedBattleId,
  compact = false,
}) {
  const ink = chartInk(darkMode);
  const textColor = ink.muted;
  const american = chartSeries('american', darkMode);
  const crown = chartSeries('british', darkMode);
  const reduceMotion = useReducedMotion();
  const hatchId = `crown-hatch-${useId().replace(/[^\w-]/g, '')}`;
  const [hoveredIndex, setHoveredIndex] = useState(null);
  // Horizontal bars: one row per engagement so names stay readable and the
  // chart grows with the list instead of forcing a sideways scroll.
  const [chartRef, { scale }] = useChartMetrics();
  const px = (size) => Math.round(size * scale);
  // A row has to grow with the name inside it, or a wider gutter just wraps
  // the same label onto lines that no longer fit between the bars.
  const rowPx = px(compact ? 26 : 46);
  const chartHeight = Math.max(px(compact ? 160 : 280), data.length * rowPx + px(compact ? 48 : 88));

  // Which row a pointer is over, from geometry rather than from Recharts'
  // hover state.
  //
  // The chart used to read `activeIndex`, which Recharts sets from whatever
  // the pointer has moved over. A mouse always moves before it clicks, so
  // that worked on a desktop and hid the fact that a tap has no hover phase
  // at all: on iOS the first tap on a row raises the tooltip and the
  // selection never happens, which is a control that does nothing to the
  // reader holding the phone. The y-axis draws one tick per battle, evenly
  // spaced, so the row under a point is the nearest tick centre — true
  // whatever the input, and true across the whole row rather than only where
  // the bar happens to reach.
  const plotRef = useRef(null);
  const tapStart = useRef(null);

  const rowAt = (clientY) => {
    const host = plotRef.current;
    if (!host) return undefined;
    const centres = [...host.querySelectorAll('.recharts-yAxis .recharts-cartesian-axis-tick')]
      .map((tick) => {
        const box = tick.getBoundingClientRect();
        return box.top + box.height / 2;
      });
    if (centres.length !== data.length) return undefined;

    let nearest = -1;
    let distance = Infinity;
    centres.forEach((centre, index) => {
      const gap = Math.abs(centre - clientY);
      if (gap < distance) { distance = gap; nearest = index; }
    });
    // Outside every row — the legend, the axis, the padding under the last bar.
    const spacing = centres.length > 1 ? Math.abs(centres[1] - centres[0]) : 44;
    if (nearest < 0 || distance > spacing / 2) return undefined;
    return data[nearest];
  };

  const handlePointerDown = (event) => {
    tapStart.current = { x: event.clientX, y: event.clientY };
  };

  const handlePointerUp = (event) => {
    const start = tapStart.current;
    tapStart.current = null;
    // A scroll through the compact frame, or a drag, is not a choice of row.
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) return;
    const datum = rowAt(event.clientY);
    if (datum?.id == null) return;
    // Data tab: a click inspects the comparison below. Interludes still
    // jump into the story because there is no comparison panel there.
    if (compact) onBattleClick?.(datum.id);
    else onBattleSelect?.(datum.id);
  };

  // One explicit domain for both axes: a second axis with no series bound to
  // it has no data to derive one from, and two axes that disagree would put
  // two different scales on one plot.
  const maxCasualties = data.reduce(
    (max, d) => Math.max(max, d.americanCasualties, d.britishCasualties),
    0,
  );
  // Spelled out for the same reason: Recharts derives ticks from bound data
  // too, and drew the unbound axis as a bare line.
  const tickStep = maxCasualties > 5000 ? 2000 : maxCasualties > 2000 ? 1000 : maxCasualties > 800 ? 500 : 200;
  const ticks = [];
  for (let n = 0; n <= maxCasualties; n += tickStep) ticks.push(n);
  const axisProps = {
    type: 'number',
    scale: 'sqrt',
    domain: [0, maxCasualties],
    ticks,
    allowDecimals: false,
    stroke: textColor,
    tick: { fontSize: px(11), fill: textColor },
    tickFormatter: (n) => Number(n).toLocaleString(),
    axisLine: { stroke: textColor, strokeOpacity: 0.4 },
    tickLine: { stroke: textColor, strokeOpacity: 0.3 },
  };

  const tableFigure = (d, side) => {
    const label = excludedLabel(d, side);
    return `${d[`${side}Casualties`].toLocaleString()}${label ? ` (excludes ${label})` : ''}`;
  };

  const plot = (
    <ResponsiveContainer
      width="100%"
      height="100%"
      minWidth={0}
      initialDimension={{ width: compact ? 320 : 720, height: compact ? 240 : chartHeight }}
    >
      <BarChart
        layout="vertical"
        data={data}
        margin={{ top: compact ? 4 : 28, right: 16, left: 4, bottom: compact ? 4 : 4 }}
        barCategoryGap="22%"
        barGap={2}
        onMouseMove={(state) => {
          const index = Number(state?.activeIndex);
          setHoveredIndex(Number.isInteger(index) ? index : null);
        }}
        onMouseLeave={() => setHoveredIndex(null)}
        style={{ cursor: 'pointer' }}
        // ChartTable already exposes the numbers. The default layer puts
        // tabindex on inner <g>s; a click then frames the whole plot.
        accessibilityLayer={false}
      >
        {/* The Crown bars are hatched as well as red, so the pair reads without
            colour. The ground is the same red, lighter; the outline keeps the
            bar's edge at full strength. */}
        <defs>
          <pattern id={hatchId} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="5" height="5" fill={crown.hue} fillOpacity="0.3" />
            <rect width="2.5" height="5" fill={crown.hue} />
          </pattern>
        </defs>
        {/* The scale sits at the top, where the reader meets it first. The
            list is long — 23 rows at full height, and a scroll frame when
            compact — so an axis only at the foot was out of sight until the
            reader had passed every bar it explained. The full chart keeps a
            second copy at the foot for whoever arrives from below. */}
        <XAxis {...axisProps} orientation="top" />
        {!compact && <XAxis {...axisProps} xAxisId="foot" orientation="bottom" includeHidden />}
        <YAxis
          type="category"
          dataKey="title"
          width={casualtyAxisWidth(compact, scale)}
          interval={0}
          stroke={textColor}
          tick={(props) => {
            const id = data[props.index]?.id;
            const marked = props.index === hoveredIndex || (id != null && id === selectedBattleId);
            return (
              <CasualtyAxisTick
                {...props}
                scale={scale}
                year={data[props.index]?.year}
                darkMode={darkMode}
                compact={compact}
                marked={marked}
                markColor={crown.hue}
              />
            );
          }}
          axisLine={{ stroke: textColor, strokeOpacity: 0.4 }}
          tickLine={{ stroke: textColor, strokeOpacity: 0.3 }}
        />
        <Tooltip
          content={<CustomTooltip darkMode={darkMode} hatchHue={crown.hue} />}
          cursor={false}
          trigger="hover"
        />
        {!compact && (
          <Legend
            verticalAlign="top"
            align="right"
            wrapperStyle={{ paddingBottom: '4px', fontSize: `${px(13)}px` }}
            formatter={(value, entry) => legendLabel(value, entry, darkMode)}
          />
        )}
        <Bar
          dataKey="americanCasualties"
          name="American / allied"
          fill={american.hue}
          radius={[0, 4, 4, 0]}
          barSize={px(compact ? 7 : 11)}
          activeBar={false}
        >
          <LabelList content={(props) => <ExcludedLabel {...props} data={data} side="american" compact={compact} size={px(compact ? 9 : 10)} fill={ink.body} />} />
        </Bar>
        <Bar
          dataKey="britishCasualties"
          name="Crown / allied"
          fill={`url(#${hatchId})`}
          stroke={crown.hue}
          strokeWidth={1}
          radius={[0, 4, 4, 0]}
          barSize={px(compact ? 7 : 11)}
          activeBar={false}
        >
          <LabelList content={(props) => <ExcludedLabel {...props} data={data} side="british" compact={compact} size={px(compact ? 9 : 10)} fill={ink.body} />} />
        </Bar>
        {/* Never drawn (hide keeps it out of the bar groups too); it exists so
            the foot axis has data to derive its ticks from, since Recharts
            gives an axis with nothing bound to it a bare line. */}
        {!compact && (
          <Bar dataKey="britishCasualties" xAxisId="foot" hide legendType="none" tooltipType="none" isAnimationActive={false} />
        )}
      </BarChart>
    </ResponsiveContainer>
  );

  return (
    <Motion.div
      ref={chartRef}
      className={`chart-container casualties-chart ${compact ? 'compact' : ''}`}
      {...entrance(reduceMotion, compact ? 0 : 0.25)}
      role="region"
      aria-label="Casualties by Battle Chart"
    >
      {!compact && (
        <>
          <h3 className="chart-title">Casualties by Battle</h3>
          <p className="chart-takeaway">
            These selected engagements mix killed, wounded, missing, and captured; they must not
            be added to estimate total war deaths. A bar marked “excl.” leaves out the losses it
            names. The list runs chronologically, earliest at the
            top. The axis uses a square-root scale so earlier, smaller fights remain readable
            beside later surrenders. Click a row to compare it below.
          </p>
        </>
      )}
      {compact ? (
        <ScrollFrame label="Scrollable chronological battle casualty chart">
          <div
            ref={plotRef}
            style={{ height: chartHeight }}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
          >
            {plot}
          </div>
        </ScrollFrame>
      ) : (
        <div
          ref={plotRef}
          style={{ height: chartHeight }}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
        >
          {plot}
        </div>
      )}
      <ChartTable
        caption="Estimated casualties by battle"
        columns={['Battle', 'Year', 'American / allied', 'Crown / allied']}
        rows={data.map((d) => [
          d.title,
          d.year,
          tableFigure(d, 'american'),
          tableFigure(d, 'british'),
        ])}
      />
    </Motion.div>
  );
}

export function CampaignTimeline({ data, darkMode, compact = false, sharedTimeAxis = false }) {
  const ink = chartInk(darkMode);
  const textColor = ink.muted;
  const dayMs = 86400000;

  const regionColors = {
    north: chartSeries('american', darkMode).hue,
    mid: chartSeries('militia', darkMode).hue,
    south: chartSeries('british', darkMode).hue,
  };

  const chartData = data.map(c => {
    const startYear = utcYearFraction(c.start);
    const endYear = utcYearFraction(c.end);
    const durationDays = Math.round((new Date(c.end).getTime() - new Date(c.start).getTime()) / dayMs);
    return {
      name: c.name,
      start: yearToAxis(startYear),
      duration: endYear - startYear,
      durationDays,
      region: c.region,
      startDate: c.start,
      endDate: c.end
    };
  });

  // The region in words beside its bar, so it does not rest on the bar's
  // colour. Late bars take it on their left, where there is room.
  const regionTick = ({ x, y, width, height, index }) => {
    const row = chartData[index];
    if (!row) return null;
    const before = row.start > SHARED_AXIS_DOMAIN[1] / 2 + 0.25;
    const size = px(compact ? 9 : 10);
    return (
      <text
        className="campaign-region"
        x={before ? Number(x) - px(5) : Number(x) + Number(width) + px(5)}
        y={Number(y) + Number(height) / 2 + size * 0.35}
        textAnchor={before ? 'end' : 'start'}
        fill={ink.body}
        fontSize={size}
        fontFamily="var(--font-body)"
      >
        {REGION_NAMES[row.region] ?? row.region}
      </text>
    );
  };

  const reduceMotion = useReducedMotion();
  const timeMargin = sharedTimeAxis
    ? SHARED_TIME_MARGIN
    : { top: 10, right: 30, left: 10, bottom: 10 };
  const [chartRef, { ticks: sharedTicks, scale }] = useChartMetrics();
  const px = (size) => Math.round(size * scale);

  return (
    <Motion.div
      ref={chartRef}
      className={`chart-container ${compact ? 'compact' : ''}`}
      {...entrance(reduceMotion, compact ? 0 : 0.35)}
      role="region"
      aria-label="Military Campaigns Timeline"
    >
      {!compact && (
        <>
          <h3 className="chart-title">Theater of Operations</h3>
          <p className="chart-takeaway">
            The conflict overlapped across Canada, New England, the Mid-Atlantic, the Gulf,
            and the South before American-French forces converged on Yorktown.
            {sharedTimeAxis ? ' Bars line up with the troop years above.' : ''}
          </p>
        </>
      )}
      <div className="campaign-legend" style={{ marginBottom: sharedTimeAxis ? '0.5rem' : '1rem' }}>
        {Object.entries(regionColors).map(([region, color]) => (
          <span key={region} className="campaign-legend-item" style={{ fontSize: `${px(12)}px` }}>
            <span className="campaign-legend-dot" style={{ background: color, width: '10px', height: '10px', borderRadius: '50%', display: 'inline-block', marginRight: '6px' }} />
            {REGION_NAMES[region] ?? region}
          </span>
        ))}
      </div>
      <CompactFrame compact={compact} fallback={240}>
      <ResponsiveContainer
        width="100%"
        height={compact ? '100%' : px(Math.max(300, data.length * (sharedTimeAxis ? 42 : 36)))}
        minWidth={0}
        initialDimension={{ width: 320, height: compact ? 240 : Math.max(300, data.length * (sharedTimeAxis ? 42 : 36)) }}
      >
        <BarChart aria-label="Military campaigns by date. Arrow keys move between campaigns." data={chartData} layout="vertical" margin={timeMargin}>
          <XAxis
            type="number"
            tickFormatter={formatYearTick}
            stroke={textColor}
            tick={{ fontSize: px(12), fill: textColor }}
            domain={SHARED_AXIS_DOMAIN}
            ticks={sharedTicks}
            allowDecimals={false}
            interval={0}
            minTickGap={0}
            padding={{ left: 0, right: 0 }}
            axisLine={{ stroke: textColor, strokeOpacity: 0.4 }}
          />
          <YAxis
            type="category"
            dataKey="name"
            stroke={textColor}
            width={px(sharedTimeAxis ? SHARED_Y_AXIS_WIDTH : 140)}
            interval={0}
            // Recharts' default tick wraps a label to the axis width, which in
            // the compact chart put two-line labels on one-line rows.
            tick={sharedTimeAxis || compact
              ? (props) => <CampaignNameTick {...props} darkMode={darkMode} compact={compact} scale={scale} />
              : { fontSize: px(11), fill: textColor }}
            axisLine={{ stroke: textColor, strokeOpacity: 0.4 }}
          />
          <Tooltip
            content={({ active, payload }) => {
              if (active && payload?.[1]) {
                const d = payload[1].payload;
                return (
                  <div style={{
                    background: darkMode ? 'rgba(22, 27, 34, 0.95)' : 'rgba(255, 255, 255, 0.95)',
                    border: `1px solid ${darkMode ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)'}`,
                    backdropFilter: 'blur(8px)',
                    padding: '10px 14px',
                    fontFamily: 'var(--font-body)',
                    borderRadius: '8px',
                    fontSize: '13px',
                    boxShadow: '0 4px 12px rgba(0,0,0,0.15)'
                  }}>
                    <p style={{ margin: '0 0 4px', fontWeight: 'bold', color: darkMode ? '#E6EDF5' : '#0A244A' }}>{d.name}</p>
                    <p style={{ margin: '2px 0', color: textColor }}>
                      {new Date(d.startDate).toLocaleDateString(undefined, { timeZone: 'UTC' })} to{' '}
                      {new Date(d.endDate).toLocaleDateString(undefined, { timeZone: 'UTC' })}
                    </p>
                    <p style={{ margin: '2px 0', color: textColor }}>{d.durationDays} days</p>
                  </div>
                );
              }
              return null;
            }}
          />
          <Bar dataKey="start" stackId="a" fill="transparent" />
          <Bar dataKey="duration" stackId="a" radius={[0, 4, 4, 0]}>
            {chartData.map((entry, i) => (
              <Cell key={i} fill={regionColors[entry.region]} fillOpacity={0.9} />
            ))}
            <LabelList content={regionTick} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      </CompactFrame>
      <ChartTable
        caption="Campaigns by theatre and date range"
        columns={['Campaign', 'Theatre', 'Began', 'Ended']}
        rows={chartData.map((d) => [d.name, REGION_NAMES[d.region] ?? d.region, d.startDate, d.endDate])}
      />
      {!compact && (
        <ChartSource note="Campaign boundaries are interpretive ranges for the selected operations, not a count of continuous fighting." />
      )}
    </Motion.div>
  );
}
