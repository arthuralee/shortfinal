import { byId as $ } from './dom.ts';
import type { ShiftHost } from '../session/shift-host.ts';
import type { Aircraft } from '../simulation/types.ts';
import { inspectAircraft } from '../render/views.ts';
import { aircraftDescription } from './flight-panel.ts';
import { get3d } from './tower-view.ts';

export function bindInspector(
  host: () => ShiftHost,
  pause: (value: boolean) => void,
) {
  type GraphicsModule = typeof import('../render/tower-3d.ts');
  let model3d: ReturnType<GraphicsModule['createAircraftInspector']> | null =
    null;
  let inspectPose: Aircraft | null = null,
    inspectHeading = 0.93,
    inspectTilt = 0.22,
    inspectWasPaused = false,
    inspectionReady = false,
    inspectDrag: number[] | null = null;
  const inspector = $<HTMLDialogElement>('aircraft-inspector'),
    inspectGL = $<HTMLCanvasElement>('inspect-webgl'),
    inspectFlat = $<HTMLCanvasElement>('inspect-canvas');
  function paintInspect() {
    if (!inspector.open || !inspectPose) return;
    if (
      inspectionReady &&
      model3d?.ready &&
      model3d.orbit(inspectHeading, inspectTilt)
    )
      return;
    if (!inspectFlat.hidden)
      inspectAircraft(inspectFlat, inspectPose, inspectHeading);
  }
  async function openInspect(p: Aircraft) {
    inspectPose = p;
    inspectHeading = 0.93;
    inspectTilt = 0.22;
    inspectionReady = false;
    inspectWasPaused = host().paused;
    if (!host().paused) pause(true);
    $('inspect-title').textContent = p.callsign ?? p.id;
    $('inspect-detail').textContent = aircraftDescription(p);
    inspectGL.hidden = false;
    inspectGL.classList.remove('ready');
    inspectFlat.hidden = false;
    inspector.showModal();
    paintInspect();
    const api = await get3d();
    if (!api || !inspector.open || p !== inspectPose) return;
    model3d ??= api.createAircraftInspector(inspectGL);
    const ok = model3d.ready && (await model3d.show(p, inspectHeading));
    if (!inspector.open || p !== inspectPose) return;
    inspectionReady = !!ok;
    if (ok) {
      inspectFlat.hidden = true;
      inspectGL.classList.add('ready');
      paintInspect();
    }
  }
  $('inspect-left').onclick = () => {
    inspectHeading -= 0.36;
    paintInspect();
  };
  $('inspect-right').onclick = () => {
    inspectHeading += 0.36;
    paintInspect();
  };
  inspectGL.onpointerdown = (e) => {
    if (!inspectionReady) return;
    inspectDrag = [e.clientX, e.clientY, inspectHeading, inspectTilt];
    inspectGL.setPointerCapture(e.pointerId);
  };
  inspectGL.onpointermove = (e) => {
    if (!inspectDrag) return;
    inspectHeading = inspectDrag[2] - (e.clientX - inspectDrag[0]) * 0.012;
    inspectTilt = Math.min(
      1.24,
      Math.max(-0.08, inspectDrag[3] + (e.clientY - inspectDrag[1]) * 0.008),
    );
    paintInspect();
  };
  inspectGL.onpointerup =
    inspectGL.onpointercancel =
    inspectGL.onlostpointercapture =
      () => {
        inspectDrag = null;
      };
  $('inspect-close').onclick = () => inspector.close();
  inspector.addEventListener('close', () => {
    inspectPose = null;
    inspectionReady = false;
    inspectDrag = null;
    if (host().started && !inspectWasPaused && !host().view.finished)
      pause(false);
  });
  window.addEventListener('resize', () => {
    if (inspector.open) paintInspect();
  });
  return openInspect;
}
