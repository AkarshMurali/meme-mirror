import { REACTIONS, memePath, classifyExpression, chooseHandGesture, createStabilizer } from "./detection.mjs";

const $ = id => document.getElementById(id);
const ui = Object.fromEntries([
  "video","meme","camera-placeholder","meme-placeholder","live-marker","camera-note",
  "status","status-text","fps","start","stop","flip","capture","share","capture-hint",
  "expression-label","reaction-emoji","reaction-list","custom","custom-file","reset-custom","notice"
].map(id => [id, $(id)]));
const video = ui.video, meme = ui.meme;
const buttons = [...document.querySelectorAll("[data-mode]")];
const overrides = new Map();
const stabilizer = createStabilizer();
let mode = "auto", reaction = "neutral", customTarget = "neutral";
let stream = null, state = "idle", session = 0, raf = 0, models = null, modelPromise = null;
let facingMode = "user", mirrored = true, lastDevice = null, canFlip = false, cameras = [];
let previousFrameTime = -1, lastInference = -Infinity, nextInterval = 65;
let fpsStart = 0, fpsCount = 0, noticeTimer = 0, uploadToken = 0;
const version = "0.10.3";
const libraryUrl = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${version}`;
const modelRoot = "https://storage.googleapis.com/mediapipe-models";

function notice(message) {
  clearTimeout(noticeTimer);
  ui.notice.textContent = message;
  ui.notice.hidden = !message;
  if (message) noticeTimer = setTimeout(() => { ui.notice.hidden = true; }, 6500);
}
function status(text, kind = "idle") {
  ui["status-text"].textContent = text;
  ui.status.dataset.kind = kind;
}
function captureEnabled() {
  return state === "live" && video.readyState >= 2 && meme.complete && meme.naturalWidth > 0;
}
function updateControls() {
  ui.start.disabled = state !== "idle";
  ui.stop.disabled = state === "idle";
  ui.flip.disabled = state !== "live" || !canFlip;
  ui.capture.disabled = ui.share.disabled = !captureEnabled();
  ui["capture-hint"].textContent = state === "live" ? "Capture your camera and current reaction in one image." : "Start the camera to capture your face and meme.";
  for (const chip of ui["reaction-list"].children) chip.disabled = state !== "idle";
}
function renderReaction(value, force = false) {
  if (!REACTIONS[value]) value = "missing";
  const changed = reaction !== value;
  reaction = value;
  const info = REACTIONS[value];
  if (changed || force) {
    meme.alt = `${info.label} meme`;
    meme.src = overrides.get(value) || memePath(value);
    meme.hidden = false;
    ui["meme-placeholder"].hidden = true;
    ui["expression-label"].textContent = info.label;
    ui["reaction-emoji"].textContent = info.emoji;
    for (const chip of ui["reaction-list"].children) chip.setAttribute("aria-pressed", String(chip.dataset.reaction === value));
  }
  ui["reset-custom"].hidden = !overrides.has(value);
  updateControls();
}
meme.addEventListener("load", () => { meme.hidden = false; ui["meme-placeholder"].hidden = true; updateControls(); });
meme.addEventListener("error", () => { meme.hidden = true; ui["meme-placeholder"].hidden = false; updateControls(); });
for (const [key, info] of Object.entries(REACTIONS)) {
  if (info.type === "system") continue;
  const b = document.createElement("button");
  b.type = "button"; b.className = "reaction-chip"; b.dataset.reaction = key;
  b.setAttribute("aria-pressed", String(key === reaction));
  const emoji = document.createElement("span"); emoji.textContent = info.emoji; emoji.setAttribute("aria-hidden", "true");
  const label = document.createElement("span"); label.textContent = info.label;
  b.append(emoji, label);
  b.addEventListener("click", () => { if (state === "idle") { renderReaction(key); stabilizer.reset(key); } });
  ui["reaction-list"].append(b);
}
for (const button of buttons) button.addEventListener("click", () => {
  mode = button.dataset.mode;
  buttons.forEach(b => b.setAttribute("aria-pressed", String(b === button)));
  stabilizer.reset(reaction);
  nextInterval = 65;
});

async function loadModels() {
  if (models) return models;
  if (modelPromise) return modelPromise;
  modelPromise = (async () => {
    // Import only after a user starts the camera, so previews work without the CDN.
    const { FaceLandmarker, HandLandmarker, FilesetResolver } = await import(libraryUrl);
    const vision = await FilesetResolver.forVisionTasks(`${libraryUrl}/wasm`);
    async function create(landmarker, base, options) {
      try {
        return { model: await landmarker.createFromOptions(vision, { ...options, baseOptions: { modelAssetPath: base, delegate: "GPU" } }), delegate: "GPU" };
      } catch (error) {
        console.warn("GPU initialization failed; retrying on CPU", error);
        return { model: await landmarker.createFromOptions(vision, { ...options, baseOptions: { modelAssetPath: base, delegate: "CPU" } }), delegate: "CPU" };
      }
    }
    const face = await create(FaceLandmarker, `${modelRoot}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`, {
      outputFaceBlendshapes: true, runningMode: "VIDEO", numFaces: 1
    });
    try {
      const hand = await create(HandLandmarker, `${modelRoot}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`, {
        runningMode: "VIDEO", numHands: 2
      });
      models = { face: face.model, hand: hand.model, delegate: face.delegate === hand.delegate ? face.delegate : "Mixed GPU/CPU" };
      return models;
    } catch (error) {
      face.model.close();
      throw error;
    }
  })();
  try { return await modelPromise; }
  finally { modelPromise = null; }
}

function releaseCamera() {
  cancelAnimationFrame(raf);
  raf = 0;
  if (stream) stream.getTracks().forEach(track => track.stop());
  stream = null;
  video.srcObject = null;
  ui["camera-placeholder"].hidden = false;
  ui["live-marker"].hidden = true;
  ui.fps.textContent = "— FPS";
  ui["camera-note"].textContent = "Camera access is only used for this session.";
}
function stopCamera(message = "Camera off", kind = "idle") {
  session++;
  releaseCamera();
  state = "idle";
  status(message, kind);
  updateControls();
}
function cameraError(error) {
  if (error.name === "NotAllowedError" || error.name === "SecurityError") return "Camera permission was denied. Allow camera access in your browser and try again.";
  if (error.name === "NotFoundError") return "No camera was found. Connect one and try again.";
  if (error.name === "NotReadableError") return "The camera may be in use by another app. Close it and try again.";
  return "Camera could not start. Try again or use a different browser.";
}
async function startCamera(switching = false, selectedDevice = null) {
  const token = ++session;
  const oldDevice = lastDevice;
  releaseCamera();
  state = "starting";
  status(switching ? "Switching camera…" : "Requesting camera…", "loading");
  updateControls();
  notice("");
  if (!navigator.mediaDevices?.getUserMedia) {
    stopCamera("Camera unavailable", "error");
    notice("Camera access requires HTTPS or localhost and a supported browser.");
    return;
  }
  let acquired;
  try {
    acquired = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { ...(selectedDevice ? { deviceId: { exact: selectedDevice } } : { facingMode: { ideal: facingMode } }), width: { ideal: 960 }, height: { ideal: 720 } }
    });
    if (token !== session) { acquired.getTracks().forEach(t => t.stop()); return; }
    stream = acquired;
    const track = stream.getVideoTracks()[0];
    const settings = track.getSettings();
    lastDevice = settings.deviceId || null;
    if (settings.facingMode) facingMode = settings.facingMode;
    mirrored = facingMode !== "environment";
    video.classList.toggle("mirrored", mirrored);
    track.addEventListener("ended", () => {
      if (token === session) { stopCamera("Camera disconnected", "error"); notice("The camera disconnected. Start it again to continue."); }
    });
    video.srcObject = stream;
    await video.play();
    if (token !== session) return;
    ui["camera-placeholder"].hidden = true;
    ui["live-marker"].hidden = false;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      cameras = devices.filter(d => d.kind === "videoinput");
      canFlip = cameras.length > 1;
    } catch { cameras = []; canFlip = true; }
    if (token !== session) return;
    if (switching && oldDevice && lastDevice === oldDevice) notice("The browser selected the same camera. Try another camera in browser settings.");
  } catch (error) {
    if (token !== session) { acquired?.getTracks().forEach(t => t.stop()); return; }
    stopCamera("Camera unavailable", "error"); notice(cameraError(error)); return;
  }
  status("Loading detection…", "loading");
  try { await loadModels(); }
  catch (error) {
    console.error(error);
    if (token === session) { stopCamera("Detection unavailable", "error"); notice("The AI models could not load. Check your connection and try again."); }
    return;
  }
  if (token !== session) return;
  state = "live";
  status("Detecting", "live");
  ui["camera-note"].textContent = `Local processing · ${models.delegate}`;
  previousFrameTime = -1; lastInference = -Infinity; nextInterval = 65;
  fpsStart = performance.now(); fpsCount = 0;
  stabilizer.reset(reaction);
  updateControls();
  raf = requestAnimationFrame(now => detect(now, token));
}

function detect(now, token) {
  if (token !== session || state !== "live") return;
  if (video.readyState >= 2 && video.currentTime !== previousFrameTime && now - lastInference >= nextInterval) {
    previousFrameTime = video.currentTime;
    lastInference = now;
    const started = performance.now();
    try {
      let next = null;
      if (mode !== "face") {
        const hands = models.hand.detectForVideo(video, now);
        next = chooseHandGesture(hands, video.videoWidth / Math.max(1, video.videoHeight), stabilizer.current);
      }
      if (!next && mode !== "hand") {
        const faces = models.face.detectForVideo(video, now);
        next = classifyExpression(faces.faceBlendshapes?.[0]?.categories);
      }
      const stable = stabilizer.observe(next || "missing", now);
      if (stable) renderReaction(stable);
      fpsCount++;
      const elapsed = now - fpsStart;
      if (elapsed >= 1000) {
        ui.fps.textContent = `${Math.round(fpsCount * 1000 / elapsed)} FPS`;
        fpsCount = 0; fpsStart = now;
      }
      // Limit repeated inference and adapt to slower devices.
      const cost = performance.now() - started;
      nextInterval = Math.min(250, Math.max(50, nextInterval * .8 + cost * 1.3 * .2));
    } catch (error) {
      console.error(error);
      // Dispose a failed session so Start can initialize a clean set of models.
      try { models.face.close(); } catch {}
      try { models.hand.close(); } catch {}
      models = null;
      stopCamera("Detection stopped", "error");
      notice("Detection stopped unexpectedly. Restart the camera to retry.");
      return;
    }
  }
  raf = requestAnimationFrame(time => detect(time, token));
}

ui.start.addEventListener("click", () => startCamera());
ui.stop.addEventListener("click", () => { stopCamera(); ui["camera-note"].textContent = "Camera access is only used for this session."; });
ui.flip.addEventListener("click", () => {
  if (state !== "live" || !canFlip) return;
  facingMode = facingMode === "user" ? "environment" : "user";
  const index = cameras.findIndex(camera => camera.deviceId === lastDevice);
  const nextDevice = cameras.length > 1 ? cameras[(index + 1) % cameras.length]?.deviceId : null;
  startCamera(true, nextDevice || null);
});
window.addEventListener("pagehide", () => stopCamera());

ui.custom.addEventListener("click", () => {
  customTarget = reaction;
  ui["custom-file"].value = "";
  ui["custom-file"].click();
});
ui["custom-file"].addEventListener("change", async () => {
  const file = ui["custom-file"].files?.[0];
  if (!file) return;
  const target = customTarget, token = ++uploadToken;
  if (!["image/png","image/jpeg","image/gif","image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
    notice("Choose a PNG, JPEG, GIF or WebP image under 10 MB."); return;
  }
  const url = URL.createObjectURL(file);
  const preview = new Image();
  preview.src = url;
  try { await preview.decode(); }
  catch { URL.revokeObjectURL(url); notice("That image could not be opened."); return; }
  if (token !== uploadToken) { URL.revokeObjectURL(url); return; }
  const old = overrides.get(target);
  overrides.set(target, url);
  if (reaction === target) renderReaction(target, true);
  if (old) URL.revokeObjectURL(old);
  notice(`Custom ${REACTIONS[target].label.toLowerCase()} meme set for this session.`);
});
ui["reset-custom"].addEventListener("click", () => {
  uploadToken++;
  const old = overrides.get(reaction);
  overrides.delete(reaction);
  renderReaction(reaction, true);
  if (old) URL.revokeObjectURL(old);
  notice("Original meme restored.");
});

function drawImageFit(ctx, source, x, y, w, h, cover = false, mirror = false) {
  const sw = source.videoWidth || source.naturalWidth, sh = source.videoHeight || source.naturalHeight;
  const factor = cover ? Math.max(w/sw,h/sh) : Math.min(w/sw,h/sh);
  const dw = sw*factor, dh = sh*factor;
  ctx.save(); ctx.beginPath(); ctx.rect(x,y,w,h); ctx.clip();
  if (mirror) { ctx.translate(2*x+w, 0); ctx.scale(-1,1); }
  ctx.drawImage(source,x+(w-dw)/2,y+(h-dh)/2,dw,dh);
  ctx.restore();
}
function snapshot() {
  if (!captureEnabled()) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 1280; canvas.height = 680;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#151320"; ctx.fillRect(0,0,1280,680);
  ctx.fillStyle = "#d2b8ff"; ctx.font = "bold 34px system-ui";
  ctx.fillText("MEME MIRROR", 32, 56);
  const w=600,h=470,y=90;
  drawImageFit(ctx,video,32,y,w,h,true,mirrored);
  ctx.fillStyle="#211d31"; ctx.fillRect(648,y,w,h);
  drawImageFit(ctx,meme,648,y,w,h);
  ctx.fillStyle = "#f7f4ff"; ctx.font = "600 25px system-ui";
  ctx.fillText("YOU",32,610); ctx.fillText(REACTIONS[reaction].label.toUpperCase(),648,610);
  const bytes = atob(canvas.toDataURL("image/png").split(",")[1]);
  return new File([Uint8Array.from(bytes, char => char.charCodeAt(0))], `meme-mirror-${Date.now()}.png`, {type:"image/png"});
}
function download(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url; link.download = file.name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url),10000);
}
ui.capture.addEventListener("click", () => {
  try { const file = snapshot(); if (file) { download(file); notice("Snapshot downloaded."); } }
  catch (error) { console.error(error); notice("The snapshot could not be captured."); }
});
ui.share.addEventListener("click", async () => {
  try {
    const file = snapshot();
    if (!file) return;
    if (navigator.canShare?.({ files: [file] }) && navigator.share) {
      try { await navigator.share({ files: [file], title: "Meme Mirror" }); }
      catch (error) { if (error.name !== "AbortError") { download(file); notice("Sharing unavailable; snapshot downloaded instead."); } }
    } else {
      download(file); notice("File sharing isn't supported here. Snapshot downloaded instead.");
    }
  } catch (error) { console.error(error); notice("The snapshot could not be shared."); }
});
renderReaction("neutral", true);
