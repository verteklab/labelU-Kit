import cloneDeep from 'lodash.clonedeep';

import uid from '@/utils/uid';

import type { BasicToolParams } from './Tool';
import { Tool } from './Tool';
import type { CuboidData, CuboidDrawingMode, CuboidStyle } from '../annotations';
import { Annotation, AnnotationCuboid } from '../annotations';
import type { AxisPoint } from '../shapes';
import { Line, Group, Rect } from '../shapes';
import { axis, eventEmitter, monitor } from '../singletons';
import { EInternalEvent } from '../enums';
import mapValues from '../utils/mapValues';
import { DraftCuboid } from '../drafts/Cuboid.draft';
import { ToolWrapper } from './Tool.decorator';
import { cuboidCorners, cuboidFacesShareCorner, cuboidRectangle } from '../cuboidGeometry';

export interface CuboidToolOptions extends BasicToolParams<CuboidData, CuboidStyle> {
  /**
   * 图片外标注
   * @default true;
   */
  outOfImage?: boolean;
  drawMode?: CuboidDrawingMode;
  /** Move only the grabbed corner of a two-rectangle cuboid. Defaults to false. */
  independentCorners?: boolean;
}

// @ts-ignore
@ToolWrapper
export class CuboidTool extends Tool<CuboidData, CuboidStyle, CuboidToolOptions> {
  static convertToCanvasCoordinates(data: CuboidData[]) {
    return data.map((item) => ({
      ...item,
      front: mapValues(item.front, (point) => axis!.convertSourceCoordinate(point)),
      back: mapValues(item.back, (point) => axis!.convertSourceCoordinate(point)),
    }));
  }

  static create({ data, ...config }: CuboidToolOptions) {
    return new CuboidTool({ ...config, data: CuboidTool.convertToCanvasCoordinates(data ?? []) });
  }

  public sketch: Group | null = null;

  private _startPoint: AxisPoint | null = null;

  private _draggedRectangle: Rect | null = null;

  public draft: DraftCuboid | null = null;

  constructor(params: CuboidToolOptions) {
    super({
      name: 'cuboid',
      outOfImage: true,
      labels: [],
      // ----------------
      data: [],
      ...params,
      style: {
        ...Rect.DEFAULT_STYLE,
        ...params.style,
      },
    });
    AnnotationCuboid.buildLabelMapping(params.labels ?? []);

    this.setupShapes();
    eventEmitter.on(EInternalEvent.LeftMouseUp, this._finishRectangleDrag);
    eventEmitter.on('clear', this.handleEscape);
    window.addEventListener('mouseup', this._cancelOutsideDrag);
    window.addEventListener('blur', this._cancelRectangleDrag);
  }

  public setDrawingMode(mode: CuboidDrawingMode) {
    if (mode === (this.config.drawMode ?? 'perspective')) {
      return;
    }

    this.config.drawMode = mode;
    this.handleEscape();
  }

  /**
   * 点击画布事件处理
   */
  protected onSelect = (annotation: AnnotationCuboid) => (_e: MouseEvent) => {
    if (!this.requestEdit('update')) {
      return;
    }

    this.archiveDraft();
    this._createDraft(annotation.data);
    this.onAnnotationSelect(annotation.data);
    monitor!.setSelectedAnnotationId(annotation.id);
    Tool.emitSelect(this.convertAnnotationItem(this.draft!.data), this.name, _e);
  };

  protected setupShapes() {
    const { _data = [] } = this;

    for (const annotation of _data) {
      this._addAnnotation(annotation);
    }
  }

  private _addAnnotation(data: CuboidData) {
    const { drawing, style, hoveredStyle } = this;

    const annotation = new AnnotationCuboid({
      name: this.name,
      id: data.id,
      data,
      showOrder: this.showOrder,
      style,
      hoveredStyle,
    });

    annotation.group.on(EInternalEvent.Select, this.onSelect(annotation));

    drawing!.set(data.id, annotation);
  }

  private _createDraft(data: CuboidData) {
    this.draft = new DraftCuboid(this.config, {
      name: this.name,
      id: data.id,
      data,
      showOrder: false,
      style: this.style,
    });

    // 在草稿上添加取消选中的事件监听
    this.draft.group.on(EInternalEvent.UnSelect, () => {
      this.archiveDraft();
      axis!.rerender();
    });
  }

  public load(data: CuboidData[]) {
    this._data.push(...CuboidTool.convertToCanvasCoordinates(data));
    this.clearDrawing();
    this.setupShapes();
  }

  protected archiveDraft() {
    const { draft } = this;

    if (draft) {
      Tool.emitUnSelect(this.convertAnnotationItem(draft.data));
      this._addAnnotation(draft.data);
      this.recoverData();
      draft.destroy();
      this.draft = null;
    }
  }

  protected destroySketch() {
    this._startPoint = null;
    this._draggedRectangle = null;
    const { sketch } = this;

    if (sketch) {
      sketch.destroy();
      this.sketch = null;
    }
  }

  public rebuildDraft(data?: CuboidData) {
    if (!this.draft) {
      return;
    }

    const dataClone = cloneDeep(data ?? this.draft.data);

    this.draft.destroy();
    this.draft = null;
    this._createDraft(dataClone);
  }

  private _archiveSketch(_e: MouseEvent) {
    const { sketch, activeLabel } = this;

    if (!sketch) {
      return;
    }

    const frontRect = sketch.shapes[0] as Rect;
    const backRect = sketch.shapes[5] as Rect;

    const data: CuboidData = {
      id: sketch.id,
      direction: 'front',
      front: this._rectangleFace(frontRect),
      back: this._rectangleFace(backRect),
      ...(this.config.drawMode === 'two-rectangles' ? { drawMode: 'two-rectangles' } : {}),
      label: activeLabel,
      order: monitor!.getNextOrder(),
    };

    this._createDraft(data);
    this.destroySketch();
    monitor!.setSelectedAnnotationId(sketch.id);
    axis!.rerender();

    Tool.onAdd(
      [
        {
          ...data,
          ...this.convertAnnotationItem(data),
        },
      ],
      _e,
    );
  }

  // ================== 键盘事件 ==================
  /**
   * Esc键取消绘制
   */
  protected handleEscape = () => {
    this.destroySketch();
    axis?.rerender();
  };

  protected handleDelete = () => {
    const { sketch, draft } = this;

    // 如果正在创建，则取消创建
    if (sketch) {
      this.destroySketch();
      axis?.rerender();
    } else if (draft) {
      // 如果选中了草稿，则删除草稿
      const data = cloneDeep(draft.data);
      this.deleteDraft();
      this.removeFromDrawing(data.id);
      axis?.rerender();
      Tool.onDelete(this.convertAnnotationItem(data));
    }
  };

  private _getDrawingPoint(e: MouseEvent) {
    return axis!.getOriginalCoord({
      x: this.config.outOfImage ? e.offsetX : axis!.getSafeX(e.offsetX),
      y: this.config.outOfImage ? e.offsetY : axis!.getSafeY(e.offsetY),
    });
  }

  private _rectangleFace(rect: Rect) {
    const { x, y } = rect.plainCoordinate[0];
    return cuboidRectangle(x, y, x + rect.width, y + rect.height);
  }

  private _addBackPreview(sketch: Group) {
    const frontRect = sketch.shapes[0] as Rect;
    const front = this._rectangleFace(frontRect);

    for (const corner of cuboidCorners) {
      sketch.add(
        new Line({
          id: uid(),
          coordinate: [cloneDeep(front[corner]), cloneDeep(front[corner])],
          style: {
            ...this.style,
            stroke: AnnotationCuboid.labelStatic.getLabelColor(this.activeLabel),
            strokeWidth: Annotation.strokeWidth,
          },
        }),
      );
    }

    const backRect = new Rect({
      id: uid(),
      coordinate: cloneDeep(front.tl),
      width: frontRect.width,
      height: frontRect.height,
      style: {
        ...this.style,
        stroke: AnnotationCuboid.labelStatic.getLabelColor(this.activeLabel),
        strokeWidth: Annotation.strokeWidth,
      },
    });
    sketch.add(backRect);
    return backRect;
  }

  protected handleMouseDown = (e: MouseEvent) => {
    const { activeLabel, style, draft, sketch } = this;
    if (draft?.isRectAndControllersUnderCursor({ x: e.offsetX, y: e.offsetY })) {
      return;
    }

    this.archiveDraft();
    const start = this._getDrawingPoint(e);
    this._startPoint = start;
    let rect: Rect;
    if (!sketch) {
      this.sketch = new Group(uid(), monitor!.getNextOrder());
      rect = new Rect({
        id: uid(),
        style: {
          ...style,
          stroke: AnnotationCuboid.labelStatic.getLabelColor(activeLabel),
          strokeWidth: Annotation.strokeWidth,
        },
        coordinate: cloneDeep(start),
        width: 1,
        height: 1,
      });
      this.sketch.add(rect);
    } else if (sketch.shapes.length === 1) {
      rect = this._addBackPreview(sketch);
    } else {
      this._archiveSketch(e);
      return;
    }

    if (this.config.drawMode === 'two-rectangles') {
      this._draggedRectangle = rect;
      this._updateRectangleDrag(start);
    }
  };

  private _updateRectangleDrag(point: AxisPoint) {
    const { sketch, _draggedRectangle: rect, _startPoint: start } = this;
    if (!sketch || !rect || !start) {
      return;
    }

    rect.coordinate = [{ x: Math.min(start.x, point.x), y: Math.min(start.y, point.y) }];
    rect.width = Math.abs(start.x - point.x);
    rect.height = Math.abs(start.y - point.y);
    if (sketch.shapes.length > 1) {
      const back = this._rectangleFace(rect);
      cuboidCorners.forEach((corner, index) => {
        (sketch.shapes[index + 1] as Line).coordinate[1] = back[corner];
      });
    }

    sketch.update();
  }

  private _cancelRectangleDrag = () => {
    if (!this.sketch || !this._draggedRectangle) {
      return;
    }

    if (this.sketch.shapes.length === 1) {
      this.destroySketch();
    } else {
      this.sketch.remove(...this.sketch.shapes.slice(1));
      this._draggedRectangle = null;
      this._startPoint = null;
    }

    axis?.rerender();
  };

  private _cancelOutsideDrag = (e: MouseEvent) => {
    if (e.button === 0 && e.target !== axis?.renderer?.canvas) {
      this._cancelRectangleDrag();
    }
  };

  private _finishRectangleDrag = (e: MouseEvent) => {
    const { sketch, _draggedRectangle: rect } = this;
    if (!sketch || !rect) {
      return;
    }

    this._updateRectangleDrag(this._getDrawingPoint(e));
    const isSecond = sketch.shapes.length > 1;
    const minSize = axis!.initialBackgroundScale;
    if (
      rect.width < minSize ||
      rect.height < minSize ||
      (isSecond && cuboidFacesShareCorner(this._rectangleFace(sketch.shapes[0] as Rect), this._rectangleFace(rect)))
    ) {
      this._cancelRectangleDrag();
      Tool.error({ type: 'cuboidInvalidFace', message: '请重新画框，两个面需要有面积且角点不能重合。' });
      return;
    }

    this._draggedRectangle = null;
    this._startPoint = null;
    if (isSecond) {
      this._archiveSketch(e);
    }
  };

  public destroy() {
    eventEmitter.off(EInternalEvent.LeftMouseUp, this._finishRectangleDrag);
    eventEmitter.off('clear', this.handleEscape);
    window.removeEventListener('mouseup', this._cancelOutsideDrag);
    window.removeEventListener('blur', this._cancelRectangleDrag);
    super.destroy();
  }

  protected handleMouseMove = (e: MouseEvent) => {
    if (this.config.drawMode === 'two-rectangles') {
      if (this._draggedRectangle) {
        this._updateRectangleDrag(this._getDrawingPoint(e));
      }
      return;
    }

    const { sketch, _startPoint, config } = this;

    if (!sketch || !_startPoint) {
      return;
    }

    const frontRect = sketch.shapes[0] as Rect;

    const scaledX = config.outOfImage ? e.offsetX : axis!.getSafeX(e.offsetX);
    const scaledY = config.outOfImage ? e.offsetY : axis!.getSafeY(e.offsetY);
    let x = axis!.getOriginalX(scaledX);
    let y = axis!.getOriginalY(scaledY);

    if (sketch.shapes.length === 1) {
      if (e.offsetX < axis!.getScaledX(_startPoint.x)) {
        frontRect.coordinate[0].x = x;
      } else {
        frontRect.coordinate[0].x = _startPoint.x;
      }

      if (e.offsetY < axis!.getScaledY(_startPoint.y)) {
        frontRect.coordinate[0].y = y;
      } else {
        frontRect.coordinate[0].y = _startPoint.y;
      }

      frontRect.width = Math.abs(x - _startPoint.x);
      frontRect.height = Math.abs(y - _startPoint.y);
    } else if (sketch.shapes.length > 1) {
      const backRect = sketch.shapes[5] as Rect;

      // 后面的矩形也需要在安全区域内
      y = axis!.getOriginalY(axis!.getSafeY(scaledY - backRect.height * axis!.scale)) + backRect.height;
      x = axis!.getOriginalX(axis!.getSafeX(scaledX - backRect.width * axis!.scale)) + backRect.width;

      if (y > frontRect.plainCoordinate[0].y + frontRect.height) {
        y = frontRect.plainCoordinate[0].y + frontRect.height;
      }

      const tl = {
        x: x - frontRect.width,
        y: y - frontRect.height,
      };
      const tr = {
        x,
        y: y - frontRect.height,
      };
      const br = {
        x,
        y,
      };
      const bl = {
        x: x - frontRect.width,
        y: y,
      };

      backRect.coordinate[0] = tl;
      sketch.shapes[1].coordinate[1] = tl;
      sketch.shapes[2].coordinate[1] = tr;
      sketch.shapes[3].coordinate[1] = br;
      sketch.shapes[4].coordinate[1] = bl;
    }

    sketch.update();
  };

  protected updateSketchStyleByLabel(label: string) {
    const { sketch, style } = this;

    if (!sketch) {
      return;
    }

    sketch.updateStyle({
      ...style,
      stroke: AnnotationCuboid.labelStatic.getLabelColor(label),
    });
  }

  protected convertAnnotationItem(data: CuboidData) {
    return {
      ...data,
      front: mapValues(data.front, (point) => axis!.convertCanvasCoordinate(point)),
      back: mapValues(data.back, (point) => axis!.convertCanvasCoordinate(point)),
    };
  }
}
