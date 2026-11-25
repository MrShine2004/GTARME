"""Compatibility launcher for the former Python LAN server."""

import argparse
import ipaddress
from pathlib import Path
import shutil
import subprocess


def main():
    parser = argparse.ArgumentParser(description='Start the shared Node.js game server on a LAN address.')
    parser.add_argument('address', type=ipaddress.IPv4Interface, help='Local IPv4 address, optionally with a prefix')
    parser.add_argument('port', type=int, nargs='?', default=8080)
    args = parser.parse_args()
    node = shutil.which('node')
    if not node:
        parser.error('Node.js 22–24 must be installed and available in PATH')
    script = Path(__file__).resolve().with_name('serve-lan.cjs')
    try:
        return subprocess.call([node, str(script), str(args.address.ip), str(args.port)])
    except KeyboardInterrupt:
        return 130


if __name__ == '__main__':
    raise SystemExit(main())
