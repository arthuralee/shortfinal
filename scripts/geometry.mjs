import initGeos from 'geos-wasm';

// Both scenery tools are batch commands. Keep native geometries alive for one
// run, then release them together. Geometry collection members are borrowed.
export async function openGeometry() {
  const geos = await initGeos();
  const memory = geos.Module;
  const owned = [];
  const reader = geos.GEOSGeoJSONReader_create();
  const writer = geos.GEOSGeoJSONWriter_create();
  const numbers = memory._malloc(4 * 8);

  function own(pointer) {
    if (!pointer) throw new Error('GEOS could not create geometry');
    owned.push(pointer);
    return pointer;
  }

  function withString(text, callback) {
    const size = Buffer.byteLength(text) + 1;
    const pointer = memory._malloc(size);
    try {
      memory.stringToUTF8(text, pointer, size);
      return callback(pointer);
    } finally {
      memory._free(pointer);
    }
  }

  function read(geometry) {
    return withString(JSON.stringify(geometry), (text) =>
      own(geos.GEOSGeoJSONReader_readGeometry(reader, text)),
    );
  }

  function write(geometry) {
    const pointer = geos.GEOSGeoJSONWriter_writeGeometry(writer, geometry, -1);
    if (!pointer) throw new Error('GEOS could not serialize geometry');
    try {
      return JSON.parse(memory.UTF8ToString(pointer));
    } finally {
      geos.GEOSFree(pointer);
    }
  }

  function union(geometries) {
    const members = memory._malloc(4 * geometries.length);
    try {
      // GEOS collections take ownership, so pass copies of the inputs.
      const copies = geometries.map((geometry) =>
        geos.GEOSGeom_clone(geometry),
      );
      memory.HEAPU32.set(copies, members / 4);
      const collection = own(
        geos.GEOSGeom_createCollection(
          geos.GEOS_GEOMETRYCOLLECTION,
          members,
          copies.length,
        ),
      );
      return own(geos.GEOSUnaryUnion(collection));
    } finally {
      memory._free(members);
    }
  }

  function project(geometry, coordinate) {
    const callback = memory.addFunction((x, y) => {
      const [east, south] = coordinate(
        memory.getValue(x, 'double'),
        memory.getValue(y, 'double'),
      );
      memory.setValue(x, east, 'double');
      memory.setValue(y, south, 'double');
      return 1;
    }, 'iiii');
    try {
      return own(geos.GEOSGeom_transformXY(geometry, callback, 0));
    } finally {
      memory.removeFunction(callback);
    }
  }

  function measure(fn, geometry, count = 1) {
    const addresses = Array.from(
      { length: count },
      (_, index) => numbers + 8 * index,
    );
    if (!fn(geometry, ...addresses))
      throw new Error('GEOS could not measure geometry');
    return addresses.map((address) => memory.getValue(address, 'double'));
  }

  return {
    geos,
    own,
    read,
    write,
    union,
    project,
    area: (geometry) => measure(geos.GEOSArea, geometry)[0],
    length: (geometry) => measure(geos.GEOSLength, geometry)[0],
    bounds: (geometry) => measure(geos.GEOSGeom_getExtent, geometry, 4),
    interiorPoint: (geometry) =>
      write(own(geos.GEOSPointOnSurface(geometry))).coordinates,
    interiorIntersects: (line, polygon) =>
      withString(
        '1********',
        (pattern) => geos.GEOSRelatePattern(line, polygon, pattern) === 1,
      ),
    close() {
      for (const geometry of owned.reverse()) geos.GEOSGeom_destroy(geometry);
      geos.GEOSGeoJSONWriter_destroy(writer);
      geos.GEOSGeoJSONReader_destroy(reader);
      memory._free(numbers);
    },
  };
}
