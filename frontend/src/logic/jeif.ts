// JEIF (Jornada Especial Integral de Formação): horários em que o professor
// não pode ter aulas e regra de "sem horário vago" antes da JEIF.
import type { AppData, Entry, JeifGroup, Period, Teacher } from '../types';
import { lessonTeachers } from './util';
import { slotKey, toMinutes } from './util';

export interface JeifInfo {
  group: JeifGroup | null;
  /** Chaves "periodo|dia|aula" que coincidem com a JEIF (proibidas para aulas). */
  blocked: Set<string>;
  /** Dias/período em que as aulas devem terminar na última aula, sem vaga até a JEIF. */
  noGap: { periodId: string; day: number }[];
  /** Períodos do professor sem horários configurados (impossível calcular a coincidência). */
  missingTimes: string[];
  /** Problema no próprio cadastro do grupo (horário inválido). */
  invalid: string | null;
}

function periodComplete(p: Period) {
  return p.slots.length > 0 && p.slots.every((s) => toMinutes(s.start) != null && toMinutes(s.end) != null);
}

export function jeifGroupOf(data: AppData, t: Teacher): JeifGroup | null {
  return jeifOptions(data, t)[0] ?? null;
}

/** Opções de JEIF do professor: 1ª opção e, se houver, 2ª opção (o sistema escolhe uma delas). */
export function jeifOptions(data: AppData, t: Teacher): JeifGroup[] {
  const ids = [t.jeifGroupId, t.jeifGroupId2].filter((x, i, a): x is string => !!x && a.indexOf(x) === i);
  return ids.map((id) => data.school.jeifGroups.find((g) => g.id === id)).filter((g): g is JeifGroup => !!g);
}

export function jeifLabel(g: JeifGroup | null, days: string[]): string {
  if (!g) return 'Não faz JEIF';
  const d = g.days.filter((x) => x < days.length).map((x) => days[x]?.slice(0, 3)).join(', ');
  return `${g.name} (${g.start}–${g.end}${d ? `, ${d}` : ''})`;
}

/** Período da escola que termina imediatamente antes do início da JEIF (ex.: Tarde para o Grupo III). */
export function periodBeforeJeif(data: AppData, g: JeifGroup): Period | null {
  const js = toMinutes(g.start);
  if (js == null) return null;
  let best: Period | null = null;
  let bestEnd = -1;
  for (const p of data.periods) {
    if (!periodComplete(p)) continue;
    const end = toMinutes(p.slots[p.slots.length - 1].end)!;
    if (end <= js && end > bestEnd) {
      best = p;
      bestEnd = end;
    }
  }
  return best;
}

/** Horários bloqueados e regra "sem vaga" de UM agrupamento de JEIF para o professor. */
export function jeifInfoFor(data: AppData, t: Teacher, group: JeifGroup | null): JeifInfo {
  const out: JeifInfo = { group, blocked: new Set(), noGap: [], missingTimes: [], invalid: null };
  const g = out.group;
  if (!g) return out;
  const js = toMinutes(g.start), je = toMinutes(g.end);
  if (js == null || je == null || je <= js) {
    out.invalid = `O horário da JEIF ${g.name} é inválido (${g.start || '--:--'}–${g.end || '--:--'}).`;
    return out;
  }
  const D = data.school.days.length;
  const days = g.days.filter((d) => d >= 0 && d < D);
  for (const pid of t.periodIds) {
    const p = data.periods.find((x) => x.id === pid);
    if (!p) continue;
    if (!periodComplete(p)) {
      out.missingTimes.push(p.name);
      continue;
    }
    p.slots.forEach((sl, s) => {
      const a = toMinutes(sl.start)!, b = toMinutes(sl.end)!;
      if (a < je && js < b) for (const d of days) out.blocked.add(slotKey(pid, d, s));
    });
  }
  if (g.noGapBefore) {
    const incomplete = data.periods.filter((p) => !periodComplete(p)).map((p) => p.name);
    if (incomplete.length) {
      for (const n of incomplete) if (!out.missingTimes.includes(n)) out.missingTimes.push(n);
      return out;
    }
    const before = periodBeforeJeif(data, g);
    if (before && t.periodIds.includes(before.id)) for (const d of days) out.noGap.push({ periodId: before.id, day: d });
  }
  return out;
}

/** Uma grade respeita esta opção de JEIF? (nenhum compromisso do professor no horário da JEIF
 *  e, quando a regra vale, aulas do período anterior seguindo até a última aula) */
function compatible(data: AppData, t: Teacher, info: JeifInfo, entries: Entry[]): boolean {
  const occ = new Map<string, Set<number>>();
  for (const e of entries) {
    let mine = false;
    if (e.kind === 'aula') mine = lessonTeachers(data.assignments.find((a) => a.id === e.refId)).includes(t.id);
    else mine = data.activities.find((r) => r.id === e.refId)?.teacherId === t.id;
    if (!mine) continue;
    if (info.blocked.has(slotKey(e.periodId, e.day, e.slot))) return false;
    const k = `${e.periodId}|${e.day}`;
    if (!occ.has(k)) occ.set(k, new Set());
    occ.get(k)!.add(e.slot);
  }
  for (const { periodId, day } of info.noGap) {
    const sl = occ.get(`${periodId}|${day}`);
    if (!sl || !sl.size) continue;
    const n = data.periods.find((p) => p.id === periodId)?.slots.length ?? 0;
    for (let s = Math.min(...sl); s < n; s++) if (!sl.has(s)) return false;
  }
  return true;
}

export interface JeifResolved {
  info: JeifInfo; // opção em vigor
  options: JeifInfo[];
  chosenIndex: number; // 0 = 1ª opção, 1 = 2ª opção, -1 = não faz JEIF
}

/** Resolve a JEIF do professor. Com uma grade, usa a 1ª opção que ela respeita
 *  (o motor escolhe entre as opções); sem grade, a 1ª opção. */
export function jeifResolve(data: AppData, t: Teacher, entries?: Entry[]): JeifResolved {
  const opts = jeifOptions(data, t).map((g) => jeifInfoFor(data, t, g));
  if (!opts.length) return { info: jeifInfoFor(data, t, null), options: [], chosenIndex: -1 };
  if (entries && opts.length > 1) {
    const i = opts.findIndex((o) => compatible(data, t, o, entries));
    if (i >= 0) return { info: opts[i], options: opts, chosenIndex: i };
  }
  return { info: opts[0], options: opts, chosenIndex: 0 };
}

/** JEIF em vigor para o professor (considerando a grade, quando informada). */
export function jeifInfo(data: AppData, t: Teacher, entries?: Entry[]): JeifInfo {
  return jeifResolve(data, t, entries).info;
}

/** Horários bloqueados em TODAS as opções (usado nas contas de disponibilidade). */
export function jeifCommonBlocked(data: AppData, t: Teacher): Set<string> {
  const opts = jeifOptions(data, t).map((g) => jeifInfoFor(data, t, g));
  if (!opts.length) return new Set();
  return new Set([...opts[0].blocked].filter((k) => opts.every((o) => o.blocked.has(k))));
}
