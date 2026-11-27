((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SurvivalItems = factory();
})(typeof window === 'object' ? window : globalThis, () => ({
  pistol: { label: 'Пистолет', kg: 0.9, use: 'Экипировать', weapon: { ammo: 'ammo', magazine: 8, reload: 1050, delay: 310, range: 28, spread: 0.025, damage: 1, noise: 38 } },
  shotgun: { label: 'Охотничье ружьё', kg: 2.9, use: 'Экипировать',
    weapon: { ammo: 'shells', magazine: 2, reload: 1650, delay: 780, range: 19, spread: 0.16, pellets: 5, damage: 0.46, noise: 62 } },
  ammo: { label: 'Патроны к пистолету', kg: 0.014 },
  shells: { label: 'Патроны к ружью', kg: 0.042 },
  kits: { label: 'Аптечка', kg: 0.55, use: 'Лечиться' },
  boards: { label: 'Доска', kg: 1.65 },
  food: { label: 'Консервы', kg: 0.35, use: 'Поесть' },
  water: { label: 'Бутылка воды', kg: 0.65, use: 'Выпить' },
  jacket: { label: 'Зимняя куртка', kg: 1.1, use: 'Надеть' },
  hammer: { label: 'Молоток', kg: 0.75, use: 'Экипировать', weapon: { range: 1.65, delay: 610, damage: 1.15, wear: 3, spread: 0.28, noise: 5 } },
  knife: { label: 'Кухонный нож', kg: 0.24, use: 'Экипировать', weapon: { range: 1.12, delay: 370, damage: 0.75, wear: 6, spread: 0.35, noise: 3 } },
  scrap: { label: 'Металлолом', kg: 0.65 },
  fuel: { label: 'Канистра топлива', kg: 2.1 },
  binoculars: { label: 'Бинокль', kg: 0.55, use: 'Взять в руки', optics: 2 },
}));
