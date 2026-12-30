'use client';
import { useState, useEffect, useRef, useCallback } from 'react';
import { BookOpen, Play, FlaskConical } from 'lucide-react';
import { generatedTrial, type GeneratedLab } from '@/lib/inquiry/experiments/generated';
import type { InquiryTask, InquirySessionState } from '@/lib/inquiry/domain/types';
import type { InquiryStudyAction } from '@/lib/inquiry/actions';
import { ReadAloud } from './lab-voice';
import { RealObservationLab } from './real-observation-lab';
import './lab.css';

// Fixed bootstrap only. No generated HTML goes into srcDoc. A short-lived, opaque
// origin worker gets just the two indices and the current illustrative outcome.
const sceneDocument = `<!doctype html><html><head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'">
<style>body{margin:0;background:#f1f8ff}canvas{display:block;width:100%;height:auto}</style></head>
<body><canvas width="600" height="340"></canvas><script>
addEventListener('message',event=>{
 if(event.source!==parent||!event.ports.length)return;
 const port=event.ports[0],data=event.data;
 const ctx=document.querySelector('canvas').getContext('2d');
 const runner=';self.onmessage=({data:d})=>{const c=new OffscreenCanvas(600,340);const g=c.getContext("2d");const label=g.fillText.bind(g);g.fillText=(text,...args)=>{if(String(text).length<=14)label(text,...args)};draw(g,d.i,d.j,d.t,d.result);if(!g.getImageData(0,0,600,340).data.some((x,k)=>k%4===3&&x))throw Error("empty");const frame=c.transferToImageBitmap();postMessage(frame,[frame])}';
 const url=URL.createObjectURL(new Blob(['"use strict";',data.code,runner],{type:'text/javascript'}));
 const worker=new Worker(url);
 let done=false,frame=0;
 const finish=ok=>{if(done)return;done=true;worker.terminate();URL.revokeObjectURL(url);port.postMessage(ok);port.close()};
 worker.onerror=()=>finish(false);
 const total=matchMedia('(prefers-reduced-motion: reduce)').matches?0:36;
 const tick=()=>worker.postMessage({i:data.i,j:data.j,t:total?frame/total:1,result:data.result});
 worker.onmessage=e=>{
 if(!(e.data instanceof ImageBitmap)||e.data.width!==600||e.data.height!==340)return finish(false);
 ctx.clearRect(0,0,600,340);ctx.drawImage(e.data,0,0);e.data.close();
 if(frame++>=total)finish(true);else setTimeout(tick,40);
 };
 setTimeout(()=>finish(false),6500);tick();
},{once:true});
</script></body></html>`;

function Animation({
  lab,
  values,
  result,
  finish,
}: {
  lab: GeneratedLab;
  values: number[];
  result: string;
  finish: (ok: boolean) => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const port = useRef<MessagePort | null>(null);
  const finished = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!finished.current) {
        finished.current = true;
        port.current?.close();
        port.current = null;
        finish(false);
      }
    }, 8500);
    return () => {
      clearTimeout(timer);
      port.current?.close();
      port.current = null;
    };
  }, [finish]);
  return (
    <iframe
      ref={ref}
      sandbox="allow-scripts"
      title={lab.title + '模拟画面'}
      referrerPolicy="no-referrer"
      className="block aspect-[30/17] w-full rounded-2xl border-0"
      srcDoc={sceneDocument}
      onLoad={() => {
        const channel = new MessageChannel();
        port.current?.close();
        port.current = channel.port1;
        channel.port1.onmessage = ({ data }) => {
          if (port.current !== channel.port1) return;
          channel.port1.close();
          port.current = null;
          finished.current = true;
          finish(data === true);
        };
        ref.current?.contentWindow?.postMessage(
          { code: lab.code, i: values[0], j: values[1] ?? 0, result },
          '*',
          [channel.port2],
        );
      }}
    />
  );
}

export function OpenLab({
  lab,
  ...props
}: {
  lab: GeneratedLab;
  task: InquiryTask;
  state: InquirySessionState;
  disabled: boolean;
  onAct: (action: InquiryStudyAction) => void;
}) {
  const { state, disabled, onAct } = props;
  const [real, setReal] = useState(false);
  const [values, setValues] = useState(() => lab.controls.map(() => 0));
  const [guess, setGuess] = useState('');
  const [stage, setStage] = useState<'ready' | 'playing' | 'shown' | 'failed'>('ready');
  const [run, setRun] = useState(0);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState<number | null>(null);
  const rows = state.collected.evidence.observations.filter(
    (o) => !o.superseded && o.simulation?.law === 'generated',
  );
  const saved = saving !== null && rows.length > saving;
  const trial = generatedTrial(lab, values)!;
  const changed = rows.at(-1)?.simulation?.settings.filter((v, i) => values[i] !== v).length ?? 0;
  const help =
    stage === 'failed'
      ? '画面暂时打不开，请重试或切换到真实观察。'
      : saved
        ? '已经记下了。换一个条件再试试。'
        : stage === 'shown'
          ? '你看到的和猜的一样吗？请保存这次记录。'
          : stage === 'playing'
            ? '仔细看看，哪里发生了变化？'
            : changed > 1
              ? '你改了好几个条件。只改一个，比较起来更清楚。'
              : '先选条件，再猜一猜。';
  function reset() {
    setStage('ready');
    setSaving(null);
    setGuess('');
    setNote('');
  }
  const finish = useCallback((ok: boolean) => setStage(ok ? 'shown' : 'failed'), []);
  const locked = disabled || stage === 'playing' || (stage === 'shown' && !saved);
  return (
    <div className="ds-lab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{lab.title}</h2>
        <div className="ds-modes">
          {['AI 互动模拟', '真实观察'].map((text, i) => (
            <button
              type="button"
              key={i}
              className={'rounded-xl p-2 ' + (real === !!i ? 'ds-on' : '')}
              aria-pressed={real === !!i}
              disabled={disabled}
              onClick={() => {
                if (real !== !!i) {
                  setReal(!!i);
                  reset();
                }
              }}
            >
              {text}
            </button>
          ))}
        </div>
      </div>
      {real ? (
        <RealObservationLab {...props} />
      ) : (
        <>
          <div className="ds-bench">
            <div className="min-w-0 space-y-3">
              {stage === 'ready' || stage === 'failed' ? (
                <div className="flex aspect-[30/17] flex-col items-center justify-center gap-3 rounded-2xl bg-sky-50 p-4 text-center text-sky-950">
                  <FlaskConical size={38} />
                  <b>{trial.conditions}</b>
                  <span>{stage === 'failed' ? '暂时无法演示' : '选好猜想，就能看动画了'}</span>
                </div>
              ) : (
                <Animation
                  key={run}
                  lab={lab}
                  values={values}
                  result={trial.result}
                  finish={finish}
                />
              )}
              {stage === 'shown' && (
                <p
                  className="rounded-xl bg-emerald-50 p-3 font-semibold text-emerald-950"
                  data-testid="simulation-result"
                >
                  模拟显示：{trial.result}
                </p>
              )}
              <p className="text-sm leading-6 text-muted-foreground">
                这是 AI 生成的示意，可能有误。{stage==='shown'?lab.limit:'先做预测，再看模拟说明。'}
              </p>
            </div>
            <div className="ds-controls">
              {lab.controls.map((control, i) => (
                <fieldset key={i}>
                  <legend className="mb-1 font-bold">{control.name}</legend>
                  <div className="flex flex-wrap gap-2">
                    {control.options.map((opt, j) => (
                      <button
                        key={j}
                        type="button"
                        aria-pressed={values[i] === j}
                        disabled={locked}
                        className={
                          'ds-option min-h-11 flex-1 px-2 ' + (values[i] === j ? 'ds-on' : '')
                        }
                        onClick={() => {
                          if (values[i] !== j) {
                            reset();
                            setValues(values.map((v, k) => (k === i ? j : v)));
                          }
                        }}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </fieldset>
              ))}
              <b>{lab.question}</b>
              <div className="flex flex-wrap gap-2">
                {lab.predictions.map((p) => (
                  <button
                    key={p}
                    type="button"
                    disabled={locked || stage === 'shown'}
                    aria-pressed={guess === p}
                    className={'ds-option min-h-11 flex-1 px-2 ' + (guess === p ? 'ds-on' : '')}
                    onClick={() => setGuess(p)}
                  >
                    {p}
                  </button>
                ))}
              </div>
              {stage === 'shown' ? (
                <>
                  {!saved && (
                    <input
                      className="exp-textarea"
                      aria-label="我的发现"
                      maxLength={300}
                      value={note}
                      placeholder="我的发现（选填）"
                      onChange={(e) => setNote(e.target.value)}
                    />
                  )}
                  <button
                    type="button"
                    className="ds-run"
                    disabled={disabled}
                    onClick={() => {
                      if (saved) {
                        reset();
                        return;
                      }
                      setSaving(rows.length);
                      onAct({
                        action: 'recordObservation',
                        guess,
                        settings: values,
                        observation: '',
                        note: note.trim(),
                      });
                    }}
                  >
                    {saved ? '再做一次' : '保存这次记录'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="ds-run"
                  disabled={locked || !guess}
                  onClick={() => {
                    setStage('playing');
                    setRun((n) => n + 1);
                  }}
                >
                  <Play size={17} />
                  {stage === 'playing'
                    ? '正在演示…'
                    : stage === 'failed'
                      ? '重试'
                      : guess
                        ? '开始实验'
                        : '先选一个猜想'}
                </button>
              )}
            </div>
          </div>
          <div className="ds-buddy">
            <span className="flex-1" role="status">
              {help}
            </span>
            <ReadAloud key={help} text={help} />
          </div>
          <details>
            <summary>
              <BookOpen size={16} className="inline" /> 模拟记录本 · {rows.length} 次
            </summary>
            {rows.map((r) => (
              <p key={r.id} className="border-b py-2 text-sm">
                第{r.trialNo}次　我猜：{r.guess}　{r.observation} {r.note}
              </p>
            ))}
          </details>
        </>
      )}
    </div>
  );
}
