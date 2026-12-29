const GAME_WIDTH = 960;
const GAME_HEIGHT = 600;
const MAX_DELTA_SECONDS = 1 / 30;
const MAX_STEAM_PRESSURE = 100;
const MIN_VISIBLE_FLOW_RATE = 0.05;
const MIN_SAFE_PRESSURE = 30;
const MAX_SAFE_PRESSURE = 95;
const PRESSURE_BALANCE_HOLD_SECONDS = 6;
const NETWORK_FAILURE_HOLD_SECONDS = 20;
const REWIND_ENERGY_CAPACITY = 100;
const MAX_REWIND_DURATION_SECONDS = 15;
const REWIND_ENERGY_PER_SECOND = 2;
const MIN_REWIND_ENERGY_COST = 5;
const MACHINE_ACTIVATION_COSTS = Object.freeze({
  boiler: 12,
  valve: 6,
  "pressure-pipe": 4,
  "gear-train": 9,
  "steam-generator": 12,
  "output-turbine": 12,
});
const PRESSURE_PORTS = Object.freeze({
  boiler: { input: false, output: true },
  "pressure-pipe": { input: true, output: true },
  valve: { input: true, output: true },
  "gear-train": { input: true, output: true },
  "steam-generator": { input: true, output: true },
  "output-turbine": { input: true, output: false },
});

const GameState = Object.freeze({
  MENU: "menu",
  PLAYING: "playing",
  PAUSED: "paused",
  VICTORY: "victory",
  DEFEAT: "defeat",
});

const LEVELS = Object.freeze({
  foundry: {
    name: "THE FOUNDRY",
    description: "A simple first mission: open one valve, try a rewind, and start the turbine.",
    playerSpeed: 260,
  },
  boiler: {
    name: "BOILER ROW",
    description: "Moving blockers and pressure leaks now threaten the boiler network. Keep your movements deliberate.",
    playerSpeed: 220,
  },
  switchyard: {
    name: "THE PRESSURE MAZE",
    description: "Three boilers feed a volatile shared pipeline maze. A crossfeed surge is live: rewind only the faulty valve or pipe while the other machines keep changing.",
    playerSpeed: 310,
  },
});

const FOUNDRY_TUTORIAL_STEPS = Object.freeze([
  {
    id: "intake-valve",
    title: "Open the valve",
    instruction: "Click INTAKE VALVE below (or the valve in the scene) to send steam through the pipe.",
  },
  {
    id: "selective-rewind",
    title: "Try a rewind",
    instruction: "Click ≋ beside INTAKE VALVE, select its recent opening, then review and confirm the rewind. Only the valve rewinds; the boiler keeps running.",
  },
  {
    id: "restore-intake",
    title: "Restore the flow",
    instruction: "Click INTAKE VALVE once to open it again after the rewind.",
  },
  {
    id: "turbine",
    title: "Start the turbine",
    instruction: "Click TURBINE to start it. Keep the connected network stable for six seconds to finish.",
  },
  {
    id: "balance",
    title: "Hold steady",
    instruction: "The turbine is running. Keep pressure in the safe range until the progress meter fills.",
  },
]);

class Input {
  constructor(target) {
    this.keysDown = new Set();
    this.pressedKeys = new Set();

    window.addEventListener("keydown", (event) => {
      const focusedControl = event.target instanceof Element &&
        event.target.closest("button, input, select, textarea, a");
      if (focusedControl) {
        return;
      }

      if (!this.keysDown.has(event.code)) {
        this.pressedKeys.add(event.code);
      }
      this.keysDown.add(event.code);

      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.code) ||
        event.code === "Space") {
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
      const profiles = {
        select: { frequency: 520, duration: 0.1, type: "triangle" },
        start: { frequency: 660, duration: 0.18, type: "triangle" },
        pause: { frequency: 390, duration: 0.12, type: "square" },
        rewind: { frequency: 280, duration: 0.46, type: "sine" },
        mechanical: { frequency: 115, duration: 0.24, type: "sawtooth" },
        steam: { frequency: 860, duration: 0.32, type: "sawtooth" },
        warning: { frequency: 180, duration: 0.28, type: "square" },
        victory: { frequency: 740, duration: 0.6, type: "triangle" },
      };
      const profile = profiles[cue] || profiles.select;
      const scheduleTone = () => {
        const startTime = this.context.currentTime;
        const oscillator = this.context.createOscillator();
        const gain = this.context.createGain();
        oscillator.type = profile.type;
        oscillator.frequency.setValueAtTime(profile.frequency, startTime);
        oscillator.frequency.exponentialRampToValueAtTime(
          cue === "rewind" ? 920 : profile.frequency * (cue === "steam" ? 0.55 : 0.72),
          startTime + profile.duration,
        );
        gain.gain.setValueAtTime(0.0001, startTime);
        gain.gain.exponentialRampToValueAtTime(
          Math.max(0.0001, this.volume * (cue === "warning" ? 0.065 : 0.055)),
          startTime + 0.012,
        );
        gain.gain.exponentialRampToValueAtTime(0.0001, startTime + profile.duration);
        oscillator.connect(gain);
        gain.connect(this.context.destination);
        oscillator.start(startTime);
        oscillator.stop(startTime + profile.duration);

        if (cue === "rewind" || cue === "steam" || cue === "warning") {
          const noiseLength = Math.floor(this.context.sampleRate * profile.duration);
          const noiseBuffer = this.context.createBuffer(1, noiseLength, this.context.sampleRate);
          const samples = noiseBuffer.getChannelData(0);
          for (let index = 0; index < noiseLength; index += 1) {
            const envelope = 1 - index / noiseLength;
            samples[index] = (Math.random() * 2 - 1) * envelope *
              (cue === "steam" ? 0.38 : 0.16);
          }
          const noise = this.context.createBufferSource();
          const noiseGain = this.context.createGain();
          const filter = this.context.createBiquadFilter();
          filter.type = cue === "steam" ? "highpass" : "lowpass";
          filter.frequency.value = cue === "steam" ? 1800 : 520;
          noiseGain.gain.value = this.volume * (cue === "warning" ? 0.04 : 0.09);
          noise.buffer = noiseBuffer;
          noise.connect(filter);
          filter.connect(noiseGain);
          noiseGain.connect(this.context.destination);
          noise.start(startTime);
          noise.stop(startTime + profile.duration);
        }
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
  constructor(x, y, speed, collisionShapes, pressureProvider = null) {
    super(x, y);
    this.radius = 12;
    this.speed = speed;
    this.acceleration = speed * 7;
    this.friction = 9;
    this.velocityX = 0;
    this.velocityY = 0;
    this.collisionShapes = collisionShapes;
    this.jumpHeight = 0;
    this.jumpVelocity = 0;
    this.isGrounded = true;
    this.facingAngle = 0;
    this.animationTime = 0;
    this.pressureProvider = pressureProvider;
    this.lastPressureEffect = "nominal";
  }

  update(deltaSeconds, input) {
    const pressureEffect = this.pressureProvider ? this.pressureProvider() : null;
    const pressureDrift = pressureEffect && pressureEffect.maxPressure > 95
      ? 0.72
      : pressureEffect && pressureEffect.minPressure < 25
        ? 1.08
        : 1;
    if (pressureEffect) {
      this.lastPressureEffect = pressureEffect.maxPressure > 95
        ? "high-pressure resistance"
        : pressureEffect.minPressure < 25
          ? "low-pressure assistance"
          : "nominal";
    }
    let horizontal = Number(input.isDown("ArrowRight", "KeyD")) -
      Number(input.isDown("ArrowLeft", "KeyA"));
    let vertical = Number(input.isDown("ArrowDown", "KeyS")) -
      Number(input.isDown("ArrowUp", "KeyW"));
    const length = Math.hypot(horizontal, vertical);

    if (length > 0) {
      horizontal /= length;
      vertical /= length;
      this.facingAngle = Math.atan2(vertical, horizontal) + Math.PI / 2;
      this.animationTime += deltaSeconds * 14;
    } else {
      this.animationTime += deltaSeconds * 3;
    }

    if (horizontal === 0) {
      this.velocityX *= Math.exp(-this.friction * deltaSeconds);
    } else {
      this.velocityX += horizontal * this.acceleration * pressureDrift * deltaSeconds;
    }
    if (vertical === 0) {
      this.velocityY *= Math.exp(-this.friction * deltaSeconds);
    } else {
      this.velocityY += vertical * this.acceleration * pressureDrift * deltaSeconds;
    }

    const speed = Math.hypot(this.velocityX, this.velocityY);
    if (speed > this.speed) {
      const speedScale = this.speed / speed;
      this.velocityX *= speedScale;
      this.velocityY *= speedScale;
    }

    if (input.wasPressed("Space") && this.isGrounded) {
      this.jumpVelocity = this.lastPressureEffect === "high-pressure resistance"
        ? 320
        : this.lastPressureEffect === "low-pressure assistance"
          ? 375
          : 350;
      this.isGrounded = false;
    }
    if (!this.isGrounded) {
      this.jumpHeight += this.jumpVelocity * deltaSeconds;
      this.jumpVelocity -= 950 * deltaSeconds;
      if (this.jumpHeight <= 0) {
        this.jumpHeight = 0;
        this.jumpVelocity = 0;
        this.isGrounded = true;
      }
    }

    this.moveWithCollisions(deltaSeconds);
  }

  moveWithCollisions(deltaSeconds) {
    const distance = Math.max(Math.abs(this.velocityX), Math.abs(this.velocityY)) * deltaSeconds;
    const steps = Math.max(1, Math.ceil(distance / 5));
    const stepSeconds = deltaSeconds / steps;

    for (let step = 0; step < steps; step += 1) {
      const nextX = this.x + this.velocityX * stepSeconds;
      if (this.canOccupy(nextX, this.y)) {
        this.x = nextX;
      } else {
        this.velocityX = 0;
      }

      const nextY = this.y + this.velocityY * stepSeconds;
      if (this.canOccupy(this.x, nextY)) {
        this.y = nextY;
      } else {
        this.velocityY = 0;
      }
    }
  }

  canOccupy(x, y) {
    if (x < this.radius || x > GAME_WIDTH - this.radius ||
      y < this.radius || y > GAME_HEIGHT - this.radius) {
      return false;
    }

    for (const shape of this.collisionShapes) {
      if (shape.active === false) {
        continue;
      }
      if (shape.jumpable && this.jumpHeight >= shape.jumpClearance) {
        continue;
      }
      if (shape.type === "circle") {
        const minimumDistance = this.radius + shape.radius;
        if (Math.hypot(x - shape.x, y - shape.y) < minimumDistance) {
          return false;
        }
        continue;
      }

      const nearestX = Math.max(shape.x, Math.min(x, shape.x + shape.width));
      const nearestY = Math.max(shape.y, Math.min(y, shape.y + shape.height));
      if (Math.hypot(x - nearestX, y - nearestY) < this.radius) {
        return false;
      }
    }
    return true;
  }

  render(context) {
    const shadowScale = Math.max(0.35, 1 - this.jumpHeight / 100);
    const stride = Math.hypot(this.velocityX, this.velocityY) > 18
      ? Math.sin(this.animationTime) * 2
      : 0;
    context.save();
    context.globalAlpha = 0.38 * shadowScale;
    context.fillStyle = "#050707";
    context.beginPath();
    context.ellipse(this.x, this.y + 3, 11 * shadowScale, 5 * shadowScale, 0, 0, Math.PI * 2);
    context.fill();
    context.restore();

    context.save();
    context.translate(this.x, this.y - this.jumpHeight);
    context.rotate(this.facingAngle);
    context.fillStyle = "#303832";
    context.strokeStyle = "#c18d4c";
    context.lineWidth = 1.5;
    context.beginPath();
    context.roundRect(-7, -7, 14, 17, 4);
    context.fill();
    context.stroke();
    context.fillStyle = "#171b19";
    context.beginPath();
    context.roundRect(-9, 6 + stride, 6, 5, 2);
    context.roundRect(3, 6 - stride, 6, 5, 2);
    context.fill();
    context.fillStyle = "#d69d4e";
    context.beginPath();
    context.arc(0, -8, 6, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#f4d28e";
    context.beginPath();
    context.arc(0, -9, 2, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = this.isGrounded ? "#a5c477" : "#f2cb78";
    context.shadowColor = context.fillStyle;
    context.shadowBlur = 10;
    context.beginPath();
    context.arc(0, 2, 2, 0, Math.PI * 2);
    context.fill();
    context.shadowBlur = 0;
    context.restore();
  }
}

class NetworkMachine {
  constructor({ id, name, kind, x, y, hitRadius, enabled = true, colliders = [] }) {
    this.id = id;
    this.name = name;
    this.kind = kind;
    this.x = x;
    this.y = y;
    this.hitRadius = hitRadius;
    this.enabled = enabled;
    this.colliders = colliders;
    this.pressure = 0;
    this.pressureCapacity = 1;
    this.leakRate = 0.015;
    this.inputPressure = 0;
    this.outputPressure = 0;
    this.incomingFlow = 0;
    this.outgoingFlow = 0;
    this.pressureCondition = "isolated";
    this.hazardWarnings = [];
  }

  toggle() {
    this.enabled = !this.enabled;
  }

  get isOperating() {
    return this.enabled && this.outputPressure > 6;
  }

  get stateCode() {
    if (!this.enabled) {
      return "off";
    }
    return this.isOperating ? "active" : "standby";
  }

  get status() {
    if (!this.enabled) {
      return "OFF";
    }
    return this.isOperating ? "RUNNING" : "STANDBY";
  }

  get metric() {
    return `${Math.round(this.outputPressure)} PSI`;
  }

  update(_deltaSeconds, inputPressure) {
    this.inputPressure = inputPressure;
    this.outputPressure = this.enabled ? this.pressure : 0;
  }
}

class BoilerMachine extends NetworkMachine {
  constructor(options) {
    super({ ...options, kind: "boiler" });
    this.thermalLoad = 0.76;
    this.temperature = 176;
    this.overheating = false;
    this.pressureCapacity = 3.2;
    this.pressure = this.thermalLoad * 92;
    this.outputPressure = this.pressure;
  }

  update(deltaSeconds) {
    this.thermalLoad += ((this.enabled ? 1 : 0) - this.thermalLoad) *
      Math.min(1, deltaSeconds * 0.24);
    const targetTemperature = this.enabled ? 170 + this.thermalLoad * 95 : 140;
    this.temperature += (targetTemperature - this.temperature) *
      Math.min(1, deltaSeconds * 0.18);
    const generationRate = this.enabled ? 2.2 + this.thermalLoad * 2.8 : 0;
    this.pressure = Math.max(0, Math.min(
      MAX_STEAM_PRESSURE,
      this.pressure + generationRate * deltaSeconds - this.pressure * 0.001 * deltaSeconds,
    ));
    this.inputPressure = 0;
    this.outputPressure = this.pressure;
  }

  get status() {
    if (this.overheating) {
      return "OVERHEATING";
    }
    if (!this.enabled) {
      return "OFFLINE";
    }
    return this.pressure > 68 ? "PRESSURIZED" : "BUILDING";
  }

  get metric() {
    return `${Math.round(this.pressure)} PSI`;
  }
}

class PressureValve extends NetworkMachine {
  constructor(options) {
    super({ ...options, kind: "valve", enabled: false });
    this.angle = 0;
    this.position = 0;
    this.pressureCapacity = 0.5;
  }

  update(deltaSeconds, inputPressure) {
    this.inputPressure = inputPressure;
    this.enabled = this.position > 0;
    this.pressure = Math.max(0, this.pressure - this.pressure * this.leakRate * deltaSeconds);
    this.outputPressure = this.enabled ? this.pressure : 0;
    const targetAngle = this.position * Math.PI / 4;
    this.angle += (targetAngle - this.angle) * Math.min(1, deltaSeconds * 4);
  }

  rotate(direction) {
    this.position = Math.max(0, Math.min(2, this.position + Math.sign(direction)));
    this.enabled = this.position > 0;
  }

  toggle() {
    this.rotate(1);
  }

  get status() {
    if (this.position === 0) {
      return "CLOSED";
    }
    if (this.position === 1) {
      return this.isOperating ? "HALF OPEN · FLOWING" : "HALF OPEN · NO FLOW";
    }
    return this.isOperating ? "OPEN · FLOWING" : "OPEN · NO FLOW";
  }

  get metric() {
    return `${Math.round(this.outputPressure)} PSI · ${this.position * 45}°`;
  }

  get isOperating() {
    return this.enabled &&
      (this.incomingFlow > MIN_VISIBLE_FLOW_RATE ||
        this.outgoingFlow > MIN_VISIBLE_FLOW_RATE);
  }
}

class PressurePipe extends NetworkMachine {
  constructor(options) {
    super({ ...options, kind: "pressure-pipe" });
    this.pressureCapacity = 0.8;
    this.leakRate = 0.004;
  }

  update(deltaSeconds, inputPressure) {
    super.update(deltaSeconds, inputPressure);
    this.pressure = Math.max(0, this.pressure - this.pressure * this.leakRate * deltaSeconds);
    this.outputPressure = this.enabled ? this.pressure : 0;
  }

  get status() {
    if (!this.enabled) {
      return "DISCONNECTED";
    }
    if (this.incomingFlow > MIN_VISIBLE_FLOW_RATE ||
      this.outgoingFlow > MIN_VISIBLE_FLOW_RATE) {
      return "FLOWING";
    }
    if (this.incomingFlow > 0) {
      return "PRESSURIZED · BLOCKED";
    }
    return this.pressure > 6 ? "PRESSURIZED · IDLE" : "NO FEED";
  }

  get isOperating() {
    return this.enabled &&
      (this.incomingFlow > MIN_VISIBLE_FLOW_RATE ||
        this.outgoingFlow > MIN_VISIBLE_FLOW_RATE);
  }
}

class GearTrain extends NetworkMachine {
  constructor(options) {
    super({ ...options, kind: "gear-train" });
    this.angle = 0;
    this.rpm = 0;
    this.pressureCapacity = 1.2;
  }

  update(deltaSeconds, inputPressure) {
    this.inputPressure = inputPressure;
    const consumptionRate = this.enabled ? 1.1 + this.pressure * 0.008 : 0.12;
    this.pressure = Math.max(0, this.pressure - consumptionRate * deltaSeconds);
    this.outputPressure = this.enabled ? this.pressure : 0;
    this.rpm = this.outputPressure > 6 ? this.outputPressure * 0.82 : 0;
    this.angle = (this.angle + this.rpm * Math.PI / 30 * deltaSeconds) % (Math.PI * 2);
  }

  get status() {
    if (!this.enabled) {
      return "LOCKED";
    }
    return this.rpm > 1 ? "MESH ENGAGED" : "AWAITING STEAM";
  }

  get metric() {
    return `${Math.round(this.rpm)} RPM`;
  }
}

class SteamGenerator extends NetworkMachine {
  constructor(options) {
    super({ ...options, kind: "steam-generator" });
    this.angle = 0;
    this.powerOutput = 0;
    this.pressureCapacity = 0.85;
  }

  update(deltaSeconds, inputPressure) {
    this.inputPressure = inputPressure;
    const consumptionRate = this.enabled ? 1.2 + this.pressure * 0.014 : 0.12;
    this.pressure = Math.max(0, this.pressure - consumptionRate * deltaSeconds);
    this.outputPressure = this.enabled ? this.pressure : 0;
    this.powerOutput = this.enabled && this.outputPressure > 6
      ? this.outputPressure * 0.78
      : 0;
    this.angle = (this.angle + this.powerOutput * deltaSeconds * 0.035) % (Math.PI * 2);
  }

  get status() {
    if (!this.enabled) {
      return "OFFLINE";
    }
    return this.powerOutput > 5 ? "GENERATING" : "AWAITING STEAM";
  }

  get metric() {
    return `${Math.round(this.powerOutput)} KW`;
  }
}

class OutputTurbine extends NetworkMachine {
  constructor(options) {
    super({ ...options, kind: "output-turbine" });
    this.angle = 0;
    this.rpm = 0;
    this.powerOutput = 0;
    this.pressureCapacity = 0.9;
  }

  update(deltaSeconds, inputPressure) {
    this.inputPressure = inputPressure;
    const consumptionRate = this.enabled ? 1.8 + this.pressure * 0.02 : 0.12;
    this.pressure = Math.max(0, this.pressure - consumptionRate * deltaSeconds);
    this.outputPressure = this.enabled ? this.pressure : 0;
    this.rpm = this.outputPressure > 6 ? this.outputPressure * 1.25 : 0;
    this.powerOutput = this.rpm > 0 ? this.rpm * 0.62 : 0;
    this.angle = (this.angle + this.rpm * Math.PI / 30 * deltaSeconds) % (Math.PI * 2);
  }

  get status() {
    if (!this.enabled) {
      return "OFFLINE";
    }
    return this.powerOutput > 5 ? "DELIVERING" : "AWAITING STEAM";
  }

  get metric() {
    return `${Math.round(this.powerOutput)} KW`;
  }
}

class MachineNetwork {
  constructor() {
    this.baseConnections = [
      { from: "boiler-west", to: "pipe-intake", efficiency: 1 },
      { from: "pipe-intake", to: "valve-west", efficiency: 1 },
      { from: "valve-west", to: "pipe-drive", efficiency: 1 },
      { from: "pipe-drive", to: "gear-train", efficiency: 1 },
      { from: "gear-train", to: "pipe-generator", efficiency: 1 },
      { from: "pipe-generator", to: "steam-generator", efficiency: 1 },
      { from: "steam-generator", to: "pipe-output", efficiency: 1 },
      { from: "pipe-output", to: "valve-east", efficiency: 1 },
      { from: "boiler-east", to: "pipe-bypass", efficiency: 1 },
      { from: "pipe-bypass", to: "valve-east", efficiency: 0.7 },
      { from: "valve-east", to: "pipe-turbine", efficiency: 1 },
      { from: "pipe-turbine", to: "output-turbine", efficiency: 1 },
    ];
    this.configureConnections(this.baseConnections);
    this.hazards = [
      {
        id: "moving-blocker",
        name: "MOVING RAM",
        type: "moving-blocker",
        connectionId: "pipe-drive->gear-train",
        levels: ["boiler", "switchyard"],
        period: 30,
        start: 14,
        duration: 2.5,
        position: 0,
        path: [[386, 391], [440, 391], [496, 370]],
        collider: {
          type: "rect",
          x: 390,
          y: 370,
          width: 18,
          height: 20,
          jumpable: true,
          jumpClearance: 20,
          active: false,
        },
        active: false,
      },
      {
        id: "rotating-barrier",
        name: "ROTATING BARRIER",
        type: "rotating-barrier",
        connectionId: "pipe-generator->steam-generator",
        levels: ["boiler", "switchyard"],
        angle: 0,
        conductanceFactor: 1,
        visualPosition: { x: 549, y: 350 },
        active: false,
      },
      {
        id: "crossfeed-ram",
        name: "CROSSFEED RAM",
        type: "moving-blocker",
        connectionId: "pipe-crossfeed->pipe-header",
        levels: ["switchyard"],
        period: 22,
        start: 8,
        duration: 3,
        position: 0,
        path: [[610, 278], [650, 278]],
        collider: {
          type: "rect",
          x: 610,
          y: 268,
          width: 18,
          height: 20,
          jumpable: true,
          jumpClearance: 20,
          active: false,
        },
        active: false,
      },
      {
        id: "crossfeed-gate",
        name: "CROSSFEED GATE",
        type: "rotating-barrier",
        connectionId: "pipe-header->pipe-output",
        levels: ["switchyard"],
        angle: 0,
        conductanceFactor: 1,
        visualPosition: { x: 650, y: 315 },
        active: false,
      },
      {
        id: "pressure-leak",
        name: "PRESSURE LEAK",
        type: "pressure-leak",
        machineId: "pipe-output",
        levels: ["boiler", "switchyard"],
        period: 34,
        start: 19,
        duration: 3,
        leakRate: 4.5,
        active: false,
      },
      {
        id: "pipe-obstruction",
        name: "PIPE OBSTRUCTION",
        type: "pipe-obstruction",
        connectionId: "pipe-intake->valve-west",
        levels: ["boiler", "switchyard"],
        period: 38,
        start: 24,
        duration: 2.5,
        collider: {
          type: "rect",
          x: 348,
          y: 382,
          width: 12,
          height: 24,
          jumpable: true,
          jumpClearance: 24,
          active: false,
          obstacleType: "pipe-obstruction",
        },
        active: false,
      },
    ];
    this.incidents = [
      {
        id: "pressure-spike",
        name: "PRESSURE SPIKE",
        type: "pressure-spike",
        machineId: "pipe-header",
        levels: ["switchyard"],
        period: 24,
        start: 8,
        duration: 4,
        spike: 24,
        active: false,
      },
      {
        id: "crossfeed-leak",
        name: "PIPE BURST",
        type: "pressure-leak",
        machineId: "pipe-crossfeed",
        levels: ["switchyard"],
        period: 30,
        start: 13,
        duration: 5,
        leakRate: 5.5,
        active: false,
      },
      {
        id: "boiler-overheat",
        name: "BOILER OVERHEAT",
        type: "boiler-overheat",
        machineId: "boiler-central",
        levels: ["switchyard"],
        period: 32,
        start: 16,
        duration: 6,
        active: false,
      },
      {
        id: "generator-failure",
        name: "GENERATOR TRIP",
        type: "machine-failure",
        machineId: "steam-generator",
        levels: ["boiler", "switchyard"],
        period: 36,
        start: 20,
        duration: 5,
        active: false,
      },
      {
        id: "turbine-failure",
        name: "TURBINE INTERLOCK",
        type: "machine-failure",
        machineId: "output-turbine",
        levels: ["switchyard"],
        period: 28,
        start: 18,
        duration: 4,
        active: false,
      },
    ];
    this.hazardBlockerCollider = this.hazards.find(
      (hazard) => hazard.id === "moving-blocker",
    ).collider;
    this.hazardTime = 0;
    this.hazardsEnabled = true;
    this.levelId = "boiler";
    this.reset();
  }

  configureConnections(definitions) {
    this.connections = definitions.map((connection) => ({
      ...connection,
      id: `${connection.from}->${connection.to}`,
      conductance: connection.conductance || 0.75,
      flowRate: 0,
    }));
  }

  reset() {
    this.levelId = "boiler";
    this.configureConnections(this.baseConnections);
    this.machines = [
      new BoilerMachine({
        id: "boiler-west", name: "BOILER A", x: 215, y: 334, hitRadius: 80,
        colliders: [{ type: "rect", x: 128, y: 229, width: 174, height: 207 }],
      }),
      new BoilerMachine({
        id: "boiler-east", name: "BOILER B", x: 825, y: 334, hitRadius: 82,
        colliders: [{ type: "rect", x: 730, y: 232, width: 191, height: 204 }],
      }),
      new PressurePipe({
        id: "pipe-intake", name: "INTAKE PIPE", x: 342, y: 394, hitRadius: 16,
        colliders: [{ type: "rect", x: 302, y: 386, width: 84, height: 16, jumpable: true, jumpClearance: 20 }],
      }),
      new PressureValve({
        id: "valve-west", name: "INTAKE VALVE", x: 386, y: 391, hitRadius: 28,
        colliders: [{ type: "circle", x: 386, y: 391, radius: 15, jumpable: true, jumpClearance: 21 }],
      }),
      new PressurePipe({
        id: "pipe-drive", name: "DRIVE PIPE", x: 432, y: 380, hitRadius: 14,
        colliders: [
          { type: "rect", x: 386, y: 384, width: 56, height: 14, jumpable: true, jumpClearance: 18 },
          { type: "rect", x: 433, y: 370, width: 14, height: 24, jumpable: true, jumpClearance: 18 },
          { type: "rect", x: 440, y: 363, width: 56, height: 14, jumpable: true, jumpClearance: 18 },
        ],
      }),
      new GearTrain({
        id: "gear-train", name: "GEAR TRAIN", x: 496, y: 349, hitRadius: 42,
        colliders: [
          { type: "circle", x: 496, y: 349, radius: 43 },
          { type: "circle", x: 454, y: 390, radius: 23 },
          { type: "circle", x: 555, y: 391, radius: 20 },
        ],
      }),
      new PressurePipe({
        id: "pipe-generator", name: "GENERATOR PIPE", x: 549, y: 350, hitRadius: 13,
        colliders: [{ type: "rect", x: 536, y: 344, width: 29, height: 12, jumpable: true, jumpClearance: 18 }],
      }),
      new SteamGenerator({
        id: "steam-generator", name: "STEAM GEN", x: 605, y: 350, hitRadius: 34,
        colliders: [{ type: "rect", x: 566, y: 287, width: 77, height: 145 }],
      }),
      new PressurePipe({
        id: "pipe-output", name: "OUTPUT PIPE", x: 651, y: 370, hitRadius: 12,
        colliders: [{ type: "rect", x: 644, y: 344, width: 17, height: 48, jumpable: true, jumpClearance: 18 }],
      }),
      new PressurePipe({
        id: "pipe-bypass", name: "BYPASS PIPE", x: 741, y: 400, hitRadius: 15,
        colliders: [{ type: "rect", x: 696, y: 393, width: 38, height: 14, jumpable: true, jumpClearance: 18 }],
      }),
      new PressureValve({
        id: "valve-east", name: "OUTPUT VALVE", x: 696, y: 386, hitRadius: 26,
        colliders: [{ type: "circle", x: 696, y: 386, radius: 18, jumpable: true, jumpClearance: 21 }],
      }),
      new PressurePipe({
        id: "pipe-turbine", name: "TURBINE PIPE", x: 696, y: 357, hitRadius: 12,
        colliders: [{ type: "rect", x: 690, y: 340, width: 12, height: 46, jumpable: true, jumpClearance: 18 }],
      }),
      new OutputTurbine({
        id: "output-turbine", name: "TURBINE", x: 682, y: 340, hitRadius: 36,
        colliders: [{ type: "rect", x: 650, y: 296, width: 72, height: 134 }],
      }),
    ];
    this.byId = new Map(this.machines.map((machine) => [machine.id, machine]));
    this.colliders = [
      ...this.machines.flatMap((machine) => machine.colliders),
      ...this.hazards
        .filter((hazard) => hazard.collider)
        .map((hazard) => hazard.collider),
      { type: "rect", x: 0, y: 435, width: 960, height: 14,
        jumpable: true, jumpClearance: 24, obstacleType: "platform" },
      { type: "rect", x: 112, y: 516, width: 736, height: 14,
        jumpable: true, jumpClearance: 24, obstacleType: "platform" },
    ];
    this.hazardTime = 0;
    this.updateHazards(0);
    for (const incident of this.incidents) {
      incident.active = false;
    }
  }

  configureSwitchyard() {
    this.levelId = "switchyard";
    this.machines.push(
      new BoilerMachine({
        id: "boiler-central", name: "BOILER C", x: 480, y: 194, hitRadius: 44,
        colliders: [{ type: "rect", x: 430, y: 143, width: 100, height: 105 }],
      }),
      new PressurePipe({
        id: "pipe-reserve", name: "RESERVE PIPE", x: 480, y: 258, hitRadius: 15,
        colliders: [{ type: "rect", x: 474, y: 246, width: 12, height: 25, jumpable: true, jumpClearance: 20 }],
      }),
      new PressureValve({
        id: "valve-reserve", name: "CROSSFEED VALVE", x: 480, y: 278, hitRadius: 27,
        colliders: [{ type: "circle", x: 480, y: 278, radius: 14, jumpable: true, jumpClearance: 20 }],
      }),
      new PressurePipe({
        id: "pipe-crossfeed", name: "CROSSFEED PIPE", x: 555, y: 278, hitRadius: 17,
        colliders: [{ type: "rect", x: 489, y: 272, width: 122, height: 12, jumpable: true, jumpClearance: 18 }],
      }),
      new PressurePipe({
        id: "pipe-header", name: "HIGH-PRESSURE HEADER", x: 650, y: 315, hitRadius: 16,
        colliders: [{ type: "rect", x: 644, y: 278, width: 12, height: 72, jumpable: true, jumpClearance: 18 }],
      }),
    );
    this.byId = new Map(this.machines.map((machine) => [machine.id, machine]));
    this.colliders = [
      ...this.machines.flatMap((machine) => machine.colliders),
      ...this.hazards
        .filter((hazard) => hazard.collider)
        .map((hazard) => hazard.collider),
      { type: "rect", x: 0, y: 435, width: 960, height: 14,
        jumpable: true, jumpClearance: 24, obstacleType: "platform" },
      { type: "rect", x: 112, y: 516, width: 736, height: 14,
        jumpable: true, jumpClearance: 24, obstacleType: "platform" },
    ];
    this.configureConnections([
      ...this.baseConnections,
      { from: "boiler-central", to: "pipe-reserve", efficiency: 1 },
      { from: "pipe-reserve", to: "valve-reserve", efficiency: 1 },
      { from: "valve-reserve", to: "pipe-crossfeed", efficiency: 1 },
      { from: "pipe-crossfeed", to: "pipe-header", efficiency: 0.92 },
      { from: "pipe-header", to: "pipe-output", efficiency: 0.9 },
    ]);
    for (const machineId of ["gear-train", "steam-generator", "output-turbine"]) {
      this.byId.get(machineId).enabled = false;
    }
    this.byId.get("boiler-central").enabled = true;
    this.byId.get("boiler-central").thermalLoad = 1;
    this.byId.get("boiler-central").pressure = 96;
    this.byId.get("valve-reserve").position = 2;
    this.byId.get("valve-reserve").enabled = true;
    this.byId.get("valve-reserve").angle = Math.PI / 2;
    this.byId.get("valve-east").position = 1;
    this.byId.get("valve-east").enabled = true;
    this.byId.get("valve-east").angle = Math.PI / 4;
    this.update(0);
  }

  configureFoundryTutorial() {
    this.levelId = "foundry";
    this.machines = [
      new BoilerMachine({
        id: "boiler-west", name: "BOILER", x: 215, y: 334, hitRadius: 80,
        colliders: [{ type: "rect", x: 128, y: 229, width: 174, height: 207 }],
      }),
      new PressurePipe({
        id: "pipe-intake", name: "PIPE", x: 365, y: 394, hitRadius: 18,
        colliders: [{ type: "rect", x: 302, y: 386, width: 168, height: 16, jumpable: true, jumpClearance: 20 }],
      }),
      new PressureValve({
        id: "valve-west", name: "INTAKE VALVE", x: 470, y: 394, hitRadius: 28,
        colliders: [{ type: "circle", x: 470, y: 394, radius: 15, jumpable: true, jumpClearance: 21 }],
      }),
      new OutputTurbine({
        id: "output-turbine", name: "TURBINE", x: 682, y: 340, hitRadius: 36,
        colliders: [{ type: "rect", x: 650, y: 296, width: 72, height: 134 }],
      }),
    ];
    this.byId = new Map(this.machines.map((machine) => [machine.id, machine]));
    this.colliders = [
      ...this.machines.flatMap((machine) => machine.colliders),
      { type: "rect", x: 0, y: 435, width: 960, height: 14,
        jumpable: true, jumpClearance: 24, obstacleType: "platform" },
      { type: "rect", x: 112, y: 516, width: 736, height: 14,
        jumpable: true, jumpClearance: 24, obstacleType: "platform" },
    ];
    this.configureConnections([
      { from: "boiler-west", to: "pipe-intake", efficiency: 1 },
      { from: "pipe-intake", to: "valve-west", efficiency: 1 },
      { from: "valve-west", to: "output-turbine", efficiency: 1 },
    ]);
    this.byId.get("output-turbine").enabled = false;
    this.update(0);
  }

  setHazardsEnabled(enabled, levelId = this.levelId) {
    this.hazardsEnabled = enabled;
    this.levelId = levelId;
    this.updateHazards(0);
  }

  update(deltaSeconds) {
    this.updateHazards(deltaSeconds);
    const pressureChanges = new Map(this.machines.map((machine) => [machine.id, 0]));
    const incomingPressure = new Map(
      this.machines.map((machine) => [machine.id, { weighted: 0, flow: 0 }]),
    );
    for (const machine of this.machines) {
      machine.incomingFlow = 0;
      machine.outgoingFlow = 0;
    }

    for (const connection of this.connections) {
      const source = this.byId.get(connection.from);
      const target = this.byId.get(connection.to);
      connection.flowRate = 0;
      if (!this.isConnectionValid(connection, source, target)) {
        continue;
      }
      if (!this.isConnectionOpen(source, target) || this.isHazardConnectionBlocked(connection)) {
        continue;
      }

      let valveConductance = 1;
      for (const endpoint of [source, target]) {
        if (endpoint.kind === "valve") {
          valveConductance *= Math.sqrt(endpoint.position / 2);
        }
      }
      const pressureDifference = source.outputPressure - target.pressure;
      if (pressureDifference <= 0) {
        continue;
      }
      const hazardConductance = this.getHazardConductance(connection);
      const flowRate =
        pressureDifference * connection.conductance * valveConductance * hazardConductance;
      connection.flowRate = flowRate;
      if (flowRate <= 0) {
        continue;
      }

      source.outgoingFlow += flowRate;
      target.incomingFlow += flowRate;
      const incoming = incomingPressure.get(target.id);
      incoming.weighted += source.outputPressure * flowRate;
      incoming.flow += flowRate;
      const transfer = flowRate * deltaSeconds;
      if (transfer === 0) {
        continue;
      }

      pressureChanges.set(
        source.id,
        pressureChanges.get(source.id) - transfer / source.pressureCapacity,
      );
      pressureChanges.set(
        target.id,
        pressureChanges.get(target.id) +
          transfer * connection.efficiency / target.pressureCapacity,
      );
    }

    for (const machine of this.machines) {
      const pressureChange = pressureChanges.get(machine.id);
      const hazardLeakRate = this.hazards.reduce(
        (rate, hazard) => rate +
          (hazard.active && hazard.type === "pressure-leak" &&
            hazard.machineId === machine.id ? hazard.leakRate : 0),
        0,
      ) + this.incidents.reduce(
        (rate, incident) => rate +
          (incident.active && incident.type === "pressure-leak" &&
            incident.machineId === machine.id ? incident.leakRate : 0),
        0,
      );
      machine.pressure = Math.max(
        0,
        Math.min(
          MAX_STEAM_PRESSURE,
          machine.pressure + pressureChange - hazardLeakRate * deltaSeconds,
        ),
      );
      const incoming = incomingPressure.get(machine.id);
      const input = incoming.flow > 0 ? incoming.weighted / incoming.flow : 0;
      if (machine.failed) {
        machine.outputPressure = 0;
        machine.rpm = 0;
        machine.powerOutput = 0;
      } else {
        machine.update(deltaSeconds, input);
      }
    }
  }

  updateHazards(deltaSeconds) {
    this.hazardTime += deltaSeconds;
    for (const machine of this.machines) {
      machine.hazardWarnings = [];
    }

    if (!this.hazardsEnabled) {
      for (const hazard of this.hazards) {
        hazard.active = false;
        if (hazard.collider) {
          hazard.collider.active = false;
        }
      }
      for (const incident of this.incidents) {
        incident.active = false;
        const target = this.byId.get(incident.machineId);
        if (target) {
          target.failed = false;
          target.overheating = false;
        }
      }
      return;
    }

    for (const hazard of this.hazards) {
      if (hazard.levels && !hazard.levels.includes(this.levelId)) {
        hazard.active = false;
        if (hazard.collider) {
          hazard.collider.active = false;
        }
        continue;
      }

      if (hazard.type === "moving-blocker") {
        const phase = this.hazardTime % hazard.period;
        hazard.active = phase >= hazard.start && phase < hazard.start + hazard.duration;
        hazard.position = (Math.sin(this.hazardTime * 0.8) + 1) / 2;
        const pathLength = hazard.path.slice(1).reduce((length, point, index) => {
          const previous = hazard.path[index];
          return length + Math.hypot(point[0] - previous[0], point[1] - previous[1]);
        }, 0);
        let distance = hazard.position * pathLength;
        let x = hazard.path[0][0];
        let y = hazard.path[0][1];
        for (let index = 1; index < hazard.path.length; index += 1) {
          const previous = hazard.path[index - 1];
          const point = hazard.path[index];
          const segmentLength = Math.hypot(point[0] - previous[0], point[1] - previous[1]);
          if (distance <= segmentLength) {
            const progress = segmentLength === 0 ? 0 : distance / segmentLength;
            x = previous[0] + (point[0] - previous[0]) * progress;
            y = previous[1] + (point[1] - previous[1]) * progress;
            break;
          }
          distance -= segmentLength;
        }
        hazard.collider.x = x - hazard.collider.width / 2;
        hazard.collider.y = y - hazard.collider.height / 2;
        hazard.collider.active = hazard.active;
      } else if (hazard.type === "rotating-barrier") {
        hazard.angle = (this.hazardTime * 2.4) % (Math.PI * 2);
        hazard.conductanceFactor = 0.15 + 0.85 * Math.abs(Math.cos(hazard.angle));
        hazard.active = hazard.conductanceFactor < 0.45;
      } else {
        const phase = this.hazardTime % hazard.period;
        hazard.active = phase >= hazard.start && phase < hazard.start + hazard.duration;
        if (hazard.collider) {
          hazard.collider.active = hazard.active;
        }
      }

      if (!hazard.active) {
        continue;
      }
      if (hazard.machineId) {
        this.byId.get(hazard.machineId)?.hazardWarnings.push(hazard.name);
      } else {
        const connection = this.connections.find(
          (candidate) => candidate.id === hazard.connectionId,
        );
        if (connection) {
          this.byId.get(connection.from)?.hazardWarnings.push(hazard.name);
          this.byId.get(connection.to)?.hazardWarnings.push(hazard.name);
        }
      }
    }

    for (const incident of this.incidents) {
      if (incident.levels && !incident.levels.includes(this.levelId)) {
        incident.active = false;
        continue;
      }
      const phase = this.hazardTime % incident.period;
      incident.active = phase >= incident.start &&
        phase < incident.start + incident.duration;
      const target = this.byId.get(incident.machineId);
      if (!target) {
        continue;
      }

      if (incident.type === "pressure-leak") {
        if (incident.active) {
          target.pressure = Math.max(
            0,
            target.pressure - incident.leakRate * deltaSeconds,
          );
        }
      } else if (incident.type === "pressure-spike") {
        if (incident.active) {
          target.pressure = Math.min(
            MAX_STEAM_PRESSURE,
            target.pressure + incident.spike * deltaSeconds,
          );
        }
      } else if (incident.type === "boiler-overheat") {
        target.overheating = incident.active;
        if (incident.active) {
          target.temperature = Math.max(target.temperature, 260);
          target.pressure = Math.max(
            0,
            target.pressure - 2.5 * deltaSeconds,
          );
        }
      } else if (incident.type === "machine-failure") {
        target.failed = incident.active;
        if (incident.active) {
          target.outputPressure = 0;
        }
      }

      if (incident.active) {
        target.hazardWarnings.push(incident.name);
      }
    }
  }

  isHazardConnectionBlocked(connection) {
    return this.hazards.some((hazard) =>
      hazard.active &&
      hazard.connectionId === connection.id &&
      (hazard.type === "moving-blocker" || hazard.type === "pipe-obstruction"));
  }

  getHazardConductance(connection) {
    return this.hazards.reduce((factor, hazard) =>
      hazard.active &&
      hazard.type === "rotating-barrier" &&
      hazard.connectionId === connection.id
        ? factor * hazard.conductanceFactor
        : factor, 1);
  }

  isConnectionValid(connection, source, target) {
    const sourcePorts = source && PRESSURE_PORTS[source.kind];
    const targetPorts = target && PRESSURE_PORTS[target.kind];
    return Boolean(
      source &&
      target &&
      source !== target &&
      sourcePorts &&
      sourcePorts.output &&
      targetPorts &&
      targetPorts.input &&
      Number.isFinite(connection.conductance) &&
      connection.conductance > 0 &&
      Number.isFinite(connection.efficiency) &&
      connection.efficiency > 0 &&
      connection.efficiency <= 1,
    );
  }

  isConnectionOpen(source, target) {
    if (!source || !target) {
      return false;
    }
    for (const machine of [source, target]) {
      if (machine.failed) {
        return false;
      }
      if (machine.kind === "pressure-pipe" && !machine.enabled) {
        return false;
      }
      if (machine.kind === "valve" && machine.position === 0) {
        return false;
      }
      if (["gear-train", "steam-generator", "output-turbine"].includes(machine.kind) &&
        !machine.enabled) {
        return false;
      }
    }
    return true;
  }

  getPressureEnvironment() {
    const pressures = this.machines
      .filter((machine) => machine.pressureCondition !== "isolated")
      .map((machine) => machine.pressure);
    if (pressures.length === 0) {
      return { minPressure: 0, maxPressure: 0, averagePressure: 0 };
    }
    return {
      minPressure: Math.min(...pressures),
      maxPressure: Math.max(...pressures),
      averagePressure: pressures.reduce((total, pressure) => total + pressure, 0) /
        pressures.length,
    };
  }

  getPressureSafetyReport() {
    const connected = new Set();
    const pending = this.machines.filter(
      (machine) => machine.kind === "boiler" && machine.enabled,
    );
    for (const boiler of pending) {
      connected.add(boiler.id);
    }

    while (pending.length > 0) {
      const source = pending.shift();
      for (const connection of this.connections) {
        if (connection.from !== source.id) {
          continue;
        }
        const target = this.byId.get(connection.to);
        if (!this.isConnectionValid(connection, source, target) ||
          !this.isConnectionOpen(source, target) ||
          this.isHazardConnectionBlocked(connection) ||
          connected.has(target.id)) {
          continue;
        }
        connected.add(target.id);
        pending.push(target);
      }
    }

    const pressureWarnings = [];
    const isolatedMachines = [];
    for (const machine of this.machines) {
      if (!connected.has(machine.id)) {
        machine.pressureCondition = "isolated";
        isolatedMachines.push(machine);
        continue;
      }

      const maxPressure = machine.kind === "boiler"
        ? MAX_STEAM_PRESSURE
        : MAX_SAFE_PRESSURE;
      if (machine.pressure < MIN_SAFE_PRESSURE) {
        machine.pressureCondition = "low";
      } else if (machine.pressure > maxPressure) {
        machine.pressureCondition = "high";
      } else {
        machine.pressureCondition = "safe";
      }
      if (machine.pressureCondition !== "safe") {
        pressureWarnings.push(machine);
      }
    }

    return {
      connectedCount: connected.size,
      totalMachines: this.machines.length,
      isolatedMachines,
      pressureWarnings,
      activeHazards: [
        ...this.hazards.filter((hazard) => hazard.active),
        ...this.incidents.filter((incident) => incident.active),
      ],
      isSafe: connected.size === this.machines.length && pressureWarnings.length === 0,
    };
  }

  getDependencyImpact(machineId) {
    const machine = this.byId.get(machineId);
    if (!machine) {
      throw new Error(`Unknown machine "${machineId}".`);
    }

    const collect = (reverse) => {
      const visited = new Set([machine.id]);
      const pending = [machine];
      while (pending.length > 0) {
        const current = pending.shift();
        for (const connection of this.connections) {
          const from = reverse ? connection.to : connection.from;
          const to = reverse ? connection.from : connection.to;
          if (from !== current.id) {
            continue;
          }
          const source = this.byId.get(connection.from);
          const target = this.byId.get(connection.to);
          const next = this.byId.get(to);
          if (!this.isConnectionValid(connection, source, target) ||
            !next || visited.has(next.id)) {
            continue;
          }
          visited.add(next.id);
          pending.push(next);
        }
      }
      return this.machines.filter((candidate) =>
        candidate.id !== machine.id && visited.has(candidate.id));
    };

    return {
      upstream: collect(true),
      downstream: collect(false),
    };
  }

  hitTest(x, y) {
    return this.machines
      .map((machine) => ({
        machine,
        distance: Math.hypot(x - machine.x, y - machine.y),
      }))
      .filter(({ machine, distance }) => distance <= machine.hitRadius)
      .sort((left, right) => left.distance - right.distance)[0]?.machine ?? null;
  }

  getNearbyMachine(x, y) {
    return this.machines
      .map((machine) => ({
        machine,
        distance: Math.hypot(x - machine.x, y - machine.y),
      }))
      .filter(({ machine, distance }) => distance <= machine.hitRadius + 24)
      .sort((left, right) => left.distance - right.distance)[0]?.machine ?? null;
  }

  getNearbyValve(x, y) {
    return this.machines
      .filter((machine) => machine.kind === "valve")
      .map((machine) => ({
        machine,
        distance: Math.hypot(x - machine.x, y - machine.y),
      }))
      .filter(({ machine, distance }) => distance <= machine.hitRadius + 24)
      .sort((left, right) => left.distance - right.distance)[0]?.machine ?? null;
  }

  restoreMachineSnapshot(state) {
    const machine = this.byId.get(state.id);
    if (!machine || !Number.isFinite(state.position?.x) ||
      !Number.isFinite(state.position?.y) || !Number.isFinite(state.rotation) ||
      typeof state.activation !== "boolean" ||
      !Number.isFinite(state.inputPressure) || !Number.isFinite(state.outputPressure)) {
      throw new Error(`Invalid machine snapshot entry "${state.id}".`);
    }
    this.applyMachineSnapshot(machine, state);
  }

  restoreSnapshot(states) {
    if (states.length !== this.machines.length) {
      throw new Error("Cannot restore an incomplete machine snapshot.");
    }

    const restoredIds = new Set();
    for (const state of states) {
      const machine = this.byId.get(state.id);
      if (!machine || restoredIds.has(state.id) ||
        !Number.isFinite(state.position?.x) || !Number.isFinite(state.position?.y) ||
        !Number.isFinite(state.rotation) || typeof state.activation !== "boolean" ||
        !Number.isFinite(state.inputPressure) || !Number.isFinite(state.outputPressure)) {
        throw new Error(`Invalid machine snapshot entry "${state.id}".`);
      }
      restoredIds.add(machine.id);
    }

    if (restoredIds.size !== this.machines.length) {
      throw new Error("Machine snapshot does not match the current network.");
    }

    for (const state of states) {
      const machine = this.byId.get(state.id);
      this.applyMachineSnapshot(machine, state);
    }
    this.update(0);
  }

  applyMachineSnapshot(machine, state) {
    machine.x = state.position.x;
    machine.y = state.position.y;
    machine.enabled = state.activation;
    machine.failed = false;
    if (machine.kind === "boiler") {
      machine.overheating = false;
    }
    machine.inputPressure = state.inputPressure;
    machine.outputPressure = state.outputPressure;
    if ("angle" in machine) {
      machine.angle = state.rotation;
    }
    if (machine.kind === "valve") {
      machine.position = state.valvePosition;
    }
    machine.pressure = state.pressure;
    if (machine.kind === "boiler") {
      machine.thermalLoad = state.thermalLoad;
    }
    if ("rpm" in machine) {
      machine.rpm = state.rpm;
    }
    if ("powerOutput" in machine) {
      machine.powerOutput = state.powerOutput;
    }
  }
}

class MachineHistory {
  constructor(capacity = 240) {
    this.capacity = capacity;
    this.objectActionCapacity = 40;
    this.reset();
  }

  reset() {
    this.entries = [];
    this.nextId = 1;
    this.nextObjectActionId = 1;
    this.selectedId = null;
    this.objectActions = new Map();
  }

  clearObjectActions() {
    this.objectActions.clear();
  }

  snapshotMachine(machine) {
    return {
      id: machine.id,
      name: machine.name,
      kind: machine.kind,
      position: { x: machine.x, y: machine.y },
      rotation: typeof machine.angle === "number" ? machine.angle : 0,
      activation: machine.enabled,
      failed: Boolean(machine.failed),
      state: machine.status,
      pressure: typeof machine.pressure === "number"
        ? machine.pressure
        : machine.outputPressure,
      inputPressure: machine.inputPressure,
      outputPressure: machine.outputPressure,
      valvePosition: machine.kind === "valve" ? machine.position : null,
      thermalLoad: typeof machine.thermalLoad === "number" ? machine.thermalLoad : null,
      rpm: typeof machine.rpm === "number" ? machine.rpm : null,
      powerOutput: typeof machine.powerOutput === "number" ? machine.powerOutput : null,
    };
  }

  snapshot(network, elapsedSeconds) {
    return {
      elapsedSeconds,
      machines: network.machines.map((machine) => this.snapshotMachine(machine)),
    };
  }

  recordObjectAction(previousState, label, elapsedSeconds) {
    const history = this.objectActions.get(previousState.id) ?? [];
    history.push({
      id: this.nextObjectActionId,
      elapsedSeconds,
      state: previousState,
      label,
    });
    this.nextObjectActionId += 1;
    if (history.length > this.objectActionCapacity) {
      history.shift();
    }
    this.objectActions.set(previousState.id, history);
  }

  getObjectActions(machineId) {
    return this.objectActions.get(machineId) ?? [];
  }

  rewindObjectAction(network, machineId) {
    const history = this.objectActions.get(machineId);
    if (!history || history.length === 0) {
      return null;
    }
    return this.rewindObjectActionAt(network, machineId, history.length - 1);
  }

  rewindObjectActionAt(network, machineId, index) {
    const history = this.objectActions.get(machineId);
    if (!history || !Number.isInteger(index) || index < 0 || index >= history.length) {
      return null;
    }
    const previousAction = history[index];
    network.restoreMachineSnapshot(previousAction.state);
    history.splice(index);
    return { label: previousAction.label, remaining: history.length };
  }

  getObjectActionCount(machineId) {
    return this.objectActions.get(machineId)?.length ?? 0;
  }

  getLastObjectAction(machineId) {
    const history = this.objectActions.get(machineId);
    return history?.[history.length - 1] ?? null;
  }

  record(network, elapsedSeconds, label) {
    return this.recordSnapshot(this.snapshot(network, elapsedSeconds), label);
  }

  recordSnapshot(snapshot, label) {
    const entry = {
      id: this.nextId,
      elapsedSeconds: snapshot.elapsedSeconds,
      recordedAt: new Date().toISOString(),
      label,
      machines: snapshot.machines,
    };
    this.nextId += 1;
    this.entries.push(entry);
    if (this.entries.length > this.capacity) {
      this.entries.shift();
    }
    this.selectedId = entry.id;
    return entry;
  }

  select(id) {
    const entry = this.entries.find((candidate) => candidate.id === id);
    if (!entry) {
      throw new Error(`History snapshot "${id}" is no longer available.`);
    }
    this.selectedId = id;
    return entry;
  }

  branchFrom(id) {
    const index = this.entries.findIndex((entry) => entry.id === id);
    if (index < 0) {
      throw new Error(`History snapshot "${id}" is no longer available.`);
    }
    this.entries = this.entries.slice(0, index + 1);
    this.selectedId = id;
    return this.entries[index];
  }

  static machineChanged(before, after, machineId) {
    const previousState = before.machines.find((machine) => machine.id === machineId);
    const nextState = after.machines.find((machine) => machine.id === machineId);
    return JSON.stringify(previousState) !== JSON.stringify(nextState);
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

  render(context, network, hoveredMachineId) {
    this.drawRoom(context);
    this.drawMasonry(context);
    this.drawSupports(context);
    this.drawLights(context);
    this.drawPipe(context, [[0, 136], [186, 136], [186, 220]], 17);
    this.drawPipe(context, [[90, 0], [90, 90], [313, 90], [313, 242]], 13);
    this.drawPipe(context, [[394, 0], [394, 120], [612, 120], [612, 224]], 19);
    this.drawPipe(context, [[960, 118], [822, 118], [822, 218]], 18);
    if (network.levelId === "foundry") {
      this.drawPipe(context, [[302, 394], [470, 394], [620, 394], [620, 350], [650, 350]], 12);
    } else {
      this.drawPipe(context, [[0, 352], [132, 352], [132, 394], [354, 394]], 14);
      this.drawPipe(context, [[960, 357], [855, 357], [855, 400], [698, 400]], 14);
      this.drawPipe(context, [[354, 394], [386, 394], [440, 394], [440, 370], [454, 370]], 10);
      this.drawPipe(context, [[536, 350], [563, 350]], 10);
      this.drawPipe(context, [[644, 350], [661, 350], [661, 386], [696, 386]], 11);
    }
    if (network.levelId === "switchyard") {
      this.drawPipe(context, [[480, 243], [480, 278]], 10);
      this.drawPipe(context, [[480, 278], [610, 278]], 11);
      this.drawPipe(context, [[610, 278], [650, 278], [650, 350]], 10);
    }
    this.drawPressureFlow(context, network);
    this.drawBoiler(context, 128, 229, 174, 207, network.byId.get("boiler-west"));
    if (network.levelId !== "foundry") {
      this.drawBoiler(context, 730, 232, 191, 204, network.byId.get("boiler-east"));
      if (network.levelId === "switchyard") {
        this.drawBoiler(context, 430, 143, 100, 105, network.byId.get("boiler-central"));
      }
      this.drawSteamGenerator(context, network.byId.get("steam-generator"));
    }
    this.drawTurbine(context, network.byId.get("output-turbine"));
    this.drawSteam(context);
    if (network.levelId === "foundry") {
      const valve = network.byId.get("valve-west");
      this.drawValve(context, valve.x, valve.y, 20, valve.angle, valve.enabled);
      this.drawStatusLamp(context, 365, 394, network.byId.get("pipe-intake").isOperating);
      this.drawGauge(context, 620, 307, 23, network.byId.get("output-turbine").inputPressure / 100);
    } else {
      this.drawMechanisms(context, network);
    }
    if (network.levelId === "switchyard") {
      this.drawValve(context, 480, 278, 17,
        network.byId.get("valve-reserve").angle,
        network.byId.get("valve-reserve").enabled);
      this.drawStatusLamp(context, 480, 258, network.byId.get("pipe-reserve").isOperating);
      this.drawStatusLamp(context, 555, 278, network.byId.get("pipe-crossfeed").isOperating);
      this.drawStatusLamp(context, 650, 315, network.byId.get("pipe-header").isOperating);
    }
    this.drawWalkways(context);
    this.drawForegroundPipes(context);
    this.drawNetworkIndicators(context, network);
    this.drawHazards(context, network);
    this.drawPressureWarnings(context, network);
    this.drawInteractionHighlight(context, network.byId.get(hoveredMachineId));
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

  drawBoiler(context, x, y, width, height, machine) {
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

    this.drawGauge(context, x + width / 2, y + 58, 25, machine.pressure / MAX_STEAM_PRESSURE);

    const fireX = x + width / 2;
    const fireY = y + height - 64;
    const pulse = machine.enabled ? 0.78 + Math.sin(this.time * 5 + x) * 0.15 : 0.12;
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
    context.fillText(machine.name, x + width / 2, y + height - 34);
    context.beginPath();
    context.arc(x + width - 18, y + 18, 3.2, 0, Math.PI * 2);
    context.fillStyle = machine.enabled ? "#a4bf70" : "#984f3c";
    context.shadowColor = context.fillStyle;
    context.shadowBlur = machine.enabled ? 8 : 2;
    context.fill();
    context.shadowBlur = 0;
    context.restore();
  }

  drawSteamGenerator(context, machine) {
    const x = 566;
    const y = 287;
    const width = 77;
    const height = 145;
    const housing = context.createLinearGradient(x, y, x + width, y);
    housing.addColorStop(0, "#171c1a");
    housing.addColorStop(0.24, "#676a60");
    housing.addColorStop(0.49, "#353b37");
    housing.addColorStop(0.78, "#77766b");
    housing.addColorStop(1, "#1a1f1d");
    context.fillStyle = housing;
    context.strokeStyle = "#141917";
    context.lineWidth = 4;
    context.beginPath();
    context.roundRect(x, y, width, height, 12);
    context.fill();
    context.stroke();

    for (let rib = 0; rib < 5; rib += 1) {
      const ribX = x + 8 + rib * 4;
      context.fillStyle = "rgb(16 20 18 / 48%)";
      context.fillRect(ribX, y + 16, 2, 38);
      context.fillStyle = "rgb(231 221 193 / 18%)";
      context.fillRect(ribX + 2, y + 16, 1, 38);
    }

    const centerX = x + width / 2;
    const centerY = y + 81;
    context.beginPath();
    context.arc(centerX, centerY, 28, 0, Math.PI * 2);
    context.fillStyle = "#151a18";
    context.fill();
    context.strokeStyle = "#b28b53";
    context.lineWidth = 3;
    context.stroke();
    context.save();
    context.translate(centerX, centerY);
    context.rotate(machine.angle);
    for (let coil = 0; coil < 8; coil += 1) {
      context.rotate(Math.PI / 4);
      context.fillStyle = machine.enabled ? "#c39a5d" : "#5c5b50";
      context.fillRect(4, -2, 17, 4);
      context.strokeStyle = "rgb(238 204 143 / 50%)";
      context.lineWidth = 1;
      context.strokeRect(4, -2, 17, 4);
    }
    context.beginPath();
    context.arc(0, 0, 7, 0, Math.PI * 2);
    context.fillStyle = "#d1b479";
    context.fill();
    context.restore();

    context.fillStyle = "#b9ad91";
    context.font = "7px monospace";
    context.textAlign = "center";
    context.fillText("STEAM DYNAMO", centerX, y + 126);
    this.drawStatusLamp(context, x + width - 11, y + 13, machine.isOperating);
  }

  drawTurbine(context, machine) {
    const x = 650;
    const y = 296;
    const width = 72;
    const height = 134;
    const caseMetal = context.createLinearGradient(x, y, x + width, y);
    caseMetal.addColorStop(0, "#181d1b");
    caseMetal.addColorStop(0.2, "#686b61");
    caseMetal.addColorStop(0.55, "#303632");
    caseMetal.addColorStop(0.82, "#7b796e");
    caseMetal.addColorStop(1, "#171c1a");
    context.fillStyle = caseMetal;
    context.strokeStyle = "#111514";
    context.lineWidth = 4;
    context.beginPath();
    context.roundRect(x, y, width, height, [15, 15, 5, 5]);
    context.fill();
    context.stroke();

    const centerX = x + width / 2;
    const centerY = y + 57;
    context.beginPath();
    context.arc(centerX, centerY, 31, 0, Math.PI * 2);
    context.fillStyle = "#171b19";
    context.fill();
    context.strokeStyle = "#958365";
    context.lineWidth = 3;
    context.stroke();
    context.save();
    context.translate(centerX, centerY);
    context.rotate(machine.angle);
    for (let blade = 0; blade < 6; blade += 1) {
      context.rotate(Math.PI / 3);
      context.beginPath();
      context.moveTo(5, -4);
      context.quadraticCurveTo(25, -13, 23, -2);
      context.lineTo(7, 4);
      context.closePath();
      context.fillStyle = machine.isOperating ? "#c8a05e" : "#696657";
      context.fill();
    }
    context.beginPath();
    context.arc(0, 0, 7, 0, Math.PI * 2);
    context.fillStyle = "#d0b77e";
    context.fill();
    context.restore();

    context.fillStyle = "#b9ad91";
    context.font = "7px monospace";
    context.textAlign = "center";
    context.fillText("OUTPUT / KW", centerX, y + 108);
    this.drawStatusLamp(context, x + width - 11, y + 13, machine.isOperating);
  }

  drawStatusLamp(context, x, y, active) {
    context.beginPath();
    context.arc(x, y, 3, 0, Math.PI * 2);
    context.fillStyle = active ? "#a7c77b" : "#975240";
    context.shadowColor = context.fillStyle;
    context.shadowBlur = active ? 9 : 2;
    context.fill();
    context.shadowBlur = 0;
  }

  drawPressureFlow(context, network) {
    const routes = network.levelId === "foundry"
      ? [
          { machine: "pipe-intake", points: [[302, 394], [470, 394]] },
          { machine: "valve-west", points: [[470, 394], [620, 394], [620, 350], [650, 350]] },
        ]
      : [
      { machine: "pipe-intake", points: [[302, 394], [354, 394], [386, 391]] },
      { machine: "pipe-drive", points: [[386, 391], [440, 391], [440, 370], [496, 370]] },
      { machine: "pipe-generator", points: [[496, 349], [536, 349], [563, 350]] },
      { machine: "pipe-output", points: [[605, 350], [644, 350], [661, 350], [661, 386], [696, 386]] },
      { machine: "pipe-bypass", points: [[730, 400], [696, 386]] },
      { machine: "pipe-turbine", points: [[696, 386], [696, 340], [682, 340]] },
    ];
    if (network.levelId === "switchyard") {
      routes.push(
        { machine: "pipe-reserve", points: [[480, 243], [480, 258]] },
        { machine: "pipe-crossfeed", points: [[480, 278], [610, 278]] },
        { machine: "pipe-header", points: [[610, 278], [650, 278], [650, 350]] },
      );
    }

    context.save();
    context.lineCap = "round";
    context.lineJoin = "round";
    context.setLineDash([3, 14]);
    context.lineDashOffset = -this.time * 36;
    for (const route of routes) {
      const machine = network.byId.get(route.machine);
      if (!machine.isOperating) {
        continue;
      }
      context.beginPath();
      context.moveTo(route.points[0][0], route.points[0][1]);
      for (let index = 1; index < route.points.length; index += 1) {
        context.lineTo(route.points[index][0], route.points[index][1]);
      }
      context.strokeStyle = `rgba(238, 178, 89, ${Math.min(0.9, machine.outputPressure / 110)})`;
      context.lineWidth = 3;
      context.shadowColor = "#e3a342";
      context.shadowBlur = 8 + Math.min(18, machine.outputPressure * 0.12);
      context.stroke();
      const end = route.points[route.points.length - 1];
      const previous = route.points[route.points.length - 2];
      context.save();
      context.translate(end[0], end[1]);
      context.rotate(Math.atan2(end[1] - previous[1], end[0] - previous[0]));
      context.beginPath();
      context.moveTo(5, 0);
      context.lineTo(-3, -3);
      context.lineTo(-3, 3);
      context.closePath();
      context.fillStyle = context.strokeStyle;
      context.fill();
      context.restore();
    }
    context.restore();
  }

  drawNetworkIndicators(context, network) {
    const indicators = network.levelId === "foundry"
      ? [{ id: "pipe-intake", x: 365, y: 394 }]
      : [
      { id: "pipe-intake", x: 342, y: 394 },
      { id: "pipe-drive", x: 432, y: 380 },
      { id: "pipe-generator", x: 549, y: 350 },
      { id: "pipe-output", x: 651, y: 370 },
      { id: "pipe-bypass", x: 741, y: 400 },
      { id: "pipe-turbine", x: 696, y: 357 },
    ];
    if (network.levelId === "switchyard") {
      indicators.push(
        { id: "pipe-reserve", x: 480, y: 258 },
        { id: "pipe-crossfeed", x: 555, y: 278 },
        { id: "pipe-header", x: 650, y: 315 },
      );
    }
    for (const indicator of indicators) {
      const machine = network.byId.get(indicator.id);
      this.drawStatusLamp(context, indicator.x, indicator.y, machine.isOperating);
    }
  }

  drawHazards(context, network) {
    if (!network.hazardsEnabled) {
      return;
    }
    for (const blocker of network.hazards.filter((hazard) =>
      hazard.type === "moving-blocker")) {
      const blockerX = blocker.collider.x + blocker.collider.width / 2;
      const blockerY = blocker.collider.y + blocker.collider.height / 2;
      context.save();
      context.translate(blockerX, blockerY);
      const blockerMetal = context.createLinearGradient(-9, 0, 9, 0);
      blockerMetal.addColorStop(0, "#222825");
      blockerMetal.addColorStop(0.5, "#a18a62");
      blockerMetal.addColorStop(1, "#272d2a");
      context.fillStyle = blockerMetal;
      context.strokeStyle = blocker.active ? "#dc6045" : "#84724f";
      context.lineWidth = 2;
      context.fillRect(-9, -10, 18, 20);
      context.strokeRect(-9, -10, 18, 20);
      context.fillStyle = blocker.active ? "#f56b4c" : "#d4ad65";
      context.fillRect(-2, -12, 4, 24);
      context.restore();
    }

    for (const barrier of network.hazards.filter((hazard) =>
      hazard.type === "rotating-barrier")) {
      context.save();
      context.translate(barrier.visualPosition.x, barrier.visualPosition.y);
      context.rotate(barrier.angle);
      context.fillStyle = "#252b27";
      context.strokeStyle = barrier.active ? "#df5f43" : "#ad8d58";
      context.lineWidth = 2;
      context.beginPath();
      context.roundRect(-17, -3, 34, 6, 2);
      context.fill();
      context.stroke();
      context.beginPath();
      context.arc(0, 0, 6, 0, Math.PI * 2);
      context.fillStyle = "#d1b479";
      context.fill();
      context.restore();
      context.beginPath();
      context.arc(barrier.visualPosition.x, barrier.visualPosition.y, 3, 0, Math.PI * 2);
      context.fillStyle = barrier.active ? "#e45f43" : "#91a267";
      context.fill();
    }

    const leak = network.hazards.find((hazard) => hazard.type === "pressure-leak");
    if (leak.active) {
      context.save();
      for (let index = 0; index < 5; index += 1) {
        const phase = (this.time * 0.9 + index * 0.19) % 1;
        const x = 651 + Math.sin(this.time * 3 + index) * (3 + phase * 7);
        const y = 370 - phase * 28;
        context.globalAlpha = (1 - phase) * 0.62;
        context.fillStyle = "#e7e0ce";
        context.beginPath();
        context.arc(x, y, 2 + phase * 3, 0, Math.PI * 2);
        context.fill();
      }
      context.restore();
    }

    const obstruction = network.hazards.find((hazard) => hazard.type === "pipe-obstruction");
    if (obstruction.active) {
      context.save();
      context.translate(354, 394);
      context.fillStyle = "#242925";
      context.strokeStyle = "#e15c42";
      context.lineWidth = 2;
      context.fillRect(-5, -12, 10, 24);
      context.strokeRect(-5, -12, 10, 24);
      context.fillStyle = "#efa057";
      context.fillRect(-3, -3, 6, 6);
      context.restore();
    }

    for (const incident of network.incidents.filter((item) =>
      item.active && (item.type === "pressure-leak" || item.type === "pressure-spike"))) {
      const source = network.byId.get(incident.machineId);
      if (!source) {
        continue;
      }
      context.save();
      for (let index = 0; index < 8; index += 1) {
        const phase = (this.time * 1.25 + index * 0.137) % 1;
        const drift = incident.type === "pressure-spike" ? 18 : 9;
        const x = source.x + Math.sin(this.time * 5 + index) * drift * phase;
        const y = source.y - phase * 34;
        context.globalAlpha = (1 - phase) * 0.72;
        context.fillStyle = incident.type === "pressure-spike"
          ? "#f3bd62"
          : "#ede7d4";
        context.shadowColor = context.fillStyle;
        context.shadowBlur = 8;
        context.beginPath();
        context.arc(x, y, 1.4 + phase * 2.4, 0, Math.PI * 2);
        context.fill();
      }
      context.restore();
    }
  }

  drawPressureWarnings(context, network) {
    for (const machine of network.machines) {
      if (machine.pressureCondition === "safe") {
        continue;
      }

      const color = machine.pressureCondition === "high" ? "#d65b43" : "#e2ad51";
      const offset = machine.kind === "boiler" ? 61 : Math.max(19, machine.hitRadius * 0.68);
      const x = machine.x + offset;
      const y = machine.y - offset;
      const pulse = 0.78 + (Math.sin(this.time * 5 + machine.x) + 1) * 0.11;
      context.save();
      context.globalAlpha = pulse;
      context.beginPath();
      context.moveTo(x, y - 9);
      context.lineTo(x + 9, y + 7);
      context.lineTo(x - 9, y + 7);
      context.closePath();
      context.fillStyle = color;
      context.strokeStyle = "#191b19";
      context.lineWidth = 2;
      context.fill();
      context.stroke();
      context.fillStyle = "#171916";
      context.font = "bold 11px monospace";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText("!", x, y + 1);
      context.restore();
    }
  }

  drawInteractionHighlight(context, machine) {
    if (!machine) {
      return;
    }
    const radius = machine.kind === "boiler" ? 45 : Math.min(machine.hitRadius, 32);
    context.save();
    context.beginPath();
    context.arc(machine.x, machine.y, radius, 0, Math.PI * 2);
    context.strokeStyle = "rgb(241 192 110 / 88%)";
    context.lineWidth = 2;
    context.setLineDash([5, 5]);
    context.stroke();
    context.setLineDash([]);
    context.fillStyle = "rgb(18 21 19 / 90%)";
    context.font = "9px monospace";
    context.textAlign = "center";
    context.fillText(machine.name, machine.x, machine.y - radius - 8);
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

  drawValve(context, x, y, radius, rotation, isOpen) {
    context.save();
    context.translate(x, y);
    context.rotate(rotation);
    context.strokeStyle = isOpen ? "#d4ad6d" : "#726b58";
    context.lineWidth = 3;
    context.beginPath();
    context.arc(0, 0, radius, 0, Math.PI * 2);
    context.stroke();
    context.strokeStyle = isOpen ? "#8c754f" : "#42453e";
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
    context.fillStyle = isOpen ? "#e1b56c" : "#92805d";
    context.fill();
    context.restore();
  }

  drawMechanisms(context, network) {
    const gears = network.byId.get("gear-train");
    const intake = network.byId.get("valve-west");
    const outlet = network.byId.get("valve-east");
    this.drawGear(context, 496, 349, 43, 12, gears.angle);
    this.drawGear(context, 454, 390, 23, 10, -gears.angle * 1.5);
    this.drawGear(context, 555, 391, 20, 10, -gears.angle * 1.7);
    this.drawGauge(context, 666, 198, 29, network.byId.get("output-turbine").inputPressure / 100);
    this.drawGauge(context, 340, 188, 21, gears.inputPressure / 100);
    this.drawValve(context, 386, 391, 20, intake.angle, intake.enabled);
    this.drawValve(context, 696, 386, 24, outlet.angle, outlet.enabled);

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
    this.victoryScreen = this.getElement("#victory-screen");
    this.victoryOutput = this.getElement("#victory-output");
    this.defeatScreen = this.getElement("#defeat-screen");
    this.defeatDetail = this.getElement("#defeat-detail");
    this.levelHud = this.getElement("#hud-level");
    this.screenFeedback = this.getElement("#screen-feedback");
    this.screenFeedbackLabel = this.getElement("#screen-feedback-label");
    this.hudPressureGauge = this.getElement("#pressure-gauge");
    this.hudPressure = this.getElement("#hud-pressure");
    this.hudPressureState = this.getElement("#hud-pressure-state");
    this.hudRewind = this.getElement("#hud-rewind");
    this.hudRewindFill = this.getElement("#hud-rewind-fill");
    this.hudSelected = this.getElement("#hud-selected");
    this.hudSelectedStatus = this.getElement("#hud-selected-status");
    this.hudTimer = this.getElement("#hud-timer");
    this.hudPuzzleFill = this.getElement("#hud-puzzle-fill");
    this.hudPuzzle = this.getElement("#hud-puzzle");
    this.hudWarningCard = this.getElement("#hud-warning-card");
    this.hudWarning = this.getElement("#hud-warning");
    this.levelDescription = this.getElement("#level-description");
    this.levelGuide = this.getElement("#level-guide");
    this.levelGuidePhase = this.getElement("#level-guide-phase");
    this.levelGuideTitle = this.getElement("#level-guide-title");
    this.levelGuideInstruction = this.getElement("#level-guide-instruction");
    this.levelGuideStatus = this.getElement("#level-guide-status");
    this.selectedLevelId = "foundry";
    this.completedLevels = new Set();
    try {
      const saved = JSON.parse(localStorage.getItem("rewind-steam-completed") || "[]");
      if (Array.isArray(saved)) {
        for (const levelId of saved) {
          if (LEVELS[levelId]) {
            this.completedLevels.add(levelId);
          }
        }
      }
    } catch (error) {
      console.warn("Could not read completed level progress.", error);
    }
    this.foundryTutorial = {
      enabled: false,
      step: 0,
      rewindDemonstrated: false,
    };
    this.input = new Input(canvas);
    this.objects = new ObjectManager();
    this.machineNetwork = new MachineNetwork();
    this.machineHistory = new MachineHistory();
    this.machineDock = this.getElement("#machine-dock");
    this.machineControls = this.getElement("#machine-controls");
    this.networkOutput = this.getElement("#network-output");
    this.rewindEnergyMeter = this.getElement("#rewind-energy-meter");
    this.rewindEnergyOutput = this.getElement("#rewind-energy-output");
    this.resourceFeedback = this.getElement("#resource-feedback");
    this.rewindEnergy = REWIND_ENERGY_CAPACITY;
    this.pressureSafetyOutput = this.getElement("#pressure-safety");
    this.pressureReport = this.machineNetwork.getPressureSafetyReport();
    this.pressureBalanceTimer = 0;
    this.pressureBalanceComplete = false;
    this.networkFailureTimer = 0;
    this.interactionPrompt = this.getElement("#interaction-prompt");
    this.historyPanel = this.getElement("#history-panel");
    this.historyEntries = this.getElement("#history-entries");
    this.historySummary = this.getElement("#history-summary");
    this.historySelectedTitle = this.getElement("#history-selected-title");
    this.historySelectedMeta = this.getElement("#history-selected-meta");
    this.historyMachines = this.getElement("#history-machines");
    this.restoreHistoryButton = this.getElement("#restore-history");
    this.objectHistoryPanel = this.getElement("#object-history-panel");
    this.objectHistoryName = this.getElement("#object-history-name");
    this.objectHistoryEvents = this.getElement("#object-history-events");
    this.objectHistoryFeedback = this.getElement("#object-history-feedback");
    this.objectHistorySelectionLabel = this.getElement("#object-history-selection-label");
    this.objectHistorySelectionMeta = this.getElement("#object-history-selection-meta");
    this.objectHistoryStateDetails = this.getElement("#object-history-state-details");
    this.objectHistoryStepButton = this.getElement("#object-history-step-back");
    this.objectHistoryPlayButton = this.getElement("#object-history-play");
    this.objectHistoryRewindButton = this.getElement("#object-history-rewind");
    this.machineButtons = new Map();
    this.machineUiTimer = 0;
    this.historyTimer = 0;
    this.gameTime = 0;
    this.historyOpen = false;
    this.objectHistoryOpen = false;
    this.objectHistoryMachineId = null;
    this.objectHistoryCursor = 0;
    this.objectHistoryPlayback = false;
    this.objectHistoryPlaybackTimer = 0;
    this.pendingObjectRewind = null;
    this.hoveredMachineId = null;
    this.selectedMachineId = null;
    this.lastWarningSignature = "";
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
    this.getElement("#restart-game").addEventListener("click", () => this.startGame());
    this.getElement("#return-to-menu").addEventListener("click", () => this.returnToMenu());
    this.getElement("#victory-replay").addEventListener("click", () => this.startGame());
    this.getElement("#victory-return").addEventListener("click", () => this.returnToMenu());
    this.getElement("#defeat-restart").addEventListener("click", () => this.startGame());
    this.getElement("#defeat-return").addEventListener("click", () => this.returnToMenu());
    this.getElement("#open-history").addEventListener("click", () => this.openHistory());
    this.getElement("#close-history").addEventListener("click", () => this.closeHistory());
    this.getElement("#resume-live").addEventListener("click", () => this.closeHistory());
    this.restoreHistoryButton.addEventListener("click", () => this.restoreHistory());
    this.getElement("#close-object-history").addEventListener("click", () => this.closeObjectHistory());
    this.getElement("#return-to-object-live").addEventListener("click", () => this.closeObjectHistory());
    this.objectHistoryStepButton.addEventListener("click", () => this.stepObjectHistoryBack());
    this.objectHistoryPlayButton.addEventListener("click", () => this.toggleObjectHistoryPlayback());
    this.objectHistoryRewindButton.addEventListener("click", () => this.rewindObjectHistoryToCursor());
    this.objectHistoryEvents.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-object-history-index]");
      if (button) {
        this.selectObjectHistoryMarker(Number(button.dataset.objectHistoryIndex));
      }
    });
    this.objectHistoryPanel.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        this.closeObjectHistory();
      }
    });
    this.historyEntries.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-history-id]");
      if (button) {
        this.selectHistoryEntry(Number(button.dataset.historyId));
      }
    });
    this.createMachineControls();
    this.canvas.addEventListener("pointerdown", () => {
      if (this.state === GameState.PLAYING) {
        this.canvas.focus();
      }
    });
    this.canvas.addEventListener("click", (event) => this.handleCanvasClick(event));
    this.canvas.addEventListener("wheel", (event) => this.handleCanvasWheel(event), { passive: false });
    this.canvas.addEventListener("contextmenu", (event) => this.handleCanvasContextMenu(event));
    this.canvas.addEventListener("pointermove", (event) => this.handleCanvasPointerMove(event));
    this.canvas.addEventListener("pointerleave", () => {
      this.hoveredMachineId = null;
      this.canvas.style.cursor = "";
    });

    document.querySelectorAll(".level-option").forEach((button) => {
      button.addEventListener("click", () => this.selectLevel(button.dataset.level));
    });
    this.refreshLevelLocks();
  }

  getElement(selector) {
    const element = document.querySelector(selector);
    if (!(element instanceof HTMLElement)) {
      throw new Error(`Required game UI element "${selector}" was not found.`);
    }
    return element;
  }

  createMachineControls() {
    this.rebuildMachineControls();
  }

  rebuildMachineControls() {
    this.machineControls.replaceChildren();
    this.machineButtons.clear();
    for (const machine of this.machineNetwork.machines) {
      const container = document.createElement("div");
      container.className = "machine-control";
      const button = document.createElement("button");
      button.className = "machine-control-operate";
      button.type = "button";
      button.dataset.machine = machine.id;

      const name = document.createElement("span");
      name.className = "machine-control-name";
      name.textContent = machine.name;
      const detail = document.createElement("span");
      detail.className = "machine-control-status";
      button.append(name, detail);
      button.addEventListener("click", () => this.operateMachine(machine.id));

      const rewindButton = document.createElement("button");
      rewindButton.className = "machine-rewind";
      rewindButton.type = "button";
      rewindButton.setAttribute("aria-label", `Rewind the most recent action on ${machine.name}.`);
      rewindButton.title = `Rewind the most recent action on ${machine.name}`;
      rewindButton.addEventListener("click", () => this.rewindMachine(machine.id));
      const rewindIcon = document.createElement("span");
      rewindIcon.setAttribute("aria-hidden", "true");
      rewindIcon.textContent = "↶";
      const rewindCount = document.createElement("span");
      rewindCount.className = "machine-rewind-count";
      rewindCount.setAttribute("aria-hidden", "true");
      rewindButton.append(rewindIcon, rewindCount);

      const historyButton = document.createElement("button");
      historyButton.className = "machine-history-open";
      historyButton.type = "button";
      historyButton.setAttribute("aria-label", `Open the action timeline for ${machine.name}.`);
      historyButton.title = `Open the action timeline for ${machine.name}`;
      historyButton.addEventListener("click", () => this.openObjectHistory(machine.id));
      historyButton.textContent = "≋";

      container.append(button, historyButton, rewindButton);
      this.machineControls.append(container);
      this.machineButtons.set(machine.id, {
        container,
        button,
        detail,
        historyButton,
        rewindButton,
        rewindCount,
      });
    }
  }

  refreshMachineControls() {
    this.pressureReport = this.machineNetwork.getPressureSafetyReport();
    for (const machine of this.machineNetwork.machines) {
      const control = this.machineButtons.get(machine.id);
      const rewindCount = this.machineHistory.getObjectActionCount(machine.id);
      const lastAction = this.machineHistory.getLastObjectAction(machine.id);
      const action = machine.kind === "valve"
        ? "rotate clockwise 45 degrees"
        : machine.kind === "pressure-pipe"
          ? machine.enabled ? "disconnect the pipe" : "connect the pipe"
          : machine.enabled ? "switch off" : "switch on";
      const pressureWarning = machine.pressureCondition === "low"
        ? "LOW PRESSURE"
        : machine.pressureCondition === "high"
          ? "HIGH PRESSURE"
          : machine.pressureCondition === "isolated" ? "ISOLATED LINE" : "";
      const activeHazards = machine.hazardWarnings.join(", ");
      const activationCost = this.getMachineActivationCost(machine);
      const fixedInTutorial = this.foundryTutorial.enabled &&
        (machine.id === "boiler-west" || machine.id === "pipe-intake");
      const actionDescription = fixedInTutorial
        ? machine.id === "boiler-west"
          ? "Already running and fixed for this introductory mission."
          : "Fixed pipe; no operation is needed in this introductory mission."
        : `Click to ${action}.`;
      control.container.dataset.state = machine.stateCode;
      control.container.dataset.pressureCondition = machine.pressureCondition;
      control.container.dataset.hazardActive = String(machine.hazardWarnings.length > 0);
      control.button.setAttribute("aria-pressed", String(machine.enabled));
      control.button.setAttribute(
        "aria-label",
        `${machine.name}: ${machine.status}, ${machine.metric}.` +
          `${pressureWarning ? ` Pressure warning: ${pressureWarning}.` : ""}` +
        `${activeHazards ? ` Active hazard: ${activeHazards}.` : ""} ${actionDescription}` +
          `${!machine.enabled ? ` Activation cost: ${activationCost} energy.` : ""}`,
      );
      const controlsDisabled =
        this.state !== GameState.PLAYING || this.historyOpen || this.objectHistoryOpen;
      control.button.disabled = controlsDisabled || fixedInTutorial;
      control.historyButton.disabled = controlsDisabled || fixedInTutorial;
      control.rewindButton.disabled =
        controlsDisabled || rewindCount === 0;
      control.rewindCount.textContent = String(rewindCount);
      const rewindLabel = rewindCount > 0
        ? `Review the most recent action on ${machine.name} and its network dependencies before confirming a rewind. ` +
          `${rewindCount} ${rewindCount === 1 ? "action" : "actions"} available. ` +
          `Most recent: ${lastAction.label}.`
        : `No previous actions are recorded for ${machine.name}.`;
      control.rewindButton.setAttribute("aria-label", rewindLabel);
      control.rewindButton.title = rewindLabel;
      control.detail.textContent =
        `${machine.status} · ${machine.metric}` +
          `${pressureWarning ? ` · ⚠ ${pressureWarning}` : ""}` +
          `${activeHazards ? ` · ⚠ ${activeHazards}` : ""}` +
          `${fixedInTutorial ? " · FIXED" : ""}` +
          `${!machine.enabled ? ` · ACTIVATE ${activationCost} CELL` : ""}`;
    }

    const turbine = this.machineNetwork.byId.get("output-turbine");
    this.networkOutput.textContent =
      `TURBINE OUTPUT ${Math.round(turbine.powerOutput)} KW · FEED ${Math.round(turbine.inputPressure)} PSI`;
    this.updateResourceDisplay();
    this.updatePressureSafetyDisplay();
    this.updateProfessionalHud();
  }

  getMachineActivationCost(machine) {
    const cost = MACHINE_ACTIVATION_COSTS[machine.kind];
    if (cost === undefined) {
      throw new Error(`No activation cost is configured for machine kind "${machine.kind}".`);
    }
    return cost;
  }

  getRewindQuote(targetTime, machineId = null) {
    const duration = Math.max(0, this.gameTime - targetTime);
    const introductoryRewind = this.foundryTutorial.enabled &&
      FOUNDRY_TUTORIAL_STEPS[this.foundryTutorial.step]?.id === "selective-rewind" &&
      machineId === "valve-west";
    const cost = introductoryRewind
      ? MIN_REWIND_ENERGY_COST
      : Math.max(
          MIN_REWIND_ENERGY_COST,
          Math.ceil(duration * REWIND_ENERGY_PER_SECOND),
        );
    return {
      duration,
      cost,
      withinDuration: introductoryRewind || duration <= MAX_REWIND_DURATION_SECONDS,
      canAfford: cost <= this.rewindEnergy,
    };
  }

  updateResourceDisplay() {
    this.rewindEnergyMeter.value = this.rewindEnergy;
    this.rewindEnergyOutput.textContent =
      `${this.rewindEnergy} / ${REWIND_ENERGY_CAPACITY}`;
    this.rewindEnergyOutput.value = `${this.rewindEnergy} / ${REWIND_ENERGY_CAPACITY}`;
  }

  setResourceFeedback(message) {
    this.resourceFeedback.textContent = message;
    this.resourceFeedback.hidden = message.length === 0;
  }

  triggerScreenFeedback(message, kind = "warning") {
    this.screenFeedbackLabel.textContent = message;
    this.screenFeedback.dataset.kind = kind;
    this.screenFeedback.hidden = false;
    this.screenFeedback.style.animation = "none";
    void this.screenFeedback.offsetWidth;
    this.screenFeedback.style.animation =
      "screen-feedback-in 1.8s ease both";
    window.setTimeout(() => {
      this.screenFeedback.hidden = true;
    }, 1800);
  }

  triggerCanvasFeedback(kind) {
    const className = kind === "rewind" ? "rewind-flash" : "screen-flash";
    this.canvas.classList.remove(className);
    void this.canvas.offsetWidth;
    this.canvas.classList.add(className);
    window.setTimeout(() => this.canvas.classList.remove(className), 700);
  }

  getRewindBlockReason(quote) {
    if (!quote.withinDuration) {
      return `REWIND LIMIT: ${Math.ceil(quote.duration)}S BACK EXCEEDS THE ${MAX_REWIND_DURATION_SECONDS}S CAP`;
    }
    if (!quote.canAfford) {
      return `LOW REWIND ENERGY: NEED ${quote.cost}, HAVE ${this.rewindEnergy}`;
    }
    return "";
  }

  spendRewindEnergy(quote) {
    this.rewindEnergy -= quote.cost;
    this.updateResourceDisplay();
    this.setResourceFeedback(
      `REWOUND ${Math.ceil(quote.duration)}S · -${quote.cost} ENERGY · ${this.rewindEnergy} LEFT`,
    );
  }

  updateProfessionalHud() {
    const environment = this.machineNetwork.getPressureEnvironment();
    const averagePressure = Math.round(environment.averagePressure);
    const percent = Math.max(0, Math.min(100, averagePressure));
    this.hudPressureGauge.style.setProperty(
      "--needle-angle",
      `${-135 + percent * 2.7}deg`,
    );
    this.hudPressureGauge.setAttribute("aria-valuenow", String(percent));
    this.hudPressure.textContent = String(averagePressure);

    const report = this.pressureReport;
    let pressureState = "STABLE";
    if (report.isolatedMachines.length > 0) {
      pressureState = "ISOLATED";
    } else if (report.pressureWarnings.length > 0) {
      pressureState = "UNSTABLE";
    }
    this.hudPressureState.textContent = pressureState;

    const energyPercent = Math.round(
      this.rewindEnergy / REWIND_ENERGY_CAPACITY * 100,
    );
    this.hudRewind.textContent = `${energyPercent}%`;
    this.hudRewindFill.style.width = `${energyPercent}%`;
    this.hudRewindFill.style.background =
      energyPercent < 25
        ? "linear-gradient(90deg, #9c4b37, #d77250)"
        : "linear-gradient(90deg, #9a7040, #e1b45f)";

    const selectedId = this.selectedMachineId || this.hoveredMachineId ||
      this.objectHistoryMachineId;
    const selected = selectedId
      ? this.machineNetwork.byId.get(selectedId)
      : null;
    if (selected) {
      this.hudSelected.textContent = selected.name;
      this.hudSelectedStatus.textContent =
        `${selected.status} · ${selected.metric}`;
    } else {
      this.hudSelected.textContent = "NO OBJECT";
      this.hudSelectedStatus.textContent = "HOVER OR SELECT A MACHINE";
    }

    this.hudTimer.textContent = this.formatHistoryTime(this.gameTime);
    const puzzleProgress = Math.min(
      1,
      this.pressureBalanceTimer / PRESSURE_BALANCE_HOLD_SECONDS,
    );
    this.hudPuzzleFill.style.width = `${puzzleProgress * 100}%`;
    this.hudPuzzleFill.style.background = this.pressureBalanceComplete
      ? "linear-gradient(90deg, #718d62, #b7d58f)"
      : "linear-gradient(90deg, #a47d3e, #dfb76a)";
    this.hudPuzzle.textContent =
      `${Math.floor(this.pressureBalanceTimer)} / ${PRESSURE_BALANCE_HOLD_SECONDS} SEC STABLE`;

    const activeHazards = report.activeHazards.length;
    let warningState = "nominal";
    let warningText = "NOMINAL";
    if (report.isolatedMachines.length > 0) {
      warningState = "isolated";
      warningText = `${report.isolatedMachines.length} ISOLATED`;
    } else if (report.pressureWarnings.length > 0 || activeHazards > 0) {
      warningState = "warning";
      warningText = activeHazards > 0
        ? `${activeHazards} ACTIVE INCIDENT${activeHazards === 1 ? "" : "S"}`
        : `${report.pressureWarnings.length} PRESSURE WARNING${report.pressureWarnings.length === 1 ? "" : "S"}`;
    } else if (this.pressureBalanceComplete) {
      warningText = "BALANCED";
    }
    this.hudWarningCard.dataset.state = warningState;
    this.hudWarning.textContent = warningText;
  }

  updatePressureSafetyDisplay() {
    const report = this.pressureReport;
    const isolatedCount = report.isolatedMachines.length;
    const warnings = report.pressureWarnings;
    const activeHazards = report.activeHazards;
    const hazardNames = activeHazards.map((hazard) => hazard.name).join(", ");
    const safeBand = `SAFE ${MIN_SAFE_PRESSURE}-${MAX_SAFE_PRESSURE} PSI · BOILERS UP TO ${MAX_STEAM_PRESSURE} PSI`;
    const mazePrefix = this.selectedLevelId === "switchyard"
      ? "SELECTIVE REWIND REQUIRED · "
      : "";
    let state;
    let message;

    if (isolatedCount > 0) {
      state = "isolated";
      message = `${mazePrefix}⚠ NETWORK INCOMPLETE · ${isolatedCount} MACHINE${isolatedCount === 1 ? "" : "S"} ISOLATED · ${safeBand}`;
      if (warnings.length > 0) {
        message += ` · ${warnings.length} PRESSURE WARNING${warnings.length === 1 ? "" : "S"}`;
      }
      if (hazardNames) {
        message += ` · ${hazardNames}`;
      }
    } else if (warnings.length > 0) {
      state = "warning";
      const warningNames = warnings.slice(0, 2).map(
        (machine) => `${machine.name} ${machine.pressureCondition.toUpperCase()}`,
      );
      const remaining = warnings.length - warningNames.length;
      message = `⚠ PRESSURE UNSTABLE · ${warningNames.join(", ")}` +
        (remaining > 0 ? ` +${remaining}` : "") + ` · ${safeBand}`;
      if (hazardNames) {
        message += ` · ${hazardNames}`;
      }
    } else if (activeHazards.length > 0) {
      state = "warning";
      message = `⚠ ACTIVE HAZARD · ${hazardNames} · NETWORK FLOW AFFECTED`;
    } else if (this.pressureBalanceComplete) {
      state = "complete";
      message = "PRESSURE BALANCED · OBJECTIVE COMPLETE";
    } else {
      state = "stable";
      message = `PRESSURE SAFE · ${safeBand} · HOLD ${PRESSURE_BALANCE_HOLD_SECONDS}s · ` +
        `${Math.floor(this.pressureBalanceTimer)}/${PRESSURE_BALANCE_HOLD_SECONDS}s`;
    }

    this.pressureSafetyOutput.dataset.state = state;
    this.pressureSafetyOutput.title =
      `Keep every connected machine within ${MIN_SAFE_PRESSURE}-${MAX_SAFE_PRESSURE} PSI ` +
      `for ${PRESSURE_BALANCE_HOLD_SECONDS} seconds. Boilers may reach ${MAX_STEAM_PRESSURE} PSI.`;
    this.pressureSafetyOutput.textContent = message;
  }

  updatePressurePuzzle(deltaSeconds) {
    this.pressureReport = this.machineNetwork.getPressureSafetyReport();
    const turbineRequired = this.selectedLevelId === "foundry" &&
      !this.machineNetwork.byId.get("output-turbine").enabled;
    if (!this.pressureReport.isSafe || turbineRequired) {
      this.pressureBalanceTimer = 0;
    } else if (!this.pressureBalanceComplete) {
      this.pressureBalanceTimer += deltaSeconds;
      this.pressureBalanceComplete =
        this.pressureBalanceTimer >= PRESSURE_BALANCE_HOLD_SECONDS;
    }

    const critical = this.selectedLevelId !== "foundry" && (
      this.pressureReport.pressureWarnings.length >=
        Math.ceil(this.machineNetwork.machines.length * 0.6) ||
      this.pressureReport.isolatedMachines.length >=
        Math.ceil(this.machineNetwork.machines.length * 0.8)
    );
    if (critical) {
      this.networkFailureTimer += deltaSeconds;
    } else {
      this.networkFailureTimer = Math.max(0, this.networkFailureTimer - deltaSeconds * 1.5);
    }
  }

  checkForDefeat() {
    if (this.state !== GameState.PLAYING ||
      this.networkFailureTimer < NETWORK_FAILURE_HOLD_SECONDS) {
      return;
    }
    this.state = GameState.DEFEAT;
    this.historyOpen = false;
    this.objectHistoryOpen = false;
    this.historyPanel.hidden = true;
    this.objectHistoryPanel.hidden = true;
    this.interactionPrompt.hidden = true;
    this.canvas.style.cursor = "";
    this.defeatDetail.textContent =
      `${this.pressureReport.isolatedMachines.length} machines isolated · ` +
      `${this.pressureReport.pressureWarnings.length} pressure warnings · ` +
      "the network exceeded the failure hold.";
    this.defeatScreen.hidden = false;
    this.refreshMachineControls();
    this.sound.play("warning");
    this.triggerScreenFeedback("NETWORK FAILURE", "warning");
    this.triggerCanvasFeedback("warning");
    this.getElement("#defeat-restart").focus();
  }

  checkForVictory() {
    if (this.state !== GameState.PLAYING || !this.pressureBalanceComplete) {
      return;
    }
    const report = this.machineNetwork.getPressureSafetyReport();
    const turbine = this.machineNetwork.byId.get("output-turbine");
    if (!report.isSafe || !turbine.enabled || turbine.powerOutput <= 5) {
      return;
    }

    this.state = GameState.VICTORY;
    this.historyOpen = false;
    this.objectHistoryOpen = false;
    this.objectHistoryPlayback = false;
    this.objectHistoryMachineId = null;
    this.pendingObjectRewind = null;
    this.selectedMachineId = null;
    this.historyPanel.hidden = true;
    this.objectHistoryPanel.hidden = true;
    this.interactionPrompt.hidden = true;
    this.canvas.style.cursor = "";
    this.pauseScreen.hidden = true;
    this.defeatScreen.hidden = true;
    this.victoryOutput.textContent =
      `TURBINE ${Math.round(turbine.powerOutput)} KW · ` +
      `${report.connectedCount}/${report.totalMachines} MACHINES SAFE`;
    this.victoryScreen.hidden = false;
    this.refreshMachineControls();
    this.markLevelComplete(this.selectedLevelId);
    this.sound.play("victory");
    this.triggerScreenFeedback("NETWORK RESTORED", "success");
    this.triggerCanvasFeedback("success");
    this.getElement("#victory-replay").focus();
  }

  operateMachine(machineId, direction = 1) {
    if (this.state !== GameState.PLAYING || this.historyOpen || this.objectHistoryOpen) {
      return;
    }
    const machine = this.machineNetwork.byId.get(machineId);
    if (!machine) {
      throw new Error(`Unknown machine "${machineId}".`);
    }
    this.selectedMachineId = machineId;
    if (this.foundryTutorial.enabled &&
      (machine.id === "boiler-west" || machine.id === "pipe-intake")) {
      this.setResourceFeedback(
        machine.id === "boiler-west"
          ? "BOILER IS ALREADY RUNNING · USE THE VALVE AND TURBINE CONTROLS"
          : "PIPE IS FIXED IN THIS INTRODUCTORY MISSION",
      );
      return;
    }

    const turbineStep = FOUNDRY_TUTORIAL_STEPS.findIndex((step) => step.id === "turbine");
    if (this.foundryTutorial.enabled &&
      machine.id === "output-turbine" &&
      !machine.enabled &&
      this.foundryTutorial.step < turbineStep) {
      this.setResourceFeedback("TURBINE LOCKED · FOLLOW THE SHORT FIELD LESSON FIRST");
      return;
    }

    const willActivate = machine.kind === "valve"
      ? !machine.enabled && direction > 0 && machine.position === 0
      : !machine.enabled;
    const activationCost = willActivate ? this.getMachineActivationCost(machine) : 0;
    if (activationCost > this.rewindEnergy) {
      this.setResourceFeedback(
        `NOT ENOUGH ENERGY TO ACTIVATE ${machine.name} · NEED ${activationCost}, HAVE ${this.rewindEnergy}`,
      );
      return;
    }

    const before = this.machineHistory.snapshot(this.machineNetwork, this.gameTime);
    const previousMachineState = this.machineHistory.snapshotMachine(machine);
    if (machine.kind === "valve") {
      machine.rotate(direction);
    } else {
      machine.toggle();
    }
    this.machineNetwork.update(0);
    const after = this.machineHistory.snapshot(this.machineNetwork, this.gameTime);
    const currentMachineState = this.machineHistory.snapshotMachine(machine);
    const directStateChanged = machine.kind === "valve"
      ? previousMachineState.valvePosition !== currentMachineState.valvePosition
      : previousMachineState.activation !== currentMachineState.activation;
    if (directStateChanged) {
      if (machine.kind === "gear-train" ||
        machine.kind === "steam-generator" ||
        machine.kind === "output-turbine") {
        this.sound.play("mechanical");
      } else if (machine.kind === "valve" || machine.kind === "pressure-pipe") {
        this.sound.play("steam");
      }
      if (activationCost > 0) {
        this.rewindEnergy -= activationCost;
        this.setResourceFeedback(
          `ACTIVATED ${machine.name} · -${activationCost} ENERGY · ${this.rewindEnergy} LEFT`,
        );
      } else {
        this.setResourceFeedback("");
      }
      const actionLabel = machine.kind === "valve"
        ? `${previousMachineState.valvePosition * 45}° → ${currentMachineState.valvePosition * 45}°`
        : machine.kind === "pressure-pipe"
          ? currentMachineState.activation ? "PIPE CONNECTED" : "PIPE DISCONNECTED"
          : currentMachineState.activation ? "MACHINE ACTIVATED" : "MACHINE DEACTIVATED";
      this.machineHistory.recordObjectAction(
        previousMachineState,
        actionLabel,
        this.gameTime,
      );
      this.machineHistory.recordSnapshot(before, `BEFORE · ${machine.name}`);
      this.machineHistory.recordSnapshot(after, `AFTER · ${machine.name}`);
    } else if (machine.kind === "valve") {
      this.setResourceFeedback(`${machine.name} IS ALREADY AT ${machine.position * 45}°`);
    } else {
      this.setResourceFeedback(`${machine.name} STATE UNCHANGED`);
    }
    this.sound.play("select");
    this.refreshMachineControls();
    this.updateInteractionPrompt();
  }

  rewindMachine(machineId) {
    if (this.state !== GameState.PLAYING || this.historyOpen || this.objectHistoryOpen) {
      return;
    }
    const actions = this.machineHistory.getObjectActions(machineId);
    if (actions.length === 0) {
      return;
    }
    this.openObjectHistory(machineId);
    this.objectHistoryCursor = actions.length - 1;
    this.pendingObjectRewind = {
      machineId,
      index: this.objectHistoryCursor,
      actionId: actions[this.objectHistoryCursor].id,
    };
    this.renderObjectHistory();
    this.showObjectRewindPreview(machineId, this.objectHistoryCursor);
  }

  formatHistoryTime(seconds) {
    const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
    const remainder = Math.floor(seconds % 60).toString().padStart(2, "0");
    return `${minutes}:${remainder}`;
  }

  openHistory() {
    if (this.state !== GameState.PLAYING || this.historyOpen || this.objectHistoryOpen) {
      return;
    }
    if (this.machineHistory.entries.length === 0) {
      this.machineHistory.record(this.machineNetwork, this.gameTime, "OPERATION START");
    }
    this.historyOpen = true;
    this.historyPanel.hidden = false;
    this.interactionPrompt.hidden = true;
    this.canvas.style.cursor = "";
    this.renderHistory();
    this.refreshMachineControls();
    this.getElement("#close-history").focus();
  }

  openObjectHistory(machineId) {
    if (this.state !== GameState.PLAYING || this.historyOpen || this.objectHistoryOpen) {
      return;
    }
    const machine = this.machineNetwork.byId.get(machineId);
    if (!machine) {
      throw new Error(`Unknown machine "${machineId}".`);
    }
    this.objectHistoryMachineId = machineId;
    this.selectedMachineId = machineId;
    this.objectHistoryCursor = this.machineHistory.getObjectActions(machineId).length;
    this.objectHistoryPlayback = false;
    this.objectHistoryPlaybackTimer = 0;
    this.pendingObjectRewind = null;
    this.objectHistoryOpen = true;
    this.objectHistoryPanel.hidden = false;
    this.interactionPrompt.hidden = true;
    this.renderObjectHistory();
    this.refreshMachineControls();
    this.getElement("#close-object-history").focus();
  }

  closeObjectHistory() {
    if (!this.objectHistoryOpen) {
      return;
    }
    this.objectHistoryPlayback = false;
    this.objectHistoryOpen = false;
    this.objectHistoryPanel.hidden = true;
    this.objectHistoryMachineId = null;
    this.pendingObjectRewind = null;
    this.refreshMachineControls();
    this.updateInteractionPrompt();
    this.canvas.focus();
  }

  renderObjectHistory() {
    const machine = this.machineNetwork.byId.get(this.objectHistoryMachineId);
    if (!machine) {
      throw new Error(`Unknown machine "${this.objectHistoryMachineId}".`);
    }
    const actions = this.machineHistory.getObjectActions(machine.id);
    this.objectHistoryCursor = Math.min(this.objectHistoryCursor, actions.length);
    this.objectHistoryName.textContent = machine.name;
    this.objectHistoryEvents.replaceChildren();

    const appendMarker = (index, label, elapsedSeconds, state, isLive) => {
      const item = document.createElement("li");
      item.dataset.current = String(isLive);
      const button = document.createElement("button");
      button.className = "object-history-event";
      button.type = "button";
      button.dataset.objectHistoryIndex = String(index);
      button.dataset.live = String(isLive);
      button.setAttribute("aria-pressed", String(index === this.objectHistoryCursor));
      button.setAttribute(
        "aria-label",
        `${isLive ? "Live state" : `Before ${label}`} at ${this.formatHistoryTime(elapsedSeconds)}: ${state.state}.`,
      );

      const time = document.createElement("span");
      time.className = "object-history-event-time";
      time.textContent = this.formatHistoryTime(elapsedSeconds);
      const eventLabel = document.createElement("span");
      eventLabel.className = "object-history-event-label";
      eventLabel.textContent = isLive ? "LIVE STATE" : label;
      const stateLabel = document.createElement("span");
      stateLabel.className = "object-history-event-state";
      stateLabel.textContent = isLive ? state.state : `BEFORE · ${state.state}`;
      button.append(time, eventLabel, stateLabel);
      item.append(button);
      this.objectHistoryEvents.append(item);
    };

    actions.forEach((action, index) => {
      appendMarker(index, action.label, action.elapsedSeconds, action.state, false);
    });
    const liveState = this.machineHistory.snapshotMachine(machine);
    appendMarker(actions.length, "LIVE STATE", this.gameTime, liveState, true);

    this.updateObjectHistorySelection();
    this.objectHistoryStepButton.disabled =
      actions.length === 0 || this.objectHistoryCursor === 0;
    this.objectHistoryPlayButton.disabled = actions.length === 0;
    this.objectHistoryPlayButton.textContent = this.objectHistoryPlayback
      ? "PAUSE REVIEW"
      : this.objectHistoryCursor < actions.length ? "RESUME REVIEW" : "PLAY REVIEW";
    this.objectHistoryPlayButton.setAttribute("aria-pressed", String(this.objectHistoryPlayback));
    const selectedAction = actions[this.objectHistoryCursor];
    const quote = selectedAction
      ? this.getRewindQuote(selectedAction.elapsedSeconds, machine.id)
      : null;
    const blockReason = quote ? this.getRewindBlockReason(quote) : "";
    this.objectHistoryRewindButton.disabled =
      !selectedAction || Boolean(blockReason);
    const isPendingRewind = Boolean(
      selectedAction &&
      !blockReason &&
      this.pendingObjectRewind?.machineId === machine.id &&
      this.pendingObjectRewind.actionId === selectedAction.id,
    );
    this.objectHistoryRewindButton.textContent =
      blockReason
        ? quote && !quote.withinDuration ? "DURATION LIMIT" : "LOW ENERGY"
        : isPendingRewind ? "CONFIRM REWIND" : "REVIEW REWIND IMPACT";
    this.objectHistoryRewindButton.setAttribute(
      "aria-label",
      isPendingRewind
        ? `Confirm rewinding ${machine.name} after reviewing its network dependencies.`
        : blockReason || `Review the network impact before rewinding ${machine.name}.`,
    );
    this.objectHistoryFeedback.dataset.mode = this.objectHistoryPlayback
      ? "playing"
      : this.objectHistoryCursor < actions.length ? "paused" : "live";
    this.objectHistoryFeedback.textContent = this.objectHistoryPlayback
      ? "REVIEW PLAYING BACK · THIS MACHINE AND THE REST OF THE NETWORK KEEP RUNNING."
      : this.objectHistoryCursor < actions.length
        ? "REVIEW PAUSED · SELECT A MARKER OR REWIND TO IT. LIVE MACHINERY KEEPS RUNNING."
        : "LIVE VIEW · SELECTED MACHINE AND THE REST OF THE NETWORK ARE RUNNING.";
  }

  updateObjectHistorySelection() {
    const machine = this.machineNetwork.byId.get(this.objectHistoryMachineId);
    const actions = this.machineHistory.getObjectActions(this.objectHistoryMachineId);
    const action = actions[this.objectHistoryCursor];
    const isLive = !action;
    const state = action ? action.state : this.machineHistory.snapshotMachine(machine);

    this.objectHistorySelectionLabel.textContent = isLive ? "LIVE MACHINE STATE" : action.label;
    if (isLive) {
      this.objectHistorySelectionMeta.textContent =
        `CURRENT · OPERATION TIME ${this.formatHistoryTime(this.gameTime)}`;
    } else {
      const quote = this.getRewindQuote(action.elapsedSeconds, machine.id);
      const blockReason = this.getRewindBlockReason(quote);
      this.objectHistorySelectionMeta.textContent =
        `RECORDED BEFORE ACTION · AGE ${Math.ceil(quote.duration)}S · ` +
        (blockReason || `COST ${quote.cost} ENERGY`);
    }
    const details = [
      state.activation ? "ON" : "OFF",
      state.state,
      `POS ${Math.round(state.position.x)}, ${Math.round(state.position.y)}`,
      `ROT ${Math.round(state.rotation * 180 / Math.PI)}°`,
      `PRESS ${Math.round(state.pressure)} PSI`,
      `IN ${Math.round(state.inputPressure)} / OUT ${Math.round(state.outputPressure)} PSI`,
    ];
    if (state.kind === "valve") {
      details.push(`VALVE ${state.valvePosition * 45}°`);
    }
    if (state.rpm !== null) {
      details.push(`${Math.round(state.rpm)} RPM`);
    }
    if (state.powerOutput !== null) {
      details.push(`${Math.round(state.powerOutput)} KW`);
    }
    this.objectHistoryStateDetails.textContent = details.join(" · ");
  }

  refreshObjectHistoryLiveState() {
    if (!this.objectHistoryOpen) {
      return;
    }
    const actions = this.machineHistory.getObjectActions(this.objectHistoryMachineId);
    this.updateObjectHistorySelection();
    this.updateObjectHistoryRewindControl(actions);
    if (this.objectHistoryCursor !== actions.length) {
      return;
    }
    const stateLabel = this.objectHistoryEvents.querySelector(
      `button[data-object-history-index="${actions.length}"] .object-history-event-state`,
    );
    if (stateLabel) {
      const machine = this.machineNetwork.byId.get(this.objectHistoryMachineId);
      stateLabel.textContent = this.machineHistory.snapshotMachine(machine).state;
    }
  }

  updateObjectHistoryRewindControl(actions) {
    const action = actions[this.objectHistoryCursor];
    const quote = action
      ? this.getRewindQuote(action.elapsedSeconds, this.objectHistoryMachineId)
      : null;
    const blockReason = quote ? this.getRewindBlockReason(quote) : "";
    const pending = action &&
      this.pendingObjectRewind?.machineId === this.objectHistoryMachineId &&
      this.pendingObjectRewind.actionId === action.id;
    this.objectHistoryRewindButton.disabled = !action || Boolean(blockReason);
    this.objectHistoryRewindButton.textContent = blockReason
      ? quote && !quote.withinDuration ? "DURATION LIMIT" : "LOW ENERGY"
      : pending ? "CONFIRM REWIND" : "REVIEW REWIND IMPACT";
    this.objectHistoryRewindButton.setAttribute(
      "aria-label",
      blockReason || (pending
        ? `Confirm rewinding ${this.objectHistoryName.textContent} after impact review.`
        : `Review rewind impact for ${this.objectHistoryName.textContent}.`),
    );
    this.objectHistoryRewindButton.title = blockReason ||
      (quote
        ? `Rewind cost: ${quote.cost} energy. Maximum duration: ${MAX_REWIND_DURATION_SECONDS} seconds.`
        : "Select a recorded action to rewind.");
  }

  selectObjectHistoryMarker(index) {
    const actions = this.machineHistory.getObjectActions(this.objectHistoryMachineId);
    if (!Number.isInteger(index) || index < 0 || index > actions.length) {
      return;
    }
    this.objectHistoryPlayback = false;
    this.pendingObjectRewind = null;
    this.objectHistoryCursor = index;
    this.renderObjectHistory();
  }

  stepObjectHistoryBack() {
    if (this.objectHistoryCursor <= 0) {
      return;
    }
    this.objectHistoryPlayback = false;
    this.pendingObjectRewind = null;
    this.objectHistoryCursor -= 1;
    this.renderObjectHistory();
  }

  toggleObjectHistoryPlayback() {
    const actions = this.machineHistory.getObjectActions(this.objectHistoryMachineId);
    if (actions.length === 0) {
      return;
    }
    this.pendingObjectRewind = null;
    if (this.objectHistoryPlayback) {
      this.objectHistoryPlayback = false;
    } else {
      if (this.objectHistoryCursor === 0) {
        this.objectHistoryCursor = actions.length;
      }
      this.objectHistoryPlayback = true;
    }
    this.objectHistoryPlaybackTimer = 0;
    this.renderObjectHistory();
  }

  advanceObjectHistoryPlayback(deltaSeconds) {
    if (!this.objectHistoryOpen || !this.objectHistoryPlayback) {
      return;
    }
    this.objectHistoryPlaybackTimer += deltaSeconds;
    if (this.objectHistoryPlaybackTimer < 0.7) {
      return;
    }
    this.objectHistoryPlaybackTimer %= 0.7;
    this.objectHistoryCursor = Math.max(0, this.objectHistoryCursor - 1);
    if (this.objectHistoryCursor === 0) {
      this.objectHistoryPlayback = false;
      this.objectHistoryPlaybackTimer = 0;
    }
    this.renderObjectHistory();
  }

  rewindObjectHistoryToCursor() {
    const actions = this.machineHistory.getObjectActions(this.objectHistoryMachineId);
    if (this.objectHistoryCursor >= actions.length) {
      return;
    }
    const machine = this.machineNetwork.byId.get(this.objectHistoryMachineId);
    const action = actions[this.objectHistoryCursor];
    const quote = this.getRewindQuote(action.elapsedSeconds, machine.id);
    const blockReason = this.getRewindBlockReason(quote);
    if (blockReason) {
      this.pendingObjectRewind = null;
      this.setResourceFeedback(blockReason);
      this.renderObjectHistory();
      return;
    }
    const pending = this.pendingObjectRewind;
    if (!pending || pending.machineId !== machine.id ||
      pending.actionId !== action.id) {
      this.objectHistoryPlayback = false;
      this.objectHistoryPlaybackTimer = 0;
      this.pendingObjectRewind = {
        machineId: machine.id,
        index: this.objectHistoryCursor,
        actionId: action.id,
      };
      this.renderObjectHistory();
      this.showObjectRewindPreview(machine.id, this.objectHistoryCursor);
      return;
    }

    const result = this.machineHistory.rewindObjectActionAt(
      this.machineNetwork,
      machine.id,
      pending.index,
    );
    if (!result) {
      this.pendingObjectRewind = null;
      this.renderObjectHistory();
      return;
    }
    this.spendRewindEnergy(quote);
    if (this.foundryTutorial.enabled &&
      FOUNDRY_TUTORIAL_STEPS[this.foundryTutorial.step]?.id === "selective-rewind" &&
      machine.id === "valve-west") {
      this.foundryTutorial.rewindDemonstrated = true;
      this.updateFoundryTutorial();
    }
    this.objectHistoryPlayback = false;
    this.pendingObjectRewind = null;
    this.objectHistoryCursor = result.remaining;
    this.sound.play("rewind");
    this.triggerScreenFeedback(`REWIND · ${machine.name}`, "rewind");
    this.triggerCanvasFeedback("rewind");
    this.refreshMachineControls();
    this.renderObjectHistory();
    this.objectHistoryFeedback.dataset.mode = "rewound";
    this.objectHistoryFeedback.textContent =
      `UNDID ${result.label} ON ${machine.name}. ONLY THIS MACHINE WAS RESTORED; ` +
      "DEPENDENT MACHINES KEPT RUNNING AND ARE REBALANCING.";
  }

  showObjectRewindPreview(machineId, actionIndex) {
    const machine = this.machineNetwork.byId.get(machineId);
    const action = this.machineHistory.getObjectActions(machineId)[actionIndex];
    if (!machine || !action) {
      throw new Error(`Cannot preview a missing rewind action for "${machineId}".`);
    }
    const impact = this.machineNetwork.getDependencyImpact(machineId);
    const quote = this.getRewindQuote(action.elapsedSeconds, machineId);
    const blockReason = this.getRewindBlockReason(quote);
    const upstream = impact.upstream.map((dependency) => dependency.name).join(" → ") || "NONE";
    const downstream = impact.downstream.map((dependent) => dependent.name).join(" → ") || "NONE";
    this.objectHistoryFeedback.dataset.mode = "impact";
    this.objectHistoryFeedback.textContent =
      `REWIND IMPACT · UNDO ${action.label} ON ${machine.name}. ` +
      `UPSTREAM: ${upstream}. DOWNSTREAM AFFECTED: ${downstream}. ` +
      `ONLY THE SELECTED MACHINE WILL RESTORE; THE NETWORK AND DEPENDENTS KEEP RUNNING. ` +
      (blockReason
        ? `${blockReason}.`
        : `COST ${quote.cost} ENERGY · ${Math.ceil(quote.duration)}S BACK · CONFIRM TO APPLY.`);
  }

  closeHistory() {
    if (!this.historyOpen) {
      return;
    }
    const latestEntry = this.machineHistory.entries[this.machineHistory.entries.length - 1];
    const liveSnapshot = this.machineHistory.snapshot(this.machineNetwork, this.gameTime);
    if (!latestEntry ||
      JSON.stringify(latestEntry.machines) !== JSON.stringify(liveSnapshot.machines)) {
      this.machineHistory.recordSnapshot(liveSnapshot, "RETURN TO LIVE");
    }
    this.historyOpen = false;
    this.historyPanel.hidden = true;
    this.refreshMachineControls();
    this.updateInteractionPrompt();
    this.canvas.focus();
  }

  selectHistoryEntry(id) {
    const entry = this.machineHistory.select(id);
    this.renderHistory(entry);
  }

  renderHistory(selectedEntry = this.machineHistory.entries.find(
    (entry) => entry.id === this.machineHistory.selectedId,
  )) {
    this.historyEntries.replaceChildren();
    const entries = this.machineHistory.entries;
    this.historySummary.textContent =
      `${entries.length} SNAPSHOTS · AUTO CAPTURE EVERY 0.5 SEC · RESTORE COSTS ENERGY · MAX ${MAX_REWIND_DURATION_SECONDS}S`;

    for (const entry of [...entries].reverse()) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.className = "history-entry";
      button.type = "button";
      button.dataset.historyId = String(entry.id);
      button.setAttribute("aria-pressed", String(entry.id === selectedEntry?.id));

      const time = document.createElement("span");
      time.className = "history-entry-time";
      time.textContent = this.formatHistoryTime(entry.elapsedSeconds);
      const label = document.createElement("span");
      label.className = "history-entry-label";
      label.textContent = entry.label;
      button.append(time, label);
      item.append(button);
      this.historyEntries.append(item);
    }

    if (!selectedEntry) {
      this.historySelectedTitle.textContent = "Select a snapshot";
      this.historySelectedMeta.textContent = "Machine state details appear here.";
      this.historyMachines.replaceChildren();
      this.restoreHistoryButton.disabled = true;
      return;
    }

    this.historySelectedTitle.textContent = selectedEntry.label;
    const quote = this.getRewindQuote(selectedEntry.elapsedSeconds);
    const blockReason = this.getRewindBlockReason(quote);
    this.historySelectedMeta.textContent =
      `OPERATION TIME ${this.formatHistoryTime(selectedEntry.elapsedSeconds)} · ` +
      `${selectedEntry.machines.length} MACHINES · AGE ${Math.ceil(quote.duration)}S · ` +
      (blockReason || `COST ${quote.cost} ENERGY`);
    this.historyMachines.replaceChildren();
    for (const machine of selectedEntry.machines) {
      const row = document.createElement("div");
      row.className = "history-machine-row";
      const name = document.createElement("strong");
      name.textContent = machine.name;
      const details = document.createElement("span");
      const values = [
        machine.state,
        `POS ${Math.round(machine.position.x)}, ${Math.round(machine.position.y)}`,
        `ROT ${Math.round(machine.rotation * 180 / Math.PI)}°`,
        `PRESS ${Math.round(machine.pressure)} PSI`,
        `IN ${Math.round(machine.inputPressure)} / OUT ${Math.round(machine.outputPressure)} PSI`,
      ];
      if (machine.kind === "valve") {
        values.push(`VALVE ${machine.valvePosition * 45}°`);
      }
      if (machine.rpm !== null) {
        values.push(`${Math.round(machine.rpm)} RPM`);
      }
      if (machine.powerOutput !== null) {
        values.push(`${Math.round(machine.powerOutput)} KW`);
      }
      details.textContent = `${machine.activation ? "ON" : "OFF"} · ${values.join(" · ")}`;
      row.append(name, details);
      this.historyMachines.append(row);
    }
    this.restoreHistoryButton.disabled = Boolean(blockReason);
    this.restoreHistoryButton.title = blockReason ||
      `Restore this snapshot for ${quote.cost} energy. Maximum rewind: ${MAX_REWIND_DURATION_SECONDS} seconds.`;
  }

  restoreHistory() {
    if (!this.historyOpen || this.machineHistory.selectedId === null) {
      return;
    }
    const entry = this.machineHistory.select(this.machineHistory.selectedId);
    const quote = this.getRewindQuote(entry.elapsedSeconds);
    const blockReason = this.getRewindBlockReason(quote);
    if (blockReason) {
      this.setResourceFeedback(blockReason);
      this.renderHistory(entry);
      return;
    }
    this.machineNetwork.restoreSnapshot(entry.machines);
    this.machineHistory.branchFrom(entry.id);
    this.machineHistory.clearObjectActions();
    this.gameTime = entry.elapsedSeconds;
    this.spendRewindEnergy(quote);
    this.historyTimer = 0;
    this.refreshMachineControls();
    this.closeHistory();
  }

  getCanvasPoint(event) {
    const bounds = this.canvas.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * GAME_WIDTH / bounds.width,
      y: (event.clientY - bounds.top) * GAME_HEIGHT / bounds.height,
    };
  }

  handleCanvasClick(event) {
    if (this.state !== GameState.PLAYING || event.button !== 0) {
      return;
    }
    const point = this.getCanvasPoint(event);
    const machine = this.machineNetwork.hitTest(point.x, point.y);
    if (machine) {
      this.selectedMachineId = machine.id;
      this.operateMachine(machine.id);
    }
  }

  handleCanvasWheel(event) {
    if (this.state !== GameState.PLAYING) {
      return;
    }
    const point = this.getCanvasPoint(event);
    const machine = this.machineNetwork.hitTest(point.x, point.y);
    if (machine?.kind === "valve") {
      event.preventDefault();
      this.operateMachine(machine.id, event.deltaY < 0 ? 1 : -1);
    }
  }

  handleCanvasContextMenu(event) {
    if (this.state !== GameState.PLAYING) {
      return;
    }
    const point = this.getCanvasPoint(event);
    const machine = this.machineNetwork.hitTest(point.x, point.y);
    if (machine?.kind === "valve") {
      event.preventDefault();
      this.operateMachine(machine.id, -1);
    }
  }

  handleCanvasPointerMove(event) {
    if (this.state !== GameState.PLAYING) {
      this.canvas.style.cursor = "";
      return;
    }
    const point = this.getCanvasPoint(event);
    const machine = this.machineNetwork.hitTest(point.x, point.y);
    this.hoveredMachineId = machine?.id ?? null;
    this.canvas.style.cursor = machine ? "pointer" : "";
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
    if (!this.historyOpen) {
      this.environment.update(deltaSeconds);
    }
    if (this.state === GameState.PLAYING && !this.historyOpen) {
      this.gameTime += deltaSeconds;
      this.historyTimer += deltaSeconds;
      this.machineNetwork.update(deltaSeconds);
      this.updatePressurePuzzle(deltaSeconds);
      const warningSignature = [
        ...this.pressureReport.pressureWarnings.map((machine) => machine.id),
        ...this.pressureReport.activeHazards.map((hazard) => hazard.id),
      ].sort().join("|");
      if (warningSignature &&
        warningSignature !== this.lastWarningSignature) {
        this.lastWarningSignature = warningSignature;
        this.sound.play("warning");
        const warningCount = this.pressureReport.activeHazards.length;
        this.triggerScreenFeedback(
          warningCount > 0
            ? `${warningCount} ACTIVE INCIDENT${warningCount === 1 ? "" : "S"}`
            : "PRESSURE WARNING",
          "warning",
        );
        this.triggerCanvasFeedback("warning");
      } else if (!warningSignature) {
        this.lastWarningSignature = "";
      }
      this.updateFoundryTutorial();
      if (this.objectHistoryOpen) {
        this.advanceObjectHistoryPlayback(deltaSeconds);
      } else {
        this.objects.update(deltaSeconds, this.input);
        this.updateInteractionPrompt();
      }
      if (this.machineHistory.entries.length === 0) {
        this.machineHistory.record(this.machineNetwork, this.gameTime, "OPERATION START");
      } else if (this.historyTimer >= 0.5) {
        this.historyTimer %= 0.5;
        this.machineHistory.record(this.machineNetwork, this.gameTime, "PERIODIC RECORD");
      }
      this.machineUiTimer += deltaSeconds;
      if (this.machineUiTimer >= 0.18) {
        this.machineUiTimer = 0;
        this.refreshMachineControls();
        this.refreshObjectHistoryLiveState();
      }
      this.checkForVictory();
      this.checkForDefeat();
    }
    this.render();
    this.input.endFrame();

    requestAnimationFrame((nextTime) => this.frame(nextTime));
  }

  handleStateInput() {
    if (this.objectHistoryOpen) {
      if (this.input.wasPressed("Escape")) {
        this.closeObjectHistory();
      }
      return;
    }
    if (this.historyOpen) {
      if (this.input.wasPressed("Escape", "KeyH")) {
        this.closeHistory();
      }
      return;
    }
    if (this.state === GameState.MENU &&
      this.input.wasPressed("Enter", "Space") &&
      !this.input.isControlFocused()) {
      this.startGame();
    } else if (this.state === GameState.PLAYING && this.input.wasPressed("Escape")) {
      this.pauseGame();
    } else if (this.state === GameState.PLAYING &&
      this.input.wasPressed("KeyH") &&
      !this.input.isControlFocused()) {
      this.openHistory();
    } else if (this.state === GameState.PLAYING &&
      this.input.wasPressed("KeyR") &&
      !this.input.isControlFocused()) {
      this.rewindNearbyMachine();
    } else if (this.state === GameState.PLAYING &&
      this.input.wasPressed("KeyQ") &&
      !this.input.isControlFocused()) {
      this.rotateNearbyValve(-1);
    } else if (this.state === GameState.PLAYING &&
      this.input.wasPressed("KeyE") &&
      !this.input.isControlFocused()) {
      this.interactWithNearbyMachine();
    } else if (this.state === GameState.PAUSED && this.input.wasPressed("Escape")) {
      this.resumeGame();
    }
  }

  interactWithNearbyMachine() {
    const player = this.objects.objects.find((object) => object instanceof Player);
    if (!player) {
      return;
    }
    const machine = this.machineNetwork.getNearbyMachine(player.x, player.y);
    if (machine) {
      this.operateMachine(machine.id);
    }
  }

  rotateNearbyValve(direction) {
    const player = this.objects.objects.find((object) => object instanceof Player);
    if (!player) {
      return;
    }
    const valve = this.machineNetwork.getNearbyValve(player.x, player.y);
    if (valve) {
      this.operateMachine(valve.id, direction);
    }
  }

  rewindNearbyMachine() {
    const player = this.objects.objects.find((object) => object instanceof Player);
    if (!player) {
      return;
    }
    const machine = this.machineNetwork.getNearbyMachine(player.x, player.y);
    if (machine) {
      this.rewindMachine(machine.id);
    }
  }

  updateInteractionPrompt() {
    const player = this.objects.objects.find((object) => object instanceof Player);
    const machine = player
      ? this.machineNetwork.getNearbyMachine(player.x, player.y)
      : null;
    this.interactionPrompt.hidden = !machine || this.state !== GameState.PLAYING;
    if (!machine || this.state !== GameState.PLAYING) {
      return;
    }

    const action = machine.kind === "valve"
      ? `Q / E  ·  TURN ${machine.name} (${machine.position * 45}°)`
      : machine.kind === "pressure-pipe"
        ? `E  ·  ${machine.enabled ? "DISCONNECT" : "CONNECT"} ${machine.name}`
        : `E  ·  ${machine.enabled ? "SWITCH OFF" : "SWITCH ON"} ${machine.name}`;
    const activationCost = !machine.enabled
      ? ` · ACTIVATE ${this.getMachineActivationCost(machine)} CELL`
      : "";
    const rewind = this.machineHistory.getObjectActionCount(machine.id) > 0
      ? " · R REVIEWS DEPENDENCIES BEFORE REWIND"
      : "";
    const prompt = `${action}${activationCost}${rewind}`;
    if (this.interactionPrompt.textContent !== prompt) {
      this.interactionPrompt.textContent = prompt;
    }
  }

  isLevelUnlocked(levelId) {
    if (levelId === "foundry") {
      return true;
    }
    if (levelId === "boiler") {
      return this.completedLevels.has("foundry");
    }
    if (levelId === "switchyard") {
      return this.completedLevels.has("foundry") &&
        this.completedLevels.has("boiler");
    }
    return false;
  }

  refreshLevelLocks() {
    document.querySelectorAll(".level-option").forEach((button) => {
      const levelId = button.dataset.level;
      const unlocked = this.isLevelUnlocked(levelId);
      button.disabled = !unlocked;
      button.classList.toggle("is-locked", !unlocked);
      button.setAttribute(
        "aria-label",
        unlocked
          ? LEVELS[levelId].name
          : `${LEVELS[levelId].name} locked`,
      );
      const lock = button.querySelector(".level-check");
      if (lock) {
        lock.textContent = unlocked ? "✓" : "LOCK";
      }
    });
  }

  markLevelComplete(levelId) {
    if (!LEVELS[levelId] || this.completedLevels.has(levelId)) {
      return;
    }
    this.completedLevels.add(levelId);
    try {
      localStorage.setItem(
        "rewind-steam-completed",
        JSON.stringify([...this.completedLevels]),
      );
    } catch (error) {
      console.warn("Could not save completed level progress.", error);
    }
    this.refreshLevelLocks();
  }

  selectLevel(levelId) {
    const level = LEVELS[levelId];
    if (!level) {
      throw new Error(`Unknown game level "${levelId}".`);
    }
    if (!this.isLevelUnlocked(levelId)) {
      const required = levelId === "boiler"
        ? "Complete THE FOUNDRY to unlock BOILER ROW."
        : "Complete BOILER ROW to unlock THE PRESSURE MAZE.";
      this.levelDescription.textContent = required;
      this.triggerScreenFeedback("LEVEL LOCKED", "warning");
      this.sound.play("warning");
      return;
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

  updateFoundryTutorial() {
    if (!this.foundryTutorial.enabled) {
      return;
    }
    const step = FOUNDRY_TUTORIAL_STEPS[this.foundryTutorial.step];
    if (!step) {
      return;
    }
    if (this.isFoundryTutorialStepComplete(step.id)) {
      this.foundryTutorial.step += 1;
      this.renderFoundryTutorial();
      return;
    }
  }

  isFoundryTutorialStepComplete(stepId) {
    switch (stepId) {
      case "intake-valve":
      case "restore-intake":
        return this.machineNetwork.byId.get("valve-west").position > 0;
      case "selective-rewind":
        return this.foundryTutorial.rewindDemonstrated;
      case "turbine":
        return this.machineNetwork.byId.get("output-turbine").enabled;
      case "balance":
        return this.pressureBalanceComplete;
      default:
        throw new Error(`Unknown Foundry tutorial step "${stepId}".`);
    }
  }

  renderFoundryTutorial() {
    this.levelGuide.hidden = !this.foundryTutorial.enabled;
    if (!this.foundryTutorial.enabled) {
      return;
    }
    const step = FOUNDRY_TUTORIAL_STEPS[this.foundryTutorial.step];
    this.levelGuideStatus.dataset.state = "info";
    if (!step) {
      this.levelGuidePhase.textContent = "MISSION COMPLETE";
      this.levelGuideTitle.textContent = "Foundry restored";
      this.levelGuideInstruction.textContent =
        "The pressure network is balanced. Boiler Row introduces more machines and hazards.";
      this.levelGuideStatus.textContent = "4 MACHINES ONLINE · NETWORK BALANCED";
      return;
    }
    this.levelGuidePhase.textContent =
      `FIELD LESSON ${String(this.foundryTutorial.step + 1).padStart(2, "0")} / ` +
      `${String(FOUNDRY_TUTORIAL_STEPS.length).padStart(2, "0")}`;
    this.levelGuideTitle.textContent = step.title;
    this.levelGuideInstruction.textContent = step.instruction;
    this.levelGuideStatus.textContent = step.id === "balance"
      ? `HOLD AT ${MIN_SAFE_PRESSURE}-${MAX_SAFE_PRESSURE} PSI FOR ${PRESSURE_BALANCE_HOLD_SECONDS} SECONDS`
      : "";
  }

  startGame() {
    if (!this.isLevelUnlocked(this.selectedLevelId)) {
      this.returnToMenu();
      this.triggerScreenFeedback("COMPLETE THE REQUIRED LEVEL FIRST", "warning");
      return;
    }
    this.machineNetwork.reset();
    this.machineNetwork.setHazardsEnabled(
      this.selectedLevelId !== "foundry",
      this.selectedLevelId,
    );
    if (this.selectedLevelId === "switchyard") {
      this.machineNetwork.configureSwitchyard();
    }
    this.foundryTutorial.enabled = this.selectedLevelId === "foundry";
    this.foundryTutorial.step = 0;
    this.foundryTutorial.rewindDemonstrated = false;
    if (this.foundryTutorial.enabled) {
      this.machineNetwork.configureFoundryTutorial();
    }
    this.machineHistory.reset();
    if (this.selectedLevelId === "switchyard") {
      const reserveValve = this.machineNetwork.byId.get("valve-reserve");
      const previousValveState = this.machineHistory.snapshotMachine(reserveValve);
      previousValveState.valvePosition = 1;
      previousValveState.activation = true;
      previousValveState.rotation = Math.PI / 4;
      this.machineHistory.recordObjectAction(
        previousValveState,
        "SURGE OPENED · 45° → 90°",
        0,
      );
    }
    this.rebuildMachineControls();
    this.rewindEnergy = REWIND_ENERGY_CAPACITY;
    this.setResourceFeedback("");
    this.historyTimer = 0;
    this.gameTime = 0;
    this.pressureBalanceTimer = 0;
    this.pressureBalanceComplete = false;
    this.networkFailureTimer = 0;
    this.pressureReport = this.machineNetwork.getPressureSafetyReport();
    this.historyOpen = false;
    this.objectHistoryOpen = false;
    this.objectHistoryMachineId = null;
    this.objectHistoryPlayback = false;
    this.pendingObjectRewind = null;
    this.historyPanel.hidden = true;
    this.objectHistoryPanel.hidden = true;
    this.objects.clear();
    this.objects.add(new Player(
      GAME_WIDTH / 2,
      250,
      LEVELS[this.selectedLevelId].playerSpeed,
      this.machineNetwork.colliders,
      () => this.machineNetwork.getPressureEnvironment(),
    ));
    this.state = GameState.PLAYING;
    this.menu.hidden = true;
    this.pauseScreen.hidden = true;
    this.victoryScreen.hidden = true;
    this.defeatScreen.hidden = true;
    this.hud.hidden = false;
    this.machineDock.hidden = false;
    this.machineDock.dataset.level = this.selectedLevelId;
    this.interactionPrompt.hidden = true;
    this.machineUiTimer = 0;
    this.levelHud.textContent = LEVELS[this.selectedLevelId].name;
    this.renderFoundryTutorial();
    this.updateResourceDisplay();
    this.refreshMachineControls();
    this.sound.play("start");
    this.canvas.focus();
  }

  pauseGame() {
    if (this.state !== GameState.PLAYING) {
      return;
    }
    this.state = GameState.PAUSED;
    this.pauseScreen.hidden = false;
    this.interactionPrompt.hidden = true;
    this.canvas.style.cursor = "";
    this.refreshMachineControls();
    this.sound.play("pause");
    this.getElement("#resume-game").focus();
  }

  resumeGame() {
    if (this.state !== GameState.PAUSED) {
      return;
    }
    this.state = GameState.PLAYING;
    this.pauseScreen.hidden = true;
    this.refreshMachineControls();
    this.sound.play("select");
    this.canvas.focus();
  }

  returnToMenu() {
    this.state = GameState.MENU;
    this.foundryTutorial.enabled = false;
    this.renderFoundryTutorial();
    this.victoryScreen.hidden = true;
    this.defeatScreen.hidden = true;
    this.historyOpen = false;
    this.objectHistoryOpen = false;
    this.objectHistoryMachineId = null;
    this.objectHistoryPlayback = false;
    this.pendingObjectRewind = null;
    this.historyPanel.hidden = true;
    this.objectHistoryPanel.hidden = true;
    this.machineHistory.reset();
    this.objects.clear();
    this.machineNetwork.reset();
    this.hoveredMachineId = null;
    this.menu.hidden = false;
    this.hud.hidden = true;
    this.machineDock.hidden = true;
    this.interactionPrompt.hidden = true;
    this.pauseScreen.hidden = true;
    this.getElement("#start-game").focus();
    this.refreshLevelLocks();
  }

  render() {
    const context = this.context;
    this.environment.render(context, this.machineNetwork, this.hoveredMachineId);

    if (this.state === GameState.PLAYING ||
      this.state === GameState.PAUSED ||
      this.state === GameState.VICTORY) {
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
