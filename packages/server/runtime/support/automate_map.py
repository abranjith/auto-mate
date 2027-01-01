"""Auto-Mate's map helper: draw locations over an outline of the land.

The page it writes needs no network connection. The outline, from Natural
Earth, sits beside this file; points and outline are ordinary Plotly lines and
markers, because the preview cannot load Plotly's own maps. It shows coasts,
borders, and larger towns, never streets, and it never looks up an address.

This is a convenience for generated scripts. It does not limit what they can do.
"""

import gzip
import html
import json
import math
from dataclasses import dataclass
from functools import lru_cache
from itertools import accumulate
from pathlib import Path

import pandas as pd
import plotly.graph_objects as go

BASEMAP_FILE = Path(__file__).resolve().parent / "basemap.json.gz"
BASEMAP_FORMAT = 1
MAX_POINTS = 8_000
# Above this, points are smaller and have no outline, which almost halves the time a drag takes.
CROWDED_POINTS = 3_000
MAX_PLACES = 25
MAX_GROUPS = 8
MAX_GROUPED_NUMBERS = 12
MIN_PAD_DEGREES = 0.05
LOCAL_TIER_DEGREES = 20
MIN_COSINE = 0.2
# The outline reaches past the opening view, so a wide or tall window has no empty edge.
OUTLINE_REACH = 1.5
NOMINAL_FRAME = (1000, 600)
MAX_LEGEND_CHARS = 40
MAX_HOVER_CHARS = 120

SEA, LAND, COAST = "#dbe8f1", "#f6f3ec", "#8fa1ad"
BORDER, STATE, TOWN = "#7d7d7d", "#bdb8ae", "#4f5b63"
# The Okabe-Ito colors, which stay distinct for color-blind readers.
PALETTE = ("#0072B2", "#D55E00", "#009E73", "#E69F00", "#CC79A7", "#56B4E9", "#F0E442", "#000000")
NO_VALUE_COLOR = "#9a9a9a"

OUTLINE_NOTE = "Outline map: coastlines, borders, and larger towns only. Map data: Natural Earth."
NOTHING_TO_SHOW = "There are no locations to show."

# The caption comes before the map and is moved below it by style: Plotly measures its
# space as soon as it runs, and would cover a caption that was not there yet.
PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<style>
html, body {{ height: 100%; margin: 0; }}
body {{ display: flex; flex-direction: column; font: 14px/1.45 system-ui, sans-serif; color: #24303a; background: #fff; }}
h1 {{ margin: 0; padding: 10px 12px; font-size: 17px; overflow-wrap: anywhere; }}
.map {{ flex: 1; min-height: 240px; }}
.map > div {{ height: 100%; }}
p {{ margin: 0; padding: 8px 12px; font-size: 12px; }}
.caption {{ order: 1; }}
</style>
</head>
<body>
{heading}{body}
</body>
</html>
"""


@dataclass(frozen=True)
class MapResult:
    """How many rows were given, could be placed, could not, and were drawn."""

    rows: int
    usable: int
    skipped: int
    drawn: int


@dataclass(frozen=True)
class Box:
    """An area in degrees."""

    west: float
    south: float
    east: float
    north: float


@dataclass(frozen=True)
class Group:
    """One legend entry. The count covers every usable row, drawn or not."""

    name: str
    count: int
    color: str


def write_point_map(frame, *, lat, lon, path, color=None, label=None, title=None):
    """Write an HTML map of the rows in `frame` and return a MapResult.

    `lat`, `lon`, `color`, and `label` name columns; `path` is the .html file.
    Rows without a usable location are counted and left out. Raises ValueError
    when a column is missing or when no row has a usable location.
    """
    _require_columns(frame, [lat, lon, color, label])
    frame = frame.reset_index(drop=True)
    points = _usable_points(frame, lat, lon)
    if frame.empty:
        _write(path, _page(title, f"<p>{NOTHING_TO_SHOW}</p>"))
        return MapResult(0, 0, 0, 0)
    if points.empty:
        raise ValueError(_unusable_message(frame, lat, lon))
    drawn = _spread(len(points), MAX_POINTS)
    result = MapResult(len(frame), len(points), len(frame) - len(points), len(drawn))
    figure = _figure(frame, points, drawn, color, label)
    chart = figure.to_html(
        full_html=False, include_plotlyjs=True, div_id="automate-map", default_width="100%", default_height="100%",
        config={"scrollZoom": True, "responsive": True, "displaylogo": False, "modeBarButtonsToRemove": ["select2d", "lasso2d", "autoScale2d"]},
    )
    _write(path, _page(title, f'<p class="caption">{_caption(result)}</p>\n<div class="map">{chart}</div>'))
    return result


# --- Reading the rows ---


def _require_columns(frame, names):
    """Refuse a column that is missing, or a name that two columns share."""
    for name in names:
        if name is None:
            continue
        found = list(frame.columns).count(name)
        if found == 0:
            raise ValueError(f'The map needs a column named "{name}", which the data does not have.')
        if found > 1:
            raise ValueError(f'The map needs one column named "{name}", but the data has {found}.')


def _numbers(series):
    """Read a column as decimal numbers, with NaN for anything that is not one."""
    values = pd.to_numeric(series, errors="coerce").to_numpy(dtype="float64", na_value=math.nan)
    return pd.Series(values, index=series.index)


def _place(lat_values, lon_values):
    """Mark the rows that can be placed. Exactly 0, 0 is a common stand-in for "unknown"."""
    in_range = lat_values.between(-90, 90) & lon_values.between(-180, 180)
    return in_range & ~((lat_values == 0) & (lon_values == 0))


def _usable_points(frame, lat, lon):
    """Return the positions that can be drawn, indexed by their row in `frame`."""
    points = pd.DataFrame({"lat": _numbers(frame[lat]), "lon": _numbers(frame[lon])})
    return points[_place(points["lat"], points["lon"])]


def _unusable_message(frame, lat, lon):
    """Say why nothing can be drawn, and when the two columns look swapped."""
    message = (
        f'No row has a usable location in the columns "{lat}" and "{lon}". '
        "Latitude must be from -90 to 90, and longitude from -180 to 180."
    )
    swapped = _place(_numbers(frame[lon]), _numbers(frame[lat])).mean()
    return f"{message} The two columns may be swapped." if swapped > 0.5 else message


def _spread(count, limit):
    """Pick at most `limit` positions at even steps, the same ones every time."""
    if count <= limit:
        return list(range(count))
    return [step * count // limit for step in range(limit)]


# --- The outline ---


@lru_cache(maxsize=1)
def _load_basemap(file=BASEMAP_FILE):
    """Read the bundled outline once per process."""
    with gzip.open(file, "rt", encoding="utf-8") as source:
        basemap = json.load(source)
    if basemap.get("format") != BASEMAP_FORMAT:
        raise ValueError(f"The outline map has format {basemap.get('format')}, but this helper reads format {BASEMAP_FORMAT}.")
    return basemap


def _cosine(box):
    """How much narrower a degree of longitude is than one of latitude at the middle of the box."""
    return max(MIN_COSINE, math.cos(math.radians((box.south + box.north) / 2)))


def _bounds(points):
    """The smallest box that holds every point."""
    return Box(points["lon"].min(), points["lat"].min(), points["lon"].max(), points["lat"].max())


def _clamped(west, south, east, north):
    """A box cut to the edges of the world."""
    return Box(max(-180.0, west), max(-90.0, south), min(180.0, east), min(90.0, north))


def _padded(box, share):
    """Grow a box by a share of its longer side, and by enough that one point still gets a map."""
    pad = max(MIN_PAD_DEGREES, share * max(box.east - box.west, box.north - box.south))
    return _clamped(box.west - pad, box.south - pad, box.east + pad, box.north + pad)


def _tier_name(extent):
    """The detailed outline for small areas, the lighter one for large ones."""
    return "local" if max(extent.east - extent.west, extent.north - extent.south) < LOCAL_TIER_DEGREES else "region"


def _reach(view):
    """The area whose outline is drawn: wide enough for any window shape."""
    cosine = _cosine(view)
    half = OUTLINE_REACH * max((view.east - view.west) * cosine, view.north - view.south)
    x, y = (view.west + view.east) / 2, (view.south + view.north) / 2
    return _clamped(x - half / cosine, y - half, x + half / cosine, y + half)


def _decode(shape, scale):
    """Turn stored steps back into longitudes and latitudes."""
    return [x / scale for x in accumulate(shape[0::2])], [y / scale for y in accumulate(shape[1::2])]


def _cross(a, b, axis, limit):
    """The point where the line from a to b meets a vertical (axis 0) or horizontal (axis 1) edge."""
    share = (limit - a[axis]) / (b[axis] - a[axis])
    other = a[1 - axis] + share * (b[1 - axis] - a[1 - axis])
    return (limit, other) if axis == 0 else (other, limit)


def _edges(box):
    """Each side of a box as an axis, a limit, and which side of it is inside."""
    return ((0, box.west, 1), (0, box.east, -1), (1, box.south, 1), (1, box.north, -1))


def clip_area(ring, box):
    """Cut a filled shape to a box (Sutherland-Hodgman). Returns a closed ring, or [] when nothing is left."""
    points = ring[:-1] if len(ring) > 1 and ring[0] == ring[-1] else list(ring)
    for axis, limit, side in _edges(box):
        kept = []
        for index, point in enumerate(points):
            before = points[index - 1]
            inside, was_inside = side * (point[axis] - limit) >= 0, side * (before[axis] - limit) >= 0
            if inside != was_inside:
                kept.append(_cross(before, point, axis, limit))
            if inside:
                kept.append(point)
        points = kept
    return [*points, points[0]] if len(points) > 2 else []


def _clip_segment(a, b, box):
    """The part of one segment inside a box, or None."""
    for axis, limit, side in _edges(box):
        a_inside, b_inside = side * (a[axis] - limit) >= 0, side * (b[axis] - limit) >= 0
        if not a_inside and not b_inside:
            return None
        if a_inside != b_inside:
            crossing = _cross(a, b, axis, limit)
            a, b = (a, crossing) if a_inside else (crossing, b)
    return a, b


def clip_line(line, box):
    """Cut a line to a box. Returns the pieces that are inside."""
    pieces = []
    for start, end in zip(line, line[1:]):
        part = _clip_segment(start, end, box)
        if part is None:
            continue
        if pieces and pieces[-1][-1] == part[0]:
            pieces[-1].append(part[1])
        else:
            pieces.append([part[0], part[1]])
    return pieces


def _layer_path(shapes, scale, box, filled):
    """Join the visible part of every shape into one path, with None between shapes."""
    path_x, path_y = [], []
    for shape in shapes:
        xs, ys = _decode(shape, scale)
        west, east, south, north = min(xs), max(xs), min(ys), max(ys)
        if east < box.west or west > box.east or north < box.south or south > box.north:
            continue
        pieces = [list(zip(xs, ys))]
        if west < box.west or east > box.east or south < box.south or north > box.north:
            pieces = [clip_area(pieces[0], box)] if filled else clip_line(pieces[0], box)
        for piece in pieces:
            if piece:
                path_x += [x for x, _ in piece] + [None]
                path_y += [y for _, y in piece] + [None]
    return path_x, path_y


def _outline_traces(tier, box):
    """Land and lakes as filled shapes, then state lines and borders."""
    styles = (
        ("land", {"fill": "toself", "fillcolor": LAND, "line": {"color": COAST, "width": 0.8}}),
        ("lakes", {"fill": "toself", "fillcolor": SEA, "line": {"color": COAST, "width": 0.6}}),
        ("states", {"line": {"color": STATE, "width": 0.8}}),
        ("borders", {"line": {"color": BORDER, "width": 1.3}}),
    )
    traces = []
    for layer, style in styles:
        xs, ys = _layer_path(tier["layers"][layer], tier["scale"], box, "fill" in style)
        if xs:
            traces.append(go.Scatter(x=xs, y=ys, mode="lines", name=layer, hoverinfo="skip", showlegend=False, **style))
    return traces


def _pixels_per_degree(view):
    """Pixels for one degree of latitude when the view opens in an ordinary window."""
    width, height = NOMINAL_FRAME
    return min(width / ((view.east - view.west) * _cosine(view)), height / (view.north - view.south))


def _places(rows, view):
    """Choose the most important towns whose names do not overlap."""
    scale, cosine = _pixels_per_degree(view), _cosine(view)
    half_width, half_height = (side / scale / 2 for side in NOMINAL_FRAME)
    x, y = (view.west + view.east) / 2, (view.south + view.north) / 2
    chosen, taken = [], []
    for name, lon, lat, *_ in rows:
        if abs(lon - x) * cosine > half_width or abs(lat - y) > half_height:
            continue
        left, top = lon * cosine * scale - 3.5 * len(name) - 4, lat * scale
        area = (left, top, left + 7 * len(name) + 8, top + 18)
        if any(area[0] < other[2] and area[2] > other[0] and area[1] < other[3] and area[3] > other[1] for other in taken):
            continue
        taken.append(area)
        chosen.append((name, lon, lat))
        if len(chosen) == MAX_PLACES:
            break
    return chosen


def _place_trace(places):
    """Town names with a small dot each."""
    return go.Scatter(
        x=[lon for _, lon, _ in places], y=[lat for _, _, lat in places], text=[html.escape(name) for name, _, _ in places],
        mode="markers+text", name="places", textposition="top center", hoverinfo="skip", showlegend=False,
        marker={"size": 4, "color": TOWN}, textfont={"size": 11, "color": TOWN},
    )


# --- The points ---


def _clean(value, limit):
    """Shorten text from the file and make it safe to show."""
    text = " ".join(str(value).split())
    return html.escape(text if len(text) <= limit else f"{text[: limit - 1]}…")


def _is_blank(value):
    """Whether a cell holds nothing to show: missing, empty text, or infinity."""
    if isinstance(value, str):
        return not value.strip()
    if isinstance(value, float):
        return not math.isfinite(value)
    return value is None or value is pd.NA or value is pd.NaT


def _tidy(series):
    """Turn every blank into a missing value, and let pandas choose the plainest type."""
    values = [None if _is_blank(value) else value for value in series.astype("object")]
    return pd.Series(values, index=series.index, dtype="object").infer_objects().convert_dtypes()


def _text(value):
    """Write one value the way a person would: 3 rather than 3.0, and a date without midnight."""
    if isinstance(value, float):
        return f"{value:.10g}"
    if isinstance(value, pd.Timestamp) and value == value.normalize():
        return value.strftime("%Y-%m-%d")
    return " ".join(str(value).split())


def _is_number(values):
    """Whether a tidied column holds numbers. True and False are not numbers here."""
    return pd.api.types.is_numeric_dtype(values) and not pd.api.types.is_bool_dtype(values)


def _entry_order(names):
    """Order number-like names by value; leave any others as they are."""
    numbers = pd.to_numeric(pd.Series(names, dtype="object"), errors="coerce")
    if numbers.isna().any():
        return names
    return [name for _, name in sorted(zip(numbers, names))]


def _groups(values):
    """Sort values into at most eight groups plus "No value".

    Returns the groups and, for each row, the position of its group.
    """
    names = values.map(_text, na_action="ignore").astype("object")
    counts = names.value_counts()
    ranked = sorted(counts.index, key=lambda name: (-counts[name], name))
    shown = ranked if len(ranked) <= MAX_GROUPS else ranked[: MAX_GROUPS - 1]
    shown = _entry_order(shown)
    groups = [Group(name, int(counts[name]), PALETTE[index]) for index, name in enumerate(shown)]
    other = int(counts.sum()) - sum(group.count for group in groups)
    if other:
        groups.append(Group("Other", other, PALETTE[-1]))
    missing = int(names.isna().sum())
    if missing:
        groups.append(Group("No value", missing, NO_VALUE_COLOR))
    lookup = {name: index for index, name in enumerate(shown)}
    member = [len(groups) - 1 if pd.isna(name) else lookup.get(name, len(shown)) for name in names]
    return groups, member


def _hover(values, labels, color):
    """One text for each drawn point: its label, then its color value. None when there is neither."""
    lines = []
    if labels is not None:
        lines.append(["" if pd.isna(text) else f"<b>{_clean(_text(text), MAX_HOVER_CHARS)}</b><br>" for text in labels])
    if values is not None:
        name = _clean(color, MAX_LEGEND_CHARS)
        lines.append([f"{name}: {'No value' if pd.isna(value) else _clean(_text(value), MAX_HOVER_CHARS)}<br>" for value in values])
    return ["".join(parts) for parts in zip(*lines)] if lines else None


def _point_trace(points, hover, rows, marker, **options):
    """Draw the chosen rows as markers. An empty group keeps its legend entry."""
    size = 9 if len(points) <= 500 else 7 if len(points) <= CROWDED_POINTS else 5
    return go.Scatter(
        x=[points[row][0] for row in rows] or [None], y=[points[row][1] for row in rows] or [None], mode="markers",
        text=[hover[row] for row in rows] if hover and rows else None,
        hovertemplate="%{text}%{y:.5f}, %{x:.5f}<extra></extra>" if hover else "%{y:.5f}, %{x:.5f}<extra></extra>",
        marker={"size": size, "opacity": 0.85, "line": {"width": 0.6 if len(points) <= CROWDED_POINTS else 0, "color": "#3a3a3a"}, **marker}, **options,
    )


def _legend_name(group):
    """A legend entry with its count, for example "Open (312)"."""
    return f"{_clean(group.name, MAX_LEGEND_CHARS)} ({group.count:,})"


def _scale_traces(points, hover, values, drawn, color):
    """Color many different numbers on a continuous scale, with gray for rows that have none."""
    shown = values.iloc[drawn]
    missing = int(values.isna().sum())
    filled = [row for row, blank in enumerate(shown.isna()) if not blank]
    bar = {"title": {"text": _clean(color, MAX_LEGEND_CHARS), "side": "top"}, "orientation": "h", "x": 0.5, "y": 0, "yanchor": "top", "len": 0.9, "thickness": 12}
    marker = {"color": [float(shown.iloc[row]) for row in filled], "colorscale": "Viridis", "cmin": float(values.min()), "cmax": float(values.max()), "colorbar": bar}
    traces = [_point_trace(points, hover, filled, marker, name=_clean(color, MAX_LEGEND_CHARS), showlegend=False)]
    if missing:
        rows = [row for row, blank in enumerate(shown.isna()) if blank]
        gray = Group("No value", missing, NO_VALUE_COLOR)
        traces.append(_point_trace(points, hover, rows, {"color": gray.color}, name=_legend_name(gray), showlegend=True))
    return traces


def _point_traces(frame, points, drawn, color, label):
    """Draw the chosen points, colored by a column when one is named."""
    placed = list(zip(points["lon"].iloc[drawn].round(6).tolist(), points["lat"].iloc[drawn].round(6).tolist()))
    values = _tidy(frame[color].loc[points.index]) if color is not None else None
    labels = _tidy(frame[label].loc[points.index]).iloc[drawn] if label is not None else None
    hover = _hover(values.iloc[drawn] if values is not None else None, labels, color)
    if values is None:
        return [_point_trace(placed, hover, range(len(placed)), {"color": PALETTE[0]}, name="locations", showlegend=False)]
    if _is_number(values) and values.nunique() > MAX_GROUPED_NUMBERS:
        return _scale_traces(placed, hover, values, drawn, color)
    groups, member = _groups(values)
    rows = [[] for _ in groups]
    for row, source in enumerate(drawn):
        rows[member[source]].append(row)
    return [_point_trace(placed, hover, rows[index], {"color": group.color}, name=_legend_name(group), showlegend=True) for index, group in enumerate(groups)]


# --- The page ---


def _figure(frame, points, drawn, color, label):
    """Put the outline, the towns, and the points together."""
    bounds = _bounds(points)
    basemap = _load_basemap()
    tier = basemap["tiers"][_tier_name(_padded(bounds, 0.5))]
    view = _padded(bounds, 0.08)
    places = _places(basemap["places"], view)
    traces = [*_outline_traces(tier, _reach(view)), *([_place_trace(places)] if places else []), *_point_traces(frame, points, drawn, color, label)]
    hidden = {"visible": False, "showgrid": False, "zeroline": False}
    legend = {"orientation": "h", "x": 0, "y": 0, "yanchor": "top", "itemsizing": "constant", "title": {"text": _clean(color, MAX_LEGEND_CHARS) if color is not None else "", "side": "top"}}
    if any(trace.marker.colorbar.title.text for trace in traces):
        legend = {"x": 0, "y": 1, "bgcolor": "rgba(255,255,255,0.85)"}
    return go.Figure(traces, {
        "template": "none", "plot_bgcolor": SEA, "margin": {"l": 0, "r": 0, "t": 0, "b": 0}, "dragmode": "pan", "hovermode": "closest", "legend": legend,
        "xaxis": {**hidden, "range": [view.west, view.east]},
        "yaxis": {**hidden, "range": [view.south, view.north], "scaleanchor": "x", "scaleratio": 1 / _cosine(view)},
    })


def _caption(result):
    """Say what the map leaves out."""
    notes = [OUTLINE_NOTE]
    if result.skipped == 1:
        notes.append("1 row had no usable location and is not shown.")
    elif result.skipped:
        notes.append(f"{result.skipped:,} rows had no usable location and are not shown.")
    if result.drawn < result.usable:
        notes.append(f"Showing {result.drawn:,} of {result.usable:,} locations, spread evenly through the file.")
    return " ".join(notes)


def _page(title, body):
    """Wrap the map in a page that fills its frame."""
    safe = html.escape(str(title)) if title else ""
    return PAGE.format(title=safe or "Map", heading=f"<h1>{safe}</h1>\n" if safe else "", body=body)


def _write(path, text):
    """Save the page as UTF-8 with the same line endings on every system."""
    Path(path).write_text(text, encoding="utf-8", newline="\n")
