'use client';
import { useState } from 'react';
import { calculate, laws, type Simulation } from '@/lib/inquiry/experiments/dynamic';
import type { InquiryTask, InquirySessionState } from '@/lib/inquiry/domain/types';
import type { InquiryStudyAction } from '@/lib/inquiry/actions';
import { ReadAloud } from './lab-voice';
import { RealObservationLab } from './real-observation-lab';
import './lab.css';

function Scene({ sim, v, show }: { sim: Simulation; v: number[]; show: boolean }) {
  const [a, b, c, d] = v;
  const { value } = calculate(sim.law, v);
  const part = (i: number, x: number, y: number, w: number, h = w) => (
    <svg x={x} y={y} width={w} height={h} viewBox="0 0 100 100" preserveAspectRatio="none">
      {sim.parts[i].map(({ tag: Tag, attrs }, j) => (
        <Tag key={j} {...attrs} />
      ))}
    </svg>
  );
  const rad = (a * Math.PI) / 180;
  const tilt = show ? -Math.sign(value) * 8 : 0;
  const len = 1.42 * a;
  const shift = sim.law === 'shadow' ? value * 5 : 0;
  return (
    <svg
      className="w-full rounded-2xl bg-sky-50"
      viewBox="0 0 360 218"
      role="img"
      aria-label={laws[sim.law].title + '示意图'}
    >
      <path d="M0 180 H360 V218 H0Z" fill="#cee9cb" />
      {sim.law === 'lever' ? (
        <>
          {part(1, 151, 113, 58, 69)}
          <g
            style={{
              transform: 'rotate(' + tilt + 'deg)',
              transformOrigin: '180px 112px',
              transition: 'transform .65s ease-out',
            }}
          >
            <rect x="15" y="104" width="330" height="16" rx="6" fill="#ac6336" />
            {Array.from({ length: 11 }, (_, i) => (
              <circle key={i} cx={30 + i * 30} cy="112" r={i === 5 ? 6 : 3} fill="#fff4d5" />
            ))}
            {[a, c].map((n, i) => (
              <g key={i}>
                {Array.from({ length: n }, (_, j) => (
                  <g key={j}>{part(0, 168 + (i ? d : -b) * 30, 82 - j * 18, 24)}</g>
                ))}
              </g>
            ))}
          </g>
          <text x="180" y="204" textAnchor="middle" fontSize="14" fill="#234b32">
            左边　　　　支点　　　　右边
          </text>
        </>
      ) : sim.law === 'shadow' ? (
        <>
          {part(0, 52 - 39 * Math.cos(rad) - 12, 180 - b * 5 - 39 * Math.sin(rad) - 12, 24)}
          {show && (
            <>
              <path d={'M52 180h' + shift} stroke="#435467" strokeWidth="7" strokeLinecap="round" />
              <line
                x1={52 - 39 * Math.cos(rad)}
                y1={180 - b * 5 - 39 * Math.sin(rad)}
                x2={52 + shift}
                y2="180"
                stroke="#e4a10c"
                strokeDasharray="5 3"
                strokeWidth="2"
              />
            </>
          )}
          <path d={'M52 180v-' + b * 5} stroke="#754127" strokeWidth="6" />
          {part(1, 48, 180 - b * 5, 8, b * 5)}
          {Array.from({ length: 6 }, (_, i) => (
            <g key={i}>
              <path d={'M' + (52 + 50 * i) + ' 185v6'} stroke="#385d54" />
              <text x={52 + 50 * i} y="206" textAnchor="middle" fontSize="12">
                {i * 10}
              </text>
            </g>
          ))}
          <text x="326" y="206" fontSize="12">
            厘米
          </text>
        </>
      ) : (
        <>
          {part(1, 159, 2, 42, 28)}
          <path d="M180 26V180" stroke="#8db4c0" strokeDasharray="3 4" />
          <g transform="rotate(8 180 26)">
            {show && (
              <animateTransform
                attributeName="transform"
                type="rotate"
                values="8 180 26;0 180 26;-8 180 26;0 180 26;8 180 26"
                keyTimes="0;0.25;0.5;0.75;1"
                calcMode="spline"
                keySplines=".42 0 1 1;0 0 .58 1;.42 0 1 1;0 0 .58 1"
                dur={value + 's'}
                repeatCount="3"
              />
            )}
            <path d={'M180 26v' + len} stroke="#324b61" strokeWidth="2" />
            {part(0, 169, 15 + len, 22)}
          </g>
          <text x="180" y="204" textAnchor="middle" fontSize="14" fill="#234b32">
            从这一边出发，回来算一次
          </text>
        </>
      )}
    </svg>
  );
}
export function DynamicLab({
  sim,
  ...props
}: {
  sim: Simulation;
  task: InquiryTask;
  state: InquirySessionState;
  disabled: boolean;
  onAct: (a: InquiryStudyAction) => void;
}) {
  const { state, disabled, onAct } = props;
  const spec = laws[sim.law];
  const [v, set] = useState(sim.initial);
  const [guess, predict] = useState('');
  const [real, toggle] = useState(false);
  const rows = state.collected.evidence.observations.filter((r) => !r.superseded && r.simulation);
  const latest = rows[rows.length - 1];
  const [pending, start] = useState<number | null>(null);
  const show =
    pending !== null &&
    rows.length > pending &&
    !!latest?.simulation?.settings.every((x, i) => v[i] === x);
  const changed = latest?.simulation?.settings.filter((x, i) => v[i] !== x).length ?? 0;
  const prev = rows[rows.length - 2];
  const help =
    show && prev?.simulation
      ? (() => {
          const count = prev.simulation.settings.filter((x, i) => x !== v[i]).length;
          if (count > 1) return '两次改了几个条件？只改一个再试试。';
          if (!count) return '条件相同，两次结果相同吗？下一次改一个条件看看。';
          return '这两次只改了一个条件。打开记录本，看结果有什么不同。';
        })()
      : show
        ? '看看你的猜想和结果。下次只改一个条件，比一比。'
        : changed > 1
          ? '你改了不止一个条件。想一想，怎样只改一个？'
          : '调一调滑块，先猜一猜，再点开始实验。';
  function change(i: number, x: number) {
    if (disabled) return;
    set(v.map((n, j) => (j === i ? x : n)));
    predict('');
    start(null);
  }
  return (
    <div className="ds-lab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{spec.title}</h2>
        <div className="ds-modes">
          {['互动模拟', '真实观察'].map((label, i) => (
            <button
              type="button"
              key={label}
              disabled={disabled}
              aria-pressed={real === !!i}
              onClick={() => toggle(!!i)}
              className={'rounded-xl p-2 ' + (real === !!i ? 'ds-on' : '')}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {real ? (
        <RealObservationLab {...props} />
      ) : (
        <>
          <div className="ds-bench">
            <div className="min-w-0 space-y-2">
              <Scene
                key={sim.law === 'lever' ? sim.law : show ? latest.id : 'preview'}
                sim={sim}
                v={v}
                show={show}
              />
              <div className="rounded-xl bg-emerald-50 p-3 text-emerald-950" role="status">
                {show ? (
                  <b data-testid="simulation-result">{latest.observation}</b>
                ) : (
                  '先看实验条件，做完实验再看结果。'
                )}
              </div>
              <p className="text-sm leading-6 text-muted-foreground">{spec.limit}</p>
            </div>
            <div className="ds-controls">
              {sim.order.map((i) => {
                const [name, min, max] = spec.controls[i];
                return (
                  <label key={i} className="grid gap-1 text-sm">
                    <span className="flex justify-between">
                      {name}
                      <b>{v[i]}</b>
                    </span>
                    <input
                      type="range"
                      aria-label={name}
                      className="h-7 w-full"
                      min={min}
                      max={max}
                      step="1"
                      style={{ accentColor: sim.accent }}
                      value={v[i]}
                      disabled={disabled}
                      onChange={(e) => change(i, Number(e.target.value))}
                    />
                  </label>
                );
              })}
              <b>
                {sim.law === 'lever'
                  ? '松开后，哪边会沉下去？'
                  : sim.law === 'shadow'
                    ? '影子和小棒比，哪个更长？'
                    : '往返一次需要多久？'}
              </b>
              <div className="ds-options">
                {spec.guesses.map((g) => (
                  <button
                    type="button"
                    className={'ds-option min-h-12 ' + (guess === g ? 'ds-on' : '')}
                    key={g}
                    aria-pressed={guess === g}
                    disabled={disabled}
                    onClick={() => {
                      predict(g);
                      start(null);
                    }}
                  >
                    {g}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="ds-run"
                disabled={!guess || disabled}
                onClick={() => {
                  start(rows.length);
                  onAct({ action: 'recordObservation', guess, settings: v, observation: '' });
                  predict('');
                }}
              >
                {guess ? '开始实验' : '先选一个猜想'}
              </button>
            </div>
          </div>
          <div className="ds-buddy">
            <span className="flex-1">{help}</span>
            <ReadAloud key={help} text={help} />
          </div>
          <details>
            <summary>模拟记录本 · {rows.length} 次</summary>
            {rows.map((r) => (
              <p key={r.id} className="border-b py-2 text-sm">
                第{r.trialNo}次　我猜：{r.guess}　{r.observation}
              </p>
            ))}
          </details>
        </>
      )}
    </div>
  );
}
