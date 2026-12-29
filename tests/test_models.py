"""Tests for the pure calculations."""

from datetime import date, datetime, timedelta
from statistics import fmean, pstdev

import pytest

from custom_components.intervals_training.models import (
    Week,
    best_before,
    eftp,
    form,
    form_zone,
    is_stub,
    last_activity,
    latest,
    next_event,
    next_workout,
    normal_range,
    week,
    workout_steps,
    zone_seconds,
)

from .data import ACTIVITIES, EVENTS, STUB, wellness

TODAY = date(2026, 12, 25)
MONDAY = date(2026, 12, 21)


def ago(n):
    return TODAY - timedelta(days=n)


def as_days(rows):
    return {date.fromisoformat(row["id"]): row for row in rows}


def activity(start, **fields):
    return {"id": start, "start_date_local": start, "type": "Ride", **fields}


def event(day, category="WORKOUT", **fields):
    return {"category": category, "start_date_local": f"{day}T00:00:00", **fields}


def test_form_rounds_after_subtracting():
    assert form(50.6, 62.4) == -12
    assert form(None, 5) is None
    assert form(5, None) is None


@pytest.mark.parametrize(
    "v,z",
    [
        (-31, "high_risk"),
        (-30, "optimal"),
        (-11, "optimal"),
        (-10, "grey"),
        (5, "grey"),
        (6, "fresh"),
        (20, "fresh"),
        (21, "transition"),
        (None, None),
    ],
)
def test_zone_edges(v, z):
    assert form_zone(v) == z


def test_sample_data_defaults():
    row = as_days(wellness(TODAY))[TODAY]
    assert form(row["ctl"], row["atl"]) == -12
    assert row["sleepSecs"] == 25920
    assert len(wellness(TODAY)) == 60
    assert wellness(TODAY, weight=None)[-1]["weight"] is None


def test_normal_range_needs_ten_values():
    days = {ago(n): {"hrv": 50 + n} for n in range(1, 10)}
    days[ago(10)] = {"hrv": None}
    days[ago(11)] = {}
    assert normal_range(days, "hrv", TODAY) is None


def test_normal_range_is_mean_and_one_deviation():
    values = [50, 52, 54, 56, 58, 60, 62, 64, 66, 80]
    days = {ago(n): {"hrv": v} for n, v in zip([*range(1, 10), 30], values)}
    days[TODAY] = {"hrv": 500}
    days[ago(31)] = {"hrv": 500}
    mean, spread = fmean(values), pstdev(values)
    assert normal_range(days, "hrv", TODAY) == pytest.approx(
        (mean - spread, mean + spread)
    )


def test_latest_prefers_today():
    days = {TODAY: {"hrv": 61}, ago(1): {"hrv": 55}}
    assert latest(days, "hrv", TODAY) == (61, TODAY)


def test_latest_goes_back_seven_days():
    assert latest({ago(7): {"hrv": 55}, TODAY: {"hrv": None}}, "hrv", TODAY) == (
        55,
        ago(7),
    )
    assert latest({ago(8): {"hrv": 55}}, "hrv", TODAY) is None


def test_latest_counts_zero():
    days = {TODAY: {"soreness": 0}, ago(1): {"soreness": 3}}
    assert latest(days, "soreness", TODAY) == (0, TODAY)


def test_best_before():
    days = {
        TODAY: {"ctl": 99},
        TODAY + timedelta(days=1): {"ctl": 99},
        ago(1): {"ctl": 40},
        ago(365): {"ctl": 61.8},
        ago(366): {"ctl": 90},
        ago(2): {},
    }
    assert best_before(days, TODAY) == 61.8
    assert best_before({TODAY: {"ctl": 99}}, TODAY) is None


def test_stub_is_missing_type():
    assert is_stub(
        {"id": "1", "start_date_local": "2026-12-25T07:00:00", "source": "STRAVA"}
    )
    assert is_stub({"id": "1", "type": None})
    assert not is_stub(ACTIVITIES[0])


def test_last_activity():
    older = activity("2026-12-20T07:00:00")
    newest = activity("2026-12-24T07:00:00")
    assert last_activity([]) == (None, False)
    assert last_activity([older, newest]) == (newest, False)
    assert last_activity([older, STUB]) == (older, True)
    assert last_activity([STUB]) == (None, True)
    # A stub older than the shown activity is not "newer".
    later = activity("2026-12-25T18:00:00")
    assert last_activity([STUB, later]) == (later, False)


def test_week_from_sample_data():
    assert week(ACTIVITIES, EVENTS, as_days(wellness(TODAY)), TODAY) == Week(
        start=MONDAY,
        done=[0, 40, 0, 55, 0, 0, 0],
        planned=[0, 40, 0, 0, 0, 75, 0],
        load_done=95,
        load_planned=115,
        seconds=6600,
        count=2,
        distance=38500,
        hidden=False,
    )


def test_week_stub_day_uses_ctl_load():
    shared = activity(
        "2026-12-25T18:00:00", icu_training_load=30, moving_time=60, distance=5
    )
    result = week([*ACTIVITIES, STUB, shared], [], {TODAY: {"ctlLoad": 90}}, TODAY)
    assert result.done == [0, 40, 0, 55, 90, 0, 0]
    assert result.load_done == 185
    assert result.hidden is True
    assert (result.seconds, result.count, result.distance) == (None, None, None)


@pytest.mark.parametrize("days", [{}, {TODAY: {}}, {TODAY: {"ctlLoad": None}}])
def test_week_stub_day_without_ctl_load_keeps_what_is_known(days):
    shared = activity("2026-12-25T18:00:00", icu_training_load=30)
    assert week([STUB, shared], [], days, TODAY).done[4] == 30


def test_week_counts_races_and_ignores_other_events():
    events = [
        event("2026-12-21", "RACE_A", icu_training_load=100),
        event("2026-12-21", "WORKOUT", icu_training_load=20),
        event("2026-12-23", "WORKOUT"),
        event("2026-12-24", "NOTE", icu_training_load=500),
        event("2026-12-28", "WORKOUT", icu_training_load=500),
        event("2026-12-21", "TARGET", load_target=400),
    ]
    result = week([], events, {}, TODAY)
    assert result.planned == [120, 0, 0, 0, 0, 0, 0]
    assert result.load_planned == 120


def test_week_falls_back_to_target():
    events = [event("2026-12-21", "TARGET", load_target=400)]
    result = week([], events, {}, TODAY)
    assert result.load_planned == 400
    assert result.planned is None


def test_week_with_nothing():
    events = [event("2026-12-21", "TARGET")]
    result = week([], events, {}, TODAY)
    assert result.planned is None
    assert result.load_planned is None
    assert result.done == [0] * 7
    assert (result.seconds, result.count, result.distance) == (0, 0, 0)


def test_week_edges():
    activities = [
        activity("2026-12-20T23:59:00", icu_training_load=1),
        activity("2026-12-21T00:00:00", icu_training_load=2),
        activity("2026-12-27T23:59:00", icu_training_load=4, moving_time=None),
        activity("2026-12-28T00:00:00", icu_training_load=8),
    ]
    result = week(activities, [], {}, date(2026, 12, 27))
    assert result.start == MONDAY
    assert result.done == [2, 0, 0, 0, 0, 0, 4]
    assert result.count == 2


def test_next_event():
    now = datetime(2026, 12, 25, 21, 0)
    assert next_event(EVENTS, now, {"WORKOUT"})["id"] == 2
    assert next_event(EVENTS, now, {"RACE_A", "RACE_B", "RACE_C"})["id"] == 4
    assert next_event(EVENTS, now, {"NOTE"}) is None


def test_next_event_includes_all_of_today_and_picks_the_earliest():
    later = event("2026-12-26", name="later")
    today = event("2026-12-25", name="today")
    past = event("2026-12-24", name="past")
    now = datetime(2026, 12, 25, 23, 59)
    assert next_event([later, past, today], now, {"WORKOUT"}) == today


def test_steps_flatten_repeats():
    doc = {
        "steps": [
            {"duration": 720, "power": {"value": 55, "units": "%ftp"}},
            {
                "reps": 2,
                "steps": [
                    {"duration": 480, "power": {"value": 95, "units": "%ftp"}},
                    {
                        "duration": 240,
                        "power": {"start": 50, "end": 60, "units": "%ftp"},
                    },
                ],
            },
        ]
    }
    assert workout_steps(doc) == [
        (720, 55),
        (480, 95),
        (240, 55),
        (480, 95),
        (240, 55),
    ]


@pytest.mark.parametrize("key,units", [("hr", "%lthr"), ("pace", "%pace")])
def test_steps_read_hr_and_pace(key, units):
    doc = {"steps": [{"duration": 60, key: {"value": 80, "units": units}}]}
    assert workout_steps(doc) == [(60, 80)]


GOOD_STEP = {"duration": 60, "power": {"value": 55, "units": "%ftp"}}


@pytest.mark.parametrize(
    "doc",
    [
        None,
        {},
        {"steps": []},
        {"steps": None},
        {"steps": [GOOD_STEP, {"power": {"value": 55, "units": "%ftp"}}]},
        {"steps": [GOOD_STEP, {"duration": 60, "power": {"value": 200, "units": "w"}}]},
        {"steps": [{"duration": 60, "power": {"value": 55}}]},
        {"steps": [{"duration": 60, "power": {"units": "%ftp"}}]},
        {"steps": [{"duration": 60}]},
        {"steps": [{"reps": 2, "steps": [{"duration": 60}]}]},
    ],
)
def test_steps_unreadable(doc):
    assert workout_steps(doc) is None


def test_zone_seconds_orders_power_zones_and_skips_sweet_spot():
    zones = [
        {"id": "Z2", "secs": 20},
        {"id": "SS", "secs": 99},
        {"id": "Z1", "secs": 10},
    ]
    assert zone_seconds({"icu_zone_times": zones, "icu_hr_zone_times": [1, 2, 3]}) == [
        10,
        20,
    ]


@pytest.mark.parametrize(
    "power",
    [None, [], [{"id": "Z1", "secs": 0}], [{"id": "SS", "secs": 50}]],
)
def test_zone_seconds_falls_back_to_heart_rate(power):
    assert zone_seconds({"icu_zone_times": power, "icu_hr_zone_times": [1, 2, 3]}) == [
        1,
        2,
        3,
    ]


@pytest.mark.parametrize(
    "fields", [{}, {"icu_zone_times": None, "icu_hr_zone_times": [0, 0]}]
)
def test_zone_seconds_none(fields):
    assert zone_seconds(fields) is None


def test_eftp_takes_newest_value_per_sport_up_to_today():
    days = {
        ago(40): {"sportInfo": [{"type": "Run", "eftp": 300}]},
        ago(1): {"sportInfo": [{"type": "Ride", "eftp": 250}]},
        TODAY: {"sportInfo": [{"type": "Ride", "eftp": None}]},
        TODAY + timedelta(days=1): {"sportInfo": [{"type": "Ride", "eftp": 999}]},
    }
    assert eftp(days, TODAY) == {"Ride": 250, "Run": 300}


def test_eftp_without_sport_info():
    assert eftp({TODAY: {}, ago(1): {"sportInfo": None}}, TODAY) == {}
    assert eftp({}, TODAY) == {}


def test_next_workout_skips_those_paired_with_an_activity():
    now = datetime(2026, 12, 25, 20, 0)
    first = event("2026-12-25", id=1)
    second = event("2026-12-25", id=2)
    later = event("2026-12-27", id=3)
    events = [later, event("2026-12-25", "NOTE", id=4), first, second]
    unpaired = activity("2026-12-25T07:00:00")
    done = activity("2026-12-25T07:00:00", paired_event_id=1)
    early = activity("2026-12-24T07:00:00", paired_event_id=2)

    assert next_workout(events, [], now) == first
    assert next_workout(events, [unpaired], now) == first
    assert next_workout(events, [done], now) == second
    assert next_workout(events, [done, early], now) == later
    assert next_workout([first], [done], now) is None
    # Without ids there is nothing to compare.
    assert next_workout([event("2026-12-25")], [unpaired], now) is not None
