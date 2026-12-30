'use client';
import { Volume2, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export function ReadAloud({ text }: { text: string }) {
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(
    () => () => {
      if (current.current) {
        current.current = null;
        window.speechSynthesis.cancel();
      }
    },
    [],
  );
  function speak() {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      setFailed(true);
      return;
    }
    const stop = reading;
    current.current = null;
    window.speechSynthesis.cancel();
    setReading(false);
    if (stop) return;
    const message = new SpeechSynthesisUtterance(text);
    message.lang = 'zh-CN';
    message.rate = 0.87;
    current.current = message;
    const finish = () => {
      if (current.current === message) {
        setReading(false);
        current.current = null;
      }
    };
    message.onend = finish;
    message.onerror = (ev) => {
      if (current.current === message && !['canceled', 'interrupted'].includes(ev.error))
        setFailed(true);
      finish();
    };
    setReading(true);
    window.speechSynthesis.speak(message);
  }
  return failed ? (
    <span className="text-xs">设备暂时无法朗读</span>
  ) : (
    <button
      type="button"
      className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-2 text-sm font-semibold text-primary hover:bg-white/70"
      onClick={speak}
    >
      {reading ? <Square size={15} /> : <Volume2 size={17} />}
      {reading ? '停止' : '读给我听'}
    </button>
  );
}
