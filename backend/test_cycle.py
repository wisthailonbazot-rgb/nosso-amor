"""Bateria do módulo de ciclo.

Duas partes:

1. **O cálculo**, testado direto contra `cycle_science` com datas montadas à mão.
   Aqui não há "mais ou menos": cada número que a literatura fixa (janela fértil
   de 6 dias, fase lútea de 13, faixa 24-38 do ACOG, tolerância 9 da FIGO) tem um
   caso que falha se alguém mudar a constante sem querer.

2. **As rotas**, com atenção à privacidade — que é a parte sensível deste módulo.
   O parceiro pode ver resumo, tudo, ou nada, e a diferença entre esses três
   estados é testada dos dois lados: o que ele VÊ e o que ele NÃO vê.

Chamado por `smoke_test.py`.
"""

from __future__ import annotations

from datetime import date, timedelta

from app import cycle_science, settings_store
from app.db import SessionLocal
from app.models import CycleDay, CyclePeriod, User
from app.routers import cycle as cycle_router


def limpar(db):
    db.query(CycleDay).delete()
    db.query(CyclePeriod).delete()
    settings_store.put(db, "cycle_privacy", {"share": "resumo"})
    db.commit()


def frozen(day: date):
    """Troca o "hoje" dentro do router de ciclo."""

    class _Ctx:
        def __enter__(self):
            self.original = cycle_router.today
            cycle_router.today = lambda: day
            return self

        def __exit__(self, *a):
            cycle_router.today = self.original

    return _Ctx()


# ==========================================================================
def run(check, section, Session, client):
    _calculo(check, section)
    _rotas(check, section, Session, client)


# ------------------------------------------------------------------ o cálculo
def _calculo(check, section):
    section("Ciclo — o cálculo, contra a literatura")

    hoje = date(2026, 6, 1)

    # três ciclos de 28 dias em ponto
    starts = [date(2026, 3, 8), date(2026, 4, 5), date(2026, 5, 3), date(2026, 5, 31)]
    ends = {s: s + timedelta(days=4) for s in starts}
    r = cycle_science.analyze(starts, ends, hoje)

    check("conta os ciclos completos", r["cycles_recorded"] == 3, str(r["cycles_recorded"]))
    check("acha a duração do ciclo", r["cycle_length"] == 28, str(r["cycle_length"]))
    check("acha a duração da menstruação", r["period_length"] == 5, str(r["period_length"]))
    check(
        "prevê a próxima para um ciclo depois da última",
        r["predicted_next_start"] == date(2026, 6, 28),
        str(r["predicted_next_start"]),
    )

    # Bull 2019: fase lútea média de 12,4 dias — o app usa 13, não os 14 clássicos
    check(
        "ovulação = previsão menos 13 dias (Bull 2019, não 14)",
        r["ovulation_day"] == r["predicted_next_start"] - timedelta(days=13),
        str(r["ovulation_day"]),
    )

    # Wilcox 1995: seis dias terminando NO dia da ovulação
    janela = (r["fertile_end"] - r["fertile_start"]).days + 1
    check("janela fértil tem 6 dias (Wilcox 1995)", janela == 6, str(janela))
    check(
        "e termina no dia da ovulação, não depois",
        r["fertile_end"] == r["ovulation_day"],
        f'{r["fertile_end"]} vs {r["ovulation_day"]}',
    )

    check("ciclo constante é regular (FIGO)", r["regular"] is True)
    check("dia do ciclo conta a partir do último início", r["cycle_day"] == 2, str(r["cycle_day"]))

    # --- mediana em vez de média: um ciclo estranho não pode deslocar tudo
    com_outlier = [date(2026, 1, 1), date(2026, 1, 29), date(2026, 2, 26), date(2026, 4, 20)]
    fora = cycle_science.analyze(com_outlier, {}, date(2026, 4, 25))
    sem_outlier = [date(2026, 1, 1), date(2026, 1, 29), date(2026, 2, 26), date(2026, 3, 26)]
    dentro = cycle_science.analyze(sem_outlier, {}, date(2026, 4, 25))
    check(
        "um ciclo fora da curva não desloca a duração típica",
        fora["cycle_length"] == dentro["cycle_length"] == 28,
        f'{fora["cycle_length"]} vs {dentro["cycle_length"]}',
    )
    check(
        "mas a irregularidade aparece na variação",
        fora["cycle_variation"] > dentro["cycle_variation"],
        f'{fora["cycle_variation"]} vs {dentro["cycle_variation"]}',
    )

    # --- intervalo absurdo é descartado (registro esquecido)
    com_buraco = [date(2026, 1, 1), date(2026, 1, 29), date(2026, 8, 1), date(2026, 8, 29)]
    buraco = cycle_science.analyze(com_buraco, {}, date(2026, 9, 1))
    check(
        "intervalo de 6 meses é ignorado, não vira 'ciclo de 184 dias'",
        buraco["cycle_length"] == 28,
        str(buraco["cycle_length"]),
    )

    # --- confiança
    um = cycle_science.analyze([date(2026, 5, 1)], {}, date(2026, 5, 10))
    check("um registro só não prevê nada", um["predicted_next_start"] is None)
    check("e a confiança fica 'sem dados'", um["confidence"] == "sem dados", um["confidence"])
    check("mas o dia do ciclo já aparece", um["cycle_day"] == 10, str(um["cycle_day"]))

    # um ciclo completo (dois inícios) já produz previsão — então o rótulo tem que
    # ser "baixa", nunca "sem dados": mostrar data e dizer "sem dados" é contraditório
    dois = cycle_science.analyze([date(2026, 4, 1), date(2026, 4, 29)], {}, date(2026, 5, 5))
    check("um ciclo completo já prevê", dois["predicted_next_start"] == date(2026, 5, 27),
          str(dois["predicted_next_start"]))
    check("e o rótulo acompanha: confiança baixa", dois["confidence"] == "baixa", dois["confidence"])

    check("três a cinco ciclos: média", r["confidence"] == "média", r["confidence"])

    muitos = [date(2026, 1, 1) + timedelta(days=28 * i) for i in range(8)]
    firme = cycle_science.analyze(muitos, {}, muitos[-1] + timedelta(days=3))
    check("muitos ciclos constantes: boa", firme["confidence"] == "boa", firme["confidence"])

    # variação grande derruba a confiança mesmo com muitos registros
    bagunca = [date(2026, 1, 1)]
    for gap in (24, 40, 26, 39, 25, 38, 27):
        bagunca.append(bagunca[-1] + timedelta(days=gap))
    caotico = cycle_science.analyze(bagunca, {}, bagunca[-1] + timedelta(days=2))
    check(
        "ciclo muito variável não vira 'boa' só por ter muitos registros",
        caotico["confidence"] == "baixa",
        caotico["confidence"],
    )
    check("e é marcado como irregular", caotico["regular"] is False)
    check(
        "com o aviso citando a FIGO",
        any("FIGO" in w for w in caotico["warnings"]),
        str(caotico["warnings"]),
    )

    # --- faixa do ACOG (24 a 38 dias)
    curto = [date(2026, 1, 1) + timedelta(days=21 * i) for i in range(5)]
    aviso_curto = cycle_science.analyze(curto, {}, curto[-1] + timedelta(days=2))
    check(
        "ciclo curto demais gera aviso citando o ACOG",
        any("ACOG" in w for w in aviso_curto["warnings"]),
        str(aviso_curto["warnings"]),
    )
    longo = [date(2026, 1, 1) + timedelta(days=45 * i) for i in range(5)]
    aviso_longo = cycle_science.analyze(longo, {}, longo[-1] + timedelta(days=2))
    check(
        "ciclo longo demais também",
        any("ACOG" in w for w in aviso_longo["warnings"]),
        str(aviso_longo["warnings"]),
    )
    normal = cycle_science.analyze(muitos, {}, muitos[-1] + timedelta(days=2))
    check(
        "ciclo dentro da faixa não recebe aviso de faixa",
        not any("ACOG" in w for w in normal["warnings"]),
        str(normal["warnings"]),
    )

    # --- atraso
    atrasada = cycle_science.analyze(muitos, {}, muitos[-1] + timedelta(days=34))
    check(
        "atraso vira aviso com o número de dias",
        any("depois do previsto" in w for w in atrasada["warnings"]),
        str(atrasada["warnings"]),
    )
    check(
        "e a data prevista NÃO é empurrada pra frente",
        atrasada["predicted_next_start"] == muitos[-1] + timedelta(days=28),
        str(atrasada["predicted_next_start"]),
    )
    check("dias até a próxima fica negativo no atraso", atrasada["days_until_next"] == -6,
          str(atrasada["days_until_next"]))

    # --- fases
    base = [date(2026, 1, 1) + timedelta(days=28 * i) for i in range(5)]
    fim = {s: s + timedelta(days=4) for s in base}
    ultimo = base[-1]
    fases = {
        "menstrual": ultimo + timedelta(days=1),
        "folicular": ultimo + timedelta(days=7),
        "fertil": ultimo + timedelta(days=14),
        "lutea": ultimo + timedelta(days=20),
    }
    for esperada, dia in fases.items():
        got = cycle_science.analyze(base, fim, dia)["current_phase"]
        check(f"fase em D+{(dia - ultimo).days} é {esperada}", got == esperada, got)

    # --- o texto de segurança
    check(
        "o aviso de que não é anticoncepcional está presente",
        "anticoncepcional" in cycle_science.DISCLAIMER,
        cycle_science.DISCLAIMER,
    )
    check("as cinco fontes estão cadastradas", len(cycle_science.SOURCES) == 5)
    check(
        "toda fonte tem link",
        all(s["url"].startswith("https://") for s in cycle_science.SOURCES),
    )


# ------------------------------------------------------------------ as rotas
def _rotas(check, section, Session, client):
    section("Ciclo — rotas e privacidade")
    ele = Session(client, "ele", "senha123")
    ela = Session(client, "ela", "senha456")

    db = SessionLocal()
    try:
        limpar(db)
    finally:
        db.close()

    hoje = date(2026, 6, 10)

    with frozen(hoje):
        # --- só quem registra pode escrever
        dele = ele.post("/api/cycle/period", json={"start_day": "2026-06-01"})
        check("quem não registra não pode lançar menstruação", dele.status_code == 403, dele.text)

        futuro = ela.post("/api/cycle/period", json={"start_day": "2026-12-01"})
        check("não dá pra registrar no futuro", futuro.status_code == 400, futuro.text)

        invertido = ela.post(
            "/api/cycle/period", json={"start_day": "2026-06-01", "end_day": "2026-05-20"}
        )
        check("fim antes do início é recusado", invertido.status_code == 400, invertido.text)

        # --- três ciclos
        for start, end in [
            ("2026-03-16", "2026-03-20"),
            ("2026-04-13", "2026-04-17"),
            ("2026-05-11", "2026-05-15"),
            ("2026-06-08", None),
        ]:
            resp = ela.post("/api/cycle/period", json={"start_day": start, "end_day": end})
            check(f"registrou {start}", resp.status_code == 200, resp.text)

        vista = ela.get("/api/cycle").json()
        check("ela é a dona da tela", vista["is_owner"] is True)
        check("previsão calculada", vista["predicted_next_start"] == "2026-07-06", str(vista))
        check("dia do ciclo certo", vista["cycle_day"] == 3, str(vista["cycle_day"]))
        check("a tela traz o aviso de segurança", "anticoncepcional" in vista["disclaimer"])
        check("e traz as fontes com link", len(vista["sources"]) == 5, str(len(vista["sources"])))
        check(
            "data sai como texto, não como instante",
            "T" not in vista["predicted_next_start"],
            vista["predicted_next_start"],
        )

        # --- menstruação em aberto sobreposta
        sobreposta = ela.post("/api/cycle/period", json={"start_day": "2026-06-10"})
        check(
            "não dá pra abrir outra menstruação por cima da que está aberta",
            sobreposta.status_code == 409,
            sobreposta.text,
        )

        # --- registro do dia
        bom = ela.put(
            "/api/cycle/day/2026-06-09",
            json={"flow": "medium", "symptoms": ["cólica", "inchaço"], "mood": "pra baixo", "energy": 2},
        )
        check("salvou o registro do dia", bom.status_code == 200, bom.text)

        de_novo = ela.put("/api/cycle/day/2026-06-09", json={"flow": "light"})
        check("salvar de novo atualiza em vez de duplicar", de_novo.status_code == 200)
        check("e mantém o que não foi mandado", de_novo.json()["log"]["symptoms"] == ["cólica", "inchaço"],
              str(de_novo.json()["log"]))

        chute = ela.put("/api/cycle/day/2026-06-09", json={"symptoms": ["dor de cotovelo"]})
        check("sintoma inventado é recusado", chute.status_code == 400, chute.text)

        fluxo_ruim = ela.put("/api/cycle/day/2026-06-09", json={"flow": "torrencial"})
        check("fluxo inválido é recusado", fluxo_ruim.status_code == 400, fluxo_ruim.text)

        dia_futuro = ela.put("/api/cycle/day/2026-12-25", json={"flow": "light"})
        check("registro em dia futuro é recusado", dia_futuro.status_code == 400, dia_futuro.text)

        dele_dia = ele.get("/api/cycle/day/2026-06-09")
        check("ele não abre o registro diário dela", dele_dia.status_code == 403, dele_dia.text)

        # --- privacidade: resumo (padrão)
        resumo = ele.get("/api/cycle").json()
        check("no resumo ele vê a fase", resumo["phase"]["code"] in ("menstrual", "folicular"), str(resumo["phase"]))
        check("no resumo ele vê a previsão", resumo["predicted_next_start"] == "2026-07-06")
        check("no resumo ele NÃO vê o registro do dia", "today_log" not in resumo, str(resumo.keys()))
        check("no resumo ele NÃO vê os avisos clínicos", "warnings" not in resumo)
        check("no resumo ele recebe o 'como ajudar'", bool(resumo.get("partner_note")), str(resumo.get("partner_note")))

        cal_resumo = ele.get("/api/cycle/calendar?start=2026-06-01&end=2026-06-30").json()
        com_log = [d for d in cal_resumo["days"] if d["has_log"] or d["flow"]]
        check("no resumo o calendário não vaza fluxo nem sintoma", com_log == [], str(com_log))
        marks = {mark for day in cal_resumo["days"] for mark in day["marks"]}
        check("resumo oculta início e menstruação registrados", marks.isdisjoint({"inicio", "menstruacao"}))
        check("resumo mantém as estimativas do calendário", {"fertil", "ovulacao"} <= marks)

        # --- privacidade: completo
        ela.put("/api/cycle/privacy", json={"share": "completo"})
        completo = ele.get("/api/cycle").json()
        check("no completo ele vê o registro do dia", "today_log" in completo, str(completo.keys()))
        cal_completo = ele.get("/api/cycle/calendar?start=2026-06-01&end=2026-06-30").json()
        check(
            "e o calendário mostra o fluxo",
            any(d["flow"] for d in cal_completo["days"]),
            "nenhum fluxo",
        )

        # --- privacidade: nada
        ela.put("/api/cycle/privacy", json={"share": "nada"})
        nada = ele.get("/api/cycle").json()
        check("no privado o módulo some pra ele", nada["available"] is False, str(nada))
        cal_nada = ele.get("/api/cycle/calendar?start=2026-06-01&end=2026-06-30")
        check("e o calendário dá 403", cal_nada.status_code == 403, cal_nada.text)
        lista_nada = ele.get("/api/cycle/periods")
        check("e a lista de menstruações também", lista_nada.status_code == 403)
        dela_ainda = ela.get("/api/cycle").json()
        check("mas pra ela continua tudo lá", dela_ainda["available"] is True)

        ele_muda = ele.put("/api/cycle/privacy", json={"share": "completo"})
        check("ele não pode mudar a privacidade dela", ele_muda.status_code == 403, ele_muda.text)

        ela.put("/api/cycle/privacy", json={"share": "resumo"})
        invalida = ela.put("/api/cycle/privacy", json={"share": "talvez"})
        check("opção de privacidade inválida é recusada", invalida.status_code == 400)

        # Ping fornece um fim observável à fila, inclusive se um evento não chegar.
        def cycle_frames(socket):
            socket.send_text("ping")
            frames = []
            while True:
                message = socket.receive_json()
                if message["event"] == "pong":
                    return frames
                if message["event"] == "cycle":
                    frames.append(message["data"])

        with client.websocket_connect(f"/ws?token={ele.token}") as par, client.websocket_connect(f"/ws?token={ela.token}") as dona:
            for share in ("nada", "completo", "resumo"):
                ela.put("/api/cycle/privacy", json={"share": share}).raise_for_status()
                expected = [{"reason": "privacy", "share": share}]
                check(f"evento {share} chega à dona só com reason/share", cycle_frames(dona) == expected)
                check(f"evento {share} chega ao parceiro só com reason/share", cycle_frames(par) == expected)
            ela.put("/api/cycle/day/2026-06-10", json={"energy": 2}).raise_for_status()
            check("a dona recebe a atualização do diário", cycle_frames(dona) == [{"reason": "day"}])
            check("o resumo não recebe o evento de diário do outro perfil", cycle_frames(par) == [])

        # --- calendário
        cal = ela.get("/api/cycle/calendar?start=2026-06-01&end=2026-06-30").json()
        check("calendário devolve o mês inteiro", len(cal["days"]) == 30, str(len(cal["days"])))
        inicio = [d["day"] for d in cal["days"] if "inicio" in d["marks"]]
        check("marca o dia de início", inicio == ["2026-06-08"], str(inicio))

        # Menstruação sem fim registrado: o calendário pinta do início até hoje.
        # Marcar só o dia do início faria o mês discordar da própria tela, que diz
        # "dia 3 do ciclo, fase menstrual".
        aberta = [d["day"] for d in cal["days"] if "menstruacao" in d["marks"]]
        check(
            "menstruação em aberto é marcada até hoje",
            aberta == ["2026-06-08", "2026-06-09", "2026-06-10"],
            str(aberta),
        )
        maio = ela.get("/api/cycle/calendar?start=2026-05-01&end=2026-05-31").json()
        fechada = [d["day"] for d in maio["days"] if "menstruacao" in d["marks"]]
        check(
            "menstruação fechada é marcada só até o fim registrado",
            fechada == ["2026-05-11", "2026-05-12", "2026-05-13", "2026-05-14", "2026-05-15"],
            str(fechada),
        )

        cal_julho = ela.get("/api/cycle/calendar?start=2026-07-01&end=2026-07-31").json()
        previstos = [d["day"] for d in cal_julho["days"] if "previsto" in d["marks"]]
        check("marca os dias previstos do mês seguinte", previstos[0] == "2026-07-06", str(previstos[:3]))

        # a janela fértil deste ciclo cai em JUNHO: ovulação = 06/07 menos 13 dias
        ferteis = [d["day"] for d in cal["days"] if "fertil" in d["marks"]]
        check("marca os 6 dias da janela fértil", len(ferteis) == 6, str(ferteis))
        ovulacao = [d["day"] for d in cal["days"] if "ovulacao" in d["marks"]]
        check("marca o dia da ovulação", ovulacao == ["2026-06-23"], str(ovulacao))
        check("e a janela termina nele", ferteis[-1] == ovulacao[0], f"{ferteis[-1]} vs {ovulacao}")

        largo = ela.get("/api/cycle/calendar?start=2020-01-01&end=2026-12-31")
        check("intervalo grande demais é recusado", largo.status_code == 400, largo.text)

        # --- apagar
        apaga = ela.delete("/api/cycle/period/2026-06-08")
        check("apagar um registro funciona", apaga.status_code == 200, apaga.text)
        apaga_de_novo = ela.delete("/api/cycle/period/2026-06-08")
        check("apagar o que não existe dá 404", apaga_de_novo.status_code == 404)

    db = SessionLocal()
    try:
        limpar(db)
    finally:
        db.close()
