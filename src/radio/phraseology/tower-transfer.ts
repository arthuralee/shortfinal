import { radioDigitWords, taxiwayId } from './radio-performance.ts';

export function towerTransfer(instruction: string, frequency: string) {
  const prefix = /^passing (?:taxiway )?(.+?) (monitor tower.*)$/.exec(
    instruction,
  );
  const suffix = /^(monitor tower.*?) passing (?:taxiway )?(.+)$/.exec(
    instruction,
  );
  const point = prefix?.[1] ?? suffix?.[2];
  const match =
    /^(contact|switch to|over to|monitor) tower(?: (?:on )?(.+))?$/.exec(
      prefix?.[2] ?? suffix?.[1] ?? instruction,
    );
  if (!match || (match[2] && !matchesFrequency(match[2], frequency))) return;
  const action = match[1] === 'monitor' ? 'monitorTower' : 'contactTower';
  if (!point) return { action };
  const destination = taxiwayId(point);
  if (destination) return { action, destination };
}

function matchesFrequency(spoken: string, frequency: string) {
  const [, whole, fraction] = /^(\d{3})\.(\d{1,3})$/.exec(frequency) ?? [];
  if (!whole || !fraction) return false;
  const significant = fraction.replace(/0+$/, '') || '0';
  const decimals = Array.from({ length: 4 - significant.length }, (_, i) =>
    significant.padEnd(significant.length + i, '0'),
  );
  const suffix = decimals
    .flatMap((digits) => [digits, radioDigitWords(digits)])
    .join('|');
  return new RegExp(
    '^(?:(?:' +
      whole +
      '|' +
      radioDigitWords(whole) +
      ') )?(?:point|decimal) (?:' +
      suffix +
      ')$',
  ).test(spoken);
}
