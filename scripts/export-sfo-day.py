#!/usr/bin/env python3
"""Freeze the commercial jet and regional movements for the SFO day scenario."""
import argparse
from collections import Counter
from datetime import date
from importlib import import_module
import json
from pathlib import Path
import re
from urllib.request import urlopen

importer = import_module('import-sfo-operations')
DAY = date(2026, 9, 30)
OUTPUT = Path(__file__).resolve().parents[1] / 'src/airports/sfo/scenarios/sfo-day.json'
RUNWAYS = {'01L', '01R', '28L', '28R'}


def export(raw):
    day = importer.normalized_day(raw, DAY)
    operations, seen = [], set()
    excluded = Counter(day['excluded'])
    for row in day['operations']:
        if row['category'] not in ('J', 'R'):
            excluded['outsideJetRegionalScope'] += 1
            continue
        if row['runway'] not in RUNWAYS or (row['arrival'] and row['runway'].startswith('01')):
            raise ValueError(f"Unmodeled runway use in operation {row['operation']}")
        if not row['remote'] or not re.fullmatch('[A-Z]{3}[0-9]+[A-Z]*', row['flight']):
            raise ValueError(f"Incomplete or unrecognized operation {row['operation']}")
        signature = tuple(v for k, v in row.items() if k != 'operation')
        if signature in seen:
            excluded['identicalMovement'] += 1
            continue
        seen.add(signature)
        operations.append(row)
    if not operations or len(operations) + sum(excluded.values()) != day['sourceCount']:
        raise ValueError('Day totals do not reconcile')
    header = {k: v for k, v in day.items() if k not in ('operations', 'excluded')}
    header['excluded'] = dict(excluded)
    rows = ',\n'.join('    ' + json.dumps(op, separators=(',', ':')) for op in operations)
    return json.dumps(header, indent=2)[:-2] + ',\n  "operations": [\n' + rows + '\n  ]\n}\n'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, help='Reuse a saved original DataSF response')
    parser.add_argument('--output', type=Path, default=OUTPUT)
    args = parser.parse_args()
    if args.input:
        raw = args.input.read_bytes()
    else:
        with urlopen(importer.source_url(DAY), timeout=90) as response:
            raw = response.read()
    args.output.write_text(export(raw))
