import type { InquiryQueryable } from './db';

// Only card metadata is needed, including older studies that can still be restored.
export async function listHomeCards(db: InquiryQueryable, owner: string) {
  const result = await db.query(
    `SELECT s.id AS "studyId", s.updated_at AS "updatedAt", s.status,
            t.key AS "taskKey", t.name AS "taskName",
            (s.state #>> '{position,phaseIndex}')::int AS "phaseIndex",
            t.phases -> ((s.state #>> '{position,phaseIndex}')::int) ->> 'title' AS "phaseTitle",
            COALESCE(v.removed,false) AS removed
       FROM inquiry_studies s JOIN inquiry_tasks t ON t.id=s.task_id
       LEFT JOIN inquiry_study_visibility v ON v.study_id=s.id
      WHERE s.owner_id=$1 ORDER BY s.updated_at DESC, s.id DESC`,
    [owner],
  );
  return result.rows;
}

// Store the display preference separately from submissions, reports and study revisions.
export async function setHomeRemoved(
  db: InquiryQueryable,
  owner: string,
  id: string,
  removed: boolean,
) {
  const result = await db.query(
    `INSERT INTO inquiry_study_visibility(study_id,removed)
     SELECT id,$3::boolean FROM inquiry_studies WHERE owner_id=$1 AND id=$2
     ON CONFLICT(study_id) DO UPDATE SET removed=EXCLUDED.removed
     RETURNING study_id`,
    [owner, id, removed],
  );
  return result.rows.length === 1;
}
