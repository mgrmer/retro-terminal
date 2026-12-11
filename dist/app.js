import { createAnimation, createRenderer, loadTerminalAssets } from "./terminal.js";
import { encodeGif } from "./gif.js";
import { copyGif } from "./clipboard.js";

const editor = document.querySelector("#editor");
const message = document.querySelector("#message");
const statusLine = document.querySelector("#status-line");
const statusAlign = document.querySelector("#status-align");
const bottomLine = document.querySelector("#bottom-line");
const bottomAlign = document.querySelector("#bottom-align");
const speed = document.querySelector("#speed");
const speedValue = document.querySelector("#speed-value");
const counter = document.querySelector("#message-count");
const example = document.querySelector("#example");
const canvas = document.querySelector("#terminal");
const monitor = document.querySelector(".monitor");
const preview = document.querySelector("#preview-button");
const copy = document.querySelector("#copy-gif");
const download = document.querySelector("#download");
const playback = document.querySelector("#playback");
const position = document.querySelector("#position");
const time = document.querySelector("#time");
const feedback = document.querySelector("#feedback");

const testMessage = [
  "SIGNAL TEST / RELAY 07",
  "01  CARRIER OK",
  "02  SYNC OK",
  "03  CHANNEL 04",
  "04  RELAY 07",
  "05  BUFFER OK",
  "06  CLOCK OK",
  "07  DATA 001",
  "08  DATA 002",
  "09  DATA 003",
  "10  DATA 004",
  "11  DATA 005",
  "12  SCROLL START",
  "13  SCROLL IN PROGRESS",
  "14  ACKNOWLEDGMENT RECEIVED",
  "15  LINK STABLE",
  "16  TEST COMPLETE",
].join("\n");

let renderer;
let terminalAssets;
let current;
let frameEnds = [];
let paintedFrame = -1;
let playhead = 0;
let animationRequest = 0;
let exportJob;
let renderedMessage = "";
let renderedStatus = "";
let renderedBottom = "";
const speedNumber = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function showFeedback(text, isError = false) {
  feedback.textContent = text;
  feedback.toggleAttribute("data-error", isError);
}

function refreshEditor() {
  const hasText = message.value.trim().length > 0;
  counter.textContent = `${message.value.length} / ${message.maxLength}`;
  preview.disabled = !renderer || !hasText;
  for (const button of [copy, download]) {
    button.disabled = !renderer || (exportJob ? exportJob.button !== button : !hasText);
  }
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
  playback.textContent = current && playhead >= current.duration ? "Replay" : "Play";
}

function play() {
  if (playhead >= current.duration) {
    seek(0);
  }
  playback.textContent = "Pause";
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
  return createAnimation(message.value, statusLine.value, Number(speed.value), bottomLine.value, {
    status: statusAlign.value,
    bottom: bottomAlign.value,
  });
}

function updatePreview(autoplay, progress = autoplay ? 0 : 1) {
  const animation = animationFromEditor();
  pause();
  current = animation;
  renderedMessage = message.value;
  renderedStatus = statusLine.value;
  renderedBottom = bottomLine.value;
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
    describeError(error, "Could not preview the message.");
  }
});

for (const field of [message, statusLine, statusAlign, bottomLine, bottomAlign]) {
  field.addEventListener("input", () => {
    refreshEditor();
    if (renderer && !exportJob) {
      if (field !== message && message.value.trim()) {
        try {
          updatePreview(false);
        } catch (error) {
          describeError(error, "Could not display the line.");
        }
        return;
      }
      const dirty = message.value !== renderedMessage ||
        statusLine.value !== renderedStatus || bottomLine.value !== renderedBottom;
      showFeedback(dirty ? "Select Preview to play the edited message." : "");
    }
  });
}

speed.addEventListener("input", () => {
  const formatted = speedNumber.format(Number(speed.value));
  speedValue.value = `${formatted}×`;
  speed.setAttribute("aria-valuetext", `${formatted} times normal speed`);
  if (renderer && current && !exportJob && message.value.trim()) {
    try {
      updatePreview(Boolean(animationRequest), playhead / current.duration);
    } catch (error) {
      describeError(error, "Could not change the typing speed.");
    }
  }
});

example.addEventListener("click", () => {
  message.value = testMessage;
  statusLine.value = "RX 04 | RELAY 07 | LINK LOCKED";
  bottomLine.value = "TERM 04 | INTERNAL CIRCUIT";
  refreshEditor();
  if (renderer && !exportJob) {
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

function encodeEditorGif(animation, signal) {
  signal.throwIfAborted();
  const exportCanvas = document.createElement("canvas");
  exportCanvas.width = canvas.width;
  exportCanvas.height = canvas.height;
  const exportRenderer = createRenderer(exportCanvas, terminalAssets);
  let lastProgress = 0;
  return encodeGif({
    canvas: exportCanvas,
    animation,
    paint: (index) => exportRenderer.paint(animation, index),
    signal,
    onProgress(done, total) {
      const progress = Math.floor(10 * done / total) * 10;
      if (progress > lastProgress) {
        lastProgress = progress;
        showFeedback(`Creating GIF… ${progress}%`);
      }
    },
  });
}

function downloadGif(blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "terminal-message.gif";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function exportGif(button) {
  if (exportJob) {
    if (exportJob.button === button) {
      exportJob.controller.abort();
    }
    return;
  }

  const copying = button === copy;
  const label = button.textContent;
  const controller = new AbortController();
  exportJob = { button, controller };
  button.textContent = copying ? "Cancel copy" : "Cancel export";
  refreshEditor();
  showFeedback("Creating GIF…");

  try {
    const animation = animationFromEditor();
    const gif = Promise.resolve().then(() => encodeEditorGif(animation, controller.signal));
    if (copying) {
      // The browser needs the click's activation before the GIF is ready.
      void gif.catch(() => {});
      await copyGif(gif);
      showFeedback("GIF copied to clipboard.");
    } else {
      downloadGif(await gif);
      showFeedback("GIF is ready.");
    }
  } catch (error) {
    if (controller.signal.aborted || error?.name === "AbortError") {
      showFeedback(copying ? "Copy canceled." : "Export canceled.");
    } else if (copying && error?.name === "NotAllowedError") {
      showFeedback("Clipboard access was denied. Use Download GIF.", true);
    } else {
      describeError(error, copying ? "Could not copy the GIF." : "Could not create the GIF.");
    }
  } finally {
    controller.abort();
    exportJob = null;
    button.textContent = label;
    refreshEditor();
  }
}

for (const button of [copy, download]) {
  button.addEventListener("click", () => void exportGif(button));
}

refreshEditor();
try {
  terminalAssets = await loadTerminalAssets();
  renderer = createRenderer(canvas, terminalAssets);
  updatePreview(false);
  refreshEditor();
} catch (error) {
  describeError(error, "Could not load the terminal. Reload the page to try again.");
}
