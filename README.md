# 🎭 Meme Mirror

> Make a face. Become a meme.

Meme Mirror uses your camera to react to facial poses and hand gestures with matching memes. It runs entirely in your browser, with no backend, accounts, or paid AI API.

## Try it

[Open Meme Mirror on GitHub Pages](https://akarshmurali.github.io/meme-mirror/)

The reaction library can be explored without enabling the camera. Press **Start camera** when you're ready, then allow camera access.

## Features

- Seven facial pose categories: happy, sad, angry, surprised, fearful, disgusted and neutral.
- Eight hand gestures: thumbs up, peace, open palm, fist, point, OK, rock on and call me.
- Auto, face-only and gesture-only detection modes.
- Front/rear or alternate camera switching when multiple cameras are available.
- Responsive layout with a preview library, explicit camera controls and measured detection rate.
- Stable reaction changes, palm-relative gesture heuristics, and GPU initialization with CPU fallback.
- Session-only custom meme images (PNG, JPEG, GIF or WebP up to 10 MB).
- Download a PNG of your camera and current meme side by side; share using the device's file sharing feature when available.
- No recording, microphone request, or camera-frame uploads by the app.

The models and runtime files are downloaded from external services (jsDelivr and Google MediaPipe) at startup. Inference runs locally on the device. Pose labels are heuristic and intended for entertainment, not reliable assessments of feelings or identity.

## Run locally

1. Clone the repository: `git clone https://github.com/AkarshMurali/meme-mirror.git`
2. Enter the project folder: `cd meme-mirror`
3. Run `python -m http.server 8000` (or use VS Code Live Server).
4. Open `http://localhost:8000` in a browser with camera permissions.
5. Press **Start camera**. The first model load needs an internet connection.

Camera access requires HTTPS or localhost. Direct file URLs are not supported. Actual detection rate varies by device. The adaptive loop avoids processing duplicate video frames and does not promise 60 FPS.

## Supported hand gestures

| Gesture | Pose |
| --- | --- |
| 👍 Thumbs up | Thumb extended, fingers curled |
| 👊 Fist | All fingers curled |
| ✌️ Peace | Index + middle extended |
| 👋 Open palm | All four fingers extended |
| 👉 Point | Only index extended |
| 👌 OK | Thumb + index touch, others extended |
| 🤘 Rock on | Index + pinky extended |
| 🤙 Call me | Thumb + pinky extended |

## Customization

Choose **Custom meme** to replace the current reaction locally until you close or refresh the page. Use **Reset meme** to restore the original. No uploaded images leave the page.

To change default assets permanently, replace files in `memes/` with matching filenames. Large GIFs are loaded only as needed; convert them to smaller files with the same filename and format if desired.

## Development

- `index.html` — interface
- `style.css` — responsive design
- `script.js` — camera, MediaPipe integration, state and capture
- `detection.mjs` — gesture/expression heuristics and smoothing
- `tests/detection.test.mjs` — synthetic landmark and stability tests

Run the dependency-free unit tests with Node.js 18+:

```sh
node --test tests/detection.test.mjs
```

The tests cover synthetic landmarks and state smoothing. Real camera accuracy, GPU support, and device sharing depend on browser and hardware; test on your target phone or laptop.

## License & credits

- Built by **Akarsh Murali B**
- Face and hand detection powered by [MediaPipe](https://developers.google.com/mediapipe).
- Project code is MIT licensed; see [LICENSE](LICENSE).
- The existing meme images belong to their respective creators; the code license does not grant rights to third-party media.
