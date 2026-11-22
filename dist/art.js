(() => {
  const roofColors = [
    ['#a96d52', '#ca8b68', '#784838'],
    ['#8c724d', '#ad9160', '#5e4d38'],
    ['#59767a', '#779394', '#42585d'],
    ['#a0a084', '#b4b299', '#6a705c'],
    ['#74727b', '#918e94', '#504e58'],
    ['#8b554e', '#ac6b60', '#593930'],
  ];

  const treeColors = [
    ['#223a35', '#31554a', '#47735b'],
    ['#2d4735', '#456448', '#638058'],
    ['#36483a', '#4b664b', '#72815a'],
    ['#213d38', '#31584f', '#426e5b'],
    ['#394936', '#586a44', '#71845a'],
  ];

  function polygon(ctx, coords, color) {
    ctx.beginPath();
    ctx.moveTo(coords[0], coords[1]);
    for (let i = 2; i < coords.length; i += 2) {
      ctx.lineTo(coords[i], coords[i + 1]);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  function oval(ctx, x, y, width, height, color, rotation = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, width, height, rotation, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function chapelDome(ctx, x, y, radius) {
    oval(ctx, x + radius * 0.22, y + radius * 0.31, radius * 1.16, radius * 1.13, 'rgba(20, 34, 37, .45)');
    oval(ctx, x, y, radius * 1.04, radius * 1.04, '#768a76');
    oval(ctx, x, y, radius * .88, radius * .88, '#345d54');
    oval(ctx, x - radius * .13, y - radius * .16, radius * .60, radius * .62, '#598477');
    oval(ctx, x - radius * .19, y - radius * .22, radius * .26, radius * .26, '#8aaa8b');
    ctx.fillStyle = '#e6bd67';
    ctx.fillRect(x - radius * .10, y - radius * .43, radius * .20, radius * .84);
    ctx.fillRect(x - radius * .39, y - radius * .10, radius * .78, radius * .20);
  }

  function drawChapel(ctx, x, y, width, height, rotation) {
    const nave = [
      -width * .27, -height * .34, -width * .10, -height * .34, -width * .10, -height * .5,
      width * .15, -height * .5, width * .15, -height * .34, width * .36, -height * .34,
      width * .36, height * .34, width * .15, height * .34, width * .15, height * .5,
      -width * .10, height * .5, -width * .10, height * .34, -width * .27, height * .34,
      -width * .27, height * .24, -width * .5, height * .24, -width * .5, -height * .24,
      -width * .27, -height * .24,
    ];
    ctx.save();
    ctx.translate(x + 3.5, y + 5.5);
    ctx.rotate(rotation);
    polygon(ctx, nave, 'rgba(11, 24, 32, .43)');
    oval(ctx, width * .35, 0, width * .15, height * .25, 'rgba(11, 24, 32, .43)');
    ctx.restore();

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    oval(ctx, width * .35, 0, width * .15, height * .25, '#c9b797');
    oval(ctx, width * .35, 0, width * .115, height * .18, '#708c7d');
    polygon(ctx, nave, '#c2b296');
    ctx.scale(.90, .89);
    polygon(ctx, nave, '#e6dac0');
    ctx.fillStyle = '#9ca291';
    ctx.fillRect(-width * .22, -height * .20, width * .56, height * .40);
    ctx.fillStyle = '#738779';
    ctx.fillRect(-width * .20, 0, width * .53, height * .18);
    const domeSize = Math.min(width * .15, height * .24);
    chapelDome(ctx, width * .04, 0, domeSize);
    chapelDome(ctx, -width * .36, 0, domeSize * .65);
    ctx.restore();
  }

  function drawBuilding(ctx, x, y, width, height, rotation = 0, variant = 0) {
    const style = Math.abs(Math.trunc(variant));
    if (style === 8) {
      drawChapel(ctx, x, y, width, height, rotation);
      return;
    }
    const [roof, light, trim] = roofColors[style % roofColors.length];
    const halfWidth = width / 2;
    const halfHeight = height / 2;
    const inset = Math.min(2.4, width * 0.09, height * 0.09);
    const shadow = Math.min(7, 2.1 + Math.min(width, height) * 0.13);

    ctx.save();
    ctx.translate(x + shadow * 0.68, y + shadow);
    ctx.rotate(rotation);
    ctx.fillStyle = 'rgba(11, 24, 32, .40)';
    ctx.fillRect(-halfWidth, -halfHeight, width, height);
    ctx.restore();

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    ctx.fillStyle = trim;
    ctx.fillRect(-halfWidth, -halfHeight, width, height + 1);
    ctx.fillStyle = roof;
    ctx.fillRect(-halfWidth + inset, -halfHeight + inset, width - inset * 2, height - inset * 2);

    if (style % 4 !== 3) {
      if (width >= height) {
        const ridge = Math.min(halfWidth * 0.5, halfHeight * 0.63);
        polygon(ctx, [
          -halfWidth + inset, -halfHeight + inset, halfWidth - inset, -halfHeight + inset,
          halfWidth - inset - ridge, 0, -halfWidth + inset + ridge, 0,
        ], light);
        polygon(ctx, [
          halfWidth - inset, -halfHeight + inset, halfWidth - inset, halfHeight - inset,
          halfWidth - inset - ridge, 0,
        ], 'rgba(31, 34, 38, .12)');
        ctx.fillStyle = 'rgba(42, 39, 35, .36)';
        ctx.fillRect(-halfWidth + inset + ridge, 0, width - (inset + ridge) * 2, Math.min(0.75, inset));
      } else {
        const ridge = Math.min(halfHeight * 0.5, halfWidth * 0.63);
        polygon(ctx, [
          -halfWidth + inset, -halfHeight + inset, 0, -halfHeight + inset + ridge,
          0, halfHeight - inset - ridge, -halfWidth + inset, halfHeight - inset,
        ], light);
        polygon(ctx, [
          -halfWidth + inset, halfHeight - inset, halfWidth - inset, halfHeight - inset,
          0, halfHeight - inset - ridge,
        ], 'rgba(31, 34, 38, .12)');
        ctx.fillStyle = 'rgba(42, 39, 35, .36)';
        ctx.fillRect(0, -halfHeight + inset + ridge, Math.min(0.75, inset), height - (inset + ridge) * 2);
      }
    } else {
      ctx.fillStyle = light;
      ctx.fillRect(-halfWidth + inset, -halfHeight + inset, width - inset * 2, inset * 0.62);
    }

    if (width > 19 && height > 13) {
      const chimneyX = width * ((style % 5) * 0.08 - 0.21);
      const chimneyY = -height * 0.18;
      ctx.fillStyle = 'rgba(27, 25, 25, .36)';
      ctx.fillRect(chimneyX + 0.5, chimneyY + 0.7, inset * 1.8, inset * 1.45);
      ctx.fillStyle = trim;
      ctx.fillRect(chimneyX, chimneyY, inset * 1.35, inset * 1.1);
    }

    ctx.restore();
  }

  function drawTree(ctx, x, y, size, variant = 0) {
    const style = Math.abs(Math.trunc(variant));
    const [dark, middle, light] = treeColors[style % treeColors.length];
    const offset = style % 2 === 0 ? 1 : -1;

    ctx.save();
    oval(ctx, x + size * 0.31, y + size * 0.4, size * 1.04, size * 0.91, 'rgba(12, 28, 35, .32)');
    oval(ctx, x, y, size * 0.96, size, dark);
    oval(ctx, x - size * 0.12, y - size * 0.17, size * 0.78, size * 0.78, middle);
    oval(ctx, x + size * 0.36 * offset, y + size * 0.10, size * 0.51, size * 0.53, middle);
    oval(ctx, x - size * 0.23, y - size * 0.30, size * 0.50, size * 0.44, light);
    const foliage = [
      [-0.55, -0.12, 0.14], [-0.32, 0.38, 0.12], [-0.08, -0.54, 0.13],
      [0.20, -0.30, 0.11], [0.45, 0.40, 0.13], [0.62, -0.08, 0.10],
      [-0.42, -0.48, 0.09], [0.10, 0.48, 0.10],
    ];
    foliage.forEach(([dx, dy, radius], index) => {
      const color = index % 3 === 0 ? dark : index % 3 === 1 ? middle : light;
      oval(ctx, x + dx * size * offset, y + dy * size, size * radius, size * radius * 0.72, color);
    });
    if (size > 6) {
      oval(ctx, x - size * 0.36 * offset, y + size * 0.25, size * 0.32, size * 0.29, middle);
    }
    ctx.restore();
  }

  const carPalettes = new Map();

  function carPalette(color) {
    const key = /^#[0-9a-f]{6}$/i.test(color || '') ? color : '#25282b';
    if (carPalettes.has(key)) return carPalettes.get(key);
    const rgb = [1, 3, 5].map((index) => parseInt(key.slice(index, index + 2), 16));
    const shade = (amount) => {
      const target = amount > 0 ? [219, 228, 234] : [8, 12, 16];
      const mix = rgb.map((value, index) => Math.round(value + (target[index] - value) * Math.abs(amount)));
      return `rgb(${mix.join(',')})`;
    };
    const palette = { gleam: shade(0.39), light: shade(0.22), body: shade(0.03), shadow: shade(-0.51), seam: shade(-0.63) };
    carPalettes.set(key, palette);
    if (carPalettes.size > 28) carPalettes.delete(carPalettes.keys().next().value);
    return palette;
  }

  function drawCar(ctx, x, y, angle, options = {}) {
    ctx.save();
    ctx.translate(x, y);
    const model = options.model || 'vaz';
    oval(ctx, 2.3, 2.9, 16, 9.1, 'rgba(8, 13, 19, .58)', angle);
    ctx.rotate(angle);
    if (model === 'suv') ctx.scale(1.04, 1.16);
    if (model === 'sport') ctx.scale(1.08, 0.91);

    if (options.nitro) {
      const flame = ctx.createLinearGradient(-16, 0, -28, 0);
      flame.addColorStop(0, 'rgba(124, 244, 255, .92)');
      flame.addColorStop(1, 'rgba(42, 155, 255, 0)');
      polygon(ctx, [-14, -3.8, -27, -2.5, -22, 0, -27, 2.5, -14, 3.8], flame);
    }

    if (options.headlights) {
      const glow = ctx.createLinearGradient(14, 0, 53, 0);
      glow.addColorStop(0, 'rgba(255, 225, 151, .20)');
      glow.addColorStop(1, 'rgba(255, 225, 151, 0)');
      polygon(ctx, [14, -5.2, 53, -14, 53, 14, 14, 5.2], glow);
    }

    ctx.fillStyle = '#171c23';
    ctx.fillRect(-11.6, -8, 5.4, 2.65);
    ctx.fillRect(-11.6, 5.35, 5.4, 2.65);
    ctx.fillRect(6.5, -8, 5.6, 2.65);
    ctx.fillRect(6.5, 5.35, 5.6, 2.65);

    const paint = ctx.createLinearGradient(0, -7, 0, 7);
    const colors = carPalette(options.color);
    paint.addColorStop(0, colors.gleam);
    paint.addColorStop(0.17, colors.light);
    paint.addColorStop(0.7, colors.body);
    paint.addColorStop(1, colors.shadow);
    polygon(ctx, [
      -15.4, -4.6, -13.7, -6.5, -9.5, -7.2, 9.9, -7, 13.9, -6.15,
      15.2, -4.55, 15.5, 4.1, 13.8, 6.2, 9.8, 7, -9.4, 7.2,
      -13.9, 6.5, -15.4, 4.6,
    ], paint);
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = colors.seam;
    ctx.stroke();

    polygon(ctx, [-15.1, -4.3, -13.6, -5.3, -13.8, 5.3, -15.1, 4.3], '#25242b');
    polygon(ctx, [13.55, -5.1, 15.1, -4.15, 15.35, 4.05, 13.6, 5.1], '#272630');

    if (model === 'sport') {
      ctx.fillStyle = '#d8e4e8';
      ctx.fillRect(-15.1, -3.1, 2.1, 0.85);
      ctx.fillRect(-15.1, 2.25, 2.1, 0.85);
      ctx.fillRect(10.7, -5.7, 3.4, 0.55);
      ctx.fillRect(10.7, 5.15, 3.4, 0.55);
    }

    const glass = ctx.createLinearGradient(-9.6, -5, 6.8, 6);
    glass.addColorStop(0, '#687b83');
    glass.addColorStop(0.34, '#2d4654');
    glass.addColorStop(1, '#152432');
    polygon(ctx, [
      -11.4, -4.05, -8.15, -5.7, 3.2, -5.65, 7.2, -4.35,
      7.2, 4.35, 3.2, 5.65, -8.15, 5.7, -11.4, 4.05,
    ], glass);

    polygon(ctx, [-8.05, -4.05, -5.9, -4.45, 2.8, -4.38, 3.9, -3.48, 3.9, 3.48, 2.8, 4.38, -5.9, 4.45, -8.05, 4.05], colors.body);
    polygon(ctx, [-7.4, -3.68, 2.7, -3.9, 3.5, -3.24, -6.9, -3.08], colors.light);
    polygon(ctx, [-7.35, 3.28, 3.55, 3.08, 2.8, 4.15, -6.7, 4.15], colors.shadow);
    polygon(ctx, [4.15, -4.2, 6.82, -4, 6.82, -3.05, 4.45, -2.5], 'rgba(204, 228, 220, .44)');
    polygon(ctx, [-11.15, -3.7, -8.55, -4.55, -9.5, -2.95, -11.15, -2.35], 'rgba(204, 228, 220, .37)');

    if (model === 'taxi') {
      ctx.fillStyle = '#f2cb50';
      ctx.fillRect(-1.9, -2.7, 4.1, 5.4);
      ctx.fillStyle = '#242527';
      for (let i = 0; i < 4; i++) ctx.fillRect(-1.9 + i * 1.03, i % 2 ? 0.2 : -2.7, 1.03, 2.5);
      ctx.fillStyle = '#f2cb50';
      ctx.fillRect(2.2, -2.7, .65, 2.5);
      ctx.fillRect(-1.9, .2, 1.03, 2.5);
    }

    if (model === 'suv') {
      ctx.fillStyle = '#1a2225';
      ctx.fillRect(-7.2, -6.45, 11.4, .62);
      ctx.fillRect(-7.2, 5.83, 11.4, .62);
    }

    ctx.fillStyle = colors.seam;
    ctx.fillRect(-2.31, -5.7, 0.65, 1.5);
    ctx.fillRect(-2.31, 4.1, 0.65, 1.5);
    ctx.fillRect(7.8, -4.4, 0.55, 8.8);
    ctx.fillStyle = colors.light;
    ctx.fillRect(8.75, -5.5, 4.1, 0.65);
    ctx.fillRect(-13.35, -5.6, 1.58, 0.55);
    ctx.fillStyle = colors.shadow;
    ctx.fillRect(-5.1, -6.58, 1.55, 0.46);
    ctx.fillRect(-5.1, 6.02, 1.55, 0.46);

    ctx.fillStyle = colors.body;
    ctx.fillRect(3.9, -8.25, 2.3, 1.65);
    ctx.fillRect(3.9, 6.6, 2.3, 1.65);
    ctx.fillStyle = '#28313a';
    ctx.fillRect(3.7, -8.1, 0.62, 1.3);
    ctx.fillRect(3.7, 6.8, 0.62, 1.3);

    if (options.braking) {
      oval(ctx, -14.1, -4.8, 2.2, 2.2, 'rgba(255, 45, 47, .34)');
      oval(ctx, -14.1, 4.8, 2.2, 2.2, 'rgba(255, 45, 47, .34)');
    }
    ctx.fillStyle = options.braking ? '#ff5c52' : '#d54a42';
    ctx.fillRect(-14.7, -5.22, 1.65, 2.05);
    ctx.fillRect(-14.7, 3.17, 1.65, 2.05);
    ctx.fillStyle = '#ee9e66';
    ctx.fillRect(-14.42, -5.07, 0.90, 0.55);
    ctx.fillRect(-14.42, 4.52, 0.90, 0.55);
    ctx.fillStyle = '#fff1ba';
    ctx.fillRect(13.65, -5.18, 1.13, 2.35);
    ctx.fillRect(13.65, 2.83, 1.13, 2.35);
    ctx.fillStyle = '#cdd0ca';
    ctx.fillRect(-15.15, -1.28, 0.66, 2.56);
    ctx.fillRect(14.8, -1.23, 0.55, 2.46);

    ctx.restore();
  }

  window.CityArt = { drawBuilding, drawTree, drawCar };
})();
