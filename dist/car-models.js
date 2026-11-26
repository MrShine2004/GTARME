(() => {
  'use strict';

  // Each entry represents one engine, body and transmission combination.
  // Vehicle-specific sources and estimates are listed in CAR-SPECS.md.
  const productionCars = {
    vaz2107: {
      name: 'ВАЗ-2107', variant: '21074 · 1,6 л · 5МТ', bodyStyle: 'classic',
      massKg: 1060, powerKw: 54.8, torqueNm: 116, topSpeedKph: 150, zeroTo100Seconds: 16,
      lengthM: 4.145, widthM: 1.620, wheelbaseM: 2.424, trackM: 1.345, groundClearanceM: 0.170,
      drive: 'rwd', gearCount: 5,
    },
    rio: {
      name: 'Kia Rio', variant: 'IV · 1,6 MPI · 6МТ', bodyStyle: 'compactSedan',
      massKg: 1160, powerKw: 90.2, torqueNm: 151, topSpeedKph: 193, zeroTo100Seconds: 10.3,
      lengthM: 4.420, widthM: 1.740, wheelbaseM: 2.600, trackM: 1.510, groundClearanceM: 0.160,
      drive: 'fwd', gearCount: 6,
    },
    niva: {
      name: 'ВАЗ-2121 (Нива 4×4)', variant: '21214 · 1,7 л · 5МТ', bodyStyle: 'shortSuv',
      massKg: 1210, powerKw: 61, torqueNm: 129, topSpeedKph: 142, zeroTo100Seconds: 17,
      lengthM: 3.740, widthM: 1.680, wheelbaseM: 2.200, trackM: 1.430, groundClearanceM: 0.200,
      drive: 'awd', gearCount: 5,
    },
    solaris: {
      name: 'Hyundai Solaris', variant: 'II · 1,6 Gamma · 6МТ', bodyStyle: 'sportSedan',
      massKg: 1160, powerKw: 90.4, torqueNm: 151, topSpeedKph: 193, zeroTo100Seconds: 10.3,
      lengthM: 4.405, widthM: 1.729, wheelbaseM: 2.600, trackM: 1.513, groundClearanceM: 0.160,
      drive: 'fwd', gearCount: 6,
    },
    logan: {
      name: 'Renault Logan', variant: 'II · 1,6 K7M · 5МТ', bodyStyle: 'uprightSedan',
      massKg: 1106, powerKw: 60.5, torqueNm: 134, topSpeedKph: 163, zeroTo100Seconds: 13.9,
      lengthM: 4.359, widthM: 1.733, wheelbaseM: 2.634, trackM: 1.492, groundClearanceM: 0.172,
      drive: 'fwd', gearCount: 5,
    },
    corolla: {
      name: 'Toyota Corolla', variant: 'E210 · 1,6 л · 6МТ', bodyStyle: 'sportSedan',
      massKg: 1370, powerKw: 90, torqueNm: 153, topSpeedKph: 195, zeroTo100Seconds: 11,
      lengthM: 4.630, widthM: 1.780, wheelbaseM: 2.700, trackM: 1.540, groundClearanceM: 0.150,
      drive: 'fwd', gearCount: 6,
    },
    focus: {
      name: 'Ford Focus', variant: 'III · 1,5 EcoBoost · 6МТ', bodyStyle: 'hatch',
      massKg: 1325, powerKw: 110, torqueNm: 240, topSpeedKph: 212, zeroTo100Seconds: 8.9,
      lengthM: 4.358, widthM: 1.823, wheelbaseM: 2.648, trackM: 1.547, groundClearanceM: 0.150,
      drive: 'fwd', gearCount: 6,
    },
    vaz: {
      name: 'ВАЗ-2114', variant: '21144 · 1,6 л · 5МТ', bodyStyle: 'samara',
      massKg: 985, powerKw: 59.5, torqueNm: 120, topSpeedKph: 158, zeroTo100Seconds: 13.2,
      lengthM: 4.122, widthM: 1.650, wheelbaseM: 2.460, trackM: 1.390, groundClearanceM: 0.165,
      drive: 'fwd', gearCount: 5,
    },
    polo: {
      name: 'Volkswagen Polo', variant: 'лифтбек · 1,6 MPI · 5МТ', bodyStyle: 'liftback',
      massKg: 1195, powerKw: 81, torqueNm: 155, topSpeedKph: 195, zeroTo100Seconds: 10.7,
      lengthM: 4.469, widthM: 1.706, wheelbaseM: 2.591, trackM: 1.450, groundClearanceM: 0.170,
      drive: 'fwd', gearCount: 5,
    },
    'chevrolet-niva': {
      name: 'Chevrolet Niva', variant: '2123 · 1,7 л · 5МТ', bodyStyle: 'suv',
      massKg: 1400, powerKw: 58.5, torqueNm: 127.5, topSpeedKph: 140, zeroTo100Seconds: 19,
      lengthM: 4.056, widthM: 1.800, wheelbaseM: 2.450, trackM: 1.456, groundClearanceM: 0.200,
      drive: 'awd', gearCount: 5,
    },
    granta: {
      name: 'Lada Granta', variant: 'седан · 1,6 8V · 5МТ', bodyStyle: 'uprightSedan',
      massKg: 1090, powerKw: 64, torqueNm: 140, topSpeedKph: 172, zeroTo100Seconds: 11.6,
      lengthM: 4.268, widthM: 1.700, wheelbaseM: 2.476, trackM: 1.422, groundClearanceM: 0.180,
      drive: 'fwd', gearCount: 5,
    },
    priora: {
      name: 'Lada Priora (ВАЗ-2170)', variant: 'седан · 1,6 16V · 5МТ', bodyStyle: 'classicSedan',
      massKg: 1088, powerKw: 72, torqueNm: 145, topSpeedKph: 183, zeroTo100Seconds: 11.5,
      lengthM: 4.350, widthM: 1.680, wheelbaseM: 2.492, trackM: 1.410, groundClearanceM: 0.170,
      drive: 'fwd', gearCount: 5,
    },
    vesta: {
      name: 'Lada Vesta', variant: 'NG седан · 1,6 16V · 5МТ', bodyStyle: 'sportSedan',
      massKg: 1220, powerKw: 78, torqueNm: 148, topSpeedKph: 182, zeroTo100Seconds: 11.3,
      lengthM: 4.440, widthM: 1.764, wheelbaseM: 2.635, trackM: 1.510, groundClearanceM: 0.178,
      drive: 'fwd', gearCount: 5,
    },
    vaz2109: {
      name: 'ВАЗ-2109', variant: '21093 · 1,5 л · 5МТ', bodyStyle: 'classicHatch',
      massKg: 945, powerKw: 52.6, torqueNm: 106.4, topSpeedKph: 156, zeroTo100Seconds: 13,
      lengthM: 4.006, widthM: 1.650, wheelbaseM: 2.460, trackM: 1.385, groundClearanceM: 0.165,
      drive: 'fwd', gearCount: 5,
    },
    vaz2110: {
      name: 'ВАЗ-2110', variant: '21104 · 1,6 16V · 5МТ', bodyStyle: 'classicSedan',
      massKg: 1040, powerKw: 65.5, torqueNm: 131, topSpeedKph: 185, zeroTo100Seconds: 12,
      lengthM: 4.265, widthM: 1.680, wheelbaseM: 2.492, trackM: 1.400, groundClearanceM: 0.165,
      drive: 'fwd', gearCount: 5,
    },
    camry: {
      name: 'Toyota Camry', variant: 'XV70 · 2,5 л · 6АТ', bodyStyle: 'longSedan',
      massKg: 1555, powerKw: 133, torqueNm: 231, topSpeedKph: 210, zeroTo100Seconds: 9.9,
      lengthM: 4.885, widthM: 1.840, wheelbaseM: 2.825, trackM: 1.602, groundClearanceM: 0.155,
      drive: 'fwd', gearCount: 6,
    },
    octavia: {
      name: 'Škoda Octavia', variant: 'IV · 1,5 TSI · 6МТ', bodyStyle: 'liftback',
      massKg: 1263, powerKw: 110, torqueNm: 250, topSpeedKph: 230, zeroTo100Seconds: 8.2,
      lengthM: 4.689, widthM: 1.829, wheelbaseM: 2.686, trackM: 1.539, groundClearanceM: 0.143,
      drive: 'fwd', gearCount: 6,
    },
    duster: {
      name: 'Renault Duster', variant: 'I · 1,6 H4M · 4×4 · 6МТ', bodyStyle: 'suv',
      massKg: 1360, powerKw: 84, torqueNm: 156, topSpeedKph: 166, zeroTo100Seconds: 12.5,
      lengthM: 4.315, widthM: 1.822, wheelbaseM: 2.673, trackM: 1.564, groundClearanceM: 0.210,
      drive: 'awd', gearCount: 6,
    },
    nexia: {
      name: 'Daewoo Nexia', variant: 'N150 · 1,5 SOHC · 5МТ', bodyStyle: 'classic',
      massKg: 969, powerKw: 58.9, torqueNm: 123, topSpeedKph: 175, zeroTo100Seconds: 12.5,
      lengthM: 4.482, widthM: 1.662, wheelbaseM: 2.520, trackM: 1.403, groundClearanceM: 0.158,
      drive: 'fwd', gearCount: 5,
    },
    sandero: {
      name: 'Renault Sandero', variant: 'II · 1,6 K7M · 5МТ', bodyStyle: 'uprightHatch',
      massKg: 1100, powerKw: 60.5, torqueNm: 134, topSpeedKph: 163, zeroTo100Seconds: 13.9,
      lengthM: 4.070, widthM: 1.733, wheelbaseM: 2.589, trackM: 1.492, groundClearanceM: 0.172,
      drive: 'fwd', gearCount: 5,
    },
  };

  const legacyIds = { sport: 'camry', suv: 'duster', taxi: 'logan' };
  const catalog = Object.freeze(Object.keys(productionCars));
  const models = Object.create(null);
  for (const id of catalog) {
    const car = productionCars[id];
    models[id] = Object.freeze({
      ...car,
      speed: car.topSpeedKph / productionCars.vaz.topSpeedKph,
      acceleration: 13.2 / car.zeroTo100Seconds,
      handling: 2.46 / car.wheelbaseM,
    });
  }
  for (const [id, replacement] of Object.entries(legacyIds)) models[id] = models[replacement];

  function normalizeId(id) {
    if (typeof id !== 'string' || !Object.hasOwn(models, id)) return 'vaz';
    return Object.hasOwn(legacyIds, id) ? legacyIds[id] : id;
  }

  const api = Object.freeze({ models: Object.freeze(models), catalog, normalizeId });
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.DriveCars = api;
})();
