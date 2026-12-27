// Pure, testable landmark heuristics. These label visual poses, not a person's emotions.
export const REACTIONS = {
  happy: { emoji: "😄", label: "Happy", type: "face" },
  sad: { emoji: "😢", label: "Sad", type: "face" },
  angry: { emoji: "😠", label: "Angry", type: "face" },
  surprised: { emoji: "😲", label: "Surprised", type: "face" },
  fearful: { emoji: "😨", label: "Fearful", type: "face" },
  disgusted: { emoji: "🤢", label: "Disgusted", type: "face" },
  neutral: { emoji: "😐", label: "Neutral", type: "face" },
  thumbsup: { emoji: "👍", label: "Thumbs up", type: "hand" },
  peace: { emoji: "✌️", label: "Peace", type: "hand" },
  wave: { emoji: "👋", label: "Open palm", type: "hand" },
  fist: { emoji: "👊", label: "Fist", type: "hand" },
  point: { emoji: "👉", label: "Point", type: "hand" },
  ok: { emoji: "👌", label: "OK", type: "hand" },
  rockon: { emoji: "🤘", label: "Rock on", type: "hand" },
  callme: { emoji: "🤙", label: "Call me", type: "hand" },
  missing: { emoji: "👻", label: "No reaction", type: "system" }
};
export function memePath(reaction) {
  return REACTIONS[reaction] ? `memes/${reaction}.${REACTIONS[reaction].type === "face" ? "jpg" : "gif"}` : null;
}

export function classifyExpression(blendshapes = []) {
  if (!blendshapes.length) return null;
  const scores = Object.fromEntries(blendshapes.map(b => [b.categoryName, b.score]));
  const s = name => scores[name] || 0;
  const smile = Math.max(s("mouthSmileLeft"), s("mouthSmileRight"));
  if (s("jawOpen") > 0.4 && (s("browInnerUp") > 0.2 || Math.max(s("eyeWideLeft"), s("eyeWideRight")) > 0.3)) return "surprised";
  if (Math.max(s("noseSneerLeft"), s("noseSneerRight")) > 0.2 ||
      (smile < 0.2 && Math.max(s("mouthUpperUpLeft"), s("mouthUpperUpRight")) > 0.35)) return "disgusted";
  if (Math.max(s("eyeWideLeft"), s("eyeWideRight")) > 0.4 && smile < 0.2) return "fearful";
  if (Math.max(s("browDownLeft"), s("browDownRight")) > 0.3 && smile < 0.2) return "angry";
  if (Math.max(s("mouthFrownLeft"), s("mouthFrownRight")) > 0.2 && smile < 0.3) return "sad";
  if (smile > 0.3) return "happy";
  return "neutral";
}

// Use palm-relative geometry (in pixel-equivalent coordinates) rather than a
// fixed distance in normalized image space. Finger angles are pose-relative.
export function classifyHand(landmarks, aspect = 1) {
  if (!Array.isArray(landmarks) || landmarks.length < 21) return null;
  const p = landmarks.map(v => ({ x: v.x * aspect, y: v.y }));
  const dist = (a,b) => Math.hypot(p[a].x - p[b].x, p[a].y - p[b].y);
  const angleCos = (a,b,c) => {
    const ax = p[a].x - p[b].x, ay = p[a].y - p[b].y;
    const cx = p[c].x - p[b].x, cy = p[c].y - p[b].y;
    const n = Math.hypot(ax,ay) * Math.hypot(cx,cy);
    return n > 1e-8 ? (ax*cx + ay*cy) / n : 1;
  };
  const palm = Math.max(dist(0,9), dist(5,17));
  if (!Number.isFinite(palm) || palm < 1e-5) return null;
  const extended = (mcp,pip,tip) =>
    dist(tip,0) > dist(pip,0) + .10*palm &&
    angleCos(mcp,pip,tip) < -.60;
  const index = extended(5,6,8), middle = extended(9,10,12);
  const ring = extended(13,14,16), pinky = extended(17,18,20);
  const thumb = dist(4,5) > dist(3,5) + .10*palm &&
    dist(4,9) > .55*palm && angleCos(2,3,4) < -.35;
  const count = [index,middle,ring,pinky].filter(Boolean).length;
  if (dist(4,8) < .30*palm && middle && ring && pinky) return "ok";
  if (index && !middle && !ring && pinky) return "rockon";
  if (thumb && !index && !middle && !ring && pinky) return "callme";
  if (thumb && count === 0) return "thumbsup";
  if (!thumb && count === 0) return "fist";
  if (index && middle && !ring && !pinky) return "peace";
  if (count === 4) return "wave";
  if (index && !middle && !ring && !pinky) return "point";
  return null;
}

export function chooseHandGesture(handResults, aspect, current) {
  const gestures = (handResults?.landmarks || []).map(hand => classifyHand(hand, aspect)).filter(Boolean);
  // Prefer the same valid pose if two hands are present, reducing random switches.
  return gestures.includes(current) ? current : gestures[0] || null;
}

// A candidate must persist across frames before it replaces the current meme.
export function createStabilizer(initial = "neutral", holdMs = 180, missingHoldMs = 350) {
  let current = initial, candidate = null, since = 0;
  return {
    get current() { return current; },
    reset(value = "neutral") { current = value; candidate = null; since = 0; },
    observe(value, now) {
      const next = REACTIONS[value] ? value : "missing";
      if (next === current) { candidate = null; return null; }
      if (next !== candidate) { candidate = next; since = now; return null; }
      if (now - since < (next === "missing" ? missingHoldMs : holdMs)) return null;
      current = next; candidate = null; return current;
    }
  };
}
