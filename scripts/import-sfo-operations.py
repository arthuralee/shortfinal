#!/usr/bin/env python3
"""Import one historical local day from SFO Flight Operations (DataSF, PDDL)."""
import argparse
from collections import Counter
from datetime import date, datetime, timedelta
import hashlib
import json
from pathlib import Path
import re
import urllib.parse
import urllib.request

SOURCE = '43zc-xw3x'
ENDPOINT = f'https://data.sf.gov/resource/{SOURCE}.json'
FIELDS = ('operation_no', 'flight_date_time', 'operation_type', 'runway_name',
          'aircraft_type', 'aircraft_category', 'airline', 'other_port', 'flight_no')
LIMIT = 5000
DEFAULT_OUTPUT = Path(__file__).resolve().parents[1] / 'src/airports/sfo/scenarios/sfo-historical-operations.json'


def source_url(day):
    where = (f"flight_date_time >= '{day}T00:00:00' and "
             f"flight_date_time < '{day + timedelta(days=1)}T00:00:00' and "
             "airport_code='SFO' and operation_type in ('A','D')")
    params = {'$select': 'distinct ' + ','.join(FIELDS), '$where': where,
              '$order': 'flight_date_time,operation_no', '$limit': LIMIT}
    return ENDPOINT + '?' + urllib.parse.urlencode(params)


def normalized_day(raw, day):
    rows = json.loads(raw)
    if not isinstance(rows, list) or not 0 < len(rows) < LIMIT:
        raise ValueError('Missing data or possibly truncated day export')
    by_op = {}
    for row in rows:
        datetime_ = datetime.fromisoformat(row['flight_date_time'])
        if datetime_.date() != day or datetime_.tzinfo is not None:
            raise ValueError('Source results unexpectedly outside requested floating local day')
        op = int(row['operation_no'])
        role = row['operation_type']
        if op < 1 or role not in ('A', 'D'):
            raise ValueError(f'Unexpected record {op} {role}')
        normalized = {
            'operation': op,
            'second': datetime_.hour * 3600 + datetime_.minute * 60 + datetime_.second,
            'arrival': role == 'A',
            'runway': row.get('runway_name', '').strip().upper(),
            'carrier': row.get('airline', '').strip().upper(),
            'type': row.get('aircraft_type', '').strip().upper(),
            'flight': row.get('flight_no', '').strip().upper(),
            'remote': row.get('other_port', '').strip().upper(),
            'category': row.get('aircraft_category', '').strip().upper()
        }
        if op in by_op and normalized != by_op[op]:
            raise ValueError(f'Conflicting payload for operation {op}')
        by_op[op] = normalized
    excludes = Counter()
    operations = []
    for op in sorted(by_op.values(), key=lambda x: (x['second'], x['operation'])):
        if not re.fullmatch('[A-Z]{3}', op['carrier']):
            excludes['unknownOperatingCarrier'] += 1
        elif not re.fullmatch('[A-Z0-9]{2,4}', op['type']):
            excludes['unknownAircraftType'] += 1
        elif not (op['flight'].startswith(op['carrier']) and re.fullmatch('[A-Z0-9]{4,11}', op['flight'])):
            excludes['unknownOrMismatchingFlightId'] += 1
        else:
            operations.append(op)
    return {
        'date': str(day), 'source': SOURCE, 'license': 'ODC-PDDL-1.0',
        'timezone': 'America/Los_Angeles',
        'query': source_url(day), 'rawSha256': hashlib.sha256(raw).hexdigest(),
        'sourceCount': len(by_op), 'excluded': dict(excludes), 'operations': operations
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('date', type=date.fromisoformat, help='SFO local date (YYYY-MM-DD)')
    parser.add_argument('--input', type=Path, help='Use a saved response (for reproducible checks)')
    parser.add_argument('--output', type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    if args.input:
        data = args.input.read_bytes()
    else:
        with urllib.request.urlopen(source_url(args.date), timeout=90) as response:
            data = response.read()
    day = normalized_day(data, args.date)
    header = {k:v for k,v in day.items() if k != 'operations'}
    prefix = json.dumps(header, indent=2)[:-2]
    rows = ',\n'.join('    ' + json.dumps(op, separators=(',', ':')) for op in day['operations'])
    args.output.write_text(prefix + ',\n  "operations": [\n' + rows + '\n  ]\n}\n')
    carriers = len({r['carrier'] for r in day['operations']})
    types = len({r['type'] for r in day['operations']})
    pairs = len({(r['carrier'], r['type']) for r in day['operations']})
    print(f"{len(day['operations'])}/{day['sourceCount']} operations; {carriers} carriers, "
          f"{types} types, {pairs} carrier/type pairs")


if __name__ == '__main__':
    main()
