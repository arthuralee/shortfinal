#!/usr/bin/env python3
"""Join the frozen SFO Full Day departures to free DataSF gate/parking snapshots."""
import argparse
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import urlencode
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
SCENARIOS = ROOT / 'src/airports/sfo/scenarios'
DAY = date(2026, 9, 30)
# Gate feed uses IATA marketing identifiers; flight operations use ICAO callsigns.
CARRIER = dict(pair.split(':') for pair in (
    'UAL:UA DAL:DL AAL:AA SWA:WN ASA:AS JBU:B6 FFT:F9 ACA:AC TAI:AV EVA:BR '
    'WJA:WS QXE:AS AMX:AM CPA:CX ANA:NH CMP:CM KAL:KE SIA:SQ JAL:JL BAW:BA '
    'DLH:LH CSN:CZ PAL:PR SJX:JX CAL:CI JZA:AC AIC:AI MXY:MX SCX:SY CCA:CA '
    'POE:PD KLM:KL AFR:AF ITY:AZ ROU:AC SAS:SK CFG:DE APZ:YP UAE:EK EIN:EI '
    'TAP:TP TZP:ZG VIR:VS FLE:F8 THY:TK SWR:LX ANZ:NZ HVN:VN LOT:LO '
    'FBU:BF FJI:FJ AAR:OZ'
).split())
PARTNERS = {'SKW': ('UA', 'AS', 'DL', 'AA')}
PREFIXES = sorted(set(CARRIER.values()) | set(PARTNERS['SKW']), key=lambda p: (-len(p), p))


def seconds(value):
    return (datetime.fromisoformat(value) - datetime.combine(DAY, datetime.min.time())).total_seconds()


def number(value):
    return value.lstrip('0') or '0'


def gate_key(value):
    value = value.strip().upper()
    for prefix in PREFIXES:
        if value.startswith(prefix) and re.fullmatch(r'\d+[A-Z]*', value[len(prefix):]):
            return prefix, number(value[len(prefix):])
    return None


def carriers(op):
    return PARTNERS.get(op['carrier'], (CARRIER.get(op['carrier']),))


def spot_key(value):
    match = re.fullmatch(r'([A-Z]+)-?0*(\d+)([A-Z]*)', value.strip().upper())
    return f'{match[1]}{int(match[2])}{match[3]}' if match else value


def source(dataset, params):
    return f'https://data.sf.gov/resource/{dataset}.json?' + urlencode(params)


GATE_URL = source('chfu-j7tc', {
    '$where': f"time >= '{DAY - timedelta(days=1)}T00:00:00' AND time < '{DAY + timedelta(days=2)}T00:00:00'",
    '$limit': 10000, '$order': 'time',
})
PARKING_URL = source('2ymc-znns', {'$limit': 20000})


def snapshot(path, url, limit):
    raw = path.read_bytes() if path else urlopen(url, timeout=90).read()
    data = json.loads(raw)
    if not isinstance(data, list) or not 0 < len(data) < limit:
        raise ValueError('Missing or possibly truncated DataSF snapshot: ' + url)
    return raw, data


def unique_matches(operations, candidates):
    """Require uniqueness in both directions, never reuse one gate record."""
    reverse = Counter(i for op in operations for i in candidates[op['operation']])
    return {
        op['operation']: candidates[op['operation']][0]
        for op in operations
        if len(candidates[op['operation']]) == 1
        and reverse[candidates[op['operation']][0]] == 1
    }


def join(day, raw_gates, raw_parking):
    operations = [op for op in day['operations'] if not op['arrival']]
    gates = [
        row for row in json.loads(raw_gates)
        if row['transaction'] == 'DEP' and row.get('remark') == 'Departed' and row.get('gate')
    ]
    # Rows are distinct physical records; collapse identical assignment observations.
    gates = list({tuple(row.get(k) for k in ('time', 'airline', 'flight_number', 'terminal', 'gate')): row
                  for row in gates}.values())
    keys = [gate_key(row['flight_number']) for row in gates]
    times = [seconds(row['time']) for row in gates]
    candidates = {
        op['operation']: [
            i for i, key in enumerate(keys)
            if key and key[0] in carriers(op) and key[1] == number(op['flight'][3:])
            and abs(times[i] - op['second']) <= 120
        ]
        for op in operations
    }
    exact = unique_matches(operations, candidates)
    used = set(exact.values())
    # Only infer when the flight-number pass found no candidate, not when it was ambiguous.
    unresolved = [op for op in operations if not candidates[op['operation']]]
    approximate_candidates = {
        op['operation']: [
            i for i, key in enumerate(keys)
            if i not in used and key and key[0] in carriers(op)
            and abs(times[i] - op['second']) <= 60
        ]
        for op in unresolved
    }
    inferred = unique_matches(unresolved, approximate_candidates)
    parking = defaultdict(list)
    for row in json.loads(raw_parking):
        if row['start_date'][:10] <= str(DAY) <= row.get('end_date', '9999')[:10]:
            parking[spot_key(row['spot_name'])].append(row)
    rows = []
    for op in operations:
        op_id = op['operation']
        row = {'operation': op_id}
        match = 'flight-number' if op_id in exact else 'carrier-time-inferred' if op_id in inferred else 'unmatched'
        row['match'] = match
        if match != 'unmatched':
            i = exact[op_id] if op_id in exact else inferred[op_id]
            g = gates[i]
            row.update(gate=g['gate'], terminal=g['terminal'], flightNumber=g['flight_number'],
                       airline=g['airline'], time=g['time'], delta=int(times[i] - op['second']))
            spots = parking[spot_key(g['gate'])]
            if len(spots) == 1:
                p = spots[0]
                row['parking'] = {k: p[k] for k in (
                    'spot_id', 'spot_name', 'type', 'configuration', 'category', 'status',
                    'start_date', 'end_date') if k in p}
        rows.append(row)
    return rows


def export(day, raw_gates, raw_parking):
    if day['date'] != str(DAY):
        raise ValueError('Gate export must correspond to the frozen SFO Full Day date')
    rows = join(day, raw_gates, raw_parking)
    counts = Counter(row['match'] for row in rows)
    header = {
        'date': str(DAY), 'timezone': day['timezone'],
        'operationsSha256': day['rawSha256'],
        'gateQuery': GATE_URL, 'gateSha256': hashlib.sha256(raw_gates).hexdigest(),
        'parkingQuery': PARKING_URL, 'parkingSha256': hashlib.sha256(raw_parking).hexdigest(),
        'counts': dict(counts), 'parkingMatched': sum('parking' in row for row in rows),
    }
    records = ',\n'.join('    ' + json.dumps(row, separators=(',', ':')) for row in rows)
    return json.dumps(header, indent=2)[:-2] + ',\n  "departures": [\n' + records + '\n  ]\n}\n'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--day', type=Path, default=SCENARIOS / 'sfo-day.json')
    parser.add_argument('--gate-input', type=Path, help='Reuse original gate response')
    parser.add_argument('--parking-input', type=Path, help='Reuse original inventory response')
    parser.add_argument('--output', type=Path, default=SCENARIOS / 'sfo-departure-gates.json')
    args = parser.parse_args()
    raw_gates, _ = snapshot(args.gate_input, GATE_URL, 10000)
    raw_parking, _ = snapshot(args.parking_input, PARKING_URL, 20000)
    args.output.write_text(export(json.loads(args.day.read_text()), raw_gates, raw_parking))
