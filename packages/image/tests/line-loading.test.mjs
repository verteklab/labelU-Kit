import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

test('loads mixed polylines and Bézier curves in either order', async () => {
  globalThis.window = { devicePixelRatio: 1 };
  globalThis.requestAnimationFrame = () => 1;
  const server = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });
  try {
    const { createAxis } = await server.ssrLoadModule('/src/singletons/index.ts');
    const { LineTool } = await server.ssrLoadModule('/src/tools/Line.tool.ts');
    const axis = createAxis({ renderer: {} });
    axis.initialBackgroundScale = 2;
    axis.initialBackgroundOffset = { x: 20, y: 10 };

    const points = [{ id: 'p1', x: 1, y: 2 }, { id: 'p2', x: 7, y: 8 }];
    const line = { id: 'line', type: 'line', order: 1, points };
    const curve = {
      id: 'curve',
      type: 'spline',
      order: 2,
      points,
      controlPoints: [{ x: -2, y: 4 }, { x: 9, y: 12 }],
    };
    const expectedPoints = [{ id: 'p1', x: 22, y: 14 }, { id: 'p2', x: 34, y: 26 }];
    const expectedLine = { ...line, points: expectedPoints };
    const expectedCurve = { ...curve, points: expectedPoints, controlPoints: [{ x: 16, y: 18 }, { x: 38, y: 34 }] };

    assert.deepEqual(LineTool.convertToCanvasCoordinates([line, curve]), [expectedLine, expectedCurve]);
    assert.deepEqual(LineTool.convertToCanvasCoordinates([curve, line]), [expectedCurve, expectedLine]);
    assert.equal(curve.controlPoints[0].x, -2);
  } finally {
    await server.close();
    delete globalThis.window;
    delete globalThis.requestAnimationFrame;
  }
});
