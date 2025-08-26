
// app.js - integrates MediaPipe BlazePose + three.js overlay and WebXR hit-test placement.
// Two modes:
// 1) Camera + MediaPipe: runs pose detection and positions a procedural three.js shoe at the detected foot.
// 2) WebXR AR: requests immersive-ar session with hit-test and allows user to tap to place the shoe in world space.

// Basic getUserMedia polyfill for older mobile browsers (iOS Safari, legacy)
// Also helps when navigator.mediaDevices is undefined
function ensureGetUserMedia(){
  if(typeof navigator === 'undefined') return;
  if(!navigator.mediaDevices){
    navigator.mediaDevices = {};
  }
  if(!navigator.mediaDevices.getUserMedia){
    const legacyGetUserMedia = navigator.getUserMedia || navigator.webkitGetUserMedia || navigator.mozGetUserMedia || navigator.msGetUserMedia;
    if(legacyGetUserMedia){
      navigator.mediaDevices.getUserMedia = function(constraints){
        return new Promise((resolve, reject)=>{
          legacyGetUserMedia.call(navigator, constraints, resolve, reject);
        });
      };
    }
  }
}
ensureGetUserMedia();

const video = document.getElementById('input_video');
const overlay = document.getElementById('overlayCanvas');
const status = document.getElementById('status');
const startCameraBtn = document.getElementById('startCameraBtn');
const startXRBtn = document.getElementById('startXRBtn');
const stopBtn = document.getElementById('stopBtn');

overlay.width = window.innerWidth;
overlay.height = window.innerHeight;
const overlayCtx = overlay.getContext('2d');

let cameraProxy = null;
let pose = null;
let renderer, scene, cam, shoeGroup;
let rafId = null;
let usingCamera = false;
let xrSession = null;
let xrRefSpace = null;
let xrHitTestSource = null;
let placedXRAnchor = null;

// Initialize three.js scene (used for both modes)
function initThree(){
  if(renderer) return;
  renderer = new THREE.WebGLRenderer({alpha:true, antialias:true});
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.domElement.classList.add('webgl-canvas');
  renderer.domElement.style.position = 'fixed';
  renderer.domElement.style.inset = '0';
  renderer.domElement.style.zIndex = 30;
  renderer.domElement.style.pointerEvents = 'none';
  document.body.appendChild(renderer.domElement);

  scene = new THREE.Scene();
  cam = new THREE.PerspectiveCamera(50, window.innerWidth/window.innerHeight, 0.01, 100);
  cam.position.z = 2;

  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1.0);
  scene.add(hemi);
  const dir = new THREE.DirectionalLight(0xffffff, 1.0);
  dir.position.set(0.5, 1, 0.5);
  scene.add(dir);

  // Create procedural shoe group
  shoeGroup = new THREE.Group();
  // sole
  const soleGeo = new THREE.BoxGeometry(0.5, 0.06, 0.22);
  const soleMat = new THREE.MeshStandardMaterial({color:0x111827, metalness:0.1, roughness:0.7});
  const sole = new THREE.Mesh(soleGeo, soleMat);
  sole.position.set(0, -0.03, 0);
  shoeGroup.add(sole);
  // upper
  const upperGeo = new THREE.SphereGeometry(0.28, 32, 16);
  const upperMat = new THREE.MeshStandardMaterial({color:0x2563eb, metalness:0.05, roughness:0.5});
  const upper = new THREE.Mesh(upperGeo, upperMat);
  upper.scale.set(1.0, 0.55, 0.75);
  upper.position.set(-0.06, 0.03, 0);
  shoeGroup.add(upper);
  // toe cap
  const toeGeo = new THREE.SphereGeometry(0.12, 18, 10);
  const toe = new THREE.Mesh(toeGeo, upperMat);
  toe.position.set(0.22,0.02,0);
  toe.scale.set(1.1,0.65,1.0);
  shoeGroup.add(toe);
  // heel
  const heelGeo = new THREE.BoxGeometry(0.12,0.06,0.22);
  const heel = new THREE.Mesh(heelGeo, soleMat);
  heel.position.set(-0.26,-0.02,0);
  shoeGroup.add(heel);

  shoeGroup.visible = false;
  scene.add(shoeGroup);

  window.addEventListener('resize', ()=>{
    renderer.setSize(window.innerWidth, window.innerHeight);
    cam.aspect = window.innerWidth/window.innerHeight;
    cam.updateProjectionMatrix();
    overlay.width = window.innerWidth;
    overlay.height = window.innerHeight;
  });
}

// Map normalized mediapipe coords to three.js world (using camera unproject)
function normalizedToWorld(nx, ny){
  const ndcX = nx * 2 - 1;
  const ndcY = - (ny * 2 - 1);
  const v = new THREE.Vector3(ndcX, ndcY, 0.5);
  v.unproject(cam);
  return v;
}

function pickFoot(landmarks){
  const leftAnkle = landmarks[27];
  const rightAnkle = landmarks[28];
  if(!leftAnkle && !rightAnkle) return null;
  if(!rightAnkle) return {side:'left', ankle:leftAnkle, heel:landmarks[29], footIndex:landmarks[31]} ;
  if(!leftAnkle) return {side:'right', ankle:rightAnkle, heel:landmarks[30], footIndex:landmarks[32]} ;
  const lvis = leftAnkle.visibility ?? 1.0;
  const rvis = rightAnkle.visibility ?? 1.0;
  return (rvis >= lvis) ? {side:'right', ankle:rightAnkle, heel:landmarks[30], footIndex:landmarks[32]} : {side:'left', ankle:leftAnkle, heel:landmarks[29], footIndex:landmarks[31]} ;
}

function onResults(results){
  const ctx = overlay.getContext('2d');
  ctx.clearRect(0,0,overlay.width, overlay.height);
  if(!results.poseLandmarks){
    shoeGroup.visible = false;
    status.textContent = 'No pose detected — show ankle + toes.';
    return;
  }
  // debug dots
  ctx.fillStyle = 'rgba(6,182,212,0.9)';
  for(const lm of results.poseLandmarks){
    ctx.beginPath();
    ctx.arc(lm.x * overlay.width, lm.y * overlay.height, 3, 0, Math.PI*2);
    ctx.fill();
  }

  const foot = pickFoot(results.poseLandmarks);
  if(!foot || !foot.ankle || !foot.footIndex){
    shoeGroup.visible = false;
    status.textContent = 'No clear foot — show ankle + toes.';
    return;
  }

  const ankle = foot.ankle;
  const footIndex = foot.footIndex;
  const heel = foot.heel || foot.ankle;
  const worldAnkle = normalizedToWorld(ankle.x, ankle.y);
  const worldFootIndex = normalizedToWorld(footIndex.x, footIndex.y);
  const worldHeel = normalizedToWorld(heel.x, heel.y);

  shoeGroup.visible = true;
  shoeGroup.position.lerp(worldAnkle, 0.4);

  const vx = footIndex.x - heel.x;
  const vy = footIndex.y - heel.y;
  const angle = Math.atan2(vy, vx);
  shoeGroup.rotation.set(0, -angle, 0);

  const pDist = Math.hypot(footIndex.x - ankle.x, footIndex.y - ankle.y);
  const scale = Math.min(Math.max(0.6 + pDist * 2.2, 0.4), 2.5);
  shoeGroup.scale.lerp(new THREE.Vector3(scale, scale, scale), 0.2);

  status.textContent = 'Tracking foot — adjust camera if needed.';
}

async function startCameraMode(){
  stopAll();
  usingCamera = true;
  status.textContent = 'Starting camera...';

  // If still not available, show a helpful message (most common: non-HTTPS context or unsupported browser)
  if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
    alert('Camera not available. Use HTTPS (or localhost) and a supported mobile browser. On iOS, use Safari/Chrome 14+; on Android, use Chrome.');
    status.textContent = 'Camera unsupported in this context (needs HTTPS and supported browser).';
    usingCamera = false;
    return;
  }

  try{
    const stream = await navigator.mediaDevices.getUserMedia({video:{width:1280,height:720,facingMode:'environment'}, audio:false});
    video.srcObject = stream;
    video.play();
    video.style.display = 'block';
  }catch(e){
    alert('Camera error: ' + e.message);
    return;
  }

  pose = new Pose({locateFile: (file)=>`https://cdn.jsdelivr.net/npm/@mediapipe/pose/${file}`});
  pose.setOptions({modelComplexity:1, smoothLandmarks:true, enableSegmentation:false, minDetectionConfidence:0.5, minTrackingConfidence:0.5});
  pose.onResults(onResults);

  cameraProxy = new Camera(video, {onFrame: async ()=>{ await pose.send({image: video}); }, width:1280, height:720});
  cameraProxy.start();

  initThree();
  animateThree();

  stopBtn.disabled = false;
  startCameraBtn.disabled = true;
  startXRBtn.disabled = true;
}

function animateThree(){
  rafId = requestAnimationFrame(animateThree);
  renderer.render(scene, cam);
}

function stopAll(){
  if(cameraProxy){ try{ cameraProxy.stop(); }catch(e){} cameraProxy = null; }
  if(video && video.srcObject){
    video.srcObject.getTracks().forEach(t=>t.stop());
    video.srcObject = null;
  }
  if(rafId){ cancelAnimationFrame(rafId); rafId = null; }
  if(renderer){ renderer.dispose(); const el = document.querySelector('.webgl-canvas'); if(el) el.remove(); renderer = null; }
  shoeGroup = null;
  usingCamera = false;
  if(pose){ pose.close(); pose = null; }
  stopBtn.disabled = true;
  startCameraBtn.disabled = false;
  startXRBtn.disabled = false;
  status.textContent = 'Stopped.';
}

// === WebXR AR mode ===
async function startXRMode(){
  stopAll();
  if(!navigator.xr){ alert('WebXR not supported in this browser.'); return; }
  if(!await navigator.xr.isSessionSupported('immersive-ar')){ alert('AR not supported on this device/browser.'); return; }

  try{
    xrSession = await navigator.xr.requestSession('immersive-ar', { requiredFeatures:['hit-test','local-floor'] });
  }catch(e){
    alert('Failed to start XR session: ' + e.message);
    return;
  }

  // Create XR-compatible WebGL context
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', {xrCompatible:true});
  await gl.makeXRCompatible?.();

  renderer = new THREE.WebGLRenderer({alpha:true, antialias:true, context:gl});
  renderer.autoClear = false;
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.domElement.style.position = 'fixed';
  renderer.domElement.style.inset = '0';
  renderer.domElement.style.zIndex = 30;
  document.body.appendChild(renderer.domElement);

  scene = new THREE.Scene();
  cam = new THREE.PerspectiveCamera();
  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1.0);
  scene.add(hemi);
  const dir = new THREE.DirectionalLight(0xffffff, 1.0);
  dir.position.set(0.5,1,0.5);
  scene.add(dir);

  // shoeGroup for XR
  shoeGroup = new THREE.Group();
  const soleGeo = new THREE.BoxGeometry(0.25,0.03,0.11);
  const soleMat = new THREE.MeshStandardMaterial({color:0x111827, metalness:0.1, roughness:0.7});
  const sole = new THREE.Mesh(soleGeo, soleMat); sole.position.set(0,-0.015,0); shoeGroup.add(sole);
  const upperGeo = new THREE.SphereGeometry(0.14, 24, 12);
  const upperMat = new THREE.MeshStandardMaterial({color:0x2563eb, metalness:0.05, roughness:0.5});
  const upper = new THREE.Mesh(upperGeo, upperMat); upper.scale.set(1.0,0.55,0.75); upper.position.set(-0.03,0.015,0); shoeGroup.add(upper);
  shoeGroup.visible = false;
  scene.add(shoeGroup);

  const xrRefSpaceLocal = await xrSession.requestReferenceSpace('local');
  xrRefSpace = xrRefSpaceLocal;
  const viewerSpace = await xrSession.requestReferenceSpace('viewer');
  xrHitTestSource = await xrSession.requestHitTestSource({ space: viewerSpace });

  const onXRFrame = (time, frame) => {
    const session = frame.session;
    const pose = frame.getViewerPose(xrRefSpace);
    renderer.clearDepth();

    if(pose){
      const view = pose.views[0];
      const viewport = session.renderState.baseLayer.getViewport(view);
      renderer.setSize(viewport.width, viewport.height);
      cam.matrix.fromArray(view.transform.matrix);
      cam.projectionMatrix.fromArray(view.projectionMatrix);
      cam.matrix.decompose(cam.position, cam.quaternion, cam.scale);
      cam.updateMatrixWorld(true);

      if(!placedXRAnchor){
        const hitTestResults = frame.getHitTestResults(xrHitTestSource);
        if(hitTestResults.length>0){
          const hit = hitTestResults[0];
          const hitPose = hit.getPose(xrRefSpace);
          shoeGroup.position.set(hitPose.transform.position.x, hitPose.transform.position.y, hitPose.transform.position.z);
          shoeGroup.visible = true;
        }else{
          shoeGroup.visible = false;
        }
      }

      renderer.render(scene, cam);
    }
    session.requestAnimationFrame(onXRFrame);
  };

  xrSession.requestAnimationFrame(onXRFrame);

  const onSelect = (ev) => {
    const frame = ev.frame;
    const hitResults = frame.getHitTestResults(xrHitTestSource);
    if(hitResults.length>0){
      const hit = hitResults[0];
      const pose = hit.getPose(xrRefSpace);
      shoeGroup.position.set(pose.transform.position.x, pose.transform.position.y, pose.transform.position.z);
      shoeGroup.quaternion.set(pose.transform.orientation.x, pose.transform.orientation.y, pose.transform.orientation.z, pose.transform.orientation.w);
      shoeGroup.scale.set(0.5,0.5,0.5);
      shoeGroup.visible = true;
      placedXRAnchor = true;
      status.textContent = 'Placed shoe — move around to inspect. End session to remove.';
    }
  };

  xrSession.addEventListener('select', onSelect);

  xrSession.addEventListener('end', ()=>{
    if(renderer){ renderer.dispose(); const el = document.querySelector('.webgl-canvas'); if(el) el.remove(); renderer = null; }
    xrSession = null;
    xrHitTestSource = null;
    xrRefSpace = null;
    startXRBtn.disabled = false;
    stopBtn.disabled = true;
    status.textContent = 'XR session ended.';
  });

  startXRBtn.disabled = true;
  stopBtn.disabled = false;
  status.textContent = 'XR session running — tap on a surface to place the shoe.';
}

startCameraBtn.addEventListener('click', ()=>startCameraMode());
startXRBtn.addEventListener('click', ()=>startXRMode());
stopBtn.addEventListener('click', ()=>stopAll());

window.addEventListener('beforeunload', ()=>{ stopAll(); if(xrSession) xrSession.end(); });
