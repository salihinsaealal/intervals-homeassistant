"""Invented sample API responses, shared by the tests. No real athlete's data.

ACTIVITIES, STUB and EVENTS have fixed dates around Friday 2026-12-25, whose
week starts on Monday 2026-12-21. Use that day as `today` when they matter.
`wellness` takes `today`, so it can be built for any day.
"""

from datetime import date, timedelta

ATHLETE = {
    "id": "i000001",
    "name": "Sam Sample",
    "timezone": "Asia/Kuala_Lumpur",
    "sportSettings": [
        {
            "id": 101,
            "types": ["Ride", "VirtualRide"],
            "ftp": 250,
            "lthr": 168,
            "w_prime": 20000,
            "p_max": 900,
        },
        {
            "id": 102,
            "types": ["Run"],
            "lthr": 172,
            "threshold_pace": 3.636,
            "pace_units": "MINS_KM",
        },
    ],
}


def wellness(today: date, n: int = 60, **last) -> list[dict]:
    """Return `n` days of wellness ending `today`, oldest first.

    Keyword arguments replace fields of today's row. With none, today's form
    is -12 and the sleep 25920 seconds.
    """
    rows = []
    for back in range(n - 1, -1, -1):
        rows.append(
            {
                "id": (today - timedelta(days=back)).isoformat(),
                "ctl": round(50.6 - 0.2 * back, 1),
                "atl": round(62.4 - 0.2 * back, 1),
                "rampRate": 1.4,
                "ctlLoad": 40 + back % 5 * 10,
                "sportInfo": [{"type": "Ride", "eftp": 248.0, "wPrime": 19500}],
                "sleepSecs": 25920 + back % 3 * 900,
                "sleepScore": 80 - back % 4,
                "hrv": 62 + back % 5,
                "restingHR": 50 + back % 3,
                "weight": 70.5,
                "steps": 8000 + back % 7 * 250,
            }
        )
    rows[-1].update(last)
    return rows


ACTIVITIES = [
    {
        "id": "a3",
        "start_date_local": "2026-12-24T18:10:00",
        "start_date": "2026-12-24T10:10:00Z",
        "type": "Ride",
        "name": "Evening spin",
        "source": "GARMIN_CONNECT",
        "distance": 30500.0,
        "moving_time": 3900,
        "total_elevation_gain": 210.0,
        "icu_training_load": 55,
        "average_heartrate": 138,
        "icu_average_watts": 172,
        "calories": 640,
        "icu_rpe": 4,
        "feel": 2,
        "icu_intensity": 68.0,
        "icu_zone_times": [
            {"id": "Z1", "secs": 900},
            {"id": "Z2", "secs": 2400},
            {"id": "Z3", "secs": 600},
            {"id": "SS", "secs": 300},
        ],
        "icu_hr_zone_times": [1000, 2300, 600],
    },
    {
        "id": "a2",
        "start_date_local": "2026-12-22T06:30:00",
        "start_date": "2026-12-21T22:30:00Z",
        "type": "Run",
        "name": "Easy run",
        "source": "GARMIN_CONNECT",
        "distance": 8000.0,
        "moving_time": 2700,
        "icu_training_load": 40,
        "average_heartrate": 145,
        "icu_hr_zone_times": [600, 1800, 300],
    },
    {
        "id": "a1",
        "start_date_local": "2026-12-19T07:00:00",
        "start_date": "2026-12-18T23:00:00Z",
        "type": "Ride",
        "name": "Long ride",
        "source": "GARMIN_CONNECT",
        "distance": 82000.0,
        "moving_time": 10800,
        "icu_training_load": 160,
    },
]

# What the API returns for an activity it is not allowed to share.
STUB = {
    "id": "s1",
    "start_date_local": "2026-12-25T07:00:00",
    "start_date": "2026-12-24T23:00:00Z",
    "source": "STRAVA",
}

EVENTS = [
    {
        "id": 1,
        "category": "WORKOUT",
        "start_date_local": "2026-12-22T00:00:00",
        "name": "Easy run",
        "type": "Run",
        "moving_time": 2700,
        "icu_training_load": 40,
    },
    {
        "id": 2,
        "category": "WORKOUT",
        "start_date_local": "2026-12-26T00:00:00",
        "name": "Sweet spot",
        "type": "Ride",
        "moving_time": 3600,
        "icu_training_load": 75,
        "workout_doc": {
            "steps": [
                {"duration": 600, "power": {"value": 55, "units": "%ftp"}},
                {
                    "reps": 3,
                    "steps": [
                        {"duration": 600, "power": {"value": 90, "units": "%ftp"}},
                        {"duration": 300, "power": {"value": 55, "units": "%ftp"}},
                    ],
                },
                {"duration": 300, "power": {"value": 50, "units": "%ftp"}},
            ]
        },
    },
    {
        "id": 3,
        "category": "TARGET",
        "start_date_local": "2026-12-21T00:00:00",
        "type": "Ride",
        "load_target": 400,
    },
    {
        "id": 4,
        "category": "RACE_B",
        "start_date_local": "2027-01-03T00:00:00",
        "name": "New Year road race",
        "type": "Ride",
        "moving_time": 7200,
        "icu_training_load": 150,
    },
]

# A value for every wellness field the sample days leave out.
MORE_WELLNESS = {
    "readiness": 71,
    "spO2": 97,
    "systolic": 118,
    "diastolic": 76,
    "bodyFat": 18.5,
    "vo2max": 52.0,
    "respiration": 14.5,
    "kcalConsumed": 2400,
    "hydrationVolume": 2.5,
    "soreness": 2,
    "fatigue": 3,
    "stress": 1,
    "mood": 2,
    "motivation": 1,
}
