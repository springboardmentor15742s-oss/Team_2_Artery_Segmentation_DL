import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

const MASK_THRESHOLD = 100;
const VOXEL_STEP = 2;
const MAX_VOXELS = 18000;

function rasterFromDataUrl(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      resolve({ width: canvas.width, height: canvas.height, pixels: context.getImageData(0, 0, canvas.width, canvas.height).data });
    };
    image.onerror = () => reject(new Error('A gallery image could not be decoded for the 3D view.'));
    image.src = source;
  });
}

export default function Segmentation3DScene({ sample, mode = 'overlay' }) {
  const hostRef = useRef(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !sample?.original_b64 || !sample?.prediction_b64 || !sample?.ground_truth_b64) return undefined;

    let cancelled = false;
    let renderer;
    let scene;
    let camera;
    let root;
    let animationFrame;
    let resizeObserver;
    let pointer = null;
    let canvasTexture;
    let voxelGeometry;
    let voxelMaterial;
    let voxelMesh;
    let sceneControls;

    const dispose = () => {
      cancelAnimationFrame(animationFrame);
      resizeObserver?.disconnect();
      if (renderer) {
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('pointermove', onPointerMove);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
        renderer.domElement.removeEventListener('pointerleave', onPointerUp);
        renderer.domElement.removeEventListener('wheel', onWheel);
        sceneControls?.remove();
        renderer.dispose();
        renderer.domElement.remove();
      }
      canvasTexture?.dispose();
      voxelGeometry?.dispose();
      voxelMaterial?.dispose();
      scene?.traverse(object => {
        if (object.geometry && object.geometry !== voxelGeometry) object.geometry.dispose();
        if (object.material) {
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach(material => {
            if (material.map && material.map !== canvasTexture) material.map.dispose();
            material.dispose();
          });
        }
      });
    };

    const onPointerDown = event => {
      pointer = { x: event.clientX, y: event.clientY };
      renderer.domElement.setPointerCapture?.(event.pointerId);
    };
    const onPointerMove = event => {
      if (!pointer || !root) return;
      const dx = event.clientX - pointer.x;
      const dy = event.clientY - pointer.y;
      pointer = { x: event.clientX, y: event.clientY };
      root.rotation.y += dx * 0.008;
      root.rotation.x = THREE.MathUtils.clamp(root.rotation.x + dy * 0.008, -Math.PI / 2, Math.PI / 2);
    };
    const onPointerUp = () => { pointer = null; };
    const onWheel = event => {
      event.preventDefault();
      if (camera) camera.position.z = THREE.MathUtils.clamp(camera.position.z + event.deltaY * 0.012, 6, 18);
    };

    const start = async () => {
      try {
        const [original, prediction, truth] = await Promise.all([
          rasterFromDataUrl(sample.original_b64),
          rasterFromDataUrl(sample.prediction_b64),
          rasterFromDataUrl(sample.ground_truth_b64),
        ]);
        if (cancelled || !hostRef.current) return;

        const width = original.width;
        const height = original.height;
        if (prediction.width !== width || prediction.height !== height || truth.width !== width || truth.height !== height) {
          throw new Error('The scan and segmentation masks have different dimensions.');
        }

        scene = new THREE.Scene();
        scene.background = new THREE.Color('#07111f');
        camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
        camera.position.set(0, 0, 10);
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.domElement.className = 'h-full w-full touch-none';
        renderer.domElement.setAttribute('aria-label', 'Interactive 3D extruded segmentation view. Drag to rotate and scroll to zoom.');
        host.replaceChildren(renderer.domElement);

        root = new THREE.Group();
        scene.add(root);
        scene.add(new THREE.HemisphereLight(0xdbeafe, 0x172033, 2));
        const keyLight = new THREE.DirectionalLight(0xffffff, 2.1);
        keyLight.position.set(-3, 5, 8);
        scene.add(keyLight);
        const fillLight = new THREE.DirectionalLight(0x7dd3fc, 0.8);
        fillLight.position.set(5, -4, 3);
        scene.add(fillLight);

        const sourceCanvas = document.createElement('canvas');
        sourceCanvas.width = width;
        sourceCanvas.height = height;
        sourceCanvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(original.pixels), width, height), 0, 0);
        canvasTexture = new THREE.CanvasTexture(sourceCanvas);
        canvasTexture.colorSpace = THREE.SRGBColorSpace;
        const scale = 6 / Math.max(width, height);
        const plane = new THREE.Mesh(
          new THREE.PlaneGeometry(width * scale, height * scale),
          new THREE.MeshBasicMaterial({ map: canvasTexture, transparent: true, opacity: mode === 'overlay' ? 0.82 : 0.98, side: THREE.DoubleSide }),
        );
        plane.position.z = -0.18;
        root.add(plane);

        const voxels = [];
        for (let y = 0; y < height; y += VOXEL_STEP) {
          for (let x = 0; x < width; x += VOXEL_STEP) {
            const index = (y * width + x) * 4;
            const predicted = prediction.pixels[index] > MASK_THRESHOLD;
            const actual = truth.pixels[index] > MASK_THRESHOLD;
            if (mode === 'overlay' ? predicted || actual : predicted) {
              voxels.push({ x, y, predicted, actual });
            }
          }
        }
        const totalInstances = Math.min(voxels.length, MAX_VOXELS);
        voxelGeometry = new THREE.BoxGeometry(scale * VOXEL_STEP * 0.96, scale * VOXEL_STEP * 0.96, 0.12);
        voxelMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.03, transparent: true, opacity: 0.96 });
        voxelMesh = new THREE.InstancedMesh(voxelGeometry, voxelMaterial, totalInstances);
        voxelMesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
        const transform = new THREE.Object3D();
        const color = new THREE.Color();
        let instance = 0;
        for (const pixel of voxels) {
          if (instance >= totalInstances) break;
          transform.position.set((pixel.x - width / 2 + VOXEL_STEP / 2) * scale, -(pixel.y - height / 2 + VOXEL_STEP / 2) * scale, 0.12);
          transform.updateMatrix();
          voxelMesh.setMatrixAt(instance, transform.matrix);
          if (mode === 'overlay') color.set(pixel.predicted && pixel.actual ? '#22c55e' : pixel.predicted ? '#ef4444' : '#3b82f6');
          else color.set('#38bdf8');
          voxelMesh.setColorAt(instance, color);
          instance += 1;
        }
        voxelMesh.count = instance;
        voxelMesh.instanceMatrix.needsUpdate = true;
        if (voxelMesh.instanceColor) voxelMesh.instanceColor.needsUpdate = true;
        root.add(voxelMesh);

        const frame = () => {
          if (cancelled || !renderer || !hostRef.current) return;
          const bounds = host.getBoundingClientRect();
          const w = Math.max(1, Math.floor(bounds.width));
          const h = Math.max(1, Math.floor(bounds.height));
          if (renderer.domElement.width !== Math.floor(w * renderer.getPixelRatio()) || renderer.domElement.height !== Math.floor(h * renderer.getPixelRatio())) {
            renderer.setSize(w, h, false);
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
          }
          renderer.render(scene, camera);
          animationFrame = requestAnimationFrame(frame);
        };
        resizeObserver = new ResizeObserver(() => {
          if (renderer && camera && hostRef.current) {
            const bounds = host.getBoundingClientRect();
            renderer.setSize(Math.max(1, bounds.width), Math.max(1, bounds.height), false);
            camera.aspect = Math.max(1, bounds.width) / Math.max(1, bounds.height);
            camera.updateProjectionMatrix();
          }
        });
        resizeObserver.observe(host);
        renderer.domElement.addEventListener('pointerdown', onPointerDown);
        renderer.domElement.addEventListener('pointermove', onPointerMove);
        renderer.domElement.addEventListener('pointerup', onPointerUp);
        renderer.domElement.addEventListener('pointerleave', onPointerUp);
        renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
        sceneControls = document.createElement('div');
        sceneControls.className = 'absolute right-3 top-3 z-10 flex gap-2';
        const resetButton = document.createElement('button');
        resetButton.type = 'button';
        resetButton.className = 'rounded-lg border border-white/20 bg-slate-950/80 px-3 py-2 text-xs font-semibold text-white';
        resetButton.textContent = 'Reset view';
        resetButton.addEventListener('click', () => {
          root.rotation.set(0, 0, 0);
          camera.position.set(0, 0, 10);
          camera.lookAt(0, 0, 0);
        });
        const screenshotButton = document.createElement('button');
        screenshotButton.type = 'button';
        screenshotButton.className = 'rounded-lg border border-white/20 bg-sky-800/90 px-3 py-2 text-xs font-semibold text-white';
        screenshotButton.textContent = 'Save PNG';
        screenshotButton.addEventListener('click', () => {
          renderer.render(scene, camera);
          const link = document.createElement('a');
          link.download = `arteryvision-3d-${sample.caseId}.png`;
          link.href = renderer.domElement.toDataURL('image/png');
          link.click();
        });
        sceneControls.append(resetButton, screenshotButton);
        host.append(sceneControls);
        animationFrame = requestAnimationFrame(frame);
      } catch (error) {
        if (!cancelled && hostRef.current) {
          host.replaceChildren();
          const message = document.createElement('p');
          message.className = 'p-6 text-center text-sm text-rose-200';
          message.textContent = error.message || 'Could not create the 3D visualization.';
          host.append(message);
        }
      }
    };

    start();
    return () => { cancelled = true; dispose(); };
  }, [sample, mode]);

  return <div ref={hostRef} className="relative h-[min(68vh,620px)] min-h-[360px] w-full overflow-hidden rounded-xl border border-slate-700 bg-[#07111f]" />;
}
