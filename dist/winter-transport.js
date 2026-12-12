((root) => {
  'use strict';

  const controls = 'W газ · S тормоз/задний ход · A/D поворот · пробел тормоз';
  const types = {
    snowmobile: { name: 'Снегоход', icon: 'Сн', color: '#ffac57', speed: 24, reverse: 2.4, accel: 4.1, turn: 1.68,
      radius: 0.62, axle: 0.72, braking: 5.1, paving: [1, 1, 1, 1], clearance: 0.26, flotation: 2.1, controls },
    snowcat: { name: 'Гусеничный вездеход', icon: 'Гв', color: '#eedd75', speed: 8.5, reverse: 3.2, accel: 1.85, turn: 1.12,
      radius: 1.07, axle: 1.15, braking: 4.2, paving: [1, 1, 1, 1], clearance: 0.43, flotation: 3.6, controls },
  };

  // Game parking next to mapped ski areas, with space clear of the trail itself.
  const anchors = [
    { id: 'yoshkar', name: 'Лыжная зона · Йошкар-Ола', x: 147193.8, y: 81804.1, angle: -2.05 },
    { id: 'sovetsky', name: 'Лыжная трасса · Советский', x: 172537.6, y: 90883.8, angle: 1.69 },
    { id: 'polyana', name: 'Лыжная трасса · Синяя Поляна', x: 142629.8, y: 81221.6, angle: 1.32 },
    { id: 'winter-south', name: 'Лыжная трасса · лесной участок', x: 171867.6, y: 166645.2, angle: 2.12 },
  ];
  const sites = anchors.flatMap(({ id, name, x, y, angle }) => [
    { id: `snowmobile-${id}`, name, type: 'snowmobile', x: x + Math.sin(angle) * 13, y: y - Math.cos(angle) * 13, angle },
    { id: `snowcat-${id}`, name, type: 'snowcat', x: x - Math.sin(angle) * 16, y: y + Math.cos(angle) * 16, angle },
  ]);
  root.WinterTransport = { types, sites };
})(typeof module === 'object' && module.exports ? module.exports : window);
