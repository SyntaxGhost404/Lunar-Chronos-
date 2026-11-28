import { clamp } from './format.js';

export function attachHourSwipe(stage, step) {
  let origin = null;
  stage.addEventListener('pointerdown',event => {
    if (event.button !== 0 || !event.isPrimary || event.target.closest('button')) return;
    origin = { x:event.clientX, y:event.clientY, id:event.pointerId };
    stage.setPointerCapture(event.pointerId);
  });
  stage.addEventListener('pointerup',event => {
    if (origin?.id !== event.pointerId) return;
    const dx = event.clientX-origin.x, dy = event.clientY-origin.y;
    origin = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)*1.65) step(dx > 0 ? -1 : 1);
  });
  stage.addEventListener('pointercancel',() => { origin = null; });
}

export function expandedGestures(stage) {
  const touches = new Map();
  let zoom = 1, panX = 0, panY = 0, pinch = null, drag = null, lastTap = null;
  function paint() {
    const field = stage.querySelector('.scope-field');
    const max = Math.max(0,(zoom - 1) * field.offsetWidth / 2);
    panX = clamp(panX,-max,max); panY = clamp(panY,-max,max);
    stage.style.setProperty('--zoom',String(zoom));
    stage.style.setProperty('--pan-x',panX + 'px'); stage.style.setProperty('--pan-y',panY + 'px');
    stage.querySelector('.zoom-factor').textContent = Number(zoom.toFixed(1)) + '×';
    stage.querySelector('[data-action="zoom-less"]').disabled = zoom <= 1.001;
    stage.querySelector('[data-action="zoom-more"]').disabled = zoom >= 2.999;
  }
  function setZoom(value) { zoom = clamp(value,1,3); paint(); }
  const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
  stage.addEventListener('pointerdown',event => {
    if (event.target.closest('button') || event.button !== 0) return;
    stage.setPointerCapture(event.pointerId);
    const p = { x:event.clientX,y:event.clientY };
    touches.set(event.pointerId,p);
    if (touches.size === 1) drag = { ...p,panX,panY,time:performance.now(),moved:false };
    if (touches.size === 2) {
      const [a,b] = [...touches.values()]; pinch = { distance:Math.max(1,distance(a,b)),zoom }; drag = null; lastTap = null;
    }
  });
  stage.addEventListener('pointermove',event => {
    if (!touches.has(event.pointerId)) return;
    touches.set(event.pointerId,{ x:event.clientX,y:event.clientY });
    if (pinch && touches.size >= 2) {
      const [a,b] = [...touches.values()]; setZoom(pinch.zoom * distance(a,b) / pinch.distance);
    } else if (drag) {
      const dx = event.clientX-drag.x, dy = event.clientY-drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 8) drag.moved = true;
      if (zoom > 1) { panX = drag.panX+dx; panY = drag.panY+dy; paint(); }
    }
  });
  function release(event) {
    if (!touches.has(event.pointerId)) return;
    touches.delete(event.pointerId);
    if (event.type === 'pointerup' && drag && !drag.moved && performance.now()-drag.time < 320) {
      if (lastTap && performance.now()-lastTap.t < 320 && distance(lastTap,drag)<30) {
        setZoom(zoom > 1 ? 1 : 2); lastTap = null;
      } else lastTap = { x:drag.x,y:drag.y,t:performance.now() };
    }
    pinch = null; drag = null;
    if (touches.size === 1) {
      const [p] = [...touches.values()]; drag = { ...p,panX,panY,time:0,moved:true };
    }
  }
  stage.addEventListener('pointerup',release);
  stage.addEventListener('pointercancel',release);
  paint();
  return { more:() => setZoom(zoom + .5), less:() => setZoom(zoom - .5), reset:() => setZoom(1) };
}
