#!/usr/bin/env python3
"""Check centerline coverage in a local metre-based airport coordinate frame.

Requires Python 3.9+ and Shapely 2+. Supply FeatureCollections whose coordinates
are [x, z] in the same projected frame. Pavement features are Polygons or
MultiPolygons. The optional runway layer has the same geometry types and a
unique string properties.id per runway. Route features are LineStrings with
an optional string properties.id and a properties.allowed_runways string list.
Split route features at clearance boundaries to check narrower permissions.

A passing result verifies geometric coverage and runway IDs. Aircraft swept
clearance, heading, operational permissions, and imagery need separate checks.
"""
import argparse
import json
import math
from pathlib import Path

from shapely import union_all
from shapely.geometry import shape
from shapely.errors import ShapelyError


def load_features(path, geometry_types):
    collection = json.loads(path.read_text(encoding="utf-8"))
    if collection.get("type") != "FeatureCollection" or not collection.get("features"):
        raise ValueError(f"{path}: expected a nonempty FeatureCollection")
    for index, feature in enumerate(collection["features"], start=1):
        geometry = shape(feature["geometry"])
        if geometry.geom_type not in geometry_types or geometry.is_empty or not geometry.is_valid:
            raise ValueError(f"{path}: invalid geometry for feature {index}, expected {geometry_types}")
        properties = feature.get("properties") or {}
        yield properties, geometry


def load_runways(path):
    runways = {}
    if path is None:
        return runways
    for properties, geometry in load_features(path, ("Polygon", "MultiPolygon")):
        identifier = properties.get("id")
        if not isinstance(identifier, str) or not identifier or identifier in runways:
            raise ValueError(f"{path}: each runway needs a unique string properties.id")
        runways[identifier] = geometry
    return runways


def check_routes(pavement, runways, routes, tolerance):
    failures = 0
    count = 0
    envelopes = {}
    for count, (properties, route) in enumerate(routes, start=1):
        name = properties.get("id", count)
        allowed = properties.get("allowed_runways", [])
        if not isinstance(allowed, list) or not all(isinstance(item, str) for item in allowed):
            raise ValueError(f"route {name}: allowed_runways must be a list of strings")
        unknown = set(allowed).difference(runways)
        if unknown:
            raise ValueError(f"route {name}: unknown runways {', '.join(sorted(unknown))}")

        key = frozenset(allowed)
        if key not in envelopes:
            permitted = union_all([pavement, *(runways[identifier] for identifier in sorted(key))])
            envelopes[key] = permitted.buffer(tolerance) if tolerance else permitted

        envelope = envelopes[key]
        issues = []
        if not envelope.covers(route):
            outside = route.difference(envelope)
            point = outside.representative_point()
            issues.append(f"{outside.length:.2f} m outside pavement near ({point.x:.2f}, {point.y:.2f})")
        for identifier in sorted(set(runways).difference(key)):
            if route.relate_pattern(runways[identifier], "1********"):
                issues.append(f"enters runway {identifier} without a route permission")
        if issues:
            failures += 1
            for issue in issues:
                print(f"FAIL {name}: {issue}")

    print(f"{count - failures}/{count} paths checked successfully")
    return int(failures > 0)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("pavement", type=Path, help="Projected taxiway and eligible apron polygons")
    parser.add_argument("routes", type=Path, help="Projected route centerlines")
    parser.add_argument("--runways", type=Path, help="Projected runway polygons with string ID properties")
    parser.add_argument("--tolerance", type=float, default=0, help="Optional pavement buffer in metres (default 0)")
    args = parser.parse_args()
    if not math.isfinite(args.tolerance) or args.tolerance < 0:
        parser.error("tolerance must be a finite, nonnegative number")
    try:
        pavement = union_all([geometry for _, geometry in load_features(args.pavement, ("Polygon", "MultiPolygon"))])
        runways = load_runways(args.runways)
        routes = load_features(args.routes, ("LineString",))
        return check_routes(pavement, runways, routes, args.tolerance)
    except (OSError, ValueError, KeyError, TypeError, ShapelyError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    raise SystemExit(main())
