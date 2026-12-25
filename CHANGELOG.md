# Changelog

## 2.0.0-beta.1

A rebuild. You don't need to set it up again, but read "Changed" before you upgrade.

### Changed

- Needs Home Assistant 2026.3 or later.
- **The five old sensors are removed.** Change any dashboards and automations that use them. A notice under Settings → System → Repairs lists the replacements.
- The example Bubble Card dashboard is replaced by the built-in cards and the layouts in `dashboards/`.

### New

- Dashboard cards, built in: Climb, Last night, Numbers, Trends, This week, Next workout, Last ride, and all of them in one. Card text is in English.
- Sensors grouped into devices: Fitness, Wellness, Training, Last activity and one per sport.
- Setup asks only for your API key.
- Sign in again when the key is refused, or change it with Reconfigure.
- English and Malay for setup and sensor names.
- A diagnostics file without your key, athlete ID, name or values.
- The Intervals.icu logo. This stays an unofficial community integration.

### Fixed

- Sensors that were always empty because they read fields that don't exist.
- A server error no longer shows as a wrong key.
- Accounts with no activities no longer break the activity sensors.
- Activities that can't be shared (from Strava today) are handled instead of shown blank.
