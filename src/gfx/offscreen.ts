/**
 * Fábrica desacoplada de canvases offscreen para permitir substituição no port PS Vita
 * (onde superfícies offscreen são alocadas como FBOs nativos via canvasShim).
 */

export type OffscreenCanvasFactory = (w: number, h: number) => HTMLCanvasElement;

let factory: OffscreenCanvasFactory = (w, h) => {
  if (typeof document === 'undefined') {
    throw new Error('DOM indisponível para criar canvas offscreen; registre uma fábrica via setOffscreenCanvasFactory.');
  }
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return cv;
};

/** Substitui a fábrica padrão de canvases offscreen (usado pelo entry point do PS Vita). */
export function setOffscreenCanvasFactory(fn: OffscreenCanvasFactory): void {
  factory = fn;
}

/** Cria um canvas offscreen de dimensões `w × h` usando a fábrica ativa. */
export function createOffscreenCanvas(w: number, h: number): HTMLCanvasElement {
  return factory(w, h);
}
