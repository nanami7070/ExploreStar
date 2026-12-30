export interface GeneratedLab {
  version: 1;
  title: string;
  limit: string;
  question: string;
  controls: { name: string; options: string[] }[];
  predictions: string[];
  results: string[];
  code: string;
}
export function generatedTrial(lab: GeneratedLab, settings: number[]) {
  if (!Array.isArray(settings) || settings.length !== lab.controls.length) return null;
  let n = 0;
  const labels: string[] = [];
  for (const [i, control] of lab.controls.entries()) {
    const x = settings[i];
    if (!Number.isInteger(x) || x < 0 || x >= control.options.length) return null;
    n = n * control.options.length + x;
    labels.push(control.name + '：' + control.options[x]);
  }
  const result = lab.results[n];
  return result
    ? {
        conditions: labels.join('，'),
        result,
        record: '【AI模拟】' + labels.join('，') + '。' + result,
      }
    : null;
}
