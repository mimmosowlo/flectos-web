/** Observable durable backlog; creation time is the object age, not retirement age. */
export async function blobGcHealth(db:D1Database,configured:boolean,now:number){
  const row=await db.prepare(`SELECT COUNT(*) AS pending_objects,
    COALESCE(SUM(CASE WHEN attempts>0 THEN 1 ELSE 0 END),0) AS retried_objects,
    COALESCE(SUM(CASE WHEN next_attempt_at<=? AND lease_until<=? THEN 1 ELSE 0 END),0) AS due_objects,
    MIN(created_at) AS oldest_object_created_at FROM blob_objects WHERE state='retired'`)
    .bind(now,now).first<{pending_objects:number;retried_objects:number;due_objects:number;oldest_object_created_at:number|null}>()
  const pending=row?.pending_objects ?? 0
  return {configured,pending_objects:pending,retried_objects:row?.retried_objects ?? 0,due_objects:row?.due_objects ?? 0,
    oldest_object_created_at:row?.oldest_object_created_at ?? null,blocked_by_missing_bucket:pending>0 && !configured}
}
