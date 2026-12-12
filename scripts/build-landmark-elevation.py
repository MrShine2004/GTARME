"""Crop Copernicus GLO-90 GeoTIFFs to the playable landmark regions."""

import json
import math
from pathlib import Path
import subprocess
import sys

import rasterio
from rasterio.enums import Resampling
from rasterio.windows import from_bounds


def build(region, source):
    bounds = region['bounds']
    west, south, east, north = (bounds[key] for key in ('west', 'south', 'east', 'north'))
    lat, lon = math.floor((south + north) / 2), math.floor((west + east) / 2)
    tile = f"Copernicus_DSM_COG_30_{'N' if lat >= 0 else 'S'}{abs(lat):02}_00_{'E' if lon >= 0 else 'W'}{abs(lon):03}_00_DEM.tif"
    columns = math.ceil((region['right'] - region['left']) / 90)
    rows = math.ceil((region['bottom'] - region['top']) / 90)
    # Read a grid centered on the sample locations consumed by the game's bilinear sampler.
    dx, dy = (east - west) / (columns - 1), (north - south) / (rows - 1)
    with rasterio.open(source / tile) as data:
        window = from_bounds(west - dx / 2, south - dy / 2, east + dx / 2, north + dy / 2, data.transform)
        values = data.read(1, window=window, out_shape=(rows, columns), resampling=Resampling.bilinear)
    return {**bounds, 'columns': columns, 'rows': rows, 'heights': values.round().astype('int32').flatten().tolist()}


if __name__ == '__main__':
    source = Path(sys.argv[1] if len(sys.argv) > 1 else 'outputs')
    regions = json.loads(subprocess.check_output(['node', '-p',
        "JSON.stringify(require('./dist/landmark-regions.js').layout(require('./dist/volga-regions.js').extent).regions)"],
        encoding='utf-8'))
    grids = [build(region, source) for region in regions]
    Path('dist/landmark-elevation.js').write_text(
        '((data) => {\n'
        "  if (typeof module === 'object' && module.exports) module.exports = data;\n"
        '  else window.LandmarkElevation = data;\n'
        '})(\n' + json.dumps(grids, separators=(',', ':')) + '\n);\n', encoding='utf-8')
