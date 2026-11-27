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
    normal: { label: 'Обычная', supplies: 1, alert: 1 },
    easy: { label: 'Низкая', supplies: 1.3, alert: 0.75 },
    hard: { label: 'Высокая', supplies: 0.65, alert: 1.25 },
  },
}));
