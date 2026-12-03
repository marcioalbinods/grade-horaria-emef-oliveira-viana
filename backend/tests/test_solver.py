"""Testes automatizados do motor de montagem (dados fictícios)."""
from __future__ import annotations

import pytest

from app.precheck import precheck
from app.schemas import ProblemIn
from app.solver import STRATEGY_WEIGHTS, diagnose, solve_strategy

from .fixtures import SchoolBuilder, full_school
from .validator import teacher_gaps, validate


def solve(pdict, strategy="equilibrada", tl=20):
    prob = ProblemIn.model_validate(pdict)
    assert precheck(prob) == [], [i.message for i in precheck(prob)]
    return solve_strategy(prob, strategy, STRATEGY_WEIGHTS[strategy], tl, 8)


def assert_valid(pdict, res):
    assert res["status"] in ("otima", "viavel"), res["status"]
    errs = validate(pdict, res["entries"])
    assert errs == [], errs[:10]


def small():
    """Uma turma de 40 (manhã), uma de 30 (tarde), 27 e 24."""
    b = SchoolBuilder()
    b.cls("C40", "1º A", "M", 40)
    b.cls("C27", "4º A", "M", 27)
    b.cls("C30", "6º A", "T", 30)
    b.cls("C24", "4º B", "T", 24)
    b.teacher("RM", "Regente manhã", ["M"])            # somente manhã
    b.teacher("RM2", "Regente 4º manhã", ["M"])
    b.teacher("RT", "Regente tarde", ["T"])             # somente tarde
    b.teacher("RT2", "Professor tarde 2", ["T"])
    b.teacher("ED", "Ed. Física (manhã e tarde)", ["M", "T"])  # dois períodos
    b.assign("C40", "RM", "POL", 37)
    b.assign("C40", "ED", "EF", 3, maxPerDay=1)
    b.assign("C27", "RM2", "POL", 24)
    b.assign("C27", "ED", "EF", 3, maxPerDay=1)
    b.assign("C30", "RT", "POR", 15, maxPerDay=3)
    b.assign("C30", "RT2", "MAT", 12, maxPerDay=3)
    b.assign("C30", "ED", "EF", 3, maxPerDay=1)
    b.assign("C24", "RT2", "CIE", 14)
    b.assign("C24", "ED", "EF", 3, maxPerDay=1)
    b.assign("C24", "RT", "HIS", 7)
    return b


# ---------------------------------------------------------------- básicos
def test_small_school_valid_and_counts():
    p = small().build()
    res = solve(p)
    assert_valid(p, res)
    # quantidade efetivamente cadastrada: 27 e 24 aulas, sem preencher lacunas
    per_class = {}
    cls_of = {a["id"]: a["classId"] for a in p["assignments"]}
    for e in res["entries"]:
        per_class[cls_of[e["refId"]]] = per_class.get(cls_of[e["refId"]], 0) + 1
    assert per_class == {"C40": 40, "C27": 27, "C30": 30, "C24": 24}


@pytest.mark.parametrize("strategy", list(STRATEGY_WEIGHTS))
def test_all_strategies_produce_valid_grades(strategy):
    p = small().build()
    res = solve(p, strategy, tl=10)
    assert_valid(p, res)


def test_teacher_only_morning_never_in_afternoon():
    p = small().build()
    res = solve(p)
    a_t = {a["id"]: a["teacherId"] for a in p["assignments"]}
    for e in res["entries"]:
        if a_t[e["refId"]] in ("RM", "RM2"):
            assert e["periodId"] == "M"
        if a_t[e["refId"]] in ("RT", "RT2"):
            assert e["periodId"] == "T"


def test_unavailability_and_workdays_respected():
    b = small()
    t = b.p["teachers"][4]  # ED
    t["workDays"] = [0, 1, 2, 3]
    t["unavailable"] = [["M", 0, 0], ["M", 0, 1], ["T", 1, 5]]
    t["entry"] = {"T": 1}
    p = b.build()
    res = solve(p)
    assert_valid(p, res)
    for e in res["entries"]:
        a = next(a for a in p["assignments"] if a["id"] == e["refId"])
        if a["teacherId"] == "ED":
            assert e["day"] != 4
            assert not (e["periodId"] == "T" and e["slot"] == 0)


def test_cross_period_clock_overlap_blocks_double_booking():
    """Se os horários da tarde se sobrepõem aos da manhã, o professor dos dois
    períodos não pode estar nos dois ao mesmo tempo."""
    b = SchoolBuilder()
    b.p["periods"][1]["slots"] = [dict(s) for s in b.p["periods"][0]["slots"][:6]]  # mesmos horários
    b.cls("A", "Turma manhã", "M", 8)
    b.cls("B", "Turma tarde", "T", 6)
    b.teacher("X", "Prof X", ["M", "T"], work_days=[0])
    b.assign("A", "X", "MAT", 4)
    b.assign("B", "X", "MAT", 4)
    b.p["days"] = ["Segunda"]
    p = b.build()
    res = solve(p)
    assert_valid(p, res)
    m = {e["slot"] for e in res["entries"] if e["periodId"] == "M"}
    t = {e["slot"] for e in res["entries"] if e["periodId"] == "T"}
    assert not (m & t)


def test_locks_are_respected():
    b = small()
    p = b.build()
    aid = p["assignments"][2]["id"]  # EF da 4º manhã
    p["locks"] = [{"kind": "aula", "refId": aid, "periodId": "M", "day": 2, "slot": 6}]
    res = solve(p)
    assert_valid(p, res)


# ------------------------------------------------- H.A., CCH e HL
@pytest.mark.parametrize("position", ["inicio_periodo", "fim_periodo", "inicio_ou_fim_periodo",
                                      "inicio_jornada", "fim_jornada", "inicio_ou_fim_jornada", "meio"])
def test_activity_positions(position):
    b = small()
    b.activity("HL1", "RT", "HL", "T", 3, position=position, maxPerDay=1)
    b.activity("HA1", "RT2", "HA", "T", 2, days=[0, 2], slots=[2, 3, 4])
    b.activity("CCH1", "RT", "CCH", "T", 1, days=[4])
    b.activity("HA2", "ED", "HA", "M", 2, mode="fixo", fixed=[[1, 0], [1, 1]])
    p = b.build()
    res = solve(p)
    assert_valid(p, res)
    acts = [e for e in res["entries"] if e["kind"] == "atividade"]
    assert len(acts) == 3 + 2 + 1 + 2
    hl = [e for e in acts if e["refId"] == "HL1"]
    if position in ("inicio_periodo", "fim_periodo", "inicio_ou_fim_periodo"):
        for e in hl:
            ok = {"inicio_periodo": [0], "fim_periodo": [5], "inicio_ou_fim_periodo": [0, 5]}[position]
            assert e["slot"] in ok


def test_hl_never_in_middle_with_multi_unit_block():
    b = small()
    b.activity("HL1", "RT2", "HL", "T", 4, position="inicio_ou_fim_periodo", maxPerDay=2)
    p = b.build()
    res = solve(p)
    assert_valid(p, res)


def test_cch_occupying_class_free_slot():
    b = small()
    # 4º B tem 24 aulas em 30 horários: a CCH pode usar horários livres da turma
    b.activity("CCH1", "RT", "CCH", "T", 2, classId="C24")
    p = b.build()
    res = solve(p)
    assert_valid(p, res)
    cls = [(e["day"], e["slot"]) for e in res["entries"] if e["kind"] == "aula"
           and next(a for a in p["assignments"] if a["id"] == e["refId"])["classId"] == "C24"]
    cch = [(e["day"], e["slot"]) for e in res["entries"] if e["refId"] == "CCH1"]
    assert not set(cls) & set(cch)


def test_limits_hard():
    b = small()
    b.p["teachers"][2]["maxDaily"] = {"value": 5, "hard": True}  # RT: 22 aulas
    b.p["teachers"][2]["maxConsecutive"] = {"value": 3, "hard": True}
    p = b.build()
    res = solve(p)
    assert_valid(p, res)


def test_limits_make_problem_infeasible_and_core_points_to_them():
    """Com no máximo 2 aulas seguidas em 6 horários, cabem só 4 aulas/dia (20 < 22)."""
    b = small()
    b.p["teachers"][2]["maxConsecutive"] = {"value": 2, "hard": True}
    prob = ProblemIn.model_validate(b.build())
    res = solve_strategy(prob, "equilibrada", STRATEGY_WEIGHTS["equilibrada"], 10, 8)
    assert res["status"] == "inviavel"
    diag = diagnose(prob, 30)
    assert "tconsec:RT" in {g["key"] for g in diag["core"]}


# ------------------------------------------------------ escola completa
def test_full_fictitious_school():
    p = full_school()
    res = solve(p, "equilibrada", tl=60)
    assert_valid(p, res)
    total_lessons = sum(a["lessons"] for a in p["assignments"])
    assert sum(1 for e in res["entries"] if e["kind"] == "aula") == total_lessons


def test_janelas_strategy_reduces_gaps_vs_distribution():
    p = small().build()
    r1 = solve(p, "janelas", tl=10)
    assert_valid(p, r1)
    assert teacher_gaps(p, r1["entries"]) <= 2


# ------------------------------------------------------- sem solução
def test_precheck_detects_math_incompatibility():
    b = small()
    b.p["assignments"][0]["lessons"] = 41  # 41 aulas numa turma de 40 horários
    prob = ProblemIn.model_validate(b.build())
    issues = precheck(prob)
    cats = {i.category for i in issues}
    assert "matematica" in cats or "cadastro" in cats


def test_precheck_teacher_wrong_period():
    b = small()
    b.p["teachers"][0]["periodIds"] = ["T"]
    issues = precheck(ProblemIn.model_validate(b.build()))
    assert any(i.category == "cadastro" and "não trabalha nesse período" in i.message for i in issues)


def test_infeasible_core_identifies_conflicting_restrictions():
    """Dois professores com indisponibilidades que, juntas, tornam a turma impossível."""
    b = SchoolBuilder()
    b.p["days"] = ["Segunda", "Terça"]
    b.cls("A", "Turma A", "T", 12)
    b.teacher("P1", "Prof. Um", ["T"])
    b.teacher("P2", "Prof. Dois", ["T"])
    b.assign("A", "P1", "MAT", 6)
    b.assign("A", "P2", "POR", 6)
    # cada um sozinho cabe, mas ambos ficam indisponíveis na segunda aula de segunda
    b.p["teachers"][0]["unavailable"] = [["T", 0, 1]]
    b.p["teachers"][1]["unavailable"] = [["T", 0, 1]]
    p = b.build()
    prob = ProblemIn.model_validate(p)
    assert precheck(prob) == []
    res = solve_strategy(prob, "equilibrada", STRATEGY_WEIGHTS["equilibrada"], 10, 8)
    assert res["status"] == "inviavel"
    assert res["entries"] == []
    diag = diagnose(prob, 20)
    keys = {g["key"] for g in diag["core"]}
    assert keys == {"tunav:P1", "tunav:P2"}
    assert sum(u["missing"] for u in diag["unplaced"]) == 1


def test_infeasible_hl_rule():
    b = SchoolBuilder()
    b.p["days"] = ["Segunda"]
    b.cls("A", "A", "T", 6)
    b.cls("B", "B", "T", 6)
    b.teacher("P", "Prof", ["T"])
    b.teacher("Q", "Prof Q", ["T"])
    b.assign("A", "P", "MAT", 3)
    b.assign("A", "Q", "POR", 3)
    b.assign("B", "P", "MAT", 3)
    b.assign("B", "Q", "POR", 3)
    # P já ocupa os 6 horários; HL obrigatória no início não cabe
    b.activity("HLP", "P", "HL", "T", 1, position="inicio_periodo")
    p = b.build()
    prob = ProblemIn.model_validate(p)
    issues = precheck(prob)
    assert any(i.category == "matematica" for i in issues)


def test_infeasible_lock_conflict_diagnosed():
    b = small()
    p = b.build()
    a_ed = p["assignments"][1]["id"]  # EF 1º A (ED)
    a_ed2 = p["assignments"][3]["id"]  # EF 4º A (ED)
    p["locks"] = [
        {"kind": "aula", "refId": a_ed, "periodId": "M", "day": 0, "slot": 0},
        {"kind": "aula", "refId": a_ed2, "periodId": "M", "day": 0, "slot": 0},
    ]
    prob = ProblemIn.model_validate(p)
    res = solve_strategy(prob, "equilibrada", STRATEGY_WEIGHTS["equilibrada"], 10, 8)
    assert res["status"] == "inviavel"
    diag = diagnose(prob, 20)
    assert {g["key"] for g in diag["core"]} == {"lock:0", "lock:1"}


def test_soft_limits_do_not_block():
    b = small()
    b.p["teachers"][0]["maxDaily"] = {"value": 2, "hard": False}  # impossível como obrigatório
    p = b.build()
    res = solve(p, tl=10)
    assert_valid(p, res)


# ------------------------------------------------------------------ JEIF
def jeif_case():
    """Turma da tarde (6 aulas/dia) e professor do Grupo III (19h): nos dias de JEIF
    (seg a qui) suas aulas devem terminar na última aula da tarde."""
    b = SchoolBuilder()
    b.cls("A", "6º A", "T", 30)
    b.cls("B", "6º B", "T", 30)
    b.teacher("J3", "Prof. JEIF III", ["T"], jeifName="Grupo III",
              jeifNoGap=[["T", d] for d in range(4)])
    b.teacher("J2", "Prof. JEIF II", ["T"], jeifName="Grupo II",
              jeifBlocked=[["T", d, s] for d in range(4) for s in (0, 1, 2)])
    b.teacher("X", "Prof. X", ["T"])
    b.teacher("Y", "Prof. Y", ["T"])
    b.assign("A", "J3", "MAT", 8)
    b.assign("B", "J3", "MAT", 6)
    b.assign("A", "J2", "POR", 8)
    b.assign("B", "J2", "POR", 8)
    b.assign("A", "X", "CIE", 14)
    b.assign("B", "Y", "CIE", 16)
    return b


def test_jeif_blocked_and_no_gap_before_jeif():
    p = jeif_case().build()
    res = solve(p, tl=15)
    assert_valid(p, res)
    a_t = {a["id"]: a["teacherId"] for a in p["assignments"]}
    for d in range(4):
        sl = sorted(e["slot"] for e in res["entries"] if a_t[e["refId"]] == "J3" and e["day"] == d)
        if sl:
            assert sl == list(range(sl[0], 6)), (d, sl)  # bloco até a última aula
        assert not [e for e in res["entries"] if a_t[e["refId"]] == "J2" and e["day"] == d and e["slot"] < 3]


def test_jeif_no_gap_conflict_is_diagnosed():
    b = jeif_case()
    # indisponível na última aula de segunda a quinta: não consegue "ir até o fim"
    b.p["teachers"][0]["unavailable"] = [["T", d, 5] for d in range(4)]
    b.p["assignments"][0]["lessons"] = 10  # J3: 16 aulas, mas só a sexta (6 horários) fica possível
    b.p["assignments"][4]["lessons"] = 12  # mantém a turma A com 30 aulas
    prob = ProblemIn.model_validate(b.build())
    res = solve_strategy(prob, "equilibrada", STRATEGY_WEIGHTS["equilibrada"], 10, 8)
    assert res["status"] == "inviavel"
    keys = {g["key"] for g in diagnose(prob, 30)["core"]}
    assert "tjeifgap:J3" in keys


def test_jeif_blocked_counted_in_precheck():
    b = jeif_case()
    b.p["assignments"][2]["lessons"] = 14  # J2: 14 + 8 = 22 > 30 - 12 = 18 horários
    issues = precheck(ProblemIn.model_validate(b.build()))
    assert any(i.category == "matematica" and "Prof. JEIF II" in i.message for i in issues)


# ------------------------------------------------------- aula compartilhada
def test_shared_lesson_occupies_both_teachers():
    """2 aulas de Inglês compartilhadas (regente + professor de Inglês) em duas turmas:
    o professor de Inglês nunca pode estar nas duas ao mesmo tempo nem fora da disponibilidade."""
    b = SchoolBuilder()
    b.p["days"] = ["Segunda", "Terça"]
    b.cls("A", "4º C", "T", 12)
    b.cls("B", "5º A", "T", 12)
    b.teacher("RA", "Regente A", ["T"])
    b.teacher("RB", "Regente B", ["T"])
    b.teacher("IN", "Prof. Inglês", ["T"], unavailable=[["T", 0, s] for s in range(6)])  # só terça
    b.assign("A", "RA", "POL", 10)
    b.assign("A", "RA", "INGC", 2, coTeacherId="IN")
    b.assign("B", "RB", "POL", 10)
    b.assign("B", "RB", "INGC", 2, coTeacherId="IN")
    p = b.build()
    res = solve(p, tl=10)
    assert_valid(p, res)
    a_shared = {a["id"] for a in p["assignments"] if a.get("coTeacherId")}
    slots = [(e["day"], e["slot"]) for e in res["entries"] if e["refId"] in a_shared]
    assert len(slots) == 4 and len(set(slots)) == 4  # nunca duas turmas no mesmo horário
    assert all(d == 1 for d, _ in slots)  # só na terça (disponibilidade do professor de Inglês)


def test_shared_lesson_overload_detected():
    """Professor de Inglês com aulas próprias lotando a terça + aulas compartilhadas: impossível."""
    b = SchoolBuilder()
    b.p["days"] = ["Segunda"]
    b.cls("A", "4º C", "T", 6)
    b.cls("B", "6º A", "T", 6)
    b.teacher("RA", "Regente A", ["T"])
    b.teacher("IN", "Prof. Inglês", ["T"])
    b.teacher("X", "Prof. X", ["T"])
    b.assign("A", "RA", "POL", 4)
    b.assign("A", "RA", "INGC", 2, coTeacherId="IN")
    b.assign("B", "IN", "ING", 5)
    b.assign("B", "X", "MAT", 1)
    issues = precheck(ProblemIn.model_validate(b.build()))
    assert any(i.category == "matematica" and "Prof. Inglês" in i.message for i in issues)  # 7 aulas em 6 horários


# ------------------------------------------------------- aulas geminadas
def _geminadas(opt):
    b = SchoolBuilder()
    b.cls("A", "6º A", "T", 30)
    b.teacher("P", "Prof P", ["T"])
    b.teacher("Q", "Prof Q", ["T"])
    b.assign("A", "P", "MAT", 4, double=opt)
    b.assign("A", "Q", "OUT", 26)
    return b.build()


def _seguidas(p, res):
    aid = p["assignments"][0]["id"]
    by_day = {}
    for e in res["entries"]:
        if e["refId"] == aid:
            by_day.setdefault(e["day"], []).append(e["slot"])
    pares = sum(1 for sl in by_day.values() for s in sl if s + 1 in sl)
    return by_day, pares


def test_geminadas_sim_forma_duplas():
    p = _geminadas("preferir")
    res = solve(p, tl=10)
    assert_valid(p, res)
    _, pares = _seguidas(p, res)
    assert pares == 2  # 4 aulas = 2 duplas


def test_geminadas_nao_evita_aulas_seguidas():
    p = _geminadas("evitar")
    p["assignments"][0]["lessons"] = 8  # 8 aulas em 5 dias: obrigatoriamente 2 no mesmo dia em alguns dias
    p["assignments"][1]["lessons"] = 22
    res = solve(p, tl=10)
    assert_valid(p, res)
    by_day, pares = _seguidas(p, res)
    assert any(len(sl) > 1 for sl in by_day.values())
    assert pares == 0  # mesmo com 2 no mesmo dia, nunca seguidas



# ------------------------------------------------------- JEIF com duas opções
def test_jeif_two_options_solver_picks_the_feasible_one():
    """1ª opção (Grupo II) bloqueia as 3 primeiras aulas da tarde de seg a qui; o professor
    tem 20 aulas e só está disponível nessas aulas e na sexta: só a 2ª opção (Grupo I,
    que não coincide com a tarde) permite a grade."""
    b = SchoolBuilder()
    b.cls("A", "6º A", "T", 30)
    b.teacher("J", "Prof. Duas Opções", ["T"],
              unavailable=[["T", d, s] for d in range(4) for s in (3, 4, 5)],
              jeifOptions=[{"name": "Grupo II", "blocked": [["T", d, s] for d in range(4) for s in (0, 1, 2)], "noGap": []},
                           {"name": "Grupo I", "blocked": [], "noGap": []}])
    b.teacher("X", "Prof X", ["T"])
    b.assign("A", "J", "MAT", 16)
    b.assign("A", "X", "POR", 14)
    p = b.build()
    res = solve(p, tl=10)
    assert_valid(p, res)
    assert res["jeifChoice"] == {"J": 1}


def test_jeif_two_options_prefers_first_when_possible():
    b = SchoolBuilder()
    b.cls("A", "6º A", "T", 30)
    b.teacher("J", "Prof. Duas Opções", ["T"],
              jeifOptions=[{"name": "Grupo I", "blocked": [], "noGap": []},
                           {"name": "Grupo II", "blocked": [["T", d, s] for d in range(4) for s in (0, 1, 2)], "noGap": []}])
    b.teacher("X", "Prof X", ["T"])
    b.assign("A", "J", "MAT", 6)
    b.assign("A", "X", "POR", 24)
    p = b.build()
    res = solve(p, tl=10)
    assert_valid(p, res)
    assert res["jeifChoice"] == {"J": 0}


# ------------------------------------------------------- dias por semana
def test_days_per_week_same_days_for_both_periods():
    """Professor de manhã e tarde com 3 dias por semana: todas as aulas em no máximo 3 dias."""
    b = SchoolBuilder()
    b.cls("M", "1º A", "M", 8)
    b.cls("T", "6º A", "T", 6)
    b.teacher("P", "Prof. 3 dias", ["M", "T"], daysPerWeek=3)
    b.teacher("Q", "Prof Q", ["M", "T"])
    b.assign("M", "P", "ING", 6)
    b.assign("M", "Q", "X", 2)
    b.assign("T", "P", "ING", 5)
    b.assign("T", "Q", "Y", 1)
    p = b.build()
    res = solve(p, tl=10)
    assert_valid(p, res)
    a_t = {a["id"]: a["teacherId"] for a in p["assignments"]}
    dias = {e["day"] for e in res["entries"] if a_t[e["refId"]] == "P"}
    assert len(dias) <= 3
    dm = {e["day"] for e in res["entries"] if a_t[e["refId"]] == "P" and e["periodId"] == "M"}
    dt = {e["day"] for e in res["entries"] if a_t[e["refId"]] == "P" and e["periodId"] == "T"}
    assert dm | dt == dias and len(dm | dt) <= 3  # manhã e tarde nos mesmos (até 3) dias


def test_days_per_week_too_few_days_detected():
    b = SchoolBuilder()
    b.cls("T", "6º A", "T", 30)
    b.teacher("P", "Prof. 2 dias", ["T"], daysPerWeek=2)
    b.teacher("Q", "Prof Q", ["T"])
    b.assign("T", "P", "MAT", 14)  # 2 dias × 6 aulas = 12 < 14
    b.assign("T", "Q", "POR", 16)
    issues = precheck(ProblemIn.model_validate(b.build()))
    assert any(i.category == "matematica" and "2 dia(s)" in i.message for i in issues)
