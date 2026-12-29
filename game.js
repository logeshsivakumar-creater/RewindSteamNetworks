const GAME_WIDTH = 960;
const GAME_HEIGHT = 600;
const MAX_DELTA_SECONDS = 1 / 30;

const GameState = Object.freeze({
  MENU: "menu",
  PLAYING: "playing",
  PAUSED: "paused",
});

const LEVELS = Object.freeze({
  foundry: {
    name: "THE FOUNDRY",
    description: "A quiet start. Learn the controls and trace the first pressure line.",
    playerSpeed: 260,
  },
  boiler: {
    name: "BOILER ROW",
    description: "Heavy machinery and tighter turns. Keep your movements deliberate.",
    playerSpeed: 220,
  },
  switchyard: {
    name: "THE SWITCHYARD",
    description: "A sprawling network. Move fast and keep your bearings.",
    playerSpeed: 310,
  },
});

class Input {
  constructor(target) {
    this.keysDown = new Set();
    this.pressedKeys = new Set();

    window.addEventListener("keydown", (event) => {
      if (!this.keysDown.has(event.code)) {
        this.pressedKeys.add(event.code);
      }
      this.keysDown.add(event.code);

      const focusedControl = event.target instanceof Element &&
        event.target.closest("button, input, select, textarea, a");
      if (!focusedControl && (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.code) ||
        event.code === "Space")) {
        event.preventDefault();
      }
    });

    window.addEventListener("keyup", (event) => {
      this.keysDown.delete(event.code);
    });

    window.addEventListener("blur", () => {
      this.keysDown.clear();
      this.pressedKeys.clear();
    });

    target.addEventListener("pointerdown", () => target.focus());
  }

  isDown(...codes) {
    return codes.some((code) => this.keysDown.has(code));
  }

  wasPressed(...codes) {
    return codes.some((code) => this.pressedKeys.has(code));
  }

  isControlFocused() {
    return document.activeElement instanceof HTMLElement &&
      document.activeElement.matches("button, input, select, textarea, a");
  }

  endFrame() {
    this.pressedKeys.clear();
  }
}

class SoundManager {
  constructor(toggle, slider, output, status) {
    this.toggle = toggle;
    this.slider = slider;
    this.output = output;
    this.status = status;
    this.context = null;
    this.enabled = true;
    this.volume = Number(slider.value) / 100;

    this.toggle.addEventListener("click", () => {
      this.enabled = !this.enabled;
      this.toggle.setAttribute("aria-pressed", String(this.enabled));
      this.toggle.querySelector(".sound-toggle-label").textContent =
        this.enabled ? "SOUND ON" : "SOUND OFF";
      if (this.enabled) {
        this.play("select");
      }
    });

    this.slider.addEventListener("input", () => {
      this.volume = Number(this.slider.value) / 100;
      this.output.value = `${this.slider.value}%`;
      this.output.textContent = `${this.slider.value}%`;
    });
  }

  play(cue) {
    if (!this.enabled || this.volume === 0) {
      return;
    }

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      this.reportUnavailable();
      return;
    }

    try {
      this.context ??= new AudioContextClass();
      const frequencies = { select: 520, start: 660, pause: 390 };
      const frequency = frequencies[cue] ?? frequencies.select;
      const duration = cue === "start" ? 0.18 : 0.1;
      const scheduleTone = () => {
        const oscillator = this.context.createOscillator();
        const gain = this.context.createGain();
        const startTime = this.context.currentTime;

        oscillator.type = "triangle";
        oscillator.frequency.setValueAtTime(frequency, startTime);
        oscillator.frequency.exponentialRampToValueAtTime(frequency * 0.72, startTime + duration);
        gain.gain.setValueAtTime(0.0001, startTime);
        gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, this.volume * 0.08), startTime + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
        oscillator.connect(gain);
        gain.connect(this.context.destination);
        oscillator.start(startTime);
        oscillator.stop(startTime + duration);
      };

      if (this.context.state === "suspended") {
        this.context.resume().then(scheduleTone).catch((error) => {
          console.error("Could not resume the game audio context.", error);
          this.reportUnavailable();
        });
      } else {
        scheduleTone();
      }
    } catch (error) {
      console.error("Could not initialize game audio.", error);
      this.reportUnavailable();
    }
  }

  reportUnavailable() {
    this.status.textContent = "Audio could not start. Check your browser audio settings.";
  }
}

class GameObject {
  constructor(x, y) {
    this.x = x;
    this.y = y;
    this.active = true;
  }

  update(_deltaSeconds, _input) {}

  render(_context) {}
}

class ObjectManager {
  constructor() {
    this.objects = [];
    this.pendingObjects = [];
  }

  add(object) {
    this.pendingObjects.push(object);
    return object;
  }

  update(deltaSeconds, input) {
    this.flushPending();

    for (const object of this.objects) {
      if (object.active) {
        object.update(deltaSeconds, input);
      }
    }

    this.objects = this.objects.filter((object) => object.active);
  }

  render(context) {
    for (const object of this.objects) {
      if (object.active) {
        object.render(context);
      }
    }
  }

  clear() {
    this.objects = [];
    this.pendingObjects = [];
  }

  flushPending() {
    if (this.pendingObjects.length > 0) {
      this.objects.push(...this.pendingObjects);
      this.pendingObjects = [];
    }
  }
}

class Player extends GameObject {
  constructor(x, y, speed) {
    super(x, y);
    this.radius = 14;
    this.speed = speed;
  }

  update(deltaSeconds, input) {
    let horizontal = Number(input.isDown("ArrowRight", "KeyD")) -
      Number(input.isDown("ArrowLeft", "KeyA"));
    let vertical = Number(input.isDown("ArrowDown", "KeyS")) -
      Number(input.isDown("ArrowUp", "KeyW"));
    const length = Math.hypot(horizontal, vertical);

    if (length > 0) {
      horizontal /= length;
      vertical /= length;
    }

    this.x += horizontal * this.speed * deltaSeconds;
    this.y += vertical * this.speed * deltaSeconds;
    this.x = Math.max(this.radius, Math.min(GAME_WIDTH - this.radius, this.x));
    this.y = Math.max(this.radius, Math.min(GAME_HEIGHT - this.radius, this.y));
  }

  render(context) {
    context.beginPath();
    context.arc(this.x, this.y, this.radius, 0, Math.PI * 2);
    context.fillStyle = "#e9b05d";
    context.shadowColor = "#e9b05d";
    context.shadowBlur = 20;
    context.fill();
    context.shadowBlur = 0;
    context.beginPath();
    context.arc(this.x, this.y, 4, 0, Math.PI * 2);
    context.fillStyle = "#fff1d2";
    context.fill();
  }
}

class FactoryEnvironment {
  constructor() {
    this.time = 0;
    this.emitters = [
      { x: 202, y: 242, width: 52 },
      { x: 485, y: 269, width: 38 },
      { x: 815, y: 250, width: 48 },
    ];
    this.steam = Array.from({ length: 24 }, (_, index) =>
      this.createSteamParticle(index % this.emitters.length, Math.random() * 4));
  }

  createSteamParticle(emitterIndex, age = 0) {
    const emitter = this.emitters[emitterIndex];
    const lifetime = 2.5 + Math.random() * 2.4;
    return {
      emitterIndex,
      age: Math.min(age, lifetime * 0.95),
      lifetime,
      offset: (Math.random() - 0.5) * emitter.width,
      drift: (Math.random() - 0.5) * 28,
      size: 12 + Math.random() * 18,
    };
  }

  update(deltaSeconds) {
    this.time += deltaSeconds;
    this.steam = this.steam.map((particle) => {
      particle.age += deltaSeconds;
      return particle.age >= particle.lifetime
        ? this.createSteamParticle(particle.emitterIndex)
        : particle;
    });
  }

  render(context) {
    this.drawRoom(context);
    this.drawMasonry(context);
    this.drawSupports(context);
    this.drawLights(context);
    this.drawPipe(context, [[0, 136], [186, 136], [186, 220]], 17);
    this.drawPipe(context, [[90, 0], [90, 90], [313, 90], [313, 242]], 13);
    this.drawPipe(context, [[394, 0], [394, 120], [612, 120], [612, 224]], 19);
    this.drawPipe(context, [[960, 118], [822, 118], [822, 218]], 18);
    this.drawPipe(context, [[0, 352], [132, 352], [132, 394], [354, 394]], 14);
    this.drawPipe(context, [[960, 357], [855, 357], [855, 400], [698, 400]], 14);
    this.drawBoiler(context, 128, 229, 174, 207, 0.9);
    this.drawBoiler(context, 410, 267, 137, 169, 0.65);
    this.drawBoiler(context, 730, 232, 191, 204, 1.1);
    this.drawSteam(context);
    this.drawMechanisms(context);
    this.drawWalkways(context);
    this.drawForegroundPipes(context);
  }

  drawRoom(context) {
    const wall = context.createLinearGradient(0, 0, 0, GAME_HEIGHT);
    wall.addColorStop(0, "#343732");
    wall.addColorStop(0.42, "#242824");
    wall.addColorStop(1, "#131716");
    context.fillStyle = wall;
    context.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

    const ceiling = context.createLinearGradient(0, 0, 0, 100);
    ceiling.addColorStop(0, "#171b1a");
    ceiling.addColorStop(1, "rgb(23 26 24 / 0%)");
    context.fillStyle = ceiling;
    context.fillRect(0, 0, GAME_WIDTH, 112);

    const floorGlow = context.createLinearGradient(0, 420, 0, GAME_HEIGHT);
    floorGlow.addColorStop(0, "rgb(201 143 67 / 11%)");
    floorGlow.addColorStop(1, "rgb(11 14 13 / 0%)");
    context.fillStyle = floorGlow;
    context.fillRect(0, 420, GAME_WIDTH, 180);
  }

  drawMasonry(context) {
    context.save();
    context.lineWidth = 1;
    for (let row = 0; row < 14; row += 1) {
      const y = 28 + row * 29;
      const offset = row % 2 === 0 ? 0 : -34;
      context.strokeStyle = row % 3 === 0
        ? "rgb(195 184 154 / 10%)"
        : "rgb(195 184 154 / 6%)";
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(GAME_WIDTH, y);
      context.stroke();
      for (let x = offset; x < GAME_WIDTH; x += 68) {
        context.beginPath();
        context.moveTo(x, y);
        context.lineTo(x, y + 29);
        context.stroke();
      }
    }

    context.fillStyle = "rgb(7 9 9 / 29%)";
    context.fillRect(0, 401, GAME_WIDTH, 31);
    context.strokeStyle = "rgb(208 189 147 / 18%)";
    context.beginPath();
    context.moveTo(0, 402);
    context.lineTo(GAME_WIDTH, 402);
    context.stroke();
    context.restore();
  }

  drawSupports(context) {
    for (const x of [38, 365, 590, 928]) {
      const beam = context.createLinearGradient(x, 0, x + 23, 0);
      beam.addColorStop(0, "#181c1b");
      beam.addColorStop(0.28, "#51544c");
      beam.addColorStop(0.52, "#292d2a");
      beam.addColorStop(1, "#121615");
      context.fillStyle = beam;
      context.fillRect(x, 0, 23, 447);
      context.fillStyle = "rgb(231 212 169 / 12%)";
      context.fillRect(x + 4, 0, 1, 447);
      context.fillStyle = "#191d1b";
      context.fillRect(x - 7, 86, 37, 9);
      context.fillRect(x - 7, 351, 37, 9);
      for (const y of [106, 372]) {
        context.beginPath();
        context.arc(x + 11, y, 2.1, 0, Math.PI * 2);
        context.fillStyle = "#b68c53";
        context.fill();
      }
    }

    context.fillStyle = "#161a19";
    context.fillRect(0, 0, GAME_WIDTH, 18);
    context.fillStyle = "rgb(209 193 159 / 22%)";
    context.fillRect(0, 17, GAME_WIDTH, 2);
    for (let x = 26; x < GAME_WIDTH; x += 58) {
      context.fillStyle = "#90866d";
      context.fillRect(x, 8, 2, 2);
    }
  }

  drawLights(context) {
    const lamps = [
      { x: 157, y: 52, phase: 0.2 },
      { x: 483, y: 48, phase: 2.1 },
      { x: 805, y: 53, phase: 4.4 },
    ];

    for (const lamp of lamps) {
      const flicker = 0.85 + Math.sin(this.time * 7 + lamp.phase) * 0.08 +
        Math.sin(this.time * 17 + lamp.phase) * 0.035;
      const glow = context.createRadialGradient(lamp.x, lamp.y + 13, 3, lamp.x, lamp.y + 13, 178);
      glow.addColorStop(0, `rgb(255 196 104 / ${0.19 * flicker})`);
      glow.addColorStop(0.25, `rgb(227 153 67 / ${0.075 * flicker})`);
      glow.addColorStop(1, "rgb(217 144 54 / 0%)");
      context.fillStyle = glow;
      context.fillRect(lamp.x - 180, lamp.y, 360, 300);

      context.fillStyle = "#171b19";
      context.fillRect(lamp.x - 24, lamp.y - 8, 48, 9);
      context.fillStyle = "#66553c";
      context.fillRect(lamp.x - 16, lamp.y + 1, 32, 7);
      context.beginPath();
      context.ellipse(lamp.x, lamp.y + 9, 10, 4, 0, 0, Math.PI * 2);
      context.fillStyle = `rgba(255, 202, 117, ${0.7 * flicker})`;
      context.shadowColor = "#e7a34e";
      context.shadowBlur = 20 * flicker;
      context.fill();
      context.shadowBlur = 0;
    }
  }

  drawPipe(context, points, width) {
    const trace = () => {
      context.beginPath();
      context.moveTo(points[0][0], points[0][1]);
      for (let index = 1; index < points.length; index += 1) {
        context.lineTo(points[index][0], points[index][1]);
      }
    };

    context.lineCap = "round";
    context.lineJoin = "round";
    context.strokeStyle = "#111413";
    context.lineWidth = width + 10;
    trace();
    context.stroke();

    const minX = Math.min(...points.map(([x]) => x));
    const maxX = Math.max(...points.map(([x]) => x));
    const minY = Math.min(...points.map(([, y]) => y));
    const maxY = Math.max(...points.map(([, y]) => y));
    const horizontal = maxX - minX >= maxY - minY;
    const metal = horizontal
      ? context.createLinearGradient(minX, (minY + maxY) / 2 - width, minX, (minY + maxY) / 2 + width)
      : context.createLinearGradient((minX + maxX) / 2 - width, minY, (minX + maxX) / 2 + width, minY);
    metal.addColorStop(0, "#89877b");
    metal.addColorStop(0.18, "#434842");
    metal.addColorStop(0.5, "#6e7167");
    metal.addColorStop(0.78, "#303632");
    metal.addColorStop(1, "#595d54");
    context.strokeStyle = metal;
    context.lineWidth = width;
    trace();
    context.stroke();

    context.strokeStyle = "rgb(240 226 195 / 22%)";
    context.lineWidth = Math.max(1, width * 0.11);
    trace();
    context.stroke();

    for (let index = 1; index < points.length; index += 1) {
      const [x, y] = points[index];
      context.fillStyle = "#181c1a";
      context.beginPath();
      context.arc(x, y, width * 0.76, 0, Math.PI * 2);
      context.fill();
      const flange = context.createLinearGradient(x - width, y - width, x + width, y + width);
      flange.addColorStop(0, "#aaa18c");
      flange.addColorStop(0.45, "#474b44");
      flange.addColorStop(1, "#252a27");
      context.strokeStyle = flange;
      context.lineWidth = Math.max(2, width * 0.3);
      context.beginPath();
      context.arc(x, y, width * 0.57, 0, Math.PI * 2);
      context.stroke();
      context.fillStyle = "#c19a5e";
      context.beginPath();
      context.arc(x + width * 0.27, y - width * 0.28, 1.7, 0, Math.PI * 2);
      context.fill();
    }
  }

  drawBoiler(context, x, y, width, height, intensity) {
    context.save();
    context.shadowColor = "rgb(0 0 0 / 70%)";
    context.shadowBlur = 16;
    context.shadowOffsetY = 8;
    context.fillStyle = "#101413";
    context.beginPath();
    context.ellipse(x + width / 2, y + height - 2, width * 0.57, 13, 0, 0, Math.PI * 2);
    context.fill();
    context.shadowBlur = 0;
    context.shadowOffsetY = 0;

    const metal = context.createLinearGradient(x, y, x + width, y);
    metal.addColorStop(0, "#1a1f1d");
    metal.addColorStop(0.12, "#63665d");
    metal.addColorStop(0.24, "#343a36");
    metal.addColorStop(0.48, "#77786d");
    metal.addColorStop(0.7, "#343a36");
    metal.addColorStop(0.9, "#55594f");
    metal.addColorStop(1, "#181d1b");
    context.fillStyle = metal;
    context.strokeStyle = "#111514";
    context.lineWidth = 5;
    context.beginPath();
    context.roundRect(x, y, width, height, [width * 0.22, width * 0.22, 8, 8]);
    context.fill();
    context.stroke();

    const face = context.createLinearGradient(0, y + 14, 0, y + height - 8);
    face.addColorStop(0, "rgb(228 216 185 / 15%)");
    face.addColorStop(0.26, "rgb(22 27 25 / 7%)");
    face.addColorStop(1, "rgb(3 5 5 / 48%)");
    context.fillStyle = face;
    context.fillRect(x + 10, y + 15, width - 20, height - 27);

    for (const bandY of [y + 31, y + height - 29]) {
      context.fillStyle = "#181d1b";
      context.fillRect(x - 3, bandY, width + 6, 9);
      context.fillStyle = "#78766a";
      context.fillRect(x - 3, bandY, width + 6, 2);
      context.fillStyle = "#333936";
      context.fillRect(x - 3, bandY + 6, width + 6, 2);
    }

    for (let index = 0; index < 7; index += 1) {
      const rivetX = x + 13 + index * ((width - 26) / 6);
      for (const rivetY of [y + 21, y + height - 16]) {
        context.beginPath();
        context.arc(rivetX, rivetY, 2.1, 0, Math.PI * 2);
        context.fillStyle = "#b19b70";
        context.fill();
        context.beginPath();
        context.arc(rivetX - 0.5, rivetY - 0.6, 0.7, 0, Math.PI * 2);
        context.fillStyle = "#ece0c0";
        context.fill();
      }
    }

    this.drawGauge(context, x + width / 2, y + 58, width > 165 ? 25 : 21, intensity);

    const fireX = x + width / 2;
    const fireY = y + height - 64;
    const pulse = 0.78 + Math.sin(this.time * 5 + x) * 0.15;
    const fireGlow = context.createRadialGradient(fireX, fireY, 1, fireX, fireY, width * 0.27);
    fireGlow.addColorStop(0, `rgba(255, 178, 76, ${0.46 * pulse})`);
    fireGlow.addColorStop(0.45, `rgba(208, 91, 29, ${0.25 * pulse})`);
    fireGlow.addColorStop(1, "rgba(151, 59, 23, 0)");
    context.fillStyle = fireGlow;
    context.fillRect(fireX - width * 0.3, fireY - width * 0.3, width * 0.6, width * 0.6);
    context.fillStyle = "#141716";
    context.strokeStyle = "#8c8066";
    context.lineWidth = 3;
    context.beginPath();
    context.roundRect(fireX - 22, fireY - 17, 44, 37, 5);
    context.fill();
    context.stroke();
    context.fillStyle = `rgba(255, 158, 57, ${0.76 * pulse})`;
    context.shadowColor = "#fa9b3d";
    context.shadowBlur = 12 * pulse;
    context.beginPath();
    context.ellipse(fireX, fireY + 2, 13, 10, 0, 0, Math.PI * 2);
    context.fill();
    context.shadowBlur = 0;

    context.fillStyle = "#9c906f";
    context.font = "7px monospace";
    context.textAlign = "center";
    context.fillText(width > 165 ? "PRESSURE / 07" : "STEAM / 03", x + width / 2, y + height - 34);
    context.restore();
  }

  drawGauge(context, x, y, radius, intensity = 1) {
    context.save();
    context.beginPath();
    context.arc(x, y, radius + 4, 0, Math.PI * 2);
    context.fillStyle = "#161a18";
    context.fill();
    context.strokeStyle = "#b39868";
    context.lineWidth = 2;
    context.stroke();
    const dial = context.createLinearGradient(x - radius, y - radius, x + radius, y + radius);
    dial.addColorStop(0, "#e5ddc8");
    dial.addColorStop(1, "#898775");
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fillStyle = dial;
    context.fill();

    context.beginPath();
    context.arc(x, y, radius - 5, -Math.PI * 0.78, -Math.PI * 0.29);
    context.strokeStyle = "#9b4431";
    context.lineWidth = 3;
    context.stroke();

    for (let tick = 0; tick <= 10; tick += 1) {
      const angle = Math.PI * 0.78 + tick * (Math.PI * 1.44 / 10);
      const outer = radius - 5;
      const inner = tick % 5 === 0 ? radius - 11 : radius - 8;
      context.beginPath();
      context.moveTo(x + Math.cos(angle) * outer, y + Math.sin(angle) * outer);
      context.lineTo(x + Math.cos(angle) * inner, y + Math.sin(angle) * inner);
      context.strokeStyle = "#383a35";
      context.lineWidth = tick % 5 === 0 ? 1.5 : 1;
      context.stroke();
    }

    const needleAngle = Math.PI * 0.79 + (0.32 + Math.sin(this.time * 1.3 + x) * 0.09) * Math.PI * intensity;
    context.beginPath();
    context.moveTo(x, y + 3);
    context.lineTo(x + Math.cos(needleAngle) * (radius - 9), y + Math.sin(needleAngle) * (radius - 9));
    context.strokeStyle = "#7a3327";
    context.lineWidth = 2;
    context.stroke();
    context.beginPath();
    context.arc(x, y, 2.4, 0, Math.PI * 2);
    context.fillStyle = "#342d25";
    context.fill();
    context.restore();
  }

  drawSteam(context) {
    context.save();
    for (const particle of this.steam) {
      const progress = particle.age / particle.lifetime;
      const emitter = this.emitters[particle.emitterIndex];
      const rise = progress * 156;
      const swell = Math.sin(progress * Math.PI);
      const x = emitter.x + particle.offset + Math.sin(this.time * 1.6 + particle.offset) * 9 +
        particle.drift * progress;
      const y = emitter.y - rise;
      const radius = particle.size * (0.55 + swell * 1.2);
      const alpha = Math.max(0, Math.sin(progress * Math.PI)) * 0.19;
      const vapor = context.createRadialGradient(x, y, 1, x, y, radius);
      vapor.addColorStop(0, `rgba(205, 207, 195, ${alpha})`);
      vapor.addColorStop(0.55, `rgba(172, 180, 171, ${alpha * 0.55})`);
      vapor.addColorStop(1, "rgba(160, 170, 161, 0)");
      context.fillStyle = vapor;
      context.beginPath();
      context.ellipse(x, y, radius * 0.68, radius, Math.sin(this.time + particle.offset) * 0.12, 0, Math.PI * 2);
      context.fill();
    }
    context.restore();
  }

  drawGear(context, x, y, radius, teeth, rotation) {
    context.save();
    context.translate(x, y);
    context.rotate(rotation);
    context.beginPath();
    for (let index = 0; index < teeth * 4; index += 1) {
      const angle = index * Math.PI * 2 / (teeth * 4);
      const tooth = index % 4 < 2;
      const pointRadius = tooth ? radius : radius * 0.83;
      const px = Math.cos(angle) * pointRadius;
      const py = Math.sin(angle) * pointRadius;
      if (index === 0) {
        context.moveTo(px, py);
      } else {
        context.lineTo(px, py);
      }
    }
    context.closePath();
    const metal = context.createLinearGradient(-radius, -radius, radius, radius);
    metal.addColorStop(0, "#858174");
    metal.addColorStop(0.48, "#343935");
    metal.addColorStop(1, "#111514");
    context.fillStyle = metal;
    context.strokeStyle = "#a18a61";
    context.lineWidth = 2;
    context.fill();
    context.stroke();
    context.beginPath();
    context.arc(0, 0, radius * 0.54, 0, Math.PI * 2);
    context.fillStyle = "#1a1e1c";
    context.fill();
    context.strokeStyle = "#69685d";
    context.lineWidth = 2;
    context.stroke();
    context.beginPath();
    context.arc(0, 0, radius * 0.17, 0, Math.PI * 2);
    context.fillStyle = "#b0935d";
    context.fill();
    context.restore();
  }

  drawValve(context, x, y, radius, rotation) {
    context.save();
    context.translate(x, y);
    context.rotate(rotation);
    context.strokeStyle = "#9c8b69";
    context.lineWidth = 3;
    context.beginPath();
    context.arc(0, 0, radius, 0, Math.PI * 2);
    context.stroke();
    context.strokeStyle = "#504f46";
    context.lineWidth = 2;
    for (let spoke = 0; spoke < 6; spoke += 1) {
      const angle = spoke * Math.PI / 3;
      context.beginPath();
      context.moveTo(Math.cos(angle) * 3, Math.sin(angle) * 3);
      context.lineTo(Math.cos(angle) * (radius - 2), Math.sin(angle) * (radius - 2));
      context.stroke();
    }
    context.beginPath();
    context.arc(0, 0, 4, 0, Math.PI * 2);
    context.fillStyle = "#c6a469";
    context.fill();
    context.restore();
  }

  drawMechanisms(context) {
    this.drawGear(context, 496, 349, 43, 12, this.time * 0.12);
    this.drawGear(context, 454, 390, 23, 10, -this.time * 0.2);
    this.drawGear(context, 555, 391, 20, 10, -this.time * 0.17);
    this.drawGauge(context, 666, 198, 29, 0.9);
    this.drawGauge(context, 340, 188, 21, 0.75);
    this.drawValve(context, 386, 391, 20, this.time * 0.17);
    this.drawValve(context, 696, 386, 24, -this.time * 0.12);

    for (let index = 0; index < 9; index += 1) {
      const pulse = 0.3 + (Math.sin(this.time * 4 + index * 2.3) + 1) * 0.35;
      const x = 178 + index * 75;
      const y = 428 + Math.sin(index * 2) * 5;
      context.fillStyle = `rgba(232, 166, 78, ${pulse})`;
      context.beginPath();
      context.arc(x, y, 1.2 + pulse, 0, Math.PI * 2);
      context.fill();
    }
  }

  drawWalkways(context) {
    context.fillStyle = "#111514";
    context.fillRect(0, 435, GAME_WIDTH, 13);
    const deck = context.createLinearGradient(0, 435, 0, 453);
    deck.addColorStop(0, "#898477");
    deck.addColorStop(0.18, "#444942");
    deck.addColorStop(1, "#202522");
    context.fillStyle = deck;
    context.fillRect(0, 435, GAME_WIDTH, 14);
    context.fillStyle = "#a59a7e";
    context.fillRect(0, 435, GAME_WIDTH, 2);
    context.fillStyle = "#171b19";
    context.fillRect(0, 449, GAME_WIDTH, 67);
    context.fillStyle = "#373d38";
    context.fillRect(0, 449, GAME_WIDTH, 5);
    context.fillStyle = "rgb(190 176 142 / 24%)";
    for (let x = 12; x < GAME_WIDTH; x += 38) {
      context.fillRect(x, 440, 18, 2);
      context.fillRect(x + 5, 463, 2, 42);
    }

    for (let x = 16; x < GAME_WIDTH; x += 70) {
      context.beginPath();
      context.arc(x, 441, 2, 0, Math.PI * 2);
      context.fillStyle = "#c0a16c";
      context.fill();
    }

    context.fillStyle = "#101413";
    context.fillRect(0, 516, GAME_WIDTH, 84);
    context.fillStyle = "#363c37";
    context.fillRect(0, 516, GAME_WIDTH, 5);
    context.strokeStyle = "rgb(181 167 131 / 18%)";
    context.lineWidth = 2;
    for (let x = -30; x < GAME_WIDTH; x += 76) {
      context.beginPath();
      context.moveTo(x, 519);
      context.lineTo(x + 70, 600);
      context.stroke();
    }
    context.fillStyle = "rgb(218 167 87 / 54%)";
    for (let x = 35; x < GAME_WIDTH; x += 112) {
      context.fillRect(x, 531, 36, 3);
    }
  }

  drawForegroundPipes(context) {
    this.drawPipe(context, [[-10, 572], [112, 572], [112, 547]], 13);
    this.drawPipe(context, [[970, 546], [866, 546], [866, 573], [760, 573]], 12);
    for (const x of [74, 878]) {
      context.fillStyle = "#161a18";
      context.fillRect(x - 3, 448, 7, 103);
      context.fillStyle = "#a88755";
      context.fillRect(x - 5, 460, 11, 3);
      context.fillRect(x - 5, 530, 11, 3);
    }
  }
}

class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    if (!this.context) {
      throw new Error("Unable to initialize the 2D canvas context.");
    }

    this.menu = this.getElement("#main-menu");
    this.hud = this.getElement("#game-hud");
    this.pauseScreen = this.getElement("#pause-screen");
    this.levelHud = this.getElement("#hud-level");
    this.levelDescription = this.getElement("#level-description");
    this.selectedLevelId = "foundry";
    this.input = new Input(canvas);
    this.objects = new ObjectManager();
    this.environment = new FactoryEnvironment();
    this.sound = new SoundManager(
      this.getElement("#sound-toggle"),
      this.getElement("#volume-control"),
      this.getElement("#volume-value"),
      this.getElement("#audio-status"),
    );
    this.state = GameState.MENU;
    this.lastFrameTime = 0;

    this.getElement("#start-game").addEventListener("click", () => this.startGame());
    this.getElement("#pause-game").addEventListener("click", () => this.pauseGame());
    this.getElement("#resume-game").addEventListener("click", () => this.resumeGame());
    this.getElement("#return-to-menu").addEventListener("click", () => this.returnToMenu());
    this.canvas.addEventListener("pointerdown", () => {
      if (this.state === GameState.PLAYING) {
        this.canvas.focus();
      }
    });

    document.querySelectorAll(".level-option").forEach((button) => {
      button.addEventListener("click", () => this.selectLevel(button.dataset.level));
    });
  }

  getElement(selector) {
    const element = document.querySelector(selector);
    if (!(element instanceof HTMLElement)) {
      throw new Error(`Required game UI element "${selector}" was not found.`);
    }
    return element;
  }

  start() {
    requestAnimationFrame((time) => this.frame(time));
  }

  frame(time) {
    const deltaSeconds = this.lastFrameTime === 0
      ? 0
      : Math.min((time - this.lastFrameTime) / 1000, MAX_DELTA_SECONDS);
    this.lastFrameTime = time;

    this.handleStateInput();
    this.environment.update(deltaSeconds);
    if (this.state === GameState.PLAYING) {
      this.objects.update(deltaSeconds, this.input);
    }
    this.render();
    this.input.endFrame();

    requestAnimationFrame((nextTime) => this.frame(nextTime));
  }

  handleStateInput() {
    if (this.state === GameState.MENU &&
      this.input.wasPressed("Enter", "Space") &&
      !this.input.isControlFocused()) {
      this.startGame();
    } else if (this.state === GameState.PLAYING && this.input.wasPressed("Escape")) {
      this.pauseGame();
    } else if (this.state === GameState.PAUSED && this.input.wasPressed("Escape")) {
      this.resumeGame();
    }
  }

  selectLevel(levelId) {
    const level = LEVELS[levelId];
    if (!level) {
      throw new Error(`Unknown game level "${levelId}".`);
    }

    this.selectedLevelId = levelId;
    this.levelDescription.textContent = level.description;
    document.querySelectorAll(".level-option").forEach((button) => {
      const isSelected = button.dataset.level === levelId;
      button.classList.toggle("is-selected", isSelected);
      button.setAttribute("aria-pressed", String(isSelected));
    });
    this.sound.play("select");
  }

  startGame() {
    this.objects.clear();
    this.objects.add(new Player(
      GAME_WIDTH / 2,
      GAME_HEIGHT / 2,
      LEVELS[this.selectedLevelId].playerSpeed,
    ));
    this.state = GameState.PLAYING;
    this.menu.hidden = true;
    this.pauseScreen.hidden = true;
    this.hud.hidden = false;
    this.levelHud.textContent = LEVELS[this.selectedLevelId].name;
    this.sound.play("start");
    this.canvas.focus();
  }

  pauseGame() {
    if (this.state !== GameState.PLAYING) {
      return;
    }
    this.state = GameState.PAUSED;
    this.pauseScreen.hidden = false;
    this.sound.play("pause");
    this.getElement("#resume-game").focus();
  }

  resumeGame() {
    if (this.state !== GameState.PAUSED) {
      return;
    }
    this.state = GameState.PLAYING;
    this.pauseScreen.hidden = true;
    this.sound.play("select");
    this.canvas.focus();
  }

  returnToMenu() {
    this.state = GameState.MENU;
    this.objects.clear();
    this.menu.hidden = false;
    this.hud.hidden = true;
    this.pauseScreen.hidden = true;
    this.getElement("#start-game").focus();
  }

  render() {
    const context = this.context;
    this.environment.render(context);

    if (this.state === GameState.PLAYING || this.state === GameState.PAUSED) {
      this.objects.render(context);
    }
  }
}

const canvas = document.querySelector("#game-canvas");
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('Required canvas element "#game-canvas" was not found.');
}

const game = new Game(canvas);
game.start();
