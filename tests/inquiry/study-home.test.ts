import { it, expect } from 'vitest';
import { createStoreHarness } from './_store-harness';
import { createInquiryStudy, loadInquiryStudy } from '@/lib/inquiry/server/store';
import { listHomeCards, setHomeRemoved } from '@/lib/inquiry/server/study-home';
import { listStudiesForTeacher } from '@/lib/inquiry/server/teacher';

it('removes only one matching card and restores without touching learning data', async () => {
  const h = await createStoreHarness();
  try {
    const db = h.db;
    const make = (commandId: string) =>
      createInquiryStudy(db, { ownerId: 'student-a', taskKey: 'float-sink', commandId });
    const { study } = await make('first');
    await make('second');
    const id = study.id;
    const before = await loadInquiryStudy(db, id, 'student-a');
    expect(before).toBeTruthy();
    expect(await setHomeRemoved(db, 'student-b', id, true)).toBe(false);
    expect(await listHomeCards(db, 'student-b')).toEqual([]);
    for (const flag of [true, true, false]) {
      expect(await setHomeRemoved(db, 'student-a', id, flag)).toBe(true);
      const cards = await listHomeCards(db, 'student-a');
      expect(cards).toHaveLength(2);
      expect(cards.find((c) => c.studyId === id)).toMatchObject({
        removed: flag,
        phaseTitle: '提出问题',
      });
      expect(cards.find((c) => c.studyId !== id)?.removed).toBe(false);
      expect(await listStudiesForTeacher(db)).toHaveLength(2);
      expect(await loadInquiryStudy(db, id, 'student-a')).toEqual(before);
    }
  } finally {
    await h.close();
  }
});
