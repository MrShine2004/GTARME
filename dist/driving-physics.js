(() => {
  'use strict';

  const gravity = 9.81;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const surfaces = {
    asphalt: { grip: 0.95, drag: 0.013, wet: 0.28, snow: 0.57 },
    stone: { grip: 0.79, drag: 0.019, wet: 0.38, snow: 0.51 },
    gravel: { grip: 0.62, drag: 0.030, wet: 0.20, snow: 0.37 },
    dirt: { grip: 0.56, drag: 0.040, wet: 0.43, snow: 0.33 },
    grass: { grip: 0.48, drag: 0.056, wet: 0.46, snow: 0.28 },
    sand: { grip: 0.40, drag: 0.098, wet: 0.15, snow: 0.24 },
    mud: { grip: 0.33, drag: 0.115, wet: 0.38, snow: 0.25 },
  };

  function step(car, model, dt, segmentSurface, weather, input) {
    const mass = model.massKg;
    const wheelbase = model.wheelbaseM;
    const drive = model.drive;
    const frontShare = drive === 'fwd' ? 0.61 : drive === 'awd' ? 0.54 : 0.52;
    const frontX = wheelbase * (1 - frontShare);
    const rearX = frontX - wheelbase;
    const halfTrack = model.trackM / 2;
    const metersPerUnit = input.metersPerUnit;
    const cos = Math.cos(car.angle);
    const sin = Math.sin(car.angle);
    const speed = car.speed * metersPerUnit;
    const sideways = car.drift * metersPerUnit;
    const yaw = car.yawRate;
    const steeringLimit = Math.min(0.54, Math.atan(8 * wheelbase / (speed * speed + 8)));
    const countersteer = input.drift ? clamp(-Math.atan2(sideways, Math.max(4, Math.abs(speed))) * 0.5, -0.25, 0.25) : 0;
    car.steering += (clamp(input.turn * steeringLimit + countersteer, -0.58, 0.58) - car.steering) * (1 - Math.exp(-dt * 9));

    const topSpeed = model.topSpeedKph / 3.6;
    const enginePower = model.powerKw * 1000 * 0.83;
    const launchForce = Math.min(mass * clamp(41 / model.zeroTo100Seconds, 2.1, 6.6), model.torqueNm * 48);
    const drivingForce = Math.min(launchForce, enginePower / Math.max(4, Math.abs(speed))) * (input.nitro ? 1.38 : 1);
    const throttle = input.throttle === 1 && speed >= -0.35 ? 1 : input.throttle === -1 && speed <= 0.35 ? -1 : 0;
    const braking = input.throttle !== 0 && !throttle || input.brake && Math.abs(speed) < 2;
    const airDrag = Math.max(0.1, (enginePower / topSpeed - mass * gravity * surfaces.asphalt.drag) / (topSpeed * topSpeed));
    const loadTransfer = clamp(-car.accel * (0.46 + model.groundClearanceM * 0.45) / (gravity * wheelbase), -0.14, 0.16);
    const frontLoad = frontShare + loadTransfer;
    let forceX = -airDrag * speed * Math.abs(speed);
    let forceY = 0;
    let torque = 0;
    const contact = [];
    const inertia = mass * (model.lengthM ** 2 + model.widthM ** 2) * 0.115;

    for (const front of [true, false]) {
      const dx = front ? frontX : rearX;
      const wheelAngle = front ? car.steering : 0;
      const cx = Math.cos(wheelAngle);
      const sx = Math.sin(wheelAngle);
      const powered = front ? drive !== 'rwd' : drive !== 'fwd';
      const powerShare = drive === 'awd' ? 0.25 : 0.5;
      const normalLoad = mass * gravity * (front ? frontLoad : 1 - frontLoad) / 2;
      for (const dy of [-halfTrack, halfTrack]) {
        const x = car.x + (dx * cos - dy * sin) / metersPerUnit;
        const y = car.y + (dx * sin + dy * cos) / metersPerUnit;
        const surface = segmentSurface(x, y);
        contact.push(surface);
        const material = surfaces[surface] || surfaces.grass;
        let grip = material.grip * (1 - material.wet * weather.wet) * (1 - material.snow * weather.snow) * (1 - 0.77 * weather.ice);
        const allTerrain = clamp((model.groundClearanceM - 0.14) * 4, 0, 0.44);
        if (material.drag >= 0.03) grip *= 1 + allTerrain * 0.43;
        if (!front && (input.brake || input.drift && Math.abs(input.turn) > 0.1 && speed > 7)) grip *= input.brake ? 0.54 : 0.73;
        const limit = normalLoad * grip;
        const vx = speed - yaw * dy;
        const vy = sideways + yaw * dx;
        const longitudinal = vx * cx + vy * sx;
        const lateral = vy * cx - vx * sx;
        const rough = Math.max(0, material.drag - 0.02) * (Math.abs(longitudinal) / 19) ** 2;
        const rolling = (material.drag + rough) * (1 - allTerrain * 0.5) + weather.snow * 0.026 + weather.wet * material.drag * 0.22;
        let fx = -normalLoad * rolling * clamp(longitudinal / 0.45, -1, 1);
        if (powered && !braking && (throttle > 0 || throttle < 0 && speed > -8)) fx += throttle * drivingForce * powerShare * (throttle < 0 ? 0.62 : 1);
        if (braking || input.brake && !front) {
          const brakeForce = limit * (braking ? (front ? 1.1 : 0.88) : 0.91);
          fx -= clamp(longitudinal * mass * 0.25 / dt, -brakeForce, brakeForce);
        }
        fx = clamp(fx, -limit, limit);
        const lateralLimit = Math.sqrt(Math.max(0, limit ** 2 - fx ** 2));
        const slip = Math.atan2(lateral, Math.max(2.4, Math.abs(longitudinal)));
        const fy = -lateralLimit * Math.tanh(slip * 5.2);
        const bodyX = fx * cx - fy * sx;
        const bodyY = fy * cx + fx * sx;
        forceX += bodyX;
        forceY += bodyY;
        torque += dx * bodyY - dy * bodyX;
      }
    }

    const nextYaw = clamp((yaw + torque / inertia * dt) * Math.exp(-dt * 0.23), -4, 4);
    const deltaAngle = (yaw + nextYaw) / 2 * dt;
    const forward = speed + forceX / mass * dt;
    const lateral = sideways + forceY / mass * dt;
    const rotationX = Math.cos(deltaAngle);
    const rotationY = Math.sin(deltaAngle);
    let nextSpeed = forward * rotationX + lateral * rotationY;
    let nextDrift = lateral * rotationX - forward * rotationY;
    if (!throttle && Math.hypot(nextSpeed, nextDrift) < 0.14) {
      nextSpeed = 0;
      nextDrift = 0;
    }
    return {
      x: car.x + (cos * forward - sin * lateral) * dt / metersPerUnit,
      y: car.y + (sin * forward + cos * lateral) * dt / metersPerUnit,
      angle: (car.angle + deltaAngle) % (Math.PI * 2),
      speed: nextSpeed / metersPerUnit,
      drift: nextDrift / metersPerUnit,
      yawRate: nextYaw,
      accel: forceX / mass,
      contact,
    };
  }

  window.DrivePhysics = { step };
})();
