"""Constants for the Intervals.icu integration."""

from datetime import timedelta

DOMAIN = "intervals_icu"
ENTRY_VERSION = 2  # of config entries; 1 is that of 1.x
API_BASE_URL = "https://intervals.icu/api/v1"
CONF_ATHLETE_ID = "athlete_id"
CONF_API_KEY = "api_key"
UPDATE_INTERVAL = timedelta(minutes=15)
REQUEST_TIMEOUT = 30
DEFAULT_RETRY_AFTER = 900
ACTIVITY_FIELDS = (
    "id,start_date_local,start_date,type,name,source,distance,moving_time,"
    "total_elevation_gain,icu_training_load,average_heartrate,icu_average_watts,"
    "calories,icu_rpe,feel,icu_intensity,icu_zone_times,icu_hr_zone_times,"
    "paired_event_id"
)
WELLNESS_FIELDS = (
    "id,ctl,atl,rampRate,ctlLoad,sportInfo,sleepSecs,sleepScore,hrv,restingHR,weight,"
    "steps,readiness,spO2,systolic,diastolic,bodyFat,vo2max,respiration,kcalConsumed,"
    "hydrationVolume,soreness,fatigue,stress,mood,motivation"
)
RACE_CATEGORIES = "RACE_A,RACE_B,RACE_C"

SIGNAL_UPDATE = f"{DOMAIN}_update_{{}}"  # takes an entry id
