import type { Mission } from '../scenarios/scenario.ts';
import type { ShiftHost } from '../session/shift-host.ts';
import {
  localConditions,
  type Conditions,
  type Weather,
} from '../environment/conditions.ts';
import { createSoundscape } from '../soundscape/index.ts';
import { byId, requiredElement } from './dom.ts';
import { rainGlass } from '../render/rain-glass.ts';

export function bindEnvironment(radio: { duckAmbient: () => boolean }) {
  const sound = byId<HTMLInputElement>('airport-sound');
  const guide = byId<HTMLInputElement>('guide-sound');
  const weather = byId<HTMLSelectElement>('weather');
  const wind = requiredElement('.wind'),
    info = requiredElement('.visibility');
  const rain = rainGlass(byId<HTMLCanvasElement>('rain-glass'));
  let mix: ReturnType<typeof createSoundscape> | undefined;
  let forecast: ReturnType<typeof localConditions>;
  let forecastDate = '';
  let last = -1;
  function unlock() {
    if (sound.checked) (mix ??= createSoundscape()).unlock();
  }
  sound.onchange = () => {
    guide.checked = sound.checked;
  };
  guide.onchange = () => {
    sound.checked = guide.checked;
    if (!document.body.classList.contains('preflight')) unlock();
    if (!sound.checked) mix?.silence();
  };
  return {
    unlock,
    prepare(mission: Mission): Weather {
      last = -1;
      forecastDate = mission.date;
      const preset = weather.value as Weather;
      forecast = localConditions(
        mission.airport,
        mission.date,
        preset,
        mission.weatherReports,
      );
      const { report } = forecast(mission.start);
      if (!report) return preset;
      if (report.rain > 0) return 'rain';
      return report.visibilitySM <= 5 || report.ceiling <= 3000
        ? 'fog'
        : 'fair';
    },
    observe(host: ShiftHost) {
      const s = host.view;
      if (s.continuous && s.scheduleDate !== forecastDate) {
        forecastDate = s.scheduleDate;
        forecast = localConditions(
          host.mission.airport,
          forecastDate,
          weather.value as Weather,
          host.mission.weatherReports,
        );
      }
      const seconds = s.clockStart + s.t;
      const c = forecast(s.continuous ? seconds % 86400 : seconds);

      const second = Math.floor(c.seconds);
      if (last !== second) {
        last = second;
        const { report } = c;
        const speed = report?.windSpeed ?? c.windSpeed;
        const direction =
          String(c.windDirection).padStart(3, '0') + (report ? '°T' : '°');
        const gust = report?.gust;
        wind.textContent =
          direction +
          ' / ' +
          String(speed).padStart(2, '0') +
          (gust ? 'G' + gust : '') +
          ' KT';
        wind.title =
          'Wind from ' +
          direction +
          ' at ' +
          speed +
          ' knots' +
          (gust ? ', gusting to ' + gust + ' knots' : '');
        const miles =
          report?.visibilitySM ?? Math.round(c.visibility / 1609.344);
        const ceiling = report?.ceiling ?? Infinity;
        const category =
          miles < 1 || ceiling < 500
            ? 'LIFR'
            : miles < 3 || ceiling < 1000
              ? 'IFR'
              : miles <= 5 || ceiling <= 3000
                ? 'MVFR'
                : 'VFR';
        info.textContent = category + ' · ' + miles + ' SM';
      }
      return c;
    },
    mix(
      host: ShiftHost,
      c: Conditions,
      {
        heading,
        listener,
      }: { heading: number; listener?: { x: number; y: number; z: number } },
    ) {
      rain.paint(c, heading);
      if (!sound.checked || host.paused || host.view.finished) mix?.silence();
      else
        mix?.update(
          host.view,
          host.mission.airport,
          heading,
          c,
          radio.duckAmbient(),
          listener,
        );
    },
    pause(paused: boolean) {
      if (paused) mix?.silence();
      else unlock();
    },
    dispose() {
      rain.clear();
      mix?.dispose();
      mix = undefined;
    },
  };
}
