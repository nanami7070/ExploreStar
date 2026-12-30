export const laws = {
  lever: {
    title: '跷跷板的平衡',
    limit: '横杆两边一样长，支点在中间。每块砝码一样重，每格一样长。只判断开始往哪边转。',
    parts: ['weight', 'support'],
    controls: [
      ['左边块数', 1, 4, 2],
      ['左边格数', 1, 5, 2],
      ['右边块数', 1, 4, 1],
      ['右边格数', 1, 5, 4],
    ],
    guesses: ['左边下沉', '保持平衡', '右边下沉'],
  },
  shadow: {
    title: '阳光下的影子',
    limit: '小棒直立在平地上。阳光从左边照来，角度从地面向上量。不要直视太阳。',
    parts: ['sun', 'stick'],
    controls: [
      ['太阳高度角（度）', 20, 80, 45],
      ['棒高（厘米）', 5, 20, 10],
    ],
    guesses: ['比棒短', '和棒一样长', '比棒长'],
  },
  pendulum: {
    title: '小摆的快慢',
    limit: '摆动角度很小，忽略摩擦。摆长从挂点量到摆球中心。来回一次算一个往返。',
    parts: ['bob', 'hook'],
    controls: [['摆长（厘米）', 10, 100, 40]],
    guesses: ['不到 1 秒', '1 到 1.5 秒', '超过 1.5 秒'],
  },
} as const;
export type Law = keyof typeof laws;
export type Shape = {
  tag: 'circle' | 'rect' | 'ellipse' | 'polygon' | 'path';
  attrs: Record<string, string>;
};
export interface Simulation {
  law: Law;
  initial: number[];
  order: number[];
  parts: Shape[][];
  accent: string;
  version: 1;
}
export function matchLaw(q: string): Law | undefined {
  if (
    /磁铁|动物|植物|细菌|生长|风力|电路|火焰|激光|月食|日食|手电|路灯|光源距离|透明|颜色|多长时间平衡|摩擦|空气阻力|质量|摆角|重量.*摆动|摆幅/.test(
      q,
    )
  )
    return;
  const hits: Law[] = [];
  if (
    /杠杆|跷跷板|翘翘板/.test(q) &&
    /平衡|支点|格数|哪边|力臂/.test(q) &&
    !/撬|省力|滑轮|移动支点/.test(q)
  )
    hits.push('lever');
  if (
    /影子|影长/.test(q) &&
    /阳光|太阳|日光/.test(q) &&
    /长|短|高度角/.test(q) &&
    !/时刻|季节|几点|早晚|早晨|中午|方位|方向/.test(q)
  )
    hits.push('shadow');
  if (
    /单摆|摆长|摆线|摆绳|摆球/.test(q) &&
    /长|短/.test(q) &&
    /周期|快慢|时间|速度|摆动|往返|次数/.test(q) &&
    !/摆速|瞬时|线速度/.test(q)
  )
    hits.push('pendulum');
  return hits.length === 1 ? hits[0] : undefined;
}
export function validSettings(law: Law, v: unknown): v is number[] {
  const c = laws[law].controls;
  return (
    Array.isArray(v) &&
    v.length === c.length &&
    c.every(([, lo, hi], i) => Number.isInteger(v[i]) && v[i] >= lo && v[i] <= hi)
  );
}
export function calculate(law: Law, v: number[]) {
  if (!validSettings(law, v)) throw new RangeError('实验条件不在允许范围内');
  const [a, b, c, d] = v;
  const value =
    law === 'lever'
      ? a * b - c * d
      : law === 'shadow'
        ? b / Math.tan((a * Math.PI) / 180)
        : 2 * Math.PI * Math.sqrt(a / 100 / 9.81);
  const index =
    law === 'lever'
      ? 1 - Math.sign(value)
      : law === 'shadow'
        ? 1 + Math.sign(45 - a)
        : value < 1
          ? 0
          : value <= 1.5
            ? 1
            : 2;
  const label = laws[law].guesses[index];
  const result =
    law === 'lever'
      ? label
      : law === 'shadow'
        ? '影长约 ' + value.toFixed(1) + ' 厘米，' + label
        : '往返一次约 ' + value.toFixed(2) + ' 秒，' + label;
  const conditions = laws[law].controls.map(([name], i) => name + ' ' + v[i]).join('，');
  return { value, result, conditions, record: '【模拟】' + conditions + '。' + result };
}
