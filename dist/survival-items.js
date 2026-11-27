((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SurvivalItems = factory();
})(typeof window === 'object' ? window : globalThis, () => ({
  pistol: { label: 'Пистолет', kg: 0.9, use: 'Экипировать', purpose: 'Дистанционная защита. Магазин на 8 пистолетных патронов.',
    weapon: { ammo: 'ammo', magazine: 8, reload: 1050, delay: 310, range: 28, spread: 0.025, damage: 1, noise: 38 } },
  shotgun: { label: 'Охотничье ружьё', kg: 2.9, use: 'Экипировать', purpose: 'Мощный и громкий выстрел дробью вблизи. Два ружейных патрона.',
    weapon: { ammo: 'shells', magazine: 2, reload: 1650, delay: 780, range: 19, spread: 0.16, pellets: 5, damage: 0.46, noise: 62 } },
  ammo: { label: 'Патроны к пистолету', kg: 0.014, purpose: 'Боезапас для пистолета. Перезарядка по R.', handling: 'cartridge' },
  shells: { label: 'Патроны к ружью', kg: 0.042, purpose: 'Боезапас для охотничьего ружья. Перезарядка по R.', handling: 'shell' },
  kits: { label: 'Аптечка', kg: 0.55, use: 'Лечиться', purpose: 'Лечит ранения и поднимает упавшего напарника рядом.' },
  boards: { label: 'Доска', kg: 1.65, purpose: 'Укрепляет дверь изнутри. Молоток повышает прочность укрепления.' },
  food: { label: 'Консервы', kg: 0.35, use: 'Поесть', purpose: 'Восстанавливают сытость.' },
  water: { label: 'Бутылка воды', kg: 0.65, use: 'Выпить', purpose: 'Утоляет жажду.' },
  jacket: { label: 'Зимняя куртка', kg: 1.1, use: 'Надеть', purpose: 'Снижает теплопотери на холоде.', handling: 'cloth' },
  hammer: { label: 'Молоток', kg: 0.75, use: 'Экипировать', purpose: 'Удары вблизи, укрепление дверей и ремонт машин с металлоломом.',
    weapon: { range: 1.65, delay: 610, damage: 1.15, wear: 3, spread: 0.28, noise: 5 } },
  knife: { label: 'Кухонный нож', kg: 0.24, use: 'Экипировать', purpose: 'Тихие удары в ближнем бою.',
    weapon: { range: 1.12, delay: 370, damage: 0.75, wear: 6, spread: 0.35, noise: 3 } },
  scrap: { label: 'Металлолом', kg: 0.65, purpose: 'Расходуется вместе с износом молотка при ремонте машины.', handling: 'cartridge' },
  fuel: { label: 'Канистра топлива', kg: 2.1, purpose: 'Заправляет машину снаружи или с водительского места.' },
  binoculars: { label: 'Бинокль', kg: 0.55, use: 'Взять в руки', purpose: 'Расширяет дальность обзора по направлению взгляда.', optics: 2 },
}));
