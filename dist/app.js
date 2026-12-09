import { createAnimation, createRenderer, loadTerminalAssets } from "./terminal.js";
import { encodeGif } from "./gif.js";

const editor = document.querySelector("#editor");
const message = document.querySelector("#message");
const statusLine = document.querySelector("#status-line");
const speed = document.querySelector("#speed");
const speedValue = document.querySelector("#speed-value");
const counter = document.querySelector("#message-count");
const example = document.querySelector("#example");
const canvas = document.querySelector("#terminal");
const monitor = document.querySelector(".monitor");
const preview = document.querySelector("#preview-button");
const download = document.querySelector("#download");
const playback = document.querySelector("#playback");
const position = document.querySelector("#position");
const time = document.querySelector("#time");
const feedback = document.querySelector("#feedback");

const testMessage = [
  "SIGNALPROV / RELÄ 07",
  "01  BÄRVÅG OK",
  "02  SYNK OK",
  "03  KANAL 04",
  "04  RELÄ 07",
  "05  BUFFERT OK",
  "06  KLOCKA OK",
  "07  DATA 001",
  "08  DATA 002",
  "09  DATA 003",
  "10  DATA 004",
  "11  DATA 005",
  "12  RULLNING START",
  "13  RULLNING PÅGÅR",
  "14  KVITTENS MOTTAGEN",
  "15  LÄNK STABIL",
  "16  TEST KLART",
].join("\n");

let renderer;
let terminalAssets;
let current;
let frameEnds = [];
let paintedFrame = -1;
let playhead = 0;
let animationRequest = 0;
let exportController;
let renderedMessage = "";
let renderedStatus = "";
const speedNumber = new Intl.NumberFormat("sv-SE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function showFeedback(text, isError = false) {
  feedback.textContent = text;
  feedback.toggleAttribute("data-error", isError);
}

function refreshEditor() {
  const hasText = message.value.trim().length > 0;
  counter.textContent = `${message.value.length} / ${message.maxLength}`;
  preview.disabled = !renderer || !hasText;
  download.disabled = !renderer || (!hasText && !exportController);
}

function timecode(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function frameAt(milliseconds) {
  let low = 0;
  let high = frameEnds.length - 1;
  while (low < high) {
    const midpoint = Math.floor((low + high) / 2);
    if (frameEnds[midpoint] <= milliseconds) {
      low = midpoint + 1;
    } else {
      high = midpoint;
    }
  }
  return low;
}

function seek(milliseconds) {
  playhead = Math.max(0, Math.min(milliseconds, current.duration));
  const index = frameAt(playhead);
  if (index !== paintedFrame) {
    renderer.paint(current, index);
    paintedFrame = index;
  }
  position.value = playhead;
  const displayTime = `${timecode(playhead)} / ${timecode(current.duration)}`;
  if (time.value !== displayTime) {
    time.value = displayTime;
    position.setAttribute("aria-valuetext", displayTime);
  }
}

function pause() {
  cancelAnimationFrame(animationRequest);
  animationRequest = 0;
  playback.textContent = current && playhead >= current.duration ? "Spela igen" : "Spela";
}

function play() {
  if (playhead >= current.duration) {
    seek(0);
  }
  playback.textContent = "Pausa";
  const start = performance.now() - playhead;
  function tick(now) {
    seek(now - start);
    if (playhead >= current.duration) {
      pause();
    } else {
      animationRequest = requestAnimationFrame(tick);
    }
  }
  animationRequest = requestAnimationFrame(tick);
}

function animationFromEditor() {
  return createAnimation(message.value, statusLine.value, Number(speed.value));
}

function updatePreview(autoplay, progress = autoplay ? 0 : 1) {
  const animation = animationFromEditor();
  pause();
  current = animation;
  renderedMessage = message.value;
  renderedStatus = statusLine.value;
  let end = 0;
  frameEnds = current.frames.map(({ delay }) => (end += delay));
  paintedFrame = -1;
  position.max = current.duration;
  position.disabled = false;
  playback.disabled = false;
  seek(current.duration * progress);
  showFeedback("");
  if (autoplay) {
    play();
  } else {
    pause();
  }
}

function describeError(error, fallback) {
  showFeedback(error instanceof Error && error.message ? error.message : fallback, true);
}

editor.addEventListener("submit", (event) => {
  event.preventDefault();
  try {
    updatePreview(true);
    if (window.matchMedia("(max-width: 810px)").matches && monitor.getBoundingClientRect().top > innerHeight / 2) {
      monitor.scrollIntoView({ block: "start" });
    }
  } catch (error) {
    describeError(error, "Förhandsvisningen kunde inte visas.");
  }
});

for (const field of [message, statusLine]) {
  field.addEventListener("input", () => {
    refreshEditor();
    if (renderer && !exportController) {
      if (field === statusLine && message.value.trim()) {
        try {
          updatePreview(false);
        } catch (error) {
          describeError(error, "Statusraden kunde inte visas.");
        }
        return;
      }
      const dirty = message.value !== renderedMessage || statusLine.value !== renderedStatus;
      showFeedback(dirty ? "Tryck på Förhandsvisa för att spela upp den nya texten." : "");
    }
  });
}

speed.addEventListener("input", () => {
  const formatted = speedNumber.format(Number(speed.value));
  speedValue.value = `${formatted}×`;
  speed.setAttribute("aria-valuetext", `${formatted} gånger normal hastighet`);
  if (renderer && current && !exportController && message.value.trim()) {
    try {
      updatePreview(Boolean(animationRequest), playhead / current.duration);
    } catch (error) {
      describeError(error, "Skrivhastigheten kunde inte ändras.");
    }
  }
});

example.addEventListener("click", () => {
  message.value = testMessage;
  statusLine.value = "RX 04 | RELÄ 07 | LÄNK LÅST";
  refreshEditor();
  if (renderer && !exportController) {
    updatePreview(false);
  }
});

playback.addEventListener("click", () => {
  if (animationRequest) {
    pause();
  } else {
    play();
  }
});

position.addEventListener("input", () => {
  pause();
  seek(Number(position.value));
  pause();
});

download.addEventListener("click", async () => {
  if (exportController) {
    exportController.abort();
    return;
  }
  try {
    const animation = animationFromEditor();
    exportController = new AbortController();
    download.textContent = "Avbryt export";
    showFeedback("Skapar GIF …");
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = canvas.width;
    exportCanvas.height = canvas.height;
    const exportRenderer = createRenderer(exportCanvas, terminalAssets);
    let lastProgress = 0;
    const blob = await encodeGif({
      canvas: exportCanvas,
      animation,
      paint: (index) => exportRenderer.paint(animation, index),
      signal: exportController.signal,
      onProgress(done, total) {
        const progress = Math.floor(10 * done / total) * 10;
        if (progress > lastProgress) {
          lastProgress = progress;
          showFeedback(`Skapar GIF … ${progress} %`);
        }
      },
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "terminalmeddelande.gif";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    showFeedback("GIF:en är klar.");
  } catch (error) {
    if (error?.name === "AbortError") {
      showFeedback("Exporten avbröts.");
    } else {
      describeError(error, "GIF:en kunde inte skapas.");
    }
  } finally {
    exportController = null;
    download.textContent = "Ladda ner GIF";
    refreshEditor();
  }
});

refreshEditor();
try {
  terminalAssets = await loadTerminalAssets();
  renderer = createRenderer(canvas, terminalAssets);
  updatePreview(false);
  refreshEditor();
} catch (error) {
  describeError(error, "Terminalen kunde inte laddas. Ladda om sidan för att försöka igen.");
}
