"""Project a pinned FAA airport-diagram GIS snapshot into local scene metres."""
import json
import math
from pathlib import Path

base = Path(__file__).resolve().parent
snapshot = json.loads((base / 'data/sfo-faa-terminal-footprints.geojson').read_text())
r = 6378137
lat0 = 37.61858333333333
lon0 = -122.37291666666667
heights = {713:16, 714:29, 726:17, 818:19, 963:17, 964:16, 965:16}

def project(ring):
    assert ring[0] == ring[-1]
    return [[round(math.radians(lon-lon0)*r*math.cos(math.radians(lat0)),2),
             round(math.radians(lat0-lat)*r,2)] for lon, lat in ring[:-1]]

buildings=[]
for item in snapshot['features']:
    props=item['properties']
    assert props['FAA_ID']=='SFO' and props['ICAO_ID']=='KSFO'
    oid=props['OBJECTID']
    geom=item['geometry']
    assert geom['type'] in ('Polygon','MultiPolygon')
    polys=[geom['coordinates']] if geom['type']=='Polygon' else geom['coordinates']
    for j, rings in enumerate(polys):
        label=props['DESIGNATOR']
        name=(label.lower().replace(' ','-') if label else 'concourse')+f'-{oid}-{j}'
        buildings.append(dict(name=name, sourceId=oid, height=heights[oid],
                              boarding=oid not in (714,965),
                              footprint=project(rings[0]), holes=[project(k) for k in rings[1:]]))
assert set(heights)=={b['sourceId'] for b in buildings}
out=base.parent/'src/airports/sfo/scenery/terrain/sfo-faa-footprints.ts'
out.write_text("import type {TerminalFootprint} from '../../../../render/types.ts';\n"+'// FAA AM_Building projected from pinned GeoJSON by scripts/build-sfo-terminals.py. Heights are illustrative.\nexport const SFO_FAA_TERMINALS: TerminalFootprint[]='+json.dumps(buildings,separators=(',',':'))+';\n')
