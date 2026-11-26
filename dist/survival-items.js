((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SurvivalItems = factory();
})(typeof window === 'object' ? window : globalThis, () => ({
  ammo: { label: 'Патроны к пистолету', kg: 0.014 },
  kits: { label: 'Аптечка', kg: 0.55, use: 'Лечиться' },
  boards: { label: 'Доска', kg: 1.65 },
  food: { label: 'Консервы', kg: 0.35, use: 'Поесть' },
  water: { label: 'Бутылка воды', kg: 0.65, use: 'Выпить' },
  jacket: { label: 'Зимняя куртка', kg: 1.1, use: 'Надеть' },
  hammer: { label: 'Молоток', kg: 0.75 },
}));
