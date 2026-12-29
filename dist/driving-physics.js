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
    lakeIce: { grip: 0.19, drag: 0.014, wet: 0.30, snow: 0.10 },
  };

  function gripFor(surface, conditions = {}) {
    const material = surfaces[surface] || surfaces.grass;
    const part = (name) => clamp(Number(conditions[name]) || 0, 0, 1);
    const mix = (a, b, fraction) => a + (b - a) * fraction;
    const wet = material.grip * (1 - material.wet * part('wet'));
    const snow = mix(wet, material.grip * (1 - material.snow) * 0.82, part('snow'));
    const slush = mix(snow, Math.min(material.grip, 0.4), part('slush'));
    return mix(slush, Math.min(material.grip, 0.12), part('ice'));
  }

  function snowResistance(depth, clearance, flotation = 1) {
    if (!(depth > 0)) return 0;
    const penetration = depth / Math.max(0.06, clearance * flotation);
    return 0.026 * clamp(penetration, 0, 1) + 0.115 * clamp((penetration - 0.72) / 2.4, 0, 1);
  }

  const ratios = {
    4: [3.67, 2.10, 1.36, 1],
    5: [3.67, 2.10, 1.36, 1, 0.82],
    6: [3.78, 2.20, 1.52, 1.14, 0.93, 0.76],
    7: [3.82, 2.25, 1.58, 1.23, 1, 0.82, 0.68],
    8: [4.71, 3.14, 2.11, 1.67, 1.28, 1, 0.84, 0.67],
  };

  function transmission(model, request, speed) {
    const gears = ratios[model.gearCount] || ratios[5];
    const gear = clamp(request, -1, gears.length);
    const ratio = gear < 0 ? 3.53 : gears[gear - 1] || 0;
    const limit = gear < 0 ? 7.2 : model.topSpeedKph / 3.6 * (gears.at(-1) / (ratio || 1)) * 1.12;
    const used = Math.abs(speed) / limit;
    const rpm = gear ? Math.round(Math.max(850, used * 6400)) : 850;
    const lowRpm = gear <= 1 ? 0.9 : 0.75 / gear ** 0.85;
    const torque = clamp(lowRpm + (used - 0.16) * 2.8, lowRpm, 1.06) * Math.min(1, 1.55 * ratio / gears[0] + 0.20);
    return { gear, rpm, limit, drive: gear ? torque * clamp((1.01 - used) / 0.08, 0, 1) : 0 };
  }

  // The automatic box is for the tachometer/audio only. Keep the existing traction model.
  function engineState(state, model, input, dt) {
    const { speed, manual, pedal, slope = 0, boost = false, brake = false } = input;
    const auto = !Number.isInteger(manual);
    const fresh = state.model !== model || state.auto !== auto || state.id !== input.id;
    const direction = auto ? Math.sign(speed) : Math.sign(manual);
    const gas = clamp(auto && (Math.abs(speed) < 0.35 || speed * pedal >= 0)
      ? Math.abs(pedal) : !auto && speed * direction >= -0.35 ? pedal : 0, 0, 1);
    let gear = auto ? speed < -0.35 || Math.abs(speed) < 0.35 && pedal < 0 ? -1 :
      Math.abs(speed) < 0.35 && !gas ? 0 : fresh ? 1 : Math.max(1, state.gear) : manual;
    let box = transmission(model, gear, speed);
    const hold = fresh ? 0 : Math.max(0, state.hold - dt);
    if (auto && gear > 0 && !hold) {
      const up = 3000 + 2700 * gas + (boost ? 400 : 0);
      while (gear < model.gearCount && box.rpm > up) {
        box = transmission(model, ++gear, speed);
      }
      if (gear > 1 && box.rpm < 1250 + 1100 * gas) {
        const lower = transmission(model, gear - 1, speed);
        if (lower.rpm < up - 300) box = lower;
      }
    }
    const changed = !fresh && box.gear !== state.gear;
    state.hold = changed ? 0.32 : hold;
    state.cut = changed && box.gear && state.gear ? 0.14 : fresh ? 0 : Math.max(0, state.cut - dt);
    const acceleration = fresh ? 0 : clamp((Math.abs(speed) - state.speed) / Math.max(dt, 0.01), -6, 6);
    const demand = gas * (box.gear ? 0.7 + 0.04 * acceleration + 2.4 * slope * direction + (boost ? 0.2 : 0) : 0.32);
    const load = state.cut > 0 ? 0 : clamp(demand, 0, 1);
    const coupled = !auto && box.gear && input.rpm > 0 ? input.rpm : box.rpm;
    const target = box.gear ? Math.max(coupled, 850 + gas * (brake ? 1400 : 780)) : 850 + gas * 5250;
    state.rpm = fresh ? Math.min(target, 6400) : state.rpm + (Math.min(target,6400) - state.rpm) *
      (1 - Math.exp(-dt * (state.cut ? 21 : box.gear ? 13 : gas ? 6 : 3.8)));
    state.load = fresh ? load : state.load + (load - state.load) * (1 - Math.exp(-dt * (state.cut ? 35 : 10)));
    state.model = model;
    state.auto = auto;
    state.id = input.id;
    state.speed = Math.abs(speed);
    state.gear = box.gear;
    return state;
  }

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
    const arcade = input.assist === 'arcade' && !input.drift;
    const balanced = !arcade && input.assist !== 'realistic' && !input.drift && !input.brake;
    // The geometric steering angle assumes tyres with zero slip. Leave
    // enough steering travel to build cornering force under engine load.
    const steeringLimit = balanced
      ? Math.min(0.59, Math.atan(9.8 * wheelbase / (speed * speed + 5)) + 0.029)
      : Math.min(arcade ? 0.64 : 0.54, Math.atan((arcade ? 10.5 : 8) * wheelbase / (speed * speed + 8)));
    // Ease off power as the rear axle starts to slide, even when the
    // player releases the steering before releasing the accelerator.
    const rearSlip = Math.abs(sideways + yaw * rearX) / Math.max(3, Math.abs(speed));
    const traction = balanced ? clamp((rearSlip - .012) * 17, 0, 1) : 0;
    const countersteer = input.drift && speed > 4 ? clamp(Math.atan2(sideways, speed) * 0.5, -0.25, 0.25) : 0;
    const steer = clamp(input.turn * steeringLimit + countersteer, -0.64, 0.64);
    const response = balanced ? (steer * car.steering <= 0 ? 20 : 13) : 9;
    car.steering += (steer - car.steering) * (arcade ? 1 : 1 - Math.exp(-dt * response));
    const corner = balanced ? Math.min(1, Math.abs(car.steering) / steeringLimit) * clamp(Math.abs(speed) / 8, 0, 1) : 0;

    const topSpeed = model.topSpeedKph / 3.6;
    const enginePower = model.powerKw * 1000 * 0.83;
    const launchForce = Math.min(mass * clamp(41 / model.zeroTo100Seconds, 2.1, 6.6), model.torqueNm * 48);
    const manual = Number.isInteger(input.manualGear) ? transmission(model, input.manualGear, speed) : null;
    const drivingForce = Math.min(launchForce, enginePower / Math.max(4, Math.abs(speed))) * (input.nitro ? 1.38 : 1) *
      (manual?.drive ?? 1) * (arcade ? 1.16 : 1);
    const pedal = clamp(input.throttle || 0, -1, 1);
    const gearDirection = manual && Math.sign(manual.gear);
    const throttle = manual ? pedal > 0 && speed * gearDirection >= -0.35 ? pedal * gearDirection : 0
      : pedal > 0 && speed >= -0.35 || pedal < 0 && speed <= 0.35 ? pedal : 0;
    const braking = (manual ? pedal < 0 : pedal !== 0 && !throttle) || input.brake && Math.abs(speed) < 2;
    const assisted = input.assist !== 'realistic';
    const airDrag = Math.max(0.1, (enginePower / topSpeed - mass * gravity * surfaces.asphalt.drag) / (topSpeed * topSpeed));
    const loadTransfer = clamp(-car.accel * (0.46 + model.groundClearanceM * 0.45) / (gravity * wheelbase), -0.14, 0.16);
    const frontLoad = frontShare + loadTransfer;
    let forceX = -airDrag * speed * Math.abs(speed);
    let forceY = 0;
    let torque = 0;
    let sideBudget = 0, tyreSlip = 0;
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
        const conditions = input.surfaceConditions?.(x, y, surface) || weather;
        let grip = gripFor(surface, conditions);
        if (input.assist === 'arcade') grip = Math.max(grip, material.grip * 0.8);
        const allTerrain = clamp((model.groundClearanceM - 0.14) * 4, 0, 0.44);
        if (material.drag >= 0.03) grip *= 1 + allTerrain * 0.43;
        const depth = surface === 'lakeIce' ? 0 : conditions.snowDepth;
        const snowLoad = snowResistance(depth, model.groundClearanceM);
        grip *= 1 - snowLoad * 1.8;
        if (!front && (input.brake || input.drift && Math.abs(input.turn) > 0.1 && speed > 7)) grip *= input.brake ? 0.54 : 0.73;
        const limit = normalLoad * grip;
        const vx = speed - yaw * dy;
        const vy = sideways + yaw * dx;
        const longitudinal = vx * cx + vy * sx;
        const lateral = vy * cx - vx * sx;
        // Mean across both axles in m/s, including the steered front wheels.
        tyreSlip += Math.abs(lateral) * .25;
        const rough = Math.max(0, material.drag - 0.02) * (Math.abs(longitudinal) / 19) ** 2;
        const snowDrag = clamp(conditions.snow || 0, 0, 1) * (1 - clamp(conditions.ice || 0, 0, 1) * 0.65) *
          (material.drag >= 0.03 ? 0.026 : 0.012);
        const rolling = (material.drag + rough) * (1 - allTerrain * 0.5) + snowDrag + snowLoad +
          (conditions.wet || 0) * material.drag * 0.22;
        let fx = -normalLoad * rolling * clamp(longitudinal / 0.45, -1, 1);
        if (powered && !braking && (throttle > 0 || throttle < 0 && speed > -8)) {
          // Trade some longitudinal force for lateral grip on the driven
          // axle instead of adding grip to snow or ice.
          const driveLimit = limit * (balanced ? 0.93 - 0.52 * Math.max(corner, traction) - (!front ? traction * .25 : 0) :
            assisted ? 0.93 - Math.abs(input.turn) * 0.16 : 1.08);
          fx += clamp(throttle * drivingForce * powerShare * (throttle < 0 ? 0.88 : 1), -driveLimit, driveLimit);
        }
        if (braking || input.brake && !front) {
          // As load moves forward, leave more lateral grip on the rear
          // axle during trail braking. Straight braking stays unchanged.
          const bias = front ? (assisted ? .94 : 1.1) - .13 * corner : .88 - .46 * corner;
          const brakeForce = limit * (braking ? bias : .91);
          fx -= clamp(longitudinal * mass * 0.25 / dt, -brakeForce, brakeForce);
        }
        fx = clamp(fx, -limit, limit);
        const lateralLimit = Math.sqrt(Math.max(0, limit ** 2 - fx ** 2));
        // Cornering stiffness determines response around centre. Saturation
        // still uses the remaining friction circle of this wheel. Bound
        // stiffness at parking speeds for both 120 Hz and 50 Hz updates.
        sideBudget += lateralLimit;
        const stiffness = balanced ? (front ? 13 : 15) : 5.2;
        const slip = Math.atan2(lateral, Math.max(2.4, Math.abs(longitudinal), dt * stiffness * 16));
        const fy = -lateralLimit * Math.tanh(slip * stiffness * (balanced ? normalLoad / Math.max(1, lateralLimit) : 1));
        const bodyX = fx * cx - fy * sx;
        const bodyY = fy * cx + fx * sx;
        forceX += bodyX;
        forceY += bodyY;
        torque += dx * bodyY - dy * bodyX;
      }
    }

    const grade = input.grade?.(car.x, car.y);
    let roadSlope = 0;
    if (grade && (throttle || Math.hypot(speed, sideways) >= 0.14) && !contact.includes('lakeIce')) {
      // Limit the influence of coarse terrain near cuts, embankments and bridges.
      const along = clamp(grade.x * cos + grade.y * sin, -0.13, 0.13);
      roadSlope = along;
      const across = clamp(-grade.x * sin + grade.y * cos, -0.13, 0.13);
      const weight = mass * gravity / Math.hypot(1, along, across);
      const restraint = braking && Math.abs(speed) < 0.35 ? 0 : 1;
      forceX -= along * weight * restraint;
      forceY -= across * weight * restraint;
    }

    // Stability assistance damps excess rotation without rotating the
    // velocity vector. It cannot snap a sliding car onto a new heading.
    if (balanced && Math.abs(speed) > 2) {
      const rate = sideBudget / (mass * Math.abs(speed));
      const requested = clamp(Math.tan(car.steering) * speed / wheelbase, -rate, rate);
      const excess = yaw - requested;
      if (yaw * excess > 0) {
        const moment = inertia * excess * (6 + traction * 9);
        const reserve = sideBudget * wheelbase * .27;
        torque -= clamp(moment, -reserve, reserve);
      }
    }
    const nextYaw = arcade ? yaw + (clamp(Math.tan(car.steering) * speed / wheelbase, -2.2, 2.2) - yaw) *
      (1 - Math.exp(-dt * 34)) : clamp((yaw + torque / inertia * dt) * Math.exp(-dt * 0.23), -4, 4);
    const deltaAngle = (yaw + nextYaw) / 2 * dt;
    const forward = speed + forceX / mass * dt;
    const lateral = sideways + forceY / mass * dt;
    const rotationX = Math.cos(deltaAngle);
    const rotationY = Math.sin(deltaAngle);
    let nextSpeed = forward * rotationX + lateral * rotationY;
    let nextDrift = (lateral * rotationX - forward * rotationY) * (arcade ? Math.exp(-dt * 15) : 1);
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
      yawRate: nextYaw, tyreSlip,
      accel: forceX / mass,
      contact,
      gear: manual?.gear ?? null,
      rpm: manual?.rpm ?? null, roadSlope,
    };
  }

  function boxContact(x, y, box, halfLength, halfWidth) {
    const cosine = Math.cos(box.angle || 0), sine = Math.sin(box.angle || 0);
    const dx = x - box.x, dy = y - box.y;
    const along = dx * cosine + dy * sine, across = dy * cosine - dx * sine;
    const endDepth = halfLength - Math.abs(along), sideDepth = halfWidth - Math.abs(across);
    if (endDepth <= 0 || sideDepth <= 0) return null;
    if (endDepth < sideDepth) {
      const sign = along < 0 ? -1 : 1;
      return { nx: sign * cosine, ny: sign * sine, depth: endDepth };
    }
    const sign = across < 0 ? -1 : 1;
    return { nx: -sign * sine, ny: sign * cosine, depth: sideDepth };
  }

  function vehicleContact(car, model, other, otherModel, metersPerUnit = 1) {
    const offsetX = car.x - other.x, offsetY = car.y - other.y;
    const reach = (model.lengthM + otherModel.lengthM + model.widthM + otherModel.widthM) / (2 * metersPerUnit);
    if (offsetX * offsetX + offsetY * offsetY >= reach * reach) return null;
    const a = [Math.cos(car.angle), Math.sin(car.angle)];
    const b = [Math.cos(other.angle), Math.sin(other.angle)];
    let nearest = null;
    for (const [nx, ny] of [a, [-a[1], a[0]], b, [-b[1], b[0]]]) {
      const extent = (axis, dimensions) => (Math.abs(nx * axis[0] + ny * axis[1]) * dimensions.lengthM +
        Math.abs(ny * axis[0] - nx * axis[1]) * dimensions.widthM) * 0.47 / metersPerUnit;
      const separation = nx * offsetX + ny * offsetY;
      const depth = extent(a, model) + extent(b, otherModel) - Math.abs(separation);
      if (depth <= 0) return null;
      if (!nearest || depth < nearest.depth) {
        const sign = separation < 0 ? -1 : 1;
        nearest = { nx: nx * sign, ny: ny * sign, depth };
      }
    }
    return nearest;
  }

  function polygonNormal(rings, x, y) {
    let nearest = null;
    for (const ring of rings) {
      for (let index = 0, last = ring.length - 1; index < ring.length; last = index++) {
        const [ax, ay] = ring[last], [bx, by] = ring[index];
        const dx = bx - ax, dy = by - ay;
        const lengthSquared = dx * dx + dy * dy;
        if (!lengthSquared) continue;
        const fraction = clamp(((x - ax) * dx + (y - ay) * dy) / lengthSquared, 0, 1);
        const vx = ax + dx * fraction - x, vy = ay + dy * fraction - y;
        const depth = Math.hypot(vx, vy);
        if (depth > 0 && (!nearest || depth < nearest.depth)) nearest = { nx: vx / depth, ny: vy / depth, depth };
      }
    }
    return nearest;
  }

  function sweep(start, end, contactAt, metersPerUnit) {
    const dx = end.x - start.x, dy = end.y - start.y;
    const turn = Math.atan2(Math.sin(end.angle - start.angle), Math.cos(end.angle - start.angle));
    const count = Math.max(1, Math.ceil((Math.hypot(dx, dy) * metersPerUnit + Math.abs(turn) * 2.8) / 0.28));
    const at = (fraction) => ({ x: start.x + dx * fraction, y: start.y + dy * fraction, angle: start.angle + turn * fraction });
    for (let index = 1; index <= count; index++) {
      let high = index / count;
      let contact = contactAt(at(high));
      if (!contact) continue;
      let low = (index - 1) / count;
      for (let attempt = 0; attempt < 7; attempt++) {
        const middle = (low + high) / 2;
        const probe = contactAt(at(middle));
        if (probe) {
          high = middle;
          contact = probe;
        } else low = middle;
      }
      return { pose: at(low), contact, fraction: low };
    }
    return { pose: end, contact: null, fraction: 1 };
  }

  function resolveMotion(car, next, model, dt, metersPerUnit, contactAt) {
    let hit = sweep(car, next, contactAt, metersPerUnit);
    if (!hit.contact) return { pose: next, impact: 0 };
    const existing = contactAt(car);
    if (existing) {
      const nextContact = contactAt(next);
      if (!nextContact || nextContact.depth < existing.depth - 0.00001) return { pose: next, impact: 0 };
      const push = Math.min(0.22 / metersPerUnit, existing.depth + 0.005);
      const position = { x: car.x + existing.nx * push, y: car.y + existing.ny * push, angle: car.angle };
      const remainingContact = contactAt(position);
      hit = { pose: !remainingContact || remainingContact.depth < existing.depth ? position : car,
        contact: existing, fraction: remainingContact ? 1 : 0 };
    }
    const { nx, ny, mass = Infinity, velocityX = 0, velocityY = 0 } = hit.contact;
    const nextCos = Math.cos(next.angle), nextSin = Math.sin(next.angle);
    let vx = next.speed * nextCos - next.drift * nextSin;
    let vy = next.speed * nextSin + next.drift * nextCos;
    const inward = Math.min(0, vx * nx + vy * ny);
    const approach = Math.max(0, -((vx - velocityX) * nx + (vy - velocityY) * ny));
    const transfer = Number.isFinite(mass) ? mass / (model.massKg + mass) : 1;
    const impact = approach * metersPerUnit * transfer;
    const scrape = 1 - Math.min(0.23, impact * 0.014);
    const rebound = impact > 4 ? Math.min(1.4, impact * 0.075) / metersPerUnit : 0;
    vx = (vx - inward * nx) * scrape + rebound * nx;
    vy = (vy - inward * ny) * scrape + rebound * ny;
    const remaining = dt * (1 - hit.fraction);
    const pose = remaining > 0 ? sweep(hit.pose, { ...hit.pose, x: hit.pose.x + vx * remaining, y: hit.pose.y + vy * remaining },
      contactAt, metersPerUnit).pose : hit.pose;
    const { angle } = pose;
    const cosine = Math.cos(angle), sine = Math.sin(angle);
    return { pose: { ...next, x: pose.x, y: pose.y, angle, speed: vx * cosine + vy * sine, drift: vy * cosine - vx * sine,
      accel: impact > 4 ? 0 : next.accel, yawRate: next.yawRate * (impact > 4 ? 0.4 : 0.8) }, impact };
  }

  function simulationSteps(elapsed, remainder) {
    // Limit catch-up after a suspended tab. Retain the fraction for the next frame.
    const accumulated = Math.min(0.25, Math.max(0,elapsed)) + remainder;
    const steps = Math.floor(accumulated * 120 + 1e-9);
    return { steps, remainder: Math.max(0,accumulated-steps/120) };
  }

  function rebaseCorrection(sent, current, correction) {
    const dx = sent.x - correction.x, dy = sent.y - correction.y;
    const gap = Math.hypot(dx, dy);
    if (gap < 0.025 || gap > 8) return correction;
    const nx = dx / gap, ny = dy / gap;
    const x = current.x - sent.x, y = current.y - sent.y;
    const traveled = Math.hypot(x, y);
    const ratio = Math.min(1, 0.7 / Math.max(0.01, traveled));
    const intoObstacle = Math.max(0, x * nx + y * ny);
    return { ...correction, x: correction.x + (x - nx * intoObstacle) * ratio,
      y: correction.y + (y - ny * intoObstacle) * ratio };
  }

  const api = { simulationSteps, step, gripFor, resolveMotion, boxContact, polygonNormal, vehicleContact, transmission, engineState, snowResistance, rebaseCorrection };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.DrivePhysics = api;
})();
