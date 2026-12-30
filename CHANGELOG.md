# Changelog

## 3.1.1

### Changed

- The road of the Climb card now starts at a fitness of 0. It started at 40% of your best, so below that the rider stood at the foot and never moved. Riders are now higher up the road than before.

### Fixed

- The mountain and the sky of the Climb card could stay missing, with a white title on a white card. This happened when the page was opened while Home Assistant was starting, and lasted for hours behind a proxy such as Cloudflare. The card now asks for a missing picture again until it is there.

## 3.1.0

You don't need to set anything up again, and your dashboards keep working.

### New

- **The Climb card is now a 3D mountain.** A rider climbs a mountain road to your fitness of today. The finish arch is your best in the last year, and its clock shows the number.
- Day, dusk and night follow the sun at your home.
- New option **Weather in the scene**: your form, as before, or the real weather from a weather entity.
- The Climb card also shows fitness, fatigue, form and eFTP, and a bar with the form zones.

### Changed

- The Climb card is taller than before. Its pictures are about 1.2 MB for one ride, and are loaded only when they are needed.

## 3.0.0

**You need to set the integration up again.** HACS can't update to this version directly: remove the old version first, then install this one. Follow the [upgrade steps](https://github.com/salihinsaealal/intervals-homeassistant#upgrading-from-20-or-1x).

### Changed

- The integration's internal name (domain) is now `intervals_training`. The old one, `intervals_icu`, is used by another integration, and installing one overwrote the other.
- Existing `intervals_icu` entries are not moved over or changed, because they may belong to the other integration.
- The folder is now `custom_components/intervals_training`. If the old folder is still there after you remove the old version, delete it, unless you use the other integration.
- Card types stay the same. If you chose an athlete in a card, choose it again.

### Removed

- The automatic upgrade from 1.x and its Repairs notice. The README lists what replaces the old sensors.

## 2.0.0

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
