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
    this.renderEnvironment(context);

    if (this.state === GameState.PLAYING || this.state === GameState.PAUSED) {
      this.objects.render(context);
    }
  }

  renderEnvironment(context) {
    const wall = context.createLinearGradient(0, 0, 0, GAME_HEIGHT);
    wall.addColorStop(0, "#272a27");
    wall.addColorStop(0.68, "#1c201e");
    wall.addColorStop(1, "#111514");
    context.fillStyle = wall;
    context.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

    context.fillStyle = "rgb(197 156 87 / 4%)";
    context.fillRect(0, 410, GAME_WIDTH, 190);

    context.strokeStyle = "rgb(207 194 160 / 7%)";
    context.lineWidth = 1;
    for (let x = 0; x < GAME_WIDTH; x += 48) {
      context.beginPath();
      context.moveTo(x, 0);
      context.lineTo(x, GAME_HEIGHT);
      context.stroke();
    }
    for (let y = 0; y < GAME_HEIGHT; y += 48) {
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(GAME_WIDTH, y);
      context.stroke();
    }

    this.drawPipe(context, 92, 0, 92, 385, 20);
    this.drawPipe(context, 92, 385, 350, 385, 20);
    this.drawPipe(context, 786, 0, 786, 433, 24);
    this.drawPipe(context, 786, 433, 960, 433, 24);
    this.drawPipe(context, 580, 84, 786, 84, 12);

    context.fillStyle = "#343834";
    context.fillRect(0, 438, GAME_WIDTH, 10);
    context.fillStyle = "#111413";
    context.fillRect(0, 448, GAME_WIDTH, 152);
    context.strokeStyle = "rgb(215 174 103 / 18%)";
    context.beginPath();
    context.moveTo(0, 449);
    context.lineTo(GAME_WIDTH, 449);
    context.stroke();
    for (let x = 24; x < GAME_WIDTH; x += 72) {
      context.fillStyle = "rgb(183 165 122 / 13%)";
      context.fillRect(x, 474, 34, 2);
    }

    context.fillStyle = "rgb(228 179 98 / 72%)";
    context.beginPath();
    context.arc(92, 212, 4, 0, Math.PI * 2);
    context.arc(786, 252, 4, 0, Math.PI * 2);
    context.fill();
  }

  drawPipe(context, x1, y1, x2, y2, width) {
    context.lineCap = "round";
    context.lineJoin = "round";
    context.strokeStyle = "#111413";
    context.lineWidth = width + 9;
    context.beginPath();
    context.moveTo(x1, y1);
    context.lineTo(x2, y2);
    context.stroke();

    const metal = context.createLinearGradient(
      Math.min(x1, x2) - width,
      Math.min(y1, y2),
      Math.max(x1, x2) + width,
      Math.max(y1, y2),
    );
    metal.addColorStop(0, "#5e625c");
    metal.addColorStop(0.26, "#303531");
    metal.addColorStop(0.55, "#77786e");
    metal.addColorStop(0.76, "#343936");
    metal.addColorStop(1, "#53574f");
    context.strokeStyle = metal;
    context.lineWidth = width;
    context.beginPath();
    context.moveTo(x1, y1);
    context.lineTo(x2, y2);
    context.stroke();

    context.strokeStyle = "rgb(235 221 190 / 17%)";
    context.lineWidth = Math.max(1, width * 0.12);
    context.beginPath();
    context.moveTo(x1 - width * 0.16, y1);
    context.lineTo(x2 - width * 0.16, y2);
    context.stroke();
  }
}

const canvas = document.querySelector("#game-canvas");
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('Required canvas element "#game-canvas" was not found.');
}

const game = new Game(canvas);
game.start();
