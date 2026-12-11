export const TERMINAL_WIDTH = 1280;
export const TERMINAL_HEIGHT = 720;
export const STATUS_LIMIT = 98;
export const MIN_SPEED = 0.5;
export const MAX_SPEED = 2;

const LEFT = 96;
const RIGHT = 1184;
const FIRST_BASELINE = 110;
const STATUS_BASELINE = 101;
const BOTTOM_BASELINE = 664;
const LINE_HEIGHT = 42;
const VISIBLE_ROWS = 13;
const START_DELAY = 320;
const FINAL_DELAY = 2000;
const BLINK_INTERVAL = 320;
const MIN_FRAME_DELAY = 20;
const GIF_TICK = 10;
const NORMAL_KEY_DELAY = 80;
const MAX_KEY_DELAY = 400;
const SYNC_STEPS = 12;
const SCROLL_STEPS = 6;
const STEP_DELAY = 30;
const FONT_NAME = 'Terminal VT323';
const TEXT_COLOR = '#98f8a5';
const GLOW_COLOR = 'rgba(152, 248, 165, .38)';
const GLYPH_TOP = 44;
const GLYPH_HEIGHT = 60;
const GLYPH_PAD = 4;
const GLASS_X_FIT = .91;
const GLASS_Y_FIT = .87;
const GLASS_BOW = 6;
const GLASS_STRIP_WIDTH = 32;
const BODY_STYLE = { size: 40, cell: 16 };
const PINNED_STYLE = { size: 28, cell: 11 };
const whitespace = /^\s+$/u;
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;

let assetPromise;

function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function glassX(x) {
  const center = TERMINAL_WIDTH / 2;
  return Math.round(center + (x - center) * GLASS_X_FIT);
}

function glassInset(x) {
  const distance = Math.min(1, Math.abs(2 * x - LEFT - RIGHT) / (RIGHT - LEFT));
  return GLASS_BOW * distance ** 2;
}

function glassY(y, inset = 0) {
  const center = TERMINAL_HEIGHT / 2;
  return center + (y - center) * (GLASS_Y_FIT - inset / center);
}

function makeGlassReflection() {
  const reflection = surface(TERMINAL_WIDTH, TERMINAL_HEIGHT);
  const draw = reflection.getContext('2d');

  // Follow the inner surface of the curved tube in the backdrop.
  draw.beginPath();
  draw.moveTo(190, 73);
  draw.bezierCurveTo(390, 52, 890, 52, 1090, 73);
  draw.bezierCurveTo(1186, 82, 1196, 120, 1206, 191);
  draw.quadraticCurveTo(1225, 360, 1206, 529);
  draw.bezierCurveTo(1196, 600, 1186, 638, 1090, 647);
  draw.bezierCurveTo(890, 668, 390, 668, 190, 647);
  draw.bezierCurveTo(94, 638, 84, 600, 74, 529);
  draw.quadraticCurveTo(55, 360, 74, 191);
  draw.bezierCurveTo(84, 120, 94, 82, 190, 73);
  draw.closePath();
  draw.clip();

  // A broad reflection and a narrower highlight from the same light source.
  draw.translate(320, 104);
  draw.rotate(-.15);
  draw.scale(510, 228);
  const wash = draw.createRadialGradient(0, 0, 0, 0, 0, 1);
  wash.addColorStop(0, 'rgba(177, 205, 214, .15)');
  wash.addColorStop(.5, 'rgba(177, 205, 214, .07)');
  wash.addColorStop(1, 'rgba(177, 205, 214, 0)');
  draw.fillStyle = wash;
  draw.fillRect(-1, -1, 2, 2);

  draw.scale(.78, .23);
  const highlight = draw.createRadialGradient(0, 0, 0, 0, 0, 1);
  highlight.addColorStop(0, 'rgba(215, 232, 236, .07)');
  highlight.addColorStop(1, 'rgba(215, 232, 236, 0)');
  draw.fillStyle = highlight;
  draw.fillRect(-1, -1, 2, 2);
  return reflection;
}

export async function loadTerminalAssets() {
  if (!assetPromise) {
    assetPromise = prepareAssets().catch(error => {
      assetPromise = undefined;
      throw error;
    });
  }
  return assetPromise;
}

async function prepareAssets() {
  const background = new Image();
  background.src = new URL('./assets/retroterminal.png', import.meta.url).href;
  const fontUrl = new URL('./assets/VT323-Regular.ttf', import.meta.url).href;
  const font = new FontFace(FONT_NAME, `url("${fontUrl}")`);
  await Promise.all([background.decode(), font.load()]);
  document.fonts.add(font);

  const backdrop = surface(TERMINAL_WIDTH, TERMINAL_HEIGHT);
  const backdropContext = backdrop.getContext('2d');
  const scale = Math.max(TERMINAL_WIDTH / background.width, TERMINAL_HEIGHT / background.height);
  const width = background.width * scale;
  const height = background.height * scale;
  backdropContext.drawImage(background, (TERMINAL_WIDTH - width) / 2, (TERMINAL_HEIGHT - height) / 2, width, height);

  const pixels = backdropContext.getImageData(0, 0, TERMINAL_WIDTH, TERMINAL_HEIGHT);
  for (let index = 0; index < pixels.data.length; index += 4) {
    // Let the stationary raster show through the moving phosphor text.
    pixels.data[index + 3] = Math.min(248, 210 + 2 * pixels.data[index + 1]);
  }
  const raster = surface(TERMINAL_WIDTH, TERMINAL_HEIGHT);
  raster.getContext('2d').putImageData(pixels, 0, 0);
  return { backdrop, raster, reflection: makeGlassReflection() };
}

function cellsOf(text) {
  return segmenter ? Array.from(segmenter.segment(text), item => item.segment) : Array.from(text);
}

function pinnedLineCells(text, label) {
  const content = (text ?? '').normalize('NFC');
  if (/[\p{Cc}\u2028\u2029]/u.test(content)) throw new Error(`The ${label} must fit on one line.`);
  const cells = content.trim() ? cellsOf(content) : [];
  if (cells.length > STATUS_LIMIT) throw new Error(`The ${label} can contain up to ${STATUS_LIMIT} characters.`);
  return cells;
}

function pinnedLineLeft(columnCount, alignment) {
  const remainingWidth = RIGHT - LEFT - columnCount * PINNED_STYLE.cell;
  if (alignment === 'right') return LEFT + remainingWidth;
  if (alignment === 'center') return LEFT + Math.round(remainingWidth / 2);
  return LEFT;
}

function wrapLine(line, columns) {
  const cells = [];
  for (const cell of cellsOf(line.trimEnd())) {
    if (cell === '\t') cells.push(...Array(4 - cells.length % 4).fill(' '));
    else cells.push(cell);
  }
  const rows = [];
  let start = 0;
  while (cells.length - start > columns) {
    const limit = start + columns;
    let breakAt = limit;
    while (breakAt > start && !whitespace.test(cells[breakAt])) breakAt--;
    if (breakAt === start || cells.slice(start, breakAt).every(cell => whitespace.test(cell))) breakAt = limit;
    rows.push(cells.slice(start, breakAt));
    start = breakAt;
    while (start < cells.length && whitespace.test(cells[start])) start++;
  }
  rows.push(cells.slice(start));
  return rows;
}

function burstWeights(message) {
  let state = 0x811c9dc5;
  for (let index = 0; index < message.length; index++) {
    state = Math.imul(state ^ message.charCodeAt(index), 0x01000193);
  }
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state >>> 16;
  }
  let keysLeft = 2 + random() % 3;
  let pace = 19 + random() % 20;
  return () => {
    const weight = pace + random() % 15;
    keysLeft--;
    if (keysLeft > 0) return weight;

    const pause = 150 + random() % 85;
    keysLeft = 3 + random() % 6;
    pace = 19 + random() % 20;
    return weight + pause;
  };
}

function assignTypingDelays(strokes, message, speed) {
  const keys = strokes.flat();
  keys.pop(); // The final glyph uses the fixed end hold.
  if (!keys.length) return;

  const nextWeight = burstWeights(message);
  const weights = keys.map(key => nextWeight() + key.delay - NORMAL_KEY_DELAY);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const normalTime = keys.reduce((sum, key) => sum + key.delay, 0);
  const variableTicks = Math.round(normalTime / (speed * GIF_TICK)) - keys.length * MIN_FRAME_DELAY / GIF_TICK;
  let weightSoFar = 0;
  let ticksSoFar = 0;

  // Round cumulative times so the GIF's centisecond precision doesn't change the average rate.
  keys.forEach((key, index) => {
    weightSoFar += weights[index];
    const ticks = Math.round(variableTicks * weightSoFar / totalWeight);
    key.delay = MIN_FRAME_DELAY + (ticks - ticksSoFar) * GIF_TICK;
    ticksSoFar = ticks;
  });
}

export function createAnimation(message, status = '', speed = 1, bottomLine = '', alignments = {}) {
  const content = message.replace(/\r\n?/g, '\n').normalize('NFC').trimEnd();
  if (!Number.isFinite(speed) || speed < MIN_SPEED || speed > MAX_SPEED) {
    throw new RangeError('Typing speed must be between 0.5× and 2×.');
  }
  if (!content.trim()) throw new Error('Enter a message first.');
  if (/\p{Cc}/u.test(content.replace(/[\n\t]/g, ''))) throw new Error('The message contains an invalid control character.');
  const statusCells = pinnedLineCells(status, 'status line');
  const bottomCells = pinnedLineCells(bottomLine, 'bottom line');
  const statusLeft = pinnedLineLeft(statusCells.length, alignments?.status);
  const bottomLeft = pinnedLineLeft(bottomCells.length, alignments?.bottom);

  const firstBaseline = FIRST_BASELINE + (statusCells.length ? LINE_HEIGHT : 0);
  const visibleRows = VISIBLE_ROWS - Number(Boolean(statusCells.length));
  const columns = (RIGHT - LEFT) / BODY_STYLE.cell;
  const rows = content.split('\n').flatMap(line => wrapLine(line, columns));
  const strokes = rows.map(row => {
    const keys = [];
    row.forEach((character, column) => {
      if (whitespace.test(character)) {
        const previous = keys.at(-1);
        if (previous) previous.delay = Math.min(previous.delay + 30, MAX_KEY_DELAY);
      } else {
        const punctuationPause = '.!?…'.includes(character) ? 170 : ',;:'.includes(character) ? 90 : 0;
        keys.push({ column, delay: NORMAL_KEY_DELAY + punctuationPause });
      }
    });
    const last = keys.at(-1);
    if (last) last.delay = Math.min(last.delay + 100, MAX_KEY_DELAY);
    return keys;
  });
  assignTypingDelays(strokes, content, speed);

  const frames = [{ delay: STEP_DELAY }];
  for (let step = 0; step < SYNC_STEPS; step++) {
    frames.push({ delay: STEP_DELAY, syncY: Math.round(48 + step * 596 / (SYNC_STEPS - 1)) });
  }
  frames.push({ delay: STEP_DELAY });

  let elapsed = 0;
  function show(state, delay, cursor) {
    while (delay) {
      const phase = Math.floor(elapsed / BLINK_INTERVAL);
      const untilBlink = BLINK_INTERVAL - elapsed % BLINK_INTERVAL;
      const hold = cursor && untilBlink >= MIN_FRAME_DELAY && delay - untilBlink >= MIN_FRAME_DELAY
        ? untilBlink : delay;
      frames.push({ ...state, ready: true, delay: hold, cursor: phase % 2 === 0 ? cursor : null });
      elapsed += hold;
      delay -= hold;
    }
  }
  show({ first: 0, last: -1 }, START_DELAY, { x: LEFT + 2, y: firstBaseline });

  const finalStroke = strokes.at(-1).at(-1);
  strokes.forEach((keys, index) => {
    const first = Math.max(0, index - visibleRows + 1);
    if (index >= visibleRows) {
      for (let step = 1; step <= SCROLL_STEPS; step++) {
        show({ first: first - 1, last: index - 1, offset: step * LINE_HEIGHT / SCROLL_STEPS,
          ghost: 0.17 * (SCROLL_STEPS - step) / (SCROLL_STEPS - 1) }, STEP_DELAY, null);
      }
    }
    for (const key of keys) {
      const final = key === finalStroke;
      const y = firstBaseline + (index - first) * LINE_HEIGHT;
      const x = LEFT + (key.column + 1) * BODY_STYLE.cell + 2;
      const delay = final ? FINAL_DELAY : key.delay;
      show({ first, last: index, columns: key.column + 1 }, delay, final ? null : { x, y });
    }
  });

  return {
    frames, rows, statusCells, bottomCells, statusLeft, bottomLeft, firstBaseline,
    duration: elapsed + (SYNC_STEPS + 2) * STEP_DELAY,
  };
}

export function createRenderer(canvas, assets) {
  canvas.width = TERMINAL_WIDTH;
  canvas.height = TERMINAL_HEIGHT;
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  const layer = surface(TERMINAL_WIDTH, TERMINAL_HEIGHT);
  const phosphor = layer.getContext('2d');
  const glass = surface(TERMINAL_WIDTH, TERMINAL_HEIGHT);
  const optics = glass.getContext('2d');
  const strips = [];
  for (let x = LEFT - GLYPH_PAD; x < RIGHT + GLYPH_PAD; x += GLASS_STRIP_WIDTH) {
    const end = Math.min(x + GLASS_STRIP_WIDTH, RIGHT + GLYPH_PAD);
    const left = glassX(x);
    const inset = glassInset((x + end) / 2);
    const top = glassY(0, inset);
    strips.push([x, 0, end - x, TERMINAL_HEIGHT, left, top, glassX(end) - left, TERMINAL_HEIGHT - 2 * top]);
  }
  const glyphs = new Map();
  let activeAnimation;
  let rowImages;
  let pinnedImages;

  function glyphFor(cell, style) {
    const key = `${style.size}:${cell}`;
    if (!glyphs.has(key)) {
      const glyph = surface(style.cell + 2 * GLYPH_PAD, GLYPH_HEIGHT);
      const draw = glyph.getContext('2d');
      draw.font = `${style.size}px "${FONT_NAME}", monospace`;
      draw.textBaseline = 'alphabetic';
      draw.fillStyle = TEXT_COLOR;
      draw.shadowColor = GLOW_COLOR;
      draw.shadowBlur = 3;
      draw.fillText(cell, GLYPH_PAD, GLYPH_TOP, style.cell);
      glyphs.set(key, glyph);
    }
    return glyphs.get(key);
  }

  function drawCells(target, cells, style, max, x, y) {
    for (let column = 0; column < max; column++) {
      const cell = cells[column];
      if (!whitespace.test(cell)) target.drawImage(glyphFor(cell, style), x + column * style.cell, y);
    }
  }

  function makeRow(cells, style) {
    const image = surface(cells.length * style.cell + 2 * GLYPH_PAD, GLYPH_HEIGHT);
    drawCells(image.getContext('2d'), cells, style, cells.length, 0, 0);
    return image;
  }

  function rowFor(index) {
    if (!rowImages.has(index)) rowImages.set(index, makeRow(activeAnimation.rows[index], BODY_STYLE));
    return rowImages.get(index);
  }

  function paintFrame(animation, index) {
    const frame = animation.frames[index];
    if (frame.syncY !== undefined) {
      const top = glassY(frame.syncY);
      const bottom = glassY(frame.syncY + 22);
      const left = glassX(LEFT - GLYPH_PAD);
      const right = glassX(RIGHT + GLYPH_PAD);
      const band = context.createLinearGradient(0, top, 0, bottom);
      band.addColorStop(0, 'rgba(152, 248, 165, 0)');
      band.addColorStop(.5, 'rgba(152, 248, 165, .14)');
      band.addColorStop(1, 'rgba(152, 248, 165, 0)');
      context.fillStyle = band;
      context.fillRect(left, top, right - left, bottom - top);
    }
    if (!frame.ready) return;
    if (activeAnimation !== animation) {
      activeAnimation = animation;
      rowImages = new Map();
      glyphs.clear();
      pinnedImages = [
        { cells: animation.statusCells, baseline: STATUS_BASELINE, left: animation.statusLeft },
        { cells: animation.bottomCells, baseline: BOTTOM_BASELINE, left: animation.bottomLeft },
      ].filter(({ cells }) => cells.length)
        .map(({ cells, baseline, left }) => ({ image: makeRow(cells, PINNED_STYLE), baseline, left }));
    }

    phosphor.clearRect(0, 0, TERMINAL_WIDTH, TERMINAL_HEIGHT);
    if (pinnedImages.length) {
      phosphor.globalAlpha = .635;
      for (const { image, baseline, left } of pinnedImages) {
        phosphor.drawImage(image, left - GLYPH_PAD, baseline - GLYPH_TOP);
      }
      phosphor.globalAlpha = 1;
    }

    const { firstBaseline } = animation;
    const scrollTop = firstBaseline - 39;
    const cellLeft = LEFT - GLYPH_PAD;
    phosphor.save();
    phosphor.beginPath();
    phosphor.rect(cellLeft, scrollTop, RIGHT - LEFT + 2 * GLYPH_PAD, 635 - scrollTop);
    phosphor.clip();
    for (let row = frame.first; row <= frame.last; row++) {
      const y = firstBaseline + (row - frame.first) * LINE_HEIGHT - (frame.offset ?? 0) - GLYPH_TOP;
      if (row === frame.last && frame.columns !== undefined && frame.columns < animation.rows[row].length) {
        drawCells(phosphor, animation.rows[row], BODY_STYLE, frame.columns, cellLeft, y);
      } else {
        phosphor.drawImage(rowFor(row), cellLeft, y);
      }
    }
    if (frame.ghost) {
      phosphor.globalAlpha = frame.ghost;
      phosphor.drawImage(rowFor(frame.first), cellLeft, firstBaseline - GLYPH_TOP);
    }
    phosphor.restore();
    // Fit the logical screen to the glass with a subtle vertical bow. The raster stays fixed in glass coordinates.
    optics.clearRect(0, 0, TERMINAL_WIDTH, TERMINAL_HEIGHT);
    for (const strip of strips) optics.drawImage(layer, ...strip);
    optics.globalCompositeOperation = 'destination-in';
    optics.drawImage(assets.raster, 0, 0);
    optics.globalCompositeOperation = 'source-over';
    context.drawImage(glass, 0, 0);

    if (frame.cursor) {
      const { x, y } = frame.cursor;
      const left = glassX(x);
      const inset = glassInset(x + 6);
      const top = glassY(y - 22, inset);
      context.save();
      context.fillStyle = TEXT_COLOR;
      context.shadowColor = GLOW_COLOR;
      context.shadowBlur = 3;
      context.fillRect(left, top, glassX(x + 12) - left, glassY(y, inset) - top);
      context.restore();
    }
  }

  function paint(animation, index) {
    context.drawImage(assets.backdrop, 0, 0);
    if (animation) paintFrame(animation, index);
    context.drawImage(assets.reflection, 0, 0);
  }

  return { paint };
}
