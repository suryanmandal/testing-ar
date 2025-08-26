
AR Shoe Try-On — Full Package (WebXR + MediaPipe)
=================================================

Contents:
- index.html
- css/styles.css
- js/app.js

Features:
- Camera mode: MediaPipe BlazePose detects foot landmarks and overlays a procedural 3D shoe using three.js.
- WebXR mode: Requests immersive-ar session with hit-test; tap to place the procedural shoe in AR (requires AR-capable device + secure origin).

How to run:
1. Unzip the package.
2. Serve the folder via a local server (required):
   - `npx http-server` or `python -m http.server 3000`
3. Visit the server URL on your device (e.g., http://localhost:3000).
4. Click "Start Camera (MediaPipe)" to use BlazePose overlay mode, or "Start WebXR AR" to enter native AR (if supported).

Notes & limitations:
- WebXR requires a compatible browser (Chrome on Android with WebXR enabled). The demo will alert if WebXR isn't supported.
- MediaPipe runs in-browser and needs camera permissions. Ensure ankle & toes are visible for best results.
- The procedural shoe is a simple mesh for demo purposes. Replace with a GLB via THREE.GLTFLoader if you have a model.
- For production-quality try-on, integrate a specialized SDK (DeepAR, Snap Camera Kit, Vyking) for occlusion, stabilization, and commerce features.
