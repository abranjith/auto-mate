"""The map helper's own tests (FEAT-122). `live-runtime-map.test.ts` runs them
with the application's pinned Python, pandas, and Plotly."""

import gzip
import json
import re

import automate_map
import pandas as pd
import pytest
from automate_map import Box, MapResult, clip_area, clip_line, write_point_map

CHICAGO = pd.DataFrame({
    "Lat": [41.88, 41.90, 41.95, 41.79, 41.85],
    "Lon": [-87.63, -87.65, -87.70, -87.60, -87.75],
    "status": ["Open", "Open", "Closed", "Open", "Closed"],
    "street": ["State", "Lake", "Clark", "Wells", "Ohio"],
})

SQUARE = [-9000, 4000, 400, 0, 0, 400, -400, 0, 0, -400]
TINY = {"scale": 100, "layers": {"land": [SQUARE], "lakes": [], "borders": [], "states": []}}


@pytest.fixture(autouse=True)
def outline(request, monkeypatch):
    """Draw over one square without the 5 MB Plotly library, which is fast, unless a test asks for the real thing."""
    if "real_outline" not in request.fixturenames:
        monkeypatch.setattr("plotly.io._html.get_plotlyjs", lambda: "/* Plotly */")
        monkeypatch.setattr(automate_map, "_load_basemap", lambda: {"tiers": {"local": TINY, "region": TINY}, "places": []})


@pytest.fixture
def real_outline():
    """Use the outline Auto-Mate ships, and the real Plotly library."""


def many(count, **columns):
    """`count` points on a small grid."""
    return pd.DataFrame({"Lat": [41 + (i % 200) / 1000 for i in range(count)], "Lon": [-87 - (i // 200) / 1000 for i in range(count)], **columns})


def draw(tmp_path, frame, **options):
    """Write a map and return its result, its page, and its traces by name."""
    path = tmp_path / "map.html"
    result = write_point_map(frame, **{"lat": "Lat", "lon": "Lon", "path": path, **options})
    page = path.read_text(encoding="utf-8")
    start = page.find('"automate-map",', page.rfind("Plotly.newPlot("))
    traces = json.JSONDecoder().raw_decode(page, page.index("[", start))[0] if start >= 0 else []
    return result, page, {trace["name"]: trace for trace in traces}


def legend(traces):
    """The legend entries, in order."""
    return [name for name, trace in traces.items() if trace.get("showlegend")]


# --- Drawing ---


def test_five_city_points(tmp_path, real_outline):
    result, page, traces = draw(tmp_path, CHICAGO, title="Potholes")
    assert result == MapResult(rows=5, usable=5, skipped=0, drawn=5)
    assert len(traces["locations"]["x"]) == 5
    assert traces["land"]["fill"] == "toself"
    assert len(traces["lakes"]["x"]) > 10  # the shore of Lake Michigan
    assert "Plotly.newPlot" in page and "<h1>Potholes</h1>" in page
    # Plotly measures its space when it runs, so a later caption would be covered.
    assert page.index(automate_map.OUTLINE_NOTE) < page.index('<div class="map">')
    assert all(trace["type"] == "scatter" for trace in traces.values())


def test_detail_follows_the_size_of_the_area(tmp_path, monkeypatch, real_outline):
    chosen = []
    real = automate_map._tier_name
    monkeypatch.setattr(automate_map, "_tier_name", lambda extent: chosen.append(real(extent)) or chosen[-1])
    draw(tmp_path, CHICAGO)
    draw(tmp_path, pd.DataFrame({"Lat": [47.6, 25.8], "Lon": [-122.3, -80.2]}))
    assert chosen == ["local", "region"]
    assert real(Box(0, 0, 19.9, 1)) == "local" and real(Box(0, 0, 1, 20)) == "region"


def test_one_point_still_gets_a_map(tmp_path, real_outline):
    result, _, traces = draw(tmp_path, CHICAGO.head(1))
    assert result.drawn == 1 and len(traces["land"]["x"]) > 4


def test_points_on_both_sides_of_zero_longitude(tmp_path, real_outline):
    frame = pd.DataFrame({"Lat": [51.5, 51.5, 51.5], "Lon": [-0.2, 0.0, 0.2]})
    result, _, traces = draw(tmp_path, frame)
    assert result.skipped == 0 and traces["locations"]["x"] == [-0.2, 0.0, 0.2]


def test_numbers_stored_as_text(tmp_path):
    result, _, traces = draw(tmp_path, CHICAGO.astype({"Lat": "string", "Lon": "string"}))
    assert result.usable == 5 and traces["locations"]["y"][0] == 41.88


def test_world_wide_and_polar_points(tmp_path, real_outline):
    frame = pd.DataFrame({"Lat": [90, -90, 10, 0], "Lon": [180, -180, 0, 20]})
    assert draw(tmp_path, frame)[0].drawn == 4
    assert draw(tmp_path, pd.DataFrame({"Lat": [90], "Lon": [180]}))[0].drawn == 1


def test_an_empty_frame_writes_a_page_that_says_so(tmp_path):
    result, page, traces = draw(tmp_path, CHICAGO.head(0), color="status", title="None left")
    assert result == MapResult(0, 0, 0, 0) and not traces
    assert "There are no locations to show." in page and "None left" in page


@pytest.mark.parametrize(("count", "drawn"), [(8_000, 8_000), (8_001, 8_000)])
def test_the_point_limit(tmp_path, count, drawn):
    result, page, traces = draw(tmp_path, many(count))
    assert (result.usable, result.drawn, len(traces["locations"]["x"])) == (count, drawn, drawn)
    assert ("Showing 8,000 of 8,001 locations, spread evenly through the file." in page) is (count > drawn)


def test_crowded_points_lose_their_outline(tmp_path):
    def marker(count):
        return draw(tmp_path, many(count))[2]["locations"]["marker"]
    assert marker(3_000)["line"]["width"] > 0 and marker(3_001)["line"]["width"] == 0


def test_points_past_the_limit_are_spread_evenly():
    picked = automate_map._spread(25_000, 8_000)
    assert picked[0] == 0 and picked[-1] >= 24_996 and {b - a for a, b in zip(picked, picked[1:])} == {3, 4}


def test_the_same_input_gives_the_same_page(tmp_path):
    first = draw(tmp_path, CHICAGO, color="status")[1]
    assert draw(tmp_path, CHICAGO, color="status")[1] == first


def test_the_frame_is_not_changed_and_its_index_does_not_matter(tmp_path):
    frame = CHICAGO.set_index(pd.Index([7, 7, 3, 3, 1]))
    before = frame.copy()
    _, _, traces = draw(tmp_path, frame, color="status")
    assert legend(traces) == ["Open (3)", "Closed (2)"]
    pd.testing.assert_frame_equal(frame, before)


def test_hovering_shows_the_label_the_value_and_the_position(tmp_path):
    _, _, traces = draw(tmp_path, CHICAGO, color="status", label="street")
    points = traces["Open (3)"]
    assert points["text"][0] == "<b>State</b><br>status: Open<br>"
    assert points["hovertemplate"] == "%{text}%{y:.5f}, %{x:.5f}<extra></extra>"
    assert traces["land"]["hoverinfo"] == "skip" and not traces["land"]["showlegend"]


def test_town_names_are_few_and_do_not_overlap(real_outline):
    view = Box(-125, 25, -65, 50)
    chosen = automate_map._places(automate_map._load_basemap()["places"], view)
    assert 5 < len(chosen) <= automate_map.MAX_PLACES
    stacked = [["Large", 0, 0, 0, 9], ["Small", 0.01, 0.01, 5, 1], ["Far", 20, 10, 5, 1], ["Outside", 170, 80, 0, 9]]
    assert [name for name, *_ in automate_map._places(stacked, Box(-30, -20, 30, 20))] == ["Large", "Far"]


# --- Rows that cannot be placed ---


def test_rows_without_a_usable_location_are_counted(tmp_path):
    frame = pd.DataFrame({"Lat": [41.9, None, "north", 91, 0, 0, 41.8], "Lon": [-87.6, -87.6, -87.6, -87.6, 0, -87.6, float("inf")]})
    result, page, _ = draw(tmp_path, frame)
    assert result == MapResult(rows=7, usable=2, skipped=5, drawn=2)
    assert result.rows == result.usable + result.skipped
    assert "5 rows had no usable location and are not shown." in page


def test_one_skipped_row_reads_naturally(tmp_path):
    frame = pd.concat([CHICAGO, pd.DataFrame({"Lat": [None], "Lon": [None]})])
    assert "1 row had no usable location and is not shown." in draw(tmp_path, frame)[1]


@pytest.mark.parametrize("option", ["lat", "lon", "color", "label"])
def test_a_missing_column_is_named(tmp_path, option):
    with pytest.raises(ValueError, match='column named "nowhere", which the data does not have'):
        draw(tmp_path, CHICAGO, **{option: "nowhere"})


def test_two_columns_with_one_name_are_refused(tmp_path):
    frame = pd.concat([CHICAGO, CHICAGO[["Lat"]]], axis=1)
    with pytest.raises(ValueError, match="but the data has 2"):
        draw(tmp_path, frame)


def test_no_usable_row_names_both_columns(tmp_path):
    with pytest.raises(ValueError, match='"Lat" and "Lon"') as caught:
        draw(tmp_path, pd.DataFrame({"Lat": ["a", "b"], "Lon": ["c", "d"]}))
    assert "swapped" not in str(caught.value)
    assert not (tmp_path / "map.html").exists()


def test_swapped_columns_are_suggested(tmp_path):
    with pytest.raises(ValueError, match="may be swapped"):
        draw(tmp_path, pd.DataFrame({"Lat": [139.7, 135.5], "Lon": [35.7, 34.7]}))


def test_an_outline_in_another_format_is_refused(tmp_path, real_outline):
    file = tmp_path / "basemap.json.gz"
    file.write_bytes(gzip.compress(json.dumps({"format": 2}).encode()))
    with pytest.raises(ValueError, match="has format 2, but this helper reads format 1"):
        automate_map._load_basemap(file)


# --- Text from the file ---


def test_hostile_text_stays_text(tmp_path):
    hostile = ['</script><script>alert(1)</script>', '<a href="https://example.com">x</a>', "<img src=x onerror=alert(1)>", "%{x} {title}", "plain"]
    frame = CHICAGO.assign(**{"<b>kind</b>": hostile, "note": hostile})
    _, plain, _ = draw(tmp_path, CHICAGO)
    _, page, traces = draw(tmp_path, frame, color="<b>kind</b>", label="note", title="</script><img src=x onerror=alert(1)>")
    assert page.count("<script") == plain.count("<script")
    assert page.count("<img") == plain.count("<img")
    shown = json.dumps([[trace["name"], trace.get("text")] for trace in traces.values()])
    assert not re.search(r"<(?!/?b>|br>)", shown)
    assert "&lt;/script&gt;" in shown


def test_long_text_is_shortened(tmp_path):
    _, _, traces = draw(tmp_path, CHICAGO.head(1).assign(note="x" * 500), color="note")
    assert legend(traces) == ["x" * 39 + "… (1)"]


# --- Clipping ---

UNIT = Box(0, 0, 10, 10)


def test_a_square_half_outside_is_cut_at_the_edge():
    assert set(clip_area([(5, 2), (15, 2), (15, 8), (5, 8), (5, 2)], UNIT)) == {(5, 2), (10, 2), (10, 8), (5, 8)}


def test_a_square_outside_disappears_and_one_around_the_box_becomes_it():
    assert clip_area([(20, 20), (30, 20), (30, 30), (20, 20)], UNIT) == []
    assert set(clip_area([(-5, -5), (15, -5), (15, 15), (-5, 15), (-5, -5)], UNIT)) == {(0, 0), (10, 0), (10, 10), (0, 10)}


def test_lines_are_cut_into_the_pieces_inside():
    assert clip_line([(-5, 5), (5, 5), (5, 15), (8, 15), (8, 5)], UNIT) == [[(0, 5), (5, 5), (5, 10)], [(8, 10), (8, 5)]]
    assert clip_line([(-5, 20), (15, 20)], UNIT) == []
    assert clip_line([(-5, 5), (15, 5)], UNIT) == [[(0, 5), (10, 5)]]


# --- Colors ---


def test_two_categories_and_their_counts(tmp_path):
    _, _, traces = draw(tmp_path, CHICAGO, color="status")
    assert legend(traces) == ["Open (3)", "Closed (2)"]
    assert [traces[name]["marker"]["color"] for name in legend(traces)] == ["#0072B2", "#D55E00"]


def test_prices_use_one_color_bar(tmp_path):
    _, _, traces = draw(tmp_path, many(40, price=[i * 1.5 for i in range(40)]), color="price")
    marker = traces["price"]["marker"]
    assert legend(traces) == [] and marker["colorbar"]["title"]["text"] == "price"
    assert (marker["cmin"], marker["cmax"], len(marker["color"])) == (0, 58.5, 40)


@pytest.mark.parametrize(("different", "scale"), [(12, False), (13, True)])
def test_how_many_numbers_become_a_scale(tmp_path, different, scale):
    _, _, traces = draw(tmp_path, many(26, value=[i % different for i in range(26)]), color="value")
    assert ("value" in traces) is scale
    assert len(legend(traces)) == (0 if scale else 8)


def test_eight_categories_fit_and_nine_need_other(tmp_path):
    eight = draw(tmp_path, many(8, kind=list("abcdefgh")), color="kind")[2]
    assert legend(eight) == [f"{name} (1)" for name in "abcdefgh"]
    nine = draw(tmp_path, many(10, kind=list("abcdefghii")), color="kind")[2]
    assert legend(nine) == ["i (2)", "a (1)", "b (1)", "c (1)", "d (1)", "e (1)", "f (1)", "Other (2)"]


@pytest.mark.parametrize("values", [[3, 1, 5, 5, 4, 2, None], ["3", "1", "5", "5", "4", "2", " "]])
def test_severity_is_in_order(tmp_path, values):
    _, _, traces = draw(tmp_path, many(7, severity=values), color="severity")
    assert legend(traces) == ["1 (1)", "2 (1)", "3 (1)", "4 (1)", "5 (2)", "No value (1)"]


def test_codes_keep_their_leading_zeros(tmp_path):
    assert legend(draw(tmp_path, many(3, code=["007", "7", "007"]), color="code")[2]) == ["007 (2)", "7 (1)"]


def test_true_false_and_dates_are_groups(tmp_path):
    assert legend(draw(tmp_path, many(3, paid=[True, False, True]), color="paid")[2]) == ["True (2)", "False (1)"]
    assert legend(draw(tmp_path, many(2, day=pd.to_datetime(["2026-01-05", "2026-01-05"])), color="day")[2]) == ["2026-01-05 (2)"]


def test_blank_values_are_gray_and_do_not_use_up_a_color(tmp_path):
    only = draw(tmp_path, many(3, kind=[None, "", float("nan")]), color="kind")[2]
    assert legend(only) == ["No value (3)"] and only["No value (3)"]["marker"]["color"] == "#9a9a9a"
    nine = draw(tmp_path, many(9, kind=[*"abcdefgh", None]), color="kind")[2]
    assert len(legend(nine)) == 9 and legend(nine)[-1] == "No value (1)"
    scale = draw(tmp_path, many(21, price=[*range(20), None]), color="price")[2]
    assert legend(scale) == ["No value (1)"] and len(scale["price"]["x"]) == 20


def test_a_category_called_other_or_no_value_keeps_its_own_entry(tmp_path):
    values = [*"aabbccddeeffgg", "Other", "Other", "Other", "z", None, "No value"]
    _, page, _ = draw(tmp_path, many(len(values), kind=values), color="kind")
    groups, member = automate_map._groups(automate_map._tidy(pd.Series(values)))
    assert [(g.name, g.count) for g in groups] == [("Other", 3), ("a", 2), ("b", 2), ("c", 2), ("d", 2), ("e", 2), ("f", 2), ("Other", 4), ("No value", 1)]
    assert member[-2:] == [8, 7] and "Plotly.newPlot" in page


def test_row_order_does_not_change_the_colors(tmp_path):
    def colors(frame):
        traces = draw(tmp_path, frame, color="kind")[2]
        return {name: traces[name]["marker"]["color"] for name in legend(traces)}
    frame = many(12, kind=list("abcabcabcxyz"))
    assert colors(frame) == colors(frame.iloc[::-1])


def test_legend_counts_cover_rows_that_are_not_drawn(tmp_path):
    frame = many(12_000, kind=["rare" if i == 1 else "a" if i % 3 else "b" for i in range(12_000)])
    result, _, traces = draw(tmp_path, frame, color="kind")
    counts = [int(re.search(r"\(([\d,]+)\)", name).group(1).replace(",", "")) for name in legend(traces)]
    assert sum(counts) == 12_000 and result.drawn == 8_000
    assert "rare (1)" in legend(traces)
