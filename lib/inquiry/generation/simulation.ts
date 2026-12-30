import { parse } from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';
import { laws, validSettings, type Law, type Shape, type Simulation } from '../experiments/dynamic';
type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];
function* elements(node: Node): Generator<Element> {
  if ('tagName' in node) yield node;
  if ('childNodes' in node) for (const child of node.childNodes) yield* elements(child);
}
const attr = (e: Element, key: string) => e.attrs.find((a) => a.name === key)?.value ?? '';
const color = /^#[a-f0-9]{6}$/i;
// Compile a tiny declarative subset. No provider HTML, scripts, URLs or event handlers reach the page.
export function compileWidget(law: Law, html: string): Simulation | null {
  if (html.length > 90000) return null;
  const nodes = [...elements(parse(html))];
  const spec = laws[law];
  const order: number[] = [],
    initial: number[] = [];
  for (const e of nodes.filter((e) => e.tagName === 'input' && attr(e, 'type') === 'range')) {
    const id = attr(e, 'id');
    if (!/^v[0-3]$/.test(id)) continue;
    const i = Number(id.slice(1));
    if (order.includes(i) || !spec.controls[i]) return null;
    order.push(i);
    initial[i] = Number(attr(e, 'value'));
  }
  if (!validSettings(law, initial)) return null;
  const parts: Shape[][] = [];
  for (const part of spec.parts) {
    const svg = nodes.find((e) => e.tagName === 'svg' && attr(e, 'id') === part);
    if (!svg) return null;
    const shapes: Shape[] = [];
    for (const e of elements(svg)) {
      if (!['circle', 'rect', 'ellipse', 'polygon', 'path'].includes(e.tagName)) continue;
      const attrs: Record<string, string> = {};
      for (const { name, value } of e.attrs) {
        if (value.length > 500) continue;
        if (['fill', 'stroke'].includes(name) && (color.test(value) || value === 'none'))
          attrs[name] = value;
        if (
          ['x', 'y', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'stroke-width'].includes(
            name,
          ) &&
          /^[-+]?\d{1,3}(\.\d+)?$/.test(value)
        )
          attrs[name === 'stroke-width' ? 'strokeWidth' : name] = value;
        if (['points', 'd'].includes(name) && /^[MmLlHhVvCcSsQqTtAaZz0-9., +\-]+$/.test(value))
          attrs[name] = value;
      }
      if (shapes.length < 24) shapes.push({ tag: e.tagName as Shape['tag'], attrs });
    }
    if (
      !shapes.some(({ tag, attrs: a }) => {
        if (a.fill === 'none' && !a.stroke) return false;
        if (tag === 'circle') return Number(a.r) > 0;
        if (tag === 'rect') return Number(a.width) > 0 && Number(a.height) > 0;
        if (tag === 'ellipse') return Number(a.rx) > 0 && Number(a.ry) > 0;
        return tag === 'path' ? !!a.d : !!a.points;
      })
    )
      return null;
    parts.push(shapes);
  }
  const accent = attr(nodes.find((e) => e.tagName === 'body')!, 'data-accent');
  return {
    version: 1,
    law,
    parts,
    initial,
    order,
    accent: color.test(accent) ? accent : '#18795c',
  };
}
export async function createSimulation(
  law: Law,
  complete: (system: string, prompt: string) => Promise<string>,
  topic: string,
) {
  const spec = laws[law];
  const controls = spec.controls.map(
    ([name, min, max, value], i) =>
      name +
      ' <input type="range" id="v' +
      i +
      '" min="' +
      min +
      '" max="' +
      max +
      '" value="' +
      value +
      '">',
  );
  const contract =
    '探知星小学实验宿主要求：输出精简的完整HTML，body加data-accent属性（深色六位十六进制）。按探究重点排列以下滑块，保留各自id和整数范围，可以选择范围内适合第一次实验的初值。' +
    controls.join('；') +
    '。必须分别生成两个独立的SVG图标，id依次为 ' +
    spec.parts.join(' 和 ') +
    '。每个svg使用viewBox="0 0 100 100"，只画该物体，居中占满画布，透明背景。只用circle rect ellipse polygon path和六位十六进制fill/stroke属性，不用transform、文字、外链或样式类。宿主根据控件绑定物体位置，负责计算结果和动画。不要使用外部资源。限制在1400个输出token内。';
  const { generateWidgetContent } = await import('@openmaic/generation');
  const widget = await generateWidgetContent(
    {
      id: 'inquiry-' + law,
      type: 'interactive',
      order: 1,
      title: spec.title,
      description: topic,
      keyPoints: [spec.limit],
      widgetType: 'simulation',
      widgetOutline: { concept: spec.title, keyVariables: controls, designIdea: contract },
    },
    (_system, user) =>
      complete(
        '你是OpenMAIC小学科学模拟组件设计师，只输出完整、精简的声明式HTML组件。禁止代码块、JS、CSS和外部链接。程序提供动画、读数和交互。以下格式必须精确保留，只替换两个SVG中的图形、颜色和输入初值。\n<!doctype html><html><body data-accent="#17664e">' +
          controls.join('') +
          spec.parts
            .map(
              (id) =>
                '<svg id="' +
                id +
                '" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#ffbc53"/></svg>',
            )
            .join('') +
          '</body></html>',
        user.split('Generate a complete, interactive HTML')[0] +
          '\n只输出上面格式的HTML，不要增加其他元素。每个SVG用3至8个简单图形描绘各自的物体，绝不输出脚本。',
      ),
    '简体中文，小学三四年级',
  );
  return widget?.html ? compileWidget(law, widget.html) : null;
}
