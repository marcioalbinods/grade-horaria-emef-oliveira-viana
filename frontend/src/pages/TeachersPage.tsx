import { useEffect, useMemo, useState } from 'react';
import { Badge, Card, Check, confirmDialog, Empty, Field, NumInput, PageHeader, TextInput } from '../components/ui';
import { newTeacher } from '../logic/defaults';
import { deleteAssignments, deleteTeacher } from '../logic/mutations';
import { className, sortedClasses, teachesIn, uid } from '../logic/util';
import { useData, useStore } from '../store';
import type { JeifGroup, Teacher } from '../types';
import { linkTeacherSubject } from './MatrixPage';
import { jeifInfoFor, jeifLabel, jeifOptions, periodBeforeJeif } from '../logic/jeif';

function JeifOptionNote({ t, g, info }: { t: Teacher; g: JeifGroup; info: ReturnType<typeof jeifInfoFor> }) {
  const data = useData();
  const days = data.school.days;
  const before = g.noGapBefore ? periodBeforeJeif(data, g) : null;
  if (info.invalid) return <span className="err-text">{info.invalid}</span>;
  if (info.missingTimes.length)
    return <span className="warn-text">Configure os horários das aulas do(s) período(s) {info.missingTimes.join(', ')} para o sistema saber quais aulas coincidem com a JEIF.</span>;
  return (
    <>
      <b>{g.name}</b> ({g.start}–{g.end}, {g.days.filter((x) => x < days.length).map((x) => days[x]).join(', ')}): <b>{info.blocked.size}</b> horário(s) de aula bloqueado(s) por semana.
      {before && t.periodIds.includes(before.id) && <> Nesses dias, as aulas do período <b>{before.name}</b> seguem até a última aula, sem horário vago antes da JEIF.</>}
    </>
  );
}

function JeifField({ t }: { t: Teacher }) {
  const data = useData();
  const update = useStore((s) => s.update);
  const days = data.school.days;
  const opts = jeifOptions(data, t);
  const set = (field: 'jeifGroupId' | 'jeifGroupId2', v: string) =>
    update((d) => {
      const x = d.teachers.find((y) => y.id === t.id)!;
      x[field] = v || null;
      if (field === 'jeifGroupId' && !v) x.jeifGroupId2 = null; // sem 1ª opção não há 2ª
      if (x.jeifGroupId2 && x.jeifGroupId2 === x.jeifGroupId) x.jeifGroupId2 = null;
    });
  return (
    <Field label="Agrupamento de JEIF (Jornada Especial Integral de Formação)"
      hint={<>Com duas opções, o sistema escolhe na montagem a que deixa a grade melhor, dando preferência à 1ª. Os horários dos grupos ficam em “Configuração da escola”.</>}>
      <div className="row">
        <select className="input" style={{ maxWidth: 330 }} value={t.jeifGroupId ?? ''} aria-label="JEIF 1ª opção" onChange={(e) => set('jeifGroupId', e.target.value)}>
          <option value="">Não faz JEIF</option>
          {data.school.jeifGroups.map((jg) => <option key={jg.id} value={jg.id}>1ª opção: {jeifLabel(jg, days)}</option>)}
        </select>
        <select className="input" style={{ maxWidth: 330 }} value={t.jeifGroupId2 ?? ''} aria-label="JEIF 2ª opção" disabled={!t.jeifGroupId} onChange={(e) => set('jeifGroupId2', e.target.value)}>
          <option value="">Sem 2ª opção</option>
          {data.school.jeifGroups.filter((jg) => jg.id !== t.jeifGroupId).map((jg) => <option key={jg.id} value={jg.id}>2ª opção: {jeifLabel(jg, days)}</option>)}
        </select>
      </div>
      {opts.length > 0 && (
        <div className="note" style={{ marginTop: 6, marginBottom: 0 }}>
          {opts.map((g, i) => (
            <div key={g.id}>{opts.length > 1 && <>{i + 1}ª opção — </>}<JeifOptionNote t={t} g={g} info={jeifInfoFor(data, t, g)} /></div>
          ))}
          <div className="small" style={{ marginTop: 4 }}>{opts.length > 1 ? 'O professor não recebe aulas no horário da opção escolhida pelo sistema.' : 'Durante a JEIF o professor não recebe aulas.'}</div>
        </div>
      )}
    </Field>
  );
}

function PeriodQuestion({ t }: { t: Teacher }) {
  const data = useData();
  const update = useStore((s) => s.update);
  const setPeriods = async (ids: string[]) => {
    const removed = t.periodIds.filter((p) => !ids.includes(p));
    const affected = data.assignments.filter((a) => a.teacherId === t.id && removed.includes(data.classes.find((c) => c.id === a.classId)?.periodId ?? ''));
    if (affected.length && !(await confirmDialog('Alterar período de trabalho',
      <>{t.name} tem <b>{affected.length}</b> atribuição(ões) no(s) período(s) removido(s). Elas ficarão sem professor. Continuar?</>, { danger: true }))) return;
    update((d) => {
      const tt = d.teachers.find((x) => x.id === t.id)!;
      tt.periodIds = ids;
      for (const a of d.assignments) if (affected.some((x) => x.id === a.id)) a.teacherId = null;
    });
  };
  const presets = [
    ...data.periods.map((p) => ({ label: `Somente ${p.name.toLowerCase()}`, ids: [p.id] })),
    ...(data.periods.length > 1 ? [{ label: data.periods.map((p) => p.name).join(' e '), ids: data.periods.map((p) => p.id) }] : []),
  ];
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  return (
    <Field label="Em qual período o professor trabalha? (obrigatório)" error={t.periodIds.length ? null : 'Selecione ao menos um período.'}>
      <div className="row">
        {presets.map((p) => (
          <label key={p.label} className="check"><input type="radio" name={`per-${t.id}`} checked={same(p.ids, t.periodIds)} onChange={() => setPeriods(p.ids)} /> {p.label}</label>
        ))}
      </div>
      {data.periods.length > 2 && (
        <div className="row small muted">Outra combinação:
          {data.periods.map((p) => (
            <Check key={p.id} label={p.name} checked={t.periodIds.includes(p.id)} onChange={(v) => setPeriods(v ? [...t.periodIds, p.id] : t.periodIds.filter((x) => x !== p.id))} />
          ))}
        </div>
      )}
    </Field>
  );
}

function Assignments({ t }: { t: Teacher }) {
  const data = useData();
  const { update, toast } = useStore();
  const mine = data.assignments.filter((a) => teachesIn(a, t.id));
  const [periodId, setPeriod] = useState(t.periodIds[0] ?? '');
  const [gradeId, setGrade] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [subjectId, setSubject] = useState(t.subjectIds[0] ?? '');
  const [lessons, setLessons] = useState<number | null>(null);
  useEffect(() => { setPeriod(t.periodIds[0] ?? ''); setSubject(t.subjectIds[0] ?? ''); setPicked([]); setGrade(''); }, [t.id, t.periodIds, t.subjectIds]);
  const classes = sortedClasses(data).filter((c) => (periodId ? c.periodId === periodId : t.periodIds.includes(c.periodId)) && (!gradeId || c.gradeId === gradeId));
  const rowOf = (cid: string) => data.assignments.find((a) => a.classId === cid && a.subjectId === subjectId);
  const visibleIds = classes.map((c) => c.id);
  const sel = picked.filter((id) => visibleIds.includes(id));
  // turmas marcadas sem quantidade possível (campo vazio e disciplina fora da matriz da turma)
  const noQty = sel.filter((cid) => !lessons && !rowOf(cid)?.lessons);
  const canAdd = !!subjectId && sel.length > 0 && noQty.length === 0;
  const toggle = (cid: string, v: boolean) => setPicked((xs) => (v ? [...xs.filter((x) => x !== cid), cid] : xs.filter((x) => x !== cid)));
  const add = async () => {
    if (!canAdd) return;
    const cname = (cid: string) => className(data, data.classes.find((c) => c.id === cid));
    const taken = sel.map((cid) => ({ cid, row: rowOf(cid) })).filter((x) => x.row && x.row.teacherId && x.row.teacherId !== t.id);
    if (taken.length) {
      const ok = await confirmDialog('Disciplina já atribuída a outro professor',
        <>
          <p>Nestas turmas a disciplina já está com outro professor:</p>
          <ul>{taken.map((x) => <li key={x.cid}><b>{cname(x.cid)}</b>: {data.teachers.find((y) => y.id === x.row!.teacherId)?.name ?? '—'} ({x.row!.lessons} aulas)</li>)}</ul>
          <p>Deseja passá-las para <b>{t.name}</b>? (Para dividir a disciplina entre dois professores, cancele e adicione outra linha na Matriz curricular.)</p>
        </>);
      if (!ok) return;
    }
    let created = 0, linked = 0, updated = 0;
    update((d) => {
      for (const cid of sel) {
        const ex = d.assignments.find((a) => a.classId === cid && a.subjectId === subjectId);
        if (ex) {
          if (ex.teacherId === t.id) updated++; else linked++;
          ex.teacherId = t.id;
          if (ex.coTeacherId === t.id) ex.coTeacherId = null;
          if (lessons) ex.lessons = lessons;
        } else {
          d.assignments.push({ id: uid('atr'), classId: cid, subjectId, teacherId: t.id, lessons: lessons!, maxPerDay: null, double: 'indiferente' });
          created++;
        }
      }
      linkTeacherSubject(d, t.id, subjectId);
    });
    const parts = [linked && `${linked} turma(s) da matriz vinculada(s)`, created && `${created} atribuição(ões) nova(s)`, updated && `${updated} já era(m) deste professor${lessons ? ' (aulas atualizadas)' : ''}`].filter(Boolean);
    toast(`Atribuição concluída: ${parts.join(', ')}.`);
    setPicked([]);
    setLessons(null);
  };
  const total = mine.reduce((s, a) => s + a.lessons, 0);
  return (
    <Card title={`Atribuição de aulas — total: ${total} aula(s) semanais`}>
      {mine.length === 0 ? <p className="muted">Nenhuma aula atribuída a este professor.</p> : (
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Período</th><th>Turma</th><th>Disciplina</th><th className="num">Aulas semanais</th><th></th></tr></thead>
            <tbody>
              {mine.map((a) => {
                const c = data.classes.find((x) => x.id === a.classId);
                const p = data.periods.find((x) => x.id === c?.periodId);
                return (
                  <tr key={a.id}>
                    <td>{p?.name}{p && !t.periodIds.includes(p.id) && <Badge kind="erro">fora do período</Badge>}</td>
                    <td>{className(data, c)}</td>
                    <td>{data.subjects.find((s) => s.id === a.subjectId)?.name}
                      {a.coTeacherId && a.teacherId && (
                        <div className="muted small">Compartilhada com {data.teachers.find((x) => x.id === (a.teacherId === t.id ? a.coTeacherId : a.teacherId))?.name}</div>
                      )}</td>
                    <td className="num"><NumInput value={a.lessons} min={0} onChange={(v) => update((d) => { d.assignments.find((x) => x.id === a.id)!.lessons = v ?? 0; })} ariaLabel="Aulas" /></td>
                    <td className="row" style={{ justifyContent: 'flex-end' }}>
                      <button className="btn small" onClick={() => update((d) => { const x = d.assignments.find((y) => y.id === a.id)!; if (x.coTeacherId === t.id && x.teacherId !== t.id) x.coTeacherId = null; else x.teacherId = null; })} title="A linha continua na matriz da turma, sem este professor">Desvincular</button>
                      <button className="btn small danger" onClick={() => update((d) => deleteAssignments(d, new Set([a.id])))}>Excluir</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot><tr><td colSpan={3}>Total</td><td className="num">{total}</td><td /></tr></tfoot>
          </table>
        </div>
      )}
      <h3 style={{ margin: '14px 0 8px' }}>Adicionar atribuição</h3>
      {!t.periodIds.length ? <p className="muted small">Informe o período de trabalho do professor primeiro.</p> : !data.subjects.length ? <p className="muted small">Cadastre disciplinas na Matriz curricular.</p> : (
        <div className="row top">
          <Field label="1. Disciplina">
            <select className="input" value={subjectId} onChange={(e) => setSubject(e.target.value)}>
              <option value="">Selecione…</option>
              {[...data.subjects].sort((a, b) => Number(t.subjectIds.includes(b.id)) - Number(t.subjectIds.includes(a.id))).map((s) => <option key={s.id} value={s.id}>{s.name}{t.subjectIds.includes(s.id) ? ' ★' : ''}</option>)}
            </select>
          </Field>
          <Field label="2. Período">
            <select className="input" value={periodId} onChange={(e) => setPeriod(e.target.value)}>
              {t.periodIds.length > 1 && <option value="">Todos os períodos do professor</option>}
              {data.periods.filter((p) => t.periodIds.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="3. Ano/série (filtro)">
            <select className="input" value={gradeId} onChange={(e) => setGrade(e.target.value)}>
              <option value="">Todos</option>
              {data.grades.filter((g) => data.classes.some((c) => c.gradeId === g.id && (periodId ? c.periodId === periodId : t.periodIds.includes(c.periodId)))).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </Field>
          <Field label="4. Aulas semanais (por turma)" hint="Em branco: usa a quantidade já cadastrada na matriz de cada turma.">
            <NumInput value={lessons} min={1} max={60} allowEmpty onChange={setLessons} ariaLabel="Aulas semanais por turma" />
          </Field>
        </div>
      )}
      {t.periodIds.length > 0 && data.subjects.length > 0 && (
        <>
          <div className="row" style={{ alignItems: 'center', margin: '4px 0 6px' }}>
            <b>5. Turmas</b>
            <span className="muted small">({sel.length} marcada(s))</span>
            <button className="btn small" onClick={() => setPicked((xs) => [...new Set([...xs, ...visibleIds])])} disabled={!classes.length}>Marcar todas</button>
            <button className="btn small" onClick={() => setPicked([])} disabled={!sel.length}>Desmarcar todas</button>
          </div>
          {classes.length === 0 ? <p className="muted small">Nenhuma turma neste filtro.</p> : (
            <div className="class-picks">
              {classes.map((c) => {
                const r = subjectId ? rowOf(c.id) : undefined;
                const owner = r?.teacherId ? data.teachers.find((x) => x.id === r.teacherId) : null;
                const info = !subjectId ? '' : !r ? 'não está na matriz' : r.teacherId === t.id ? `${r.lessons} aulas · já é deste professor` : owner ? `${r.lessons} aulas · com ${owner.name}` : `${r.lessons} aulas · sem professor`;
                return (
                  <label key={c.id} className={'check class-pick' + (sel.includes(c.id) ? ' on' : '')}>
                    <input type="checkbox" aria-label={`Turma ${className(data, c)}`} checked={sel.includes(c.id)} onChange={(e) => toggle(c.id, e.target.checked)} />
                    <span><b>{className(data, c)}</b>{info && <span className={'small ' + (owner && r?.teacherId !== t.id ? 'warn-text' : 'muted')}> — {info}</span>}</span>
                  </label>
                );
              })}
            </div>
          )}
          {noQty.length > 0 && (
            <p className="err-text small">Informe as aulas semanais: a disciplina ainda não está na matriz de {noQty.map((cid) => className(data, data.classes.find((c) => c.id === cid))).join(', ')}.</p>
          )}
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn primary" disabled={!canAdd} onClick={add}>
              Adicionar {sel.length > 1 ? `às ${sel.length} turmas` : sel.length === 1 ? 'à turma' : ''}
            </button>
          </div>
        </>
      )}
    </Card>
  );
}

export default function TeachersPage() {
  const data = useData();
  const { update, pageParam } = useStore();
  const [q, setQ] = useState('');
  const teachers = useMemo(() => [...data.teachers].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')), [data.teachers]);
  const [sel, setSel] = useState<string | null>(pageParam ?? teachers[0]?.id ?? null);
  useEffect(() => { if (pageParam && data.teachers.some((t) => t.id === pageParam)) setSel(pageParam); }, [pageParam, data.teachers]);
  const t = data.teachers.find((x) => x.id === sel) ?? null;
  const filtered = teachers.filter((x) => x.name.toLowerCase().includes(q.toLowerCase()));

  const add = () => {
    const nt = newTeacher(`Novo professor ${data.teachers.length + 1}`, data.periods.length === 1 ? [data.periods[0].id] : [], data.school.days.length);
    update((d) => { d.teachers.push(nt); });
    setSel(nt.id);
  };
  const remove = async () => {
    if (!t) return;
    const n = data.assignments.filter((a) => a.teacherId === t.id).length;
    if (await confirmDialog('Excluir professor', <>Excluir <b>{t.name}</b>?{n > 0 && <> Suas <b>{n}</b> atribuição(ões) continuarão nas matrizes, porém <b>sem professor</b>.</>} As atividades (H.A., CCH, HL) dele serão excluídas.</>, { danger: true, okLabel: 'Excluir' })) {
      update((d) => deleteTeacher(d, t.id));
      setSel(null);
    }
  };
  const nameDup = t && data.teachers.some((o) => o.id !== t.id && o.name.trim().toLowerCase() === t.name.trim().toLowerCase());

  return (
    <>
      <PageHeader title="Cadastro de professores" subtitle="Ficha individual com disciplinas, período de trabalho e atribuição de aulas." actions={<button className="btn primary" onClick={add}>+ Novo professor</button>} />
      <div className="split">
        <Card title={`Professores (${data.teachers.length})`}>
          <input className="input" placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 8 }} aria-label="Buscar professor" />
          <div className="list-sel">
            {filtered.map((x) => {
              const n = data.assignments.filter((a) => teachesIn(a, x.id)).reduce((s, a) => s + a.lessons, 0);
              return (
                <button key={x.id} className={x.id === sel ? 'active' : ''} onClick={() => setSel(x.id)}>
                  <span>{x.name}</span><span className="muted small">{n} aulas</span>
                </button>
              );
            })}
            {!filtered.length && <p className="muted small">Nenhum professor.</p>}
          </div>
        </Card>
        {!t ? <Empty action={<button className="btn primary" onClick={add}>+ Cadastrar professor</button>}>Selecione ou cadastre um professor.</Empty> : (
          <div>
            <Card title="Identificação" actions={<>
              <button className="btn small" onClick={() => useStore.getState().go('disponibilidade', t.id)}>Disponibilidade</button>
              <button className="btn small" onClick={() => useStore.getState().go('cargas', t.id)}>Carga horária</button>
              <button className="btn small danger" onClick={remove}>Excluir</button>
            </>}>
              <Field label="Nome completo" error={nameDup ? 'Já existe outro professor com este nome.' : null}>
                <TextInput value={t.name} required onChange={(v) => update((d) => { d.teachers.find((x) => x.id === t.id)!.name = v; })} />
              </Field>
              <PeriodQuestion t={t} />
              <JeifField t={t} />
              <Field label="Quantos dias por semana o professor vai trabalhar?"
                hint="O sistema escolhe quais dias (entre os dias de trabalho marcados em Disponibilidade) e divide as aulas neles. Quem trabalha de manhã e à tarde tem os dois períodos nos mesmos dias.">
                <select className="input" style={{ maxWidth: 330 }} aria-label="Dias por semana" value={t.availability.daysPerWeek ?? ''}
                  onChange={(e) => update((d) => { d.teachers.find((x) => x.id === t.id)!.availability.daysPerWeek = e.target.value ? Number(e.target.value) : null; })}>
                  <option value="">Todos os dias de trabalho marcados</option>
                  {data.school.days.map((_, i) => i + 1).reverse().map((n) => <option key={n} value={n}>{n} dia{n > 1 ? 's' : ''} por semana</option>)}
                </select>
              </Field>
              <Field label="Disciplina(s) que leciona">
                <div className="row">
                  {data.subjects.length === 0 && <span className="muted small">Nenhuma disciplina cadastrada.</span>}
                  {data.subjects.map((s) => (
                    <Check key={s.id} label={s.name} checked={t.subjectIds.includes(s.id)}
                      onChange={(v) => update((d) => { const tt = d.teachers.find((x) => x.id === t.id)!; tt.subjectIds = v ? [...tt.subjectIds, s.id] : tt.subjectIds.filter((x) => x !== s.id); })} />
                  ))}
                </div>
              </Field>
              <Field label="Turmas atendidas" hint="Calculado a partir das atribuições.">
                <div>{[...new Set(data.assignments.filter((a) => teachesIn(a, t.id)).map((a) => className(data, data.classes.find((c) => c.id === a.classId))))].join(', ') || '—'}</div>
              </Field>
              <Field label="Observações">
                <textarea className="input" defaultValue={t.notes} key={t.id} onBlur={(e) => update((d) => { d.teachers.find((x) => x.id === t.id)!.notes = e.target.value; })} />
              </Field>
            </Card>
            <Assignments t={t} />
          </div>
        )}
      </div>
    </>
  );
}
