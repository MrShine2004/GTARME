"""Build local WGS84 raster tiles from a dated Sentinel-2 L2A scene.

Offline dependencies: rasterio, numpy, Pillow. Runtime uses only WebP and metadata.
"""

import argparse
import json
from pathlib import Path
from urllib.request import urlopen

import numpy as np
from PIL import Image
import rasterio
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject


def read_grid(url, bounds, width, height, indexes, method):
    target = np.zeros((len(indexes), height, width), dtype=np.uint8)
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_TIMEOUT='20', GDAL_HTTP_MAX_RETRY='2'):
        with rasterio.open(url) as source:
            reproject(
                source=rasterio.band(source, indexes), destination=target,
                src_nodata=0, dst_nodata=0, dst_transform=from_bounds(*bounds, width, height),
                dst_crs='EPSG:4326', resampling=method,
            )
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('item')
    parser.add_argument('season', choices=('summer', 'winter', 'spring', 'autumn'))
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    url = f'https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/{args.item}'
    with urlopen(url, timeout=20) as response:
        item = json.load(response)
    bounds = (47.71, 56.52, 48.06, 56.74)
    width, height = 2160, 2450
    classifications = read_grid(item['assets']['scl']['href'], bounds, width, height, [1], Resampling.nearest)[0]
    valid = np.isin(classifications, [2, 4, 5, 6, 7, 11])
    print(f'{item["id"]}: usable pixels {valid.mean():.1%}', flush=True)
    if valid.mean() < 0.7:
        raise SystemExit('Too much cloud or missing imagery within the requested area')
    image = read_grid(item['assets']['visual']['href'], bounds, width, height, [1, 2, 3], Resampling.bilinear)
    rgba = np.concatenate((image, (valid * 255).astype(np.uint8)[None]), axis=0).transpose(1, 2, 0)
    args.output.mkdir(parents=True, exist_ok=True)
    west, south, east, north = bounds
    records = []
    size = 720
    for y in range(0, height, size):
        for x in range(0, width, size):
            right, bottom = min(x + size, width), min(y + size, height)
            tile = rgba[y:bottom, x:right]
            if not tile[:, :, 3].any():
                continue
            filename = f'sentinel-yoshkar-{args.season}-{x//size}-{y//size}.webp'
            Image.fromarray(tile).save(args.output / filename, quality=88, method=6)
            records.append(dict(filename=filename, west=west + (east-west)*x/width,
                                east=west + (east-west)*right/width, north=north-(north-south)*y/height,
                                south=north-(north-south)*bottom/height))
    date = item['properties']['datetime'][:10]
    print(json.dumps(dict(id=f'yoshkar-{args.season}', region='mari-el', season=args.season, crs='EPSG:4326',
                          sourceCrs=item['properties'].get('proj:code', 'EPSG:32638'), resolutionM=10,
                          date=date, coverage=float(valid.mean()), source=url, tiles=records), ensure_ascii=False))


if __name__ == '__main__':
    main()
