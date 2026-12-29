const GAME_WIDTH = 960;
const GAME_HEIGHT = 540;
const MAX_DELTA_SECONDS = 1 / 30;

const GameState = Object.freeze({
  MENU: "menu",
  PLAYING: "playing",
  PAUSED: "paused",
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

      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(event.code)) {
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

  endFrame() {
    this.pressedKeys.clear();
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
  constructor(x, y) {
    super(x, y);
    this.radius = 18;
    this.speed = 260;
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
    context.fillStyle = "#8bd5ff";
    context.shadowColor = "#8bd5ff";
    context.shadowBlur = 18;
    context.fill();
    context.shadowBlur = 0;
  }
}

class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    if (!this.context) {
      throw new Error("Unable to initialize the 2D canvas context.");
    }

    this.input = new Input(canvas);
    this.objects = new ObjectManager();
    this.state = GameState.MENU;
    this.lastFrameTime = 0;
    this.animationFrameId = null;
    this.handlePointerDown = this.handlePointerDown.bind(this);
    this.canvas.addEventListener("pointerdown", this.handlePointerDown);
  }

  start() {
    this.animationFrameId = requestAnimationFrame((time) => this.frame(time));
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

    this.animationFrameId = requestAnimationFrame((nextTime) => this.frame(nextTime));
  }

  handleStateInput() {
    if (this.state === GameState.MENU && this.input.wasPressed("Enter", "Space")) {
      this.startGame();
    } else if (this.state === GameState.PLAYING && this.input.wasPressed("Escape")) {
      this.state = GameState.PAUSED;
    } else if (this.state === GameState.PAUSED && this.input.wasPressed("Escape", "Enter", "Space")) {
      this.state = GameState.PLAYING;
    }
  }

  handlePointerDown() {
    if (this.state === GameState.MENU) {
      this.startGame();
    } else if (this.state === GameState.PAUSED) {
      this.state = GameState.PLAYING;
    }
  }

  startGame() {
    this.objects.clear();
    this.objects.add(new Player(GAME_WIDTH / 2, GAME_HEIGHT / 2));
    this.state = GameState.PLAYING;
  }

  render() {
    const context = this.context;
    context.clearRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
    context.fillStyle = "#151d2a";
    context.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

    if (this.state === GameState.PLAYING) {
      this.objects.render(context);
    } else {
      this.renderOverlay();
    }
  }

  renderOverlay() {
    const context = this.context;
    const title = this.state === GameState.PAUSED ? "Paused" : "Ready?";
    const instruction = this.state === GameState.PAUSED
      ? "Press Escape or click to continue"
      : "Press Enter or click to start";

    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#eef2f8";
    context.font = "600 38px system-ui, sans-serif";
    context.fillText(title, GAME_WIDTH / 2, GAME_HEIGHT / 2 - 18);
    context.fillStyle = "#aab6c8";
    context.font = "18px system-ui, sans-serif";
    context.fillText(instruction, GAME_WIDTH / 2, GAME_HEIGHT / 2 + 28);
  }
}

const canvas = document.querySelector("#game-canvas");
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('Required canvas element "#game-canvas" was not found.');
}

const game = new Game(canvas);
game.start();
