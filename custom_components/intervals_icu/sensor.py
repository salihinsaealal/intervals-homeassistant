"""Intervals.icu sensors, grouped into devices by topic and sport."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.const import (
    PERCENTAGE,
    EntityCategory,
    UnitOfEnergy,
    UnitOfLength,
    UnitOfMass,
    UnitOfPower,
    UnitOfPressure,
    UnitOfTime,
    UnitOfVolume,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import models
from .coordinator import IntervalsConfigEntry, IntervalsCoordinator
from .entity import IntervalsEntity, has_device, sport_settings

FORM_ZONES = ["high_risk", "optimal", "grey", "fresh", "transition"]
# Threshold pace is stored in metres per second: unit -> (metres, label).
PACE_UNITS = {
    "MINS_KM": (1000, "/km"),
    "MINS_MILE": (1609.344, "/mi"),
    "SECS_100M": (100, "/100 m"),
    "SECS_100Y": (91.44, "/100 yd"),
    "SECS_500M": (500, "/500 m"),
    "SECS_400M": (400, "/400 m"),
    "SECS_250M": (250, "/250 m"),
}
MAX_STATE_LENGTH = 255

type ValueFn = Callable[[IntervalsCoordinator], Any]


@dataclass(frozen=True, kw_only=True)
class IntervalsSensorDescription(SensorEntityDescription):
    """A sensor, the device it is on and the data it comes from."""

    group: str
    part: str | None  # None: available once everything has been fetched
    value_fn: ValueFn
    attributes_fn: Callable[[IntervalsCoordinator], dict[str, Any]] | None = None
    # The sensor is created the first time this is true.
    exists_fn: Callable[[IntervalsCoordinator], bool] = lambda _: True
    state_class: SensorStateClass | None = SensorStateClass.MEASUREMENT


def _today(field: str) -> ValueFn:
    return lambda c: c.days.get(c.today, {}).get(field)


def _form(c: IntervalsCoordinator) -> int | None:
    row = c.days.get(c.today, {})
    return models.form(row.get("ctl"), row.get("atl"))


def _fitness(key: str, value_fn: ValueFn, **kwargs: Any) -> IntervalsSensorDescription:
    kwargs.setdefault("part", "wellness")
    return IntervalsSensorDescription(
        key=key, group="fitness", value_fn=value_fn, **kwargs
    )


def _wellness(key: str, field: str, **kwargs: Any) -> IntervalsSensorDescription:
    """A daily value: the newest of the last week, with the day it is from."""

    def value(c: IntervalsCoordinator) -> float | None:
        found = models.latest(c.days, field, c.today)
        return found[0] if found else None

    def attributes(c: IntervalsCoordinator) -> dict[str, str]:
        found = models.latest(c.days, field, c.today)
        return {"date": found[1].isoformat()} if found else {}

    def seen(c: IntervalsCoordinator) -> bool:
        return any(
            row.get(field) is not None for day, row in c.days.items() if day <= c.today
        )

    return IntervalsSensorDescription(
        key=key,
        group="wellness",
        part="wellness",
        value_fn=value,
        attributes_fn=attributes,
        exists_fn=seen,
        **kwargs,
    )


def _week(c: IntervalsCoordinator) -> models.Week:
    return models.week(c.activities, c.events, c.days, c.today)


def _training(
    key: str, part: str, value_fn: ValueFn, **kwargs: Any
) -> IntervalsSensorDescription:
    return IntervalsSensorDescription(
        key=key, group="training", part=part, value_fn=value_fn, **kwargs
    )


def _next_workout(c: IntervalsCoordinator) -> dict | None:
    return models.next_workout(c.events, c.activities, c.now)


def _next_race(c: IntervalsCoordinator) -> dict | None:
    return models.next_event(c.races, c.now, models.RACES)


def _event(
    key: str, part: str, find: Callable[[IntervalsCoordinator], dict | None]
) -> IntervalsSensorDescription:
    """A planned event: its name, with the details as attributes."""

    def attributes(c: IntervalsCoordinator) -> dict[str, Any]:
        if not (event := find(c)):
            return {}
        details = {
            "date": models.day_of(event).isoformat(),
            "duration": event.get("moving_time"),
            "load": event.get("icu_training_load"),
            "sport": event.get("type"),
        }
        return {name: item for name, item in details.items() if item is not None}

    return _training(
        key,
        part,
        lambda c: _text((find(c) or {}).get("name")),
        attributes_fn=attributes,
        state_class=None,
    )


def _days_to_race(c: IntervalsCoordinator) -> int | None:
    if not (race := _next_race(c)):
        return None
    return (models.day_of(race) - c.today).days


def _km(metres: float | None) -> float | None:
    return None if metres is None else metres / 1000


def _text(value: str | None) -> str | None:
    """Fit a name into a state."""
    return value[:MAX_STATE_LENGTH] if value else None


def _last(c: IntervalsCoordinator) -> dict:
    return models.last_activity(c.activities)[0] or {}


def _started(c: IntervalsCoordinator) -> datetime | None:
    activity = _last(c)
    if start := activity.get("start_date"):
        moment = datetime.fromisoformat(start)
        return moment if moment.tzinfo else moment.replace(tzinfo=UTC)
    # The local time alone: assume it was where the athlete lives.
    if start := activity.get("start_date_local"):
        return datetime.fromisoformat(start).replace(tzinfo=c.now.tzinfo)
    return None


def _activity(key: str, field: str = "", **kwargs: Any) -> IntervalsSensorDescription:
    """A value of the newest activity: one field of it, unless `value_fn` is given."""
    kwargs.setdefault("value_fn", lambda c: _last(c).get(field))
    return IntervalsSensorDescription(
        key=key, group="last_activity", part="activities", **kwargs
    )


# A suggested unit here would keep a home set to miles in km.
_DISTANCE: dict[str, Any] = {
    "device_class": SensorDeviceClass.DISTANCE,
    "native_unit_of_measurement": UnitOfLength.KILOMETERS,
    "suggested_display_precision": 1,
}
_HOURS: dict[str, Any] = {
    "device_class": SensorDeviceClass.DURATION,
    "native_unit_of_measurement": UnitOfTime.SECONDS,
    "suggested_unit_of_measurement": UnitOfTime.HOURS,
    "suggested_display_precision": 1,
}
# The suggested unit stops US units turning blood pressure into inHg.
_BLOOD_PRESSURE: dict[str, Any] = {
    "device_class": SensorDeviceClass.PRESSURE,
    "native_unit_of_measurement": UnitOfPressure.MMHG,
    "suggested_unit_of_measurement": UnitOfPressure.MMHG,
}
_POWER: dict[str, Any] = {
    "device_class": SensorDeviceClass.POWER,
    "native_unit_of_measurement": UnitOfPower.WATT,
}
_OFF: dict[str, Any] = {"entity_registry_enabled_default": False}

DESCRIPTIONS: tuple[IntervalsSensorDescription, ...] = (
    _fitness("fitness", _today("ctl"), suggested_display_precision=1),
    _fitness("fatigue", _today("atl"), suggested_display_precision=1),
    _fitness("form", _form),
    _fitness(
        "form_zone",
        lambda c: models.form_zone(_form(c)),
        device_class=SensorDeviceClass.ENUM,
        options=FORM_ZONES,
        state_class=None,
    ),
    _fitness("ramp_rate", _today("rampRate"), suggested_display_precision=1),
    _fitness(
        "last_update",
        lambda c: c.updated,
        part=None,
        device_class=SensorDeviceClass.TIMESTAMP,
        entity_category=EntityCategory.DIAGNOSTIC,
        state_class=None,
    ),
    _wellness("sleep", "sleepSecs", **_HOURS),
    _wellness("sleep_score", "sleepScore"),
    _wellness("hrv", "hrv", native_unit_of_measurement=UnitOfTime.MILLISECONDS),
    _wellness("resting_hr", "restingHR", native_unit_of_measurement="bpm"),
    _wellness(
        "weight",
        "weight",
        device_class=SensorDeviceClass.WEIGHT,
        native_unit_of_measurement=UnitOfMass.KILOGRAMS,
    ),
    _wellness("steps", "steps"),
    _wellness("readiness", "readiness", **_OFF),
    _wellness("spo2", "spO2", native_unit_of_measurement=PERCENTAGE, **_OFF),
    _wellness("systolic", "systolic", **_BLOOD_PRESSURE, **_OFF),
    _wellness("diastolic", "diastolic", **_BLOOD_PRESSURE, **_OFF),
    _wellness("body_fat", "bodyFat", native_unit_of_measurement=PERCENTAGE, **_OFF),
    _wellness("vo2max", "vo2max", **_OFF),
    _wellness(
        "respiration", "respiration", native_unit_of_measurement="breaths/min", **_OFF
    ),
    _wellness(
        "calories_eaten",
        "kcalConsumed",
        native_unit_of_measurement=UnitOfEnergy.KILO_CALORIE,
        **_OFF,
    ),
    _wellness(
        "hydration",
        "hydrationVolume",
        native_unit_of_measurement=UnitOfVolume.LITERS,
        **_OFF,
    ),
    _wellness("soreness", "soreness", **_OFF),
    _wellness("fatigue_rating", "fatigue", **_OFF),
    _wellness("stress", "stress", **_OFF),
    _wellness("mood", "mood", **_OFF),
    _wellness("motivation", "motivation", **_OFF),
    _training(
        "week_load",
        "activities",
        lambda c: _week(c).load_done,
        suggested_display_precision=0,
    ),
    _training(
        "week_load_planned",
        "events",
        lambda c: _week(c).load_planned,
        suggested_display_precision=0,
        state_class=None,
    ),
    _training("week_time", "activities", lambda c: _week(c).seconds, **_HOURS),
    _training("week_activities", "activities", lambda c: _week(c).count),
    _training(
        "week_distance",
        "activities",
        lambda c: _km(_week(c).distance),
        **_DISTANCE,
        **_OFF,
    ),
    _event("next_workout", "events", _next_workout),
    _event("next_race", "races", _next_race),
    _training(
        "days_to_race",
        "races",
        _days_to_race,
        device_class=SensorDeviceClass.DURATION,
        native_unit_of_measurement=UnitOfTime.DAYS,
        state_class=None,
    ),
    _activity("name", value_fn=lambda c: _text(_last(c).get("name")), state_class=None),
    _activity(
        "start",
        value_fn=_started,
        device_class=SensorDeviceClass.TIMESTAMP,
        state_class=None,
    ),
    _activity("type", "type", state_class=None),
    _activity(
        "duration",
        "moving_time",
        device_class=SensorDeviceClass.DURATION,
        native_unit_of_measurement=UnitOfTime.SECONDS,
    ),
    _activity(
        "distance", value_fn=lambda c: _km(_last(c).get("distance")), **_DISTANCE
    ),
    _activity("load", "icu_training_load", suggested_display_precision=0),
    _activity("average_hr", "average_heartrate", native_unit_of_measurement="bpm"),
    _activity("average_power", "icu_average_watts", **_POWER),
    _activity(
        "calories",
        "calories",
        native_unit_of_measurement=UnitOfEnergy.KILO_CALORIE,
        **_OFF,
    ),
    _activity(
        "elevation",
        "total_elevation_gain",
        device_class=SensorDeviceClass.DISTANCE,
        native_unit_of_measurement=UnitOfLength.METERS,
        suggested_display_precision=0,
        **_OFF,
    ),
    _activity("rpe", "icu_rpe", **_OFF),
    _activity("feel", "feel", **_OFF),
    _activity(
        "intensity",
        "icu_intensity",
        native_unit_of_measurement=PERCENTAGE,
        suggested_display_precision=0,
        **_OFF,
    ),
)


def _pace(sport: dict) -> str | None:
    """Threshold pace in the athlete's own unit, such as "4:35 /km"."""
    speed = sport.get("threshold_pace")
    unit = PACE_UNITS.get(sport.get("pace_units"))
    if not speed or not unit:
        return None
    metres, label = unit
    minutes, seconds = divmod(round(metres / speed), 60)
    return f"{minutes}:{seconds:02d} {label}"


def _sport_descriptions(group: str) -> list[IntervalsSensorDescription]:
    """The sensors of one sport. Each is created once it has a value."""

    def setting(c: IntervalsCoordinator) -> dict:
        return sport_settings(c).get(group, {})

    def eftp(c: IntervalsCoordinator) -> float | None:
        found = models.eftp(c.days, c.today)
        types = setting(c).get("types", [])
        return next((found[kind] for kind in types if kind in found), None)

    def has_threshold(c: IntervalsCoordinator) -> bool:
        sport = setting(c)
        values = (eftp(c), sport.get("ftp"), sport.get("lthr"), _pace(sport))
        return any(value is not None for value in values)

    def description(
        key: str, value_fn: ValueFn, part: str = "athlete", **kwargs: Any
    ) -> IntervalsSensorDescription:
        # A sport with only W' or Pmax gets no device.
        return IntervalsSensorDescription(
            key=key,
            group=group,
            part=part,
            value_fn=value_fn,
            exists_fn=lambda c: value_fn(c) is not None and has_threshold(c),
            **kwargs,
        )

    def field(name: str) -> ValueFn:
        return lambda c: setting(c).get(name)

    return [
        description("eftp", eftp, "wellness", suggested_display_precision=0, **_POWER),
        description("ftp", field("ftp"), **_POWER, **_OFF),
        description(
            "w_prime",
            field("w_prime"),
            device_class=SensorDeviceClass.ENERGY_STORAGE,
            native_unit_of_measurement=UnitOfEnergy.JOULE,
            **_OFF,
        ),
        description("p_max", field("p_max"), **_POWER, **_OFF),
        description(
            "threshold_hr", field("lthr"), native_unit_of_measurement="bpm", **_OFF
        ),
        description(
            "threshold_pace", lambda c: _pace(setting(c)), state_class=None, **_OFF
        ),
    ]


class IntervalsSensor(IntervalsEntity, SensorEntity):
    """One value from Intervals.icu."""

    entity_description: IntervalsSensorDescription

    def __init__(
        self,
        coordinator: IntervalsCoordinator,
        description: IntervalsSensorDescription,
    ) -> None:
        super().__init__(coordinator, description.group, description.key)
        self.entity_description = description

    @property
    def available(self) -> bool:
        # The coordinator keeps the last good data, so it says how long it lasts.
        if (part := self.entity_description.part) is None:
            return self.coordinator.updated is not None
        return self.coordinator.part_ok(part)

    @property
    def native_value(self) -> Any:
        return self.entity_description.value_fn(self.coordinator)

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        if attributes_fn := self.entity_description.attributes_fn:
            return attributes_fn(self.coordinator)
        return None


async def async_setup_entry(
    hass: HomeAssistant,
    entry: IntervalsConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add the sensors, and more as the athlete's data first has them."""
    coordinator = entry.runtime_data
    added: set[tuple[str, str]] = set()

    @callback
    def add_new() -> None:
        descriptions = list(DESCRIPTIONS)
        for group in sport_settings(coordinator):
            descriptions += _sport_descriptions(group)
        new = [
            description
            for description in descriptions
            if (description.group, description.key) not in added
            and description.exists_fn(coordinator)
            # A new device cannot be named until the athlete has loaded.
            and (coordinator.athlete or has_device(hass, entry, description.group))
        ]
        added.update((description.group, description.key) for description in new)
        async_add_entities(IntervalsSensor(coordinator, item) for item in new)

    add_new()
    entry.async_on_unload(coordinator.async_add_listener(add_new))
