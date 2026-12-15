import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

export function extractPbf(filename, inLocalBounds, tagsOfInterest, { onlyNodes = false, retainNode, onElement } = {}) {
  const source = readFileSync(filename);
  const elements = [];
  const emit = onElement || (element => elements.push(element));
  const memberWays = new Map();
  const relationCandidates = [];
  // Large regional extracts exceed the capacity of one V8 Map.
  const nodeIndexes = Array.from({ length: 16 }, () => new Map());
  const indexFor = (id) => nodeIndexes[id & 15];
  let nodeCount = 0;
  const locationChunks = [];
  const chunkBits = 17;
  const chunkSize = Math.pow(2, chunkBits);
  let snapshot = '';

  class Reader {
    constructor(bytes) { this.bytes = bytes; this.at = 0; }
    uint() {
      let byte = this.bytes[this.at++];
      let value = byte & 127;
      let multiplier = 128;
      while (byte & 128) {
        byte = this.bytes[this.at++];
        value += (byte & 127) * multiplier;
        multiplier *= 128;
      }
      return value;
    }
    signed() {
      const raw = this.uint();
      return raw % 2 ? -(raw + 1) / 2 : raw / 2;
    }
    slice() {
      const length = this.uint();
      const start = this.at;
      this.at += length;
      return this.bytes.subarray(start, this.at);
    }
    skip(wire) {
      if (wire === 0) this.uint();
      else if (wire === 2) { const length = this.uint(); this.at += length; }
      else if (wire === 1) this.at += 8;
      else if (wire === 5) this.at += 4;
      else throw new Error(`Unsupported protobuf wire type ${wire}`);
    }
    fields(read) {
      while (this.at < this.bytes.length) {
        const key = this.uint();
        read(key >>> 3, key & 7, this);
      }
    }
  }

  function parseBlocks(wanted, readEntity) {
    for (let position = 0; position < source.length;) {
      const size = source.readUInt32BE(position);
      position += 4;
      let name, blobSize;
      new Reader(source.subarray(position, position + size)).fields((field, wire, r) => {
        if (field === 1) name = r.slice().toString();
        else if (field === 3) blobSize = r.uint();
        else r.skip(wire);
      });
      position += size;
      let payload;
      new Reader(source.subarray(position, position + blobSize)).fields((field, wire, r) => {
        if (field === 1) payload = r.slice();
        else if (field === 3) payload = inflateSync(r.slice());
        else r.skip(wire);
      });
      position += blobSize;
      if (name === 'OSMHeader') {
        new Reader(payload).fields((field, wire, r) => {
          if (field === 32) snapshot = new Date(r.uint() * 1000).toISOString();
          else r.skip(wire);
        });
        continue;
      }
      if (name !== 'OSMData') continue;

      let table, granularity = 100, latOffset = 0, lonOffset = 0;
      const groups = [];
      new Reader(payload).fields((field, wire, r) => {
        if (field === 1) table = r.slice();
        else if (field === 2) groups.push(r.slice());
        else if (field === 17) granularity = r.uint();
        else if (field === 19) latOffset = r.uint();
        else if (field === 20) lonOffset = r.uint();
        else r.skip(wire);
      });
      const entries = [];
      for (const group of groups) {
        new Reader(group).fields((field, wire, r) => {
          if (wanted.has(field)) entries.push([field, r.slice()]);
          else r.skip(wire);
        });
      }
      if (!entries.length) continue;
      const strings = [];
      new Reader(table).fields((field, wire, r) => {
        if (field === 1) strings.push(r.slice().toString('utf8'));
        else r.skip(wire);
      });
      for (const [field, bytes] of entries) readEntity(field, bytes, strings, granularity, latOffset, lonOffset);
    }
  }

  function tagObject(keys, values, strings) {
    const k = new Reader(keys);
    const v = new Reader(values);
    const tags = Object.create(null);
    while (k.at < keys.length) tags[strings[k.uint()]] = strings[v.uint()];
    return tags;
  }

  function collectRelation(field, bytes, strings) {
    let id, keys, values, roleBytes, memberBytes, typeBytes;
    new Reader(bytes).fields((number, wire, r) => {
      if (number === 1) id = r.uint();
      else if (number === 2) keys = r.slice();
      else if (number === 3) values = r.slice();
      else if (number === 8) roleBytes = r.slice();
      else if (number === 9) memberBytes = r.slice();
      else if (number === 10) typeBytes = r.slice();
      else r.skip(wire);
    });
    if (!keys || !values || !roleBytes || !memberBytes || !typeBytes) return;
    const tags = tagObject(keys, values, strings);
    if (!tagsOfInterest('relation', tags, id)) return;
    const roles = new Reader(roleBytes);
    const refs = new Reader(memberBytes);
    const types = new Reader(typeBytes);
    let ref = 0;
    const members = [];
    while (refs.at < memberBytes.length) {
      ref += refs.signed();
      const role = strings[roles.uint()];
      const type = types.uint();
      if (type !== 1) continue;
      members.push({ type: 'way', ref, role });
      memberWays.set(ref, null);
    }
    relationCandidates.push({ type: 'relation', id, tags, members });
  }

  function cacheNode(id, lat, lon) {
    if (retainNode && !retainNode(lat / 1e7, lon / 1e7)) return;
    const index = nodeCount++;
    const chunkIndex = index >>> chunkBits;
    if (!locationChunks[chunkIndex]) locationChunks.push(new Int32Array(chunkSize * 2));
    const withinChunk = (index & (chunkSize - 1)) * 2;
    const chunk = locationChunks[chunkIndex];
    chunk[withinChunk] = lat;
    chunk[withinChunk + 1] = lon;
    indexFor(id).set(id, index);
  }

  function findNode(id) {
    const index = indexFor(id).get(id);
    if (index === undefined) return null;
    const chunk = locationChunks[index >>> chunkBits];
    const withinChunk = (index & (chunkSize - 1)) * 2;
    return { lat: chunk[withinChunk] / 1e7, lon: chunk[withinChunk + 1] / 1e7 };
  }

  function collectNode(field, bytes, strings, granularity, latOffset, lonOffset) {
    if (field === 1) {
      let id, lat, lon, keys, values;
      new Reader(bytes).fields((number, wire, r) => {
        if (number === 1) id = r.signed();
        else if (number === 2) keys = r.slice();
        else if (number === 3) values = r.slice();
        else if (number === 8) lat = Math.round((latOffset + r.signed() * granularity) / 100);
        else if (number === 9) lon = Math.round((lonOffset + r.signed() * granularity) / 100);
        else r.skip(wire);
      });
      if (!onlyNodes) cacheNode(id, lat, lon);
      if (keys && values && inLocalBounds(lat / 1e7, lon / 1e7)) {
        const tags = tagObject(keys, values, strings);
        if (tagsOfInterest('node', tags, id)) emit({ type: 'node', id, tags, lat: lat / 1e7, lon: lon / 1e7 });
      }
      return;
    }

    let ids, latitudes, longitudes, keyValues;
    new Reader(bytes).fields((number, wire, r) => {
      if (number === 1) ids = new Reader(r.slice());
      else if (number === 8) latitudes = new Reader(r.slice());
      else if (number === 9) longitudes = new Reader(r.slice());
      else if (number === 10) keyValues = new Reader(r.slice());
      else r.skip(wire);
    });
    if (!ids || !latitudes || !longitudes) return;
    let id = 0, latitude = 0, longitude = 0;
    while (ids.at < ids.bytes.length) {
      id += ids.signed();
      latitude += latitudes.signed();
      longitude += longitudes.signed();
      const lat = Math.round((latOffset + latitude * granularity) / 100);
      const lon = Math.round((lonOffset + longitude * granularity) / 100);
      if (!onlyNodes) cacheNode(id, lat, lon);
      if (!keyValues || keyValues.at >= keyValues.bytes.length) continue;
      let key = keyValues.uint();
      if (!key) continue;
      const tags = inLocalBounds(lat / 1e7, lon / 1e7) ? Object.create(null) : null;
      while (key) {
        const value = keyValues.uint();
        if (tags) tags[strings[key]] = strings[value];
        key = keyValues.uint();
      }
      if (tags && tagsOfInterest('node', tags, id)) emit({ type: 'node', id, tags, lat: lat / 1e7, lon: lon / 1e7 });
    }
  }

  function collectWay(field, bytes, strings) {
    let id, keys, values, refBytes;
    new Reader(bytes).fields((number, wire, r) => {
      if (number === 1) id = r.uint();
      else if (number === 2) keys = r.slice();
      else if (number === 3) values = r.slice();
      else if (number === 8) refBytes = r.slice();
      else r.skip(wire);
    });
    const member = memberWays.has(id);
    if (!refBytes || (!member && (!keys || !values))) return;
    const tags = keys && values ? tagObject(keys, values, strings) : {};
    const selected = tagsOfInterest('way', tags, id);
    if (!member && !selected) return;
    const refs = new Reader(refBytes);
    const geometry = [];
    let ref = 0, local = false;
    while (refs.at < refBytes.length) {
      ref += refs.signed();
      const point = findNode(ref);
      if (!point) continue;
      geometry.push(point);
      if (inLocalBounds(point.lat, point.lon)) local = true;
    }
    if (geometry.length < 2) return;
    if (member) memberWays.set(id, geometry);
    if (selected && local) emit({ type: 'way', id, tags, geometry });
  }

  if (onlyNodes) {
    parseBlocks(new Set([1, 2]), collectNode);
    return { elements, snapshot };
  }
  parseBlocks(new Set([4]), collectRelation);
  parseBlocks(new Set([1, 2]), collectNode);
  parseBlocks(new Set([3]), collectWay);
  for (const relation of relationCandidates) {
    let local = false;
    for (const member of relation.members) {
      member.geometry = memberWays.get(member.ref);
      if (!local && member.geometry?.some(({ lat, lon }) => inLocalBounds(lat, lon))) local = true;
    }
    if (local || relation.id === 921546) emit(relation);
  }
  return { elements, snapshot };
}
