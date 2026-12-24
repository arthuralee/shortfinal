import type { ShiftHost } from '../session/shift-host.ts';
import { byId as $, requiredElement } from './dom.ts';

export function bindRadioFrequency(
  current: () => ShiftHost | undefined,
  stopTransmission: () => void,
  refresh: () => void,
) {
  const selector = $<HTMLSelectElement>('radio-frequency');
  function tune({ view, mission: { airport }, transmitOn }: ShiftHost) {
    $('frequency-control').hidden = view.controlMode !== 'combined';
    selector.value = transmitOn;
    const ground = airport.groundFrequency
      ? Number(airport.groundFrequency).toFixed(3)
      : 'GND';
    const station = {
      tower: 'TWR COM 1',
      ground: 'GND COM 2',
      both: 'TWR + GND',
    }[transmitOn];
    const frequency = {
      tower: airport.frequency,
      ground,
      both: airport.frequency + ' + ' + ground,
    }[transmitOn];
    $('radio-station').textContent = station;
    requiredElement('.frequency-box strong').textContent = frequency;
    document.body.dataset.transmit = transmitOn;
    $('guide-station').textContent =
      airport.city.toUpperCase() + ' · ' + station + ' · ' + frequency;
  }
  selector.onchange = () => {
    const shift = current();
    const value = selector.value;
    if (
      !shift?.started ||
      shift.view.controlMode !== 'combined' ||
      (value !== 'both' && value !== 'ground' && value !== 'tower')
    )
      return;
    stopTransmission();
    shift.setTransmitOn(value);
    tune(shift);
    refresh();
  };
  return tune;
}
