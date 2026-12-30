import { Rainbow, Sprout, Send, Snowflake, Waves, Lightbulb } from 'lucide-react';

const INSPIRATION = [
  '为什么彩虹有不同的颜色？',
  '植物为什么向着太阳生长？',
  '怎样让纸飞机飞得更远？',
  '冰块为什么会融化？',
  '为什么有些物体能浮在水面上？',
];

const icons = [Rainbow, Sprout, Send, Snowflake, Waves];

export function questionHint(value: string, limit: number) {
  const length = value.trim().length;
  if (value.length === limit)
    return length < 4 ? '请删掉多余的空格，写满 4 个字。' : '已写满 ' + limit + ' 个字';
  if (!length) return '至少写 4 个字，也可以选下面的问题。';
  if (length < 4) return '再写 ' + (4 - length) + ' 个字就可以开始了。';
  return value.length + ' / ' + limit;
}

export function QuestionIdeas({ onPick }: { onPick: (idea: string) => void }) {
  return (
    <div className="mt-5 border-t border-border pt-4">
      <p className="flex items-center gap-2 font-semibold">
        <Lightbulb size={20} className="text-amber-600" aria-hidden />
        选个问题试试
      </p>
      <div className="exp-ideas mt-3">
        {INSPIRATION.map((idea, i) => {
          const Icon = icons[i];
          return (
            <button type="button" className="exp-idea" key={idea} onClick={() => onPick(idea)}>
              <Icon size={21} aria-hidden />
              {idea}
            </button>
          );
        })}
      </div>
    </div>
  );
}
