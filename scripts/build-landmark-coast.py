"""Build ocean polygons inside the playable bounds from directed OSM coastlines."""

import json
import math
from pathlib import Path
import subprocess
import sys

from shapely import get_parts, unary_union
from shapely.geometry import LineString, Point, box
from shapely.ops import polygonize


def ocean(region, elements):
    bounds = region['bounds']
    land_box = box(*(bounds[key] for key in ('west', 'south', 'east', 'north')))
    lines, probes = [], []
    for element in elements:
        if element.get('tags', {}).get('natural') != 'coastline' or not element.get('geometry'):
            continue
        points = [(point['lon'], point['lat']) for point in element['geometry'] if point]
        if len(points) < 2:
            continue
        source = LineString(points)
        for line in get_parts(source.intersection(land_box)):
            if line.geom_type != 'LineString' or line.length < 1e-8:
                continue
            coords = list(line.coords)
            if not source.is_ring and source.project(Point(coords[0])) > source.project(Point(coords[-1])):
                coords.reverse()
            lines.append(line)
            for (ax, ay), (bx, by) in zip(coords, coords[1:]):
                dx, dy = bx - ax, by - ay
                length = math.hypot(dx, dy)
                if length < 1e-7:
                    continue
                x, y = (ax + bx) / 2, (ay + by) / 2
                offset = 2e-7 / length
                # OSM coastlines point with land on their left and sea on their right.
                probes.append((Point(x - dy * offset, y + dx * offset), Point(x + dy * offset, y - dx * offset), length))
    if not lines:
        return []
    faces = polygonize(get_parts(unary_union([land_box.boundary, *lines], grid_size=1e-8)))
    wet = []
    for face in faces:
        balance = sum((int(face.contains(right)) - int(face.contains(left))) * length for left, right, length in probes)
        if balance > 0:
            wet.append(face)
    return [{'points': list(face.exterior.coords)[:-1], 'holes': [list(ring.coords)[:-1] for ring in face.interiors]}
            for face in get_parts(unary_union(wet)) if face.geom_type == 'Polygon']


if __name__ == '__main__':
    source = Path(sys.argv[1] if len(sys.argv) > 1 else 'outputs')
    regions = json.loads(subprocess.check_output(['node', '-p',
        "JSON.stringify(require('./dist/landmark-regions.js').layout(require('./dist/volga-regions.js').extent).regions)"],
        encoding='utf-8'))
    for region in regions:
        key = region['id']
        data = json.loads((source / f'poi-{key}.json').read_text(encoding='utf-8'))
        polygons = ocean(region, data['elements'])
        (source / f'poi-{key}-ocean.json').write_text(json.dumps(polygons, separators=(',', ':')), encoding='utf-8')
        if polygons:
            print(key, len(polygons))
