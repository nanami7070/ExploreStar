import type { Metadata } from 'next';

import { ClassroomJoin } from '@/components/inquiry/classroom-join';

export const metadata: Metadata = {
  title: '加入我的科学课堂 · 探知星',
};

export default function JoinPage() {
  return <ClassroomJoin />;
}
