'use client';

/**
 * 实验操作台：材料卡片 → 图形化预测 → 模拟/真实实验 → 结果对比 → 记录卡片。
 *
 * 关键约束（遵守，不改动）：
 * - 结果只来自后端确定性计算（latest.result.observed），动画仅作呈现；
 * - 预测错误不阻止记录，反而突出「新发现」；
 * - 模拟 / 真实实验的来源标记保留；
 * - 实验安全规则文案保留。
 */
import { BookOpen, X, Play, Check, ShieldCheck } from 'lucide-react';
import { useRef, useState } from 'react';

import { cn } from '@/lib/utils';
import type {
  ExperimentRecord,
  FloatSinkOutcome,
  InquirySessionState,
  InquiryTask,
} from '@/lib/inquiry/domain/types';
import { effectiveSubmission, predictionMismatch } from '@/lib/inquiry/domain/types';
import type { InquiryStudyAction } from '@/lib/inquiry/actions';

import { MaterialGlyph, OutcomeGlyph } from './exp-icons';
import './lab.css';
import { ReadAloud } from './lab-voice';
import { OUTCOME_LABEL } from './labels';

const saltIds = ['salt-1', 'salt-2', 'salt-3', 'salt-water'];
export function ExperimentLab({
  task,
  state,
  disabled,
  onAct,
}: {
  task: InquiryTask;
  state: InquirySessionState;
  disabled: boolean;
  onAct: (action: InquiryStudyAction) => void;
}) {
  const [materialId, setMaterialId] = useState(task.materials[0]?.id ?? '');
  const [liquidId, setLiquidId] = useState(task.liquids[0]?.id ?? '');
  const [source, setSource] = useState<'sim' | 'real'>('sim');
  const [prediction, setPrediction] = useState<FloatSinkOutcome | null>(null);
  const [observed, setObserved] = useState<FloatSinkOutcome | null>(null);
  const [notes, setNotes] = useState({ real: '', sim: '' });
  const note = notes[source];
  const setNote = (value: string) => setNotes((old) => ({ ...old, [source]: value }));
  const [saltId, setSaltId] = useState(() =>
    task.liquids[0]?.id.startsWith('salt-') ? task.liquids[0].id : 'salt-water',
  );
  const adjustable =
    task.liquids.some((l) => l.id === 'water') &&
    saltIds.every((id) => task.liquids.some((l) => l.id === id));
  const chooseLiquid = (id: string) => {
    if (id === liquidId) return;
    if (adjustable && id !== 'water') setSaltId(id);
    setLiquidId(id);
    setObserved(null);
    setPrediction(null);
  };
  const experiments = state.collected.evidence.experiments.filter(
    (experiment) => !experiment.superseded,
  );
  const latest = experiments[experiments.length - 1];
  const materialName = (id: string) => task.materials.find((item) => item.id === id)?.name ?? id;
  const liquidName = (id: string) => task.liquids.find((item) => item.id === id)?.name ?? id;
  const design = effectiveSubmission(state.collected['experiment-design'])?.content;
  const question = effectiveSubmission(state.collected.question)?.content.text || task.name;
  const book = useRef<HTMLDialogElement>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const compare = picked
    .map((id) => experiments.find((e) => e.id === id))
    .filter((e): e is ExperimentRecord => !!e);
  function selectMaterial(id: string) {
    if (disabled || !task.materials.some((m) => m.id === id)) return;
    setMaterialId(id);
    setPrediction(null);
    setObserved(null);
  }
  const [lastRun, setLastRun] = useState<number | null>(null);

  const material = task.materials.find((m) => m.id === materialId);
  const sim = experiments.filter((e) => e.source === 'sim' && e.materialId === materialId);
  const fresh = task.liquids.find((l) => l.id === 'water');
  const brine =
    task.liquids.find((l) => l.id === saltId) ?? task.liquids.find((l) => l.id !== 'water');
  const pair = fresh && brine && (adjustable || task.liquids.length === 2);
  const tanks = pair ? [fresh, brine] : task.liquids.filter((l) => l.id === liquidId);
  const lastFor = (id: string) =>
    sim
      .slice()
      .reverse()
      .find((e) => e.liquidId === id);
  const left = lastFor('water');
  const right = brine && lastFor(brine.id);
  const canRun = prediction !== null && !disabled && (source === 'sim' || observed !== null);
  const latestMismatch = latest ? predictionMismatch(latest) : null;

  const run = () => {
    if (!prediction || !canRun) return;
    setLastRun(experiments.length + 1);
    onAct({
      action: 'recordExperiment',
      materialId,
      liquidId,
      source,
      studentPrediction: prediction,
      ...(source === 'real' && observed ? { observed } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setNote('');
    setPrediction(null);
    setObserved(null);
  };

  const choices: FloatSinkOutcome[] = ['float', 'suspend', 'sink'];
  const current = lastFor(liquidId);
  const control = design?.changedCondition ?? '';
  const byObject = /物体|材料|物品/.test(control) && !/液体|水|盐/.test(control);
  const recent = sim.filter((e) => e.liquidId === liquidId);
  const repeated = recent.length > 1;
  const buddy =
    source === 'real'
      ? '先猜一猜，再选你真正看到的现象。'
      : prediction
        ? '准备好了！点“开始实验”，看看和你猜的一样吗？'
        : !current
          ? sim.length
            ? '换了条件，先猜猜这次会怎样？'
            : '先点一个物体，再点水箱，猜猜它会怎样。'
          : repeated && current === latest
            ? '这次和上次一样吗？打开记录本，选两条记录比一比。'
            : predictionMismatch(current)
              ? '和你猜的不一样！保持条件不变，再试一次看看。'
              : byObject
                ? '保持这杯水不变，换个物体试试。'
                : pair && left && right
                  ? left.result.observed !== right.result.observed
                    ? '同一个物体的结果变了。你改变了什么？'
                    : adjustable
                      ? '两边结果一样。换一档盐度再试试？'
                      : '两边结果一样。换个物体再比较吧。'
                  : pair
                    ? '还是这个物体，试试另一个水箱吧。'
                    : '换个物体或条件，比一比结果。';
  const badge =
    source === 'real'
      ? ''
      : left && right
        ? '对比小能手'
        : repeated
          ? '重复验证'
          : sim.length
            ? '实验小新星'
            : '';
  function outcomes(real: boolean) {
    return (
      <div className="ds-options" role="radiogroup" aria-label={real ? '观察到的结果' : '预测结果'}>
        {choices.map((o) => (
          <label
            key={o}
            className={cn('ds-option', (real ? observed : prediction) === o && 'ds-on')}
          >
            <input
              type="radio"
              className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
              name={real ? 'real-observed' : 'prediction'}
              value={o}
              aria-label={(real ? '我看到：' : '') + OUTCOME_LABEL[o]}
              disabled={disabled}
              checked={(real ? observed : prediction) === o}
              onChange={() => (real ? setObserved(o) : setPrediction(o))}
            />
            <OutcomeGlyph outcome={o} size={32} />
            {OUTCOME_LABEL[o]}
          </label>
        ))}
      </div>
    );
  }
  const result = (e: ExperimentRecord) => (
    <span>
      第{e.trialNo}次 · {e.source === 'sim' ? '模拟' : '真实'} · {materialName(e.materialId)} /{' '}
      {liquidName(e.liquidId)}　猜 {e.studentPrediction ? OUTCOME_LABEL[e.studentPrediction] : '—'}{' '}
      → 看到 <b>{OUTCOME_LABEL[e.result.observed]}</b>
    </span>
  );
  return (
    <div className="ds-lab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="min-w-0 flex-1 text-balance break-words text-base font-bold">{question}</h2>
        <button
          type="button"
          className="ds-book"
          aria-haspopup="dialog"
          onClick={() => {
            setPicked([]);
            book.current?.showModal();
          }}
        >
          <BookOpen size={18} />
          记录本 · {experiments.length}
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="ds-modes">
          {(['sim', 'real'] as const).map((mode) => (
            <label key={mode} className={cn(source === mode && 'ds-on')}>
              <input
                type="radio"
                className="sr-only"
                name="experiment-source"
                disabled={disabled}
                value={mode}
                checked={source === mode}
                aria-label={mode === 'sim' ? '在模拟水箱里做' : '我做了真实实验，来记录观察'}
                onChange={() => {
                  setSource(mode);
                  setObserved(null);
                  setPrediction(null);
                }}
              />
              {mode === 'sim' ? '模拟实验' : '记录真实实验'}
            </label>
          ))}
        </div>
        {badge && <span className="text-sm font-bold text-amber-800">★ {badge}</span>}
        <details className="text-sm">
          <summary>我的实验计划</summary>改变：{control || '—'}　保持：
          {design?.keptConditions || '—'}　观察：{design?.observedTarget || '—'}
        </details>
      </div>
      {source === 'real' && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
          请老师或家长陪同。材料不能吃，铁钉小心拿，实验后洗手。盐度档位只表示浓淡，请写下实际水量和盐量。
        </p>
      )}
      <p className="text-[0.9375rem] font-semibold text-primary">
        {source === 'sim' ? '先选物体，再点水箱，猜一猜结果。' : '按实际操作选择物体和液体。'}
      </p>
      <div className="ds-shelf" role="radiogroup" aria-label="选择实验物体">
        {task.materials.map((m) => (
          <label key={m.id} className={cn('ds-object', materialId === m.id && 'ds-on')}>
            <input
              className="sr-only"
              name="experiment-material"
              type="radio"
              aria-label={m.name}
              value={m.id}
              disabled={disabled}
              checked={materialId === m.id}
              onChange={() => selectMaterial(m.id)}
            />
            <MaterialGlyph materialId={m.id} size={36} />
            {m.name === '实心橡皮泥团' ? '橡皮泥团' : m.name}
            {m.id === materialId && <Check size={15} className="absolute right-1 top-1" />}
          </label>
        ))}
      </div>
      <div className="ds-bench">
        <div className="min-w-0">
          {(!pair || source === 'real') && (
            <div className="flex flex-wrap gap-2">
              {task.liquids.map((l) => (
                <label key={l.id} className="rounded-xl border p-2">
                  <input
                    type="radio"
                    name="experiment-liquid"
                    disabled={disabled}
                    value={l.id}
                    checked={l.id === liquidId}
                    onChange={() => chooseLiquid(l.id)}
                  />{' '}
                  {l.name}
                </label>
              ))}
            </div>
          )}
          {source === 'sim' ? (
            <>
              <div className={cn('grid gap-2', pair && 'grid-cols-2')}>
                {tanks.map((l) => (
                  <WaterTank
                    key={l.id}
                    name={materialName(materialId)}
                    density={material?.density}
                    liquid={l}
                    trial={lastFor(l.id)}
                    selected={l.id === liquidId}
                    disabled={disabled}
                    onSelect={() => chooseLiquid(l.id)}
                    animate={lastRun === experiments.length && latest?.id === lastFor(l.id)?.id}
                  />
                ))}
              </div>
              {adjustable && (
                <div className="ds-salt" role="group" aria-label="右边水箱的盐度，从淡到浓">
                  <b>右箱盐度</b>
                  <span>淡</span>
                  {saltIds.map((id, i) => (
                    <button
                      type="button"
                      disabled={disabled}
                      key={id}
                      aria-label={'盐度 ' + (i + 1) + ' 档'}
                      aria-pressed={saltId === id}
                      onClick={() => chooseLiquid(id)}
                    >
                      {i + 1} 档
                    </button>
                  ))}
                  <span>浓</span>
                </div>
              )}
            </>
          ) : (
            <div className="mt-4">
              <b>我看到它……</b>
              {outcomes(true)}
            </div>
          )}
        </div>
        <div className="ds-controls">
          <div className="ds-buddy">
            <svg viewBox="0 0 64 64" width="46" height="46" aria-hidden>
              <path
                d="M32 3L42 20L62 24L48 39L51 60L32 51L13 60L16 39L2 24L22 20Z"
                stroke="#da8e22"
                strokeWidth="2"
                strokeLinejoin="round"
                fill="#ffda67"
              />
              <g stroke="#18483a" strokeWidth="2.5" fill="#fff">
                <circle cx="23" cy="31" r="8" />
                <circle cx="41" cy="31" r="8" />
                <path d="M28 42q4 5 8 0" fill="none" />
              </g>
              <circle cx="24" cy="31" r="3" />
              <circle cx="40" cy="31" r="3" />
            </svg>
            <div className="flex-1">
              <div className="flex items-center justify-between">
                <b>探知星</b>
                <ReadAloud key={buddy} text={buddy} />
              </div>
              <p role="status">{buddy}</p>
            </div>
          </div>
          <b>
            {materialName(materialId)}放进{liquidName(liquidId)}，你猜？
          </b>
          {outcomes(false)}
          <button type="button" className="ds-run" disabled={!canRun} onClick={run}>
            <Play size={17} fill="currentColor" />
            {!prediction
              ? '先选一个猜想'
              : source === 'sim'
                ? '开始实验'
                : observed
                  ? '保存真实观察'
                  : '请选观察结果'}
          </button>
        </div>
      </div>
      {latest && (
        <div
          data-testid="latest-experiment"
          aria-live="polite"
          className="rounded-xl bg-muted px-3 py-2 text-sm"
        >
          {result(latest)}
          {latestMismatch && ' · 新发现！'}
        </div>
      )}
      <details open={source === 'real'}>
        <summary>写下{source === 'real' ? '水量、盐量和观察' : '猜想的理由'}（选填）</summary>
        <textarea
          className="exp-textarea"
          aria-label="观察备注"
          maxLength={300}
          value={note}
          disabled={disabled}
          onChange={(e) => setNote(e.target.value)}
        />
      </details>
      {source === 'sim' && (
        <details>
          <summary>
            <ShieldCheck className="inline" size={15} /> 水箱说明与安全提醒
          </summary>
          水箱显示这个物体在当前条件下最近一次的模拟结果。百分比表示水下体积占比，动画只作示意。档位不代表勺数，真实样品可能不同。真实实验需要老师或家长陪同，材料不能吃，铁钉小心拿，实验后洗手。
        </details>
      )}
      <dialog className="ds-dialog" ref={book} aria-label="我的实验记录">
        <div className="flex items-center justify-between">
          <b>我的实验记录 · {experiments.length} 次</b>
          <button
            type="button"
            aria-label="关闭记录本"
            className="min-h-11 min-w-11 p-2"
            onClick={() => book.current?.close()}
          >
            <X />
          </button>
        </div>
        <p className="my-2 text-sm">
          {experiments.length
            ? experiments.length === 1
              ? '再做一次实验，就能比较两次记录了。'
              : '选两条记录，比一比哪里变了。'
            : '做完实验，记录就会出现在这里。'}
        </p>
        {compare.length === 2 && (
          <div className="mb-2 rounded-xl bg-emerald-50 p-3 text-emerald-950">
            {compare.map((e) => (
              <p key={e.id}>{result(e)}</p>
            ))}
            <b>
              {compare[0].source !== compare[1].source
                ? '一次是模拟，一次是真实观察，分开看哦。'
                : compare[0].materialId !== compare[1].materialId &&
                    compare[0].liquidId !== compare[1].liquidId
                  ? '物体和液体都换了，怎样只换一样？'
                  : compare[0].result.observed === compare[1].result.observed
                    ? '两次结果相同。哪些条件一样？'
                    : '结果变了！你改变了什么？'}
            </b>
          </div>
        )}
        <div className="max-h-[45dvh] overflow-y-auto">
          {experiments.map((e) => (
            <label
              key={e.id}
              className="flex cursor-pointer items-center gap-3 border-t py-3 text-sm"
            >
              <input
                type="checkbox"
                className="size-5 shrink-0"
                checked={picked.includes(e.id)}
                disabled={picked.length === 2 && !picked.includes(e.id)}
                onChange={() =>
                  setPicked((p) =>
                    p.includes(e.id) ? p.filter((id) => id !== e.id) : [...p, e.id],
                  )
                }
              />
              <span className="min-w-0 break-words">
                {result(e)}
                {e.note && <span className="block">{e.note}</span>}
              </span>
            </label>
          ))}
        </div>
      </dialog>
    </div>
  );
}
function WaterTank({
  animate,
  name,
  density,
  liquid,
  trial,
  selected,
  onSelect,
  disabled,
}: {
  animate: boolean;
  name: string;
  density?: number;
  liquid: InquiryTask['liquids'][number];
  trial?: ExperimentRecord;
  selected: boolean;
  onSelect: () => void;
  disabled: boolean;
}) {
  const outcome = trial?.result.observed;
  const fraction = outcome === 'float' && density ? Math.min(1, density / liquid.density) : 1;
  // Equivalent-volume marker. For curved specimens only the volume percentage is quantitative.
  // The 34-unit icons have different transparent margins. Align their visible edges.
  const bounds: Record<string, [number, number]> = {
    egg: [2, 32],
    potato: [4, 30],
    'clay-ball': [6, 28],
    'iron-nail': [12, 22],
  };
  const [top, bottom] = bounds[trial?.materialId ?? ''] ?? [9, 25];
  const height = ((bottom - top) * 48) / 34;
  const visibleTop =
    outcome === 'sink'
      ? 158 - height
      : outcome === 'suspend'
        ? 98 - height / 2
        : 38 - Math.max(3, height * (1 - fraction));
  const y = visibleTop - (top * 48) / 34;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        'ds-tank min-w-0 rounded-2xl border-2 bg-card p-2 text-center text-sm',
        selected ? 'border-primary' : 'border-border',
      )}
    >
      <span className="block font-semibold">{liquid.name}</span>
      <span className="block text-xs">{selected ? '本次选择' : '点此选择'}</span>
      <span className="relative my-2 block h-[160px] overflow-hidden rounded-xl border border-sky-200 bg-sky-50">
        <span className="absolute inset-x-0 bottom-0 top-[38px] bg-gradient-to-b from-sky-100 to-cyan-300" />
        {animate && trial && <span key={'wave' + trial.id} className="ds-wave" />}
        {trial ? (
          <span
            key={trial.id}
            className={cn(
              'absolute left-1/2 -translate-x-1/2',
              animate && (outcome === 'float' ? 'ds-rise' : 'ds-drop'),
            )}
            style={{ top: y }}
          >
            <MaterialGlyph materialId={trial.materialId} size={48} />
          </span>
        ) : (
          <span className="absolute inset-x-0 top-20 text-sky-900">还没试</span>
        )}
        <span className="absolute inset-x-0 bottom-0 top-[38px] border-t-2 border-sky-600 bg-sky-500/15" />
      </span>
      <span className="block font-bold">
        {name} · {outcome ? OUTCOME_LABEL[outcome] : '？'}
      </span>
      <span className="block text-xs text-muted-foreground">
        {trial ? '第 ' + trial.trialNo + ' 次' : '等待记录'}
        {outcome === 'float' && density ? ' · 约 ' + Math.round(fraction * 100) + '% 在水下' : ''}
      </span>
    </button>
  );
}
