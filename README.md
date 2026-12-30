<p align="center"><img src="custom_components/intervals_training/brand/icon.png" width="96" alt="Intervals.icu logo"></p>

# Intervals.icu for Home Assistant

See your training in Home Assistant: fitness, form, sleep, your week, your next workout and your last ride, from your [Intervals.icu](https://intervals.icu) account.

This is an **unofficial community integration**. Intervals.icu did not make it, does not support it and has not endorsed it.

## What it looks like

The Climb card puts you on a mountain in 3D. The higher you ride, the fitter you are, and the finish is your best.

![The Climb card: a rider on a 3D mountain road with a finish arch, form zone Optimal and a race in 9 days](docs/images/climb.png)

Day, dusk and night follow the sun at your home. The weather shows your form, or the real weather if you prefer.

![The Climb card in rain, at dusk, at night and in snow](docs/images/climb-colours.png)

There are cards for the rest too, in light and dark themes.

![Cards for last night, key numbers, next workout, this week, last ride and fitness graphs](docs/images/cards.png)

The pictures use made-up sample data. The rider's body is based on the [MakeHuman](http://www.makehumancommunity.org) base mesh (CC0).

## Install

You need Home Assistant **2026.3 or later**.

### With HACS

[![Open in HACS](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=salihinsaealal&repository=intervals-homeassistant&category=integration)

1. Open HACS in Home Assistant.
2. Open the three dots menu and choose **Custom repositories**.
3. Add `https://github.com/salihinsaealal/intervals-homeassistant` with the type **Integration**.
4. Find **Intervals.icu** in HACS and download it.
5. Restart Home Assistant.

### By hand

Copy the folder `custom_components/intervals_training` into the `custom_components` folder of your Home Assistant settings folder. Then restart Home Assistant.

## Set up

All you need is your **API key**.

1. Open [Intervals.icu settings](https://intervals.icu/settings) and find **Developer Settings**. Copy your API key.
2. In Home Assistant, go to **Settings → Devices & services → Add integration**.
3. Search for **Intervals.icu** and paste the key.

Keep your key private, like a password.

To add another athlete, such as a family member, add the integration again with their API key.

If Intervals.icu refuses the key later, Home Assistant asks you to sign in again. To change the key yourself, open the integration, then the three dots menu, then **Reconfigure**.

## Add the cards

The cards come with the integration. There is nothing else to install.

Edit a dashboard, choose **Add card** and search for **Intervals**. If you don't see them, refresh your browser, or restart the Home Assistant app on your phone. Do the same if a card says "Configuration error" after an update or a restart.

| Card (name in Add card) | What it shows | Type for YAML | Options |
|---|---|---|---|
| **Intervals everything** | All the cards below in one | `custom:intervals-card` | Show, Motion, Weather |
| **Intervals climb** | Your fitness as a 3D mountain road, with your key numbers and form | `custom:intervals-climb-card` | Motion, Weather |
| **Intervals last night** | Sleep, HRV, resting heart rate and weight against your usual range | `custom:intervals-night-card` | Show, Motion |
| **Intervals numbers** | Fitness, fatigue, form and eFTP | `custom:intervals-numbers-card` | |
| **Intervals trends** | Graphs of fitness, fatigue and form, with planned training dashed | `custom:intervals-trends-card` | Range at first |
| **Intervals this week** | Load done against load planned, day by day | `custom:intervals-week-card` | |
| **Intervals next workout** | Your next planned workout and its shape | `custom:intervals-workout-card` | |
| **Intervals last ride** | Your latest activity of any sport, with time in zones | `custom:intervals-last-card` | |

Card text is in **English only**. Distances and weight follow your Home Assistant units.

### Card options

Every card has these in its editor:

- **Athlete**: whose numbers to show. It appears when you have more than one athlete. If left empty, the card shows the first.
- **Title**: your own heading.

Some cards also have:

| Option | In YAML | Choices |
|---|---|---|
| **Show** (everything) | `hide` | List the parts to leave out: `climb`, `night`, `numbers`, `trends`, `week`, `workout`, `last` |
| **Show** (last night) | `hide` | List the values to leave out: `sleep`, `hrv`, `resting_hr`, `weight` |
| **Range at first** | `range` | `42` (6 weeks), `90` (90 days, the default), `365` (1 year) |
| **Motion** | `motion` | `live` (the default), `opening` (moves when it opens, then stops), `off` |
| **Weather in the scene** | `weather` | `form` (the default), `real` |
| **Weather entity** | `weather_entity` | The weather to show with `real`. If left empty, the first one in Home Assistant |

For example:

```yaml
type: custom:intervals-card
hide:
  - numbers
  - last
motion: opening
```

### Reading the Climb card

- **Height** is your fitness: halfway up is half of your best. The finish is your best in the last year, and its clock shows the number.
- **The ring on the road** is where you were 6 weeks ago. The bright part of the road is what you gained since then. A dashed line is what you lost.
- **The colour of the road** is your form zone. Riding speed follows your form too, and the rider looks tired when it is low.
- **Clouds and rain** follow your form, unless you choose the real weather.
- **Day, dusk and night** follow the Sun integration of Home Assistant. Without it, it is always day.
- **The rider rides on** after you have trained today. Until then they stop with a foot on the ground.
- **A race** in the next 14 days shows as a countdown.

| Form zone | Form (fitness minus fatigue) |
|---|---|
| High risk | Below -30 |
| Optimal | -30 to -11 |
| Grey zone | -10 to +5 |
| Fresh | +6 to +20 |
| Transition | Above +20 |

The rider is a cyclist, whatever your sport. These are daily numbers, not live ride data.

Motion also stops when a card is off screen, when its data is old, or when your device asks for less motion.

"Usual range" on the Last night card comes from your previous 30 days. It appears once there are at least 10 values.

## Ready-made layouts

The [`dashboards`](dashboards) folder has three views you can paste in:

- [`everything.yaml`](dashboards/everything.yaml): every card in one column.
- [`phone.yaml`](dashboards/phone.yaml): for a phone.
- [`tablet.yaml`](dashboards/tablet.yaml): three columns, for a tablet or wall screen.

To use one: open a dashboard you made yourself, choose **Edit**, add a new view and open it in the YAML editor (three dots menu, **Edit in YAML**). Replace everything there with the file's text and save.

## Devices and sensors

Sensors are grouped into devices, one for each topic. Each is named after you, for example "Alex Fitness". Setup screens and sensor names are in English and Malay.

| Device | Sensors | Off until you turn them on |
|---|---|---|
| **Fitness** | Fitness, Fatigue, Form, Form zone, Ramp rate, Last update (under Diagnostic) | |
| **Wellness** | Sleep, Sleep score, HRV, Resting heart rate, Weight, Steps | Readiness, SpO2, Systolic and Diastolic blood pressure, Body fat, VO2 max, Respiration, Calories eaten, Hydration, Soreness, Fatigue rating, Stress, Mood, Motivation |
| **Training** | Week load, Week load planned, Week time, Week activities, Next workout, Next race, Days to next race | Week distance |
| **Last activity** | Name, Start time, Type, Duration, Distance, Load, Average heart rate, Average power | Calories, Elevation gain, RPE, Feel, Intensity |
| **One per sport** (Cycling, Running and so on) | eFTP | FTP setting, Threshold heart rate, Threshold pace, W', Pmax |

To turn a sensor on: open the device, show the disabled entities, open the sensor's settings and enable it.

Good to know:

- You only get a wellness sensor once you have a value for it in the last year.
- You only get a sport device if that sport has an eFTP or a threshold set.
- A wellness sensor shows your newest value from today or the 7 days before. Its `date` attribute says which day.
- Last activity looks at the last 4 weeks.
- Distances follow your Home Assistant units. The **Weight** sensor stays in kg, because Home Assistant doesn't convert weight by itself. For pounds, change the unit in the sensor's settings. The cards already follow your units.
- Weeks start on Monday, and "today" follows the time zone in your Intervals.icu account.

## Updates and outages

Data is fetched every 15 minutes. If Intervals.icu can't be reached, sensors keep their last value for up to 2 hours and then show as unavailable. **Last update** stays available, so you can see how old the data is. Cards keep showing the last data and say how old it is. After a Home Assistant restart during an outage, there is nothing to show until Intervals.icu is back.

## Upgrading from 2.0 or 1.x

**You need to set the integration up again.** Version 3 has a new internal name, `intervals_training`. The old one, `intervals_icu`, belongs to [another Intervals.icu integration](https://github.com/jelmer/homeassistant-intervalsicu). Nothing is moved over for you, because an old entry could belong to that one.

1. Copy your API key from [Intervals.icu settings](https://intervals.icu/settings).
2. In **Settings → Devices & services**, open the Intervals.icu entry you set up with this integration and delete it. Do this for each athlete.
3. In HACS, open **Intervals.icu** and choose **Remove** from the three dots menu. HACS can't update to version 3 directly, because the name changed. (If you installed by hand, skip this step.)
4. Check that the folder `custom_components/intervals_icu` is gone, and delete it if it is still there. **If you also use the other integration**, download that one again in HACS instead, as the two shared this folder.
5. [Install](#install) version 3. If HACS no longer lists Intervals.icu, add the repository again first.
6. Restart Home Assistant and refresh your browser.
7. [Set up](#set-up) the integration again.

Then check these:

- **Cards** keep their type names. If you chose an **Athlete** in a card, choose it again.
- **Sensors** from 2.0 get their standard names again. Redo any names, units or on/off choices you had changed, and check your automations.
- **The five sensors from 1.x** are gone. Use these instead:

| Old sensor | Use instead |
|---|---|
| Wellness | **Form** (on the Fitness device) |
| Wellness details | The **Wellness** device |
| Events | **Next workout** and **Next race** |
| Recent activity | The **Last activity** device |
| Recent activity details | The **Last activity** device |

The old Wellness percentage has no exact replacement. Form is fitness minus fatigue, in points.

## Activities that can't be shared

Some sources don't let their activities be shared with other apps. Strava is one today. This integration then knows that an activity happened, but not what it was. You will see this:

- The **Last activity** sensors and card show your newest activity that *can* be shared. The card adds: "A newer activity came from a source that can't be shared here."
- **Week load** still counts it, using Intervals.icu's daily total.
- **Week time**, **Week activities** and **Week distance** show as unknown for that week, rather than too low. The week card says why.

If you can, connect your watch or bike computer to Intervals.icu directly instead of through Strava.

## Privacy

- Your API key is stored in your own Home Assistant. It is only sent to Intervals.icu, to sign in.
- The integration **only reads**. It never changes anything in your account.
- Menstrual cycle data, injuries and comments are never exposed.
- Anyone signed in to your Home Assistant can see the sensors and cards, including workout names and descriptions.
- The diagnostics file (for bug reports) leaves out your key, athlete ID, name and all your values.

## Help

Found a bug or have an idea? [Open an issue](https://github.com/salihinsaealal/intervals-homeassistant/issues). It helps to attach the diagnostics file: open the integration, then the three dots menu, then **Download diagnostics**.

If you enjoy it, you can [buy me a coffee](https://coff.ee/salihin).

## Licence

[MIT](LICENSE). The Intervals.icu name and logo belong to Intervals.icu. They are used here only to show which service this connects to.
