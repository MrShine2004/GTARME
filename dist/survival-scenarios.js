((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SurvivalScenarios = factory();
})(typeof window === 'object' ? window : globalThis, () => ({
  locations: [
    { id: 'kozmo', label: 'Козьмодемьянск' },
    { id: 'yoshkar', label: 'Йошкар-Ола' },
    { id: 'yelasy', label: 'Еласы' },
  ],
  difficulty: {
    normal: { label: 'Обычная', density: 1, supplies: 1, alert: 1 },
    easy: { label: 'Низкая', density: 0.58, supplies: 1.3, alert: 0.75 },
    hard: { label: 'Высокая', density: 1.55, supplies: 0.65, alert: 1.25 },
  },
}));
