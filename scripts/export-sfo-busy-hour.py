#!/usr/bin/env python3
"""Freeze the complete commercial jet/regional hour selected for Short Final."""
import argparse
from collections import Counter
from datetime import date
import json
from pathlib import Path

from importlib import import_module

importer = import_module('import-sfo-operations')
DAY = date(2026, 9, 30)
START = 17 * 3600
END = START + 3600
ROOT = Path(__file__).resolve().parents[1]


def export(raw):
    day = importer.normalized_day(raw, DAY)
    observed = [row for row in json.loads(raw) if row['flight_date_time'][11:13] == '17']
    excluded = Counter(row.get('aircraft_category', '(missing)') for row in observed
                       if row.get('aircraft_category') not in ('J', 'R'))
    actual_ids = {int(row['operation_no']) for row in observed if row.get('aircraft_category') in ('J', 'R')}
    operations = [row for row in day['operations']
                  if START <= row['second'] < END and row['category'] in ('J', 'R')]
    if not operations or actual_ids != {row['operation'] for row in operations}:
        raise ValueError('At least one recorded jet/regional operation could not normalize')
    if len(operations) != len({row['flight'] for row in operations}):
        raise ValueError('Duplicate callsigns require operational identity work')
    if any(row['runway'] not in ('01L', '01R', '28L', '28R') for row in operations):
        raise ValueError('Selected West Plan hour used an unexpected runway')
    if any(not row['remote'] for row in operations):
        raise ValueError('An operation is missing its origin or destination')
    result = {k: day[k] for k in ['date', 'source', 'license', 'timezone', 'query', 'rawSha256']}
    result.update(start=START, end=END, sourceCount=len({int(i['operation_no']) for i in observed}),
                  excludedCategories=dict(excluded), scope='Recorded jet and regional movements; no business/helicopter traffic')
    result['runways'] = {
        runway: {'arrivals': sum(row['runway']==runway and row['arrival'] for row in operations),
                 'departures': sum(row['runway']==runway and not row['arrival'] for row in operations)}
        for runway in ('28L', '28R', '01L', '01R')
    }
    result['pairs'] = [{'carrier':a,'type':t,'operations':n}
                       for (a,t),n in sorted(Counter((row['carrier'],row['type']) for row in operations).items(),
                                             key=lambda item:(-item[1],item[0]))]
    head = json.dumps(result, indent=2)[:-2]
    rows = ',\n'.join('    ' + json.dumps(op, separators=(',', ':')) for op in operations)
    return head + ',\n  "operations": [\n' + rows + '\n  ]\n}\n'


def main():
    import urllib.request
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path)
    parser.add_argument('--output', type=Path, default=ROOT / 'src/airports/sfo/scenarios/sfo-busy-hour.json')
    args = parser.parse_args()
    if args.input:
        raw = args.input.read_bytes()
    else:
        with urllib.request.urlopen(importer.source_url(DAY), timeout=90) as response:
            raw = response.read()
    args.output.write_text(export(raw))


if __name__ == '__main__':
    main()
