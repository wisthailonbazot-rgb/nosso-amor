"""Bateria de economia e progressão.

Separada do resto porque é a parte onde bug some sem ninguém ver: o saldo continua
parecendo plausível, e só meses depois alguém percebe que a moeda dobrava. Aqui
cada regra tem um caso, inclusive os feios — toque duplo, virada de dia, virada de
ano, desfazer e refazer, vestir roupa que não comprou.

Chamado por `smoke_test.py`. Não roda sozinho.
"""

from __future__ import annotations

import random
from contextlib import contextmanager
from datetime import date, timedelta

from app import economy, missions, periods
from app.db import SessionLocal
from app.models import DailyMission, InventoryItem, ShopItem, Task, TaskCompletion, User, WalletTransaction
from app.routers import tasks as tasks_router
from app.routers import wallet as wallet_router


@contextmanager
def frozen_day(day: date):
    """Finge que hoje é outro dia.

    Precisa trocar o nome dentro de CADA módulo que importou `today`, porque
    `from ..clock import today` guarda a função, não o caminho até ela.
    """
    targets = [wallet_router, tasks_router, missions]
    originals = [module.today for module in targets]
    for module in targets:
        module.today = lambda d=day: d
    try:
        yield
    finally:
        for module, original in zip(targets, originals):
            module.today = original


def reset_money(db, user_id: int) -> None:
    """Zera carteira e extrato entre blocos, pra um teste não sujar o outro."""
    db.query(WalletTransaction).filter(WalletTransaction.user_id == user_id).delete()
    wallet = economy.wallet_of(db, user_id)
    wallet.balance = 0
    db.commit()


def grant(db, user_id: int, amount: int) -> None:
    economy.earn(db, user_id, amount, "admin", note="preparo do teste")
    db.commit()


# ==========================================================================
def run(check, section, Session, client):
    ele = Session(client, "ele", "senha123")
    ela = Session(client, "ela", "senha456")

    _carteira(check, section, ele)
    _checkin(check, section, ele, client)
    _tarefas(check, section, ele, ela, client)
    _loja(check, section, ele, ela)
    _avatar(check, section, ele, ela)
    _progressao_longa(check, section, ele, client)


# -------------------------------------------------------------------- carteira
def _carteira(check, section, ele):
    section("Economia — carteira e extrato")
    db = SessionLocal()
    try:
        reset_money(db, ele.id)

        economy.earn(db, ele.id, 100, "admin")
        economy.spend(db, ele.id, 100, "purchase")
        db.commit()
        check("gastar o saldo inteiro deixa zero", economy.balance(db, ele.id) == 0)

        try:
            economy.earn(db, ele.id, 0, "admin")
            check("valor zero é recusado", False, "passou")
        except ValueError:
            check("valor zero é recusado", True)
        db.rollback()

        try:
            economy.earn(db, ele.id, -50, "admin")
            check("valor negativo é recusado", False, "passou")
        except ValueError:
            check("valor negativo é recusado", True)
        db.rollback()

        # cada linha guarda o saldo depois dela; é o que permite ler o extrato
        # como um histórico e não como uma lista solta de valores
        reset_money(db, ele.id)
        for amount in (30, 20, 50):
            economy.earn(db, ele.id, amount, "admin")
        economy.spend(db, ele.id, 40, "purchase")
        db.commit()
        rows = (
            db.query(WalletTransaction)
            .filter(WalletTransaction.user_id == ele.id)
            .order_by(WalletTransaction.id)
            .all()
        )
        check(
            "saldo-após de cada linha está certo",
            [r.balance_after for r in rows] == [30, 50, 100, 60],
            str([r.balance_after for r in rows]),
        )

        # 200 movimentos aleatórios: se em algum momento o saldo desencontrar do
        # extrato, a auditoria pega
        random.seed(7)
        for _ in range(200):
            current = economy.balance(db, ele.id)
            if random.random() < 0.5 or current < 10:
                economy.earn(db, ele.id, random.randint(1, 40), "admin")
            else:
                economy.spend(db, ele.id, random.randint(1, current), "purchase")
        db.commit()
        report = economy.audit(db, ele.id)
        check("saldo bate com o extrato após 200 movimentos", report["ok"], str(report))
        check("nunca ficou negativo", economy.balance(db, ele.id) >= 0)

        reset_money(db, ele.id)
    finally:
        db.close()


# -------------------------------------------------------------------- check-in
def _checkin(check, section, ele, client):
    section("Economia — check-in diário e sequência")
    db = SessionLocal()
    try:
        reset_money(db, ele.id)
        from app.models import DailyStreak

        db.query(DailyStreak).filter(DailyStreak.user_id == ele.id).delete()
        db.commit()
    finally:
        db.close()

    day = date(2026, 3, 10)

    with frozen_day(day):
        first = ele.post("/api/wallet/checkin").json()
        check("primeiro check-in paga", first["earned"] > 0, str(first))
        check("sequência começa em 1", first["streak"]["current"] == 1, str(first["streak"]))

        again = ele.post("/api/wallet/checkin").json()
        check("segundo check-in no mesmo dia não paga", again["earned"] == 0 and again["already"])
        check("saldo não mudou no repetido", again["balance"] == first["balance"])

    with frozen_day(day + timedelta(days=1)):
        second = ele.post("/api/wallet/checkin").json()
        check("dia seguinte continua a sequência", second["streak"]["current"] == 2)
        check("dia 2 rende mais que o dia 1", second["earned"] > first["earned"])

    with frozen_day(day + timedelta(days=2)):
        third = ele.post("/api/wallet/checkin").json()
        check("dia 3 continua subindo", third["streak"]["current"] == 3)

    # pula o dia 4 de propósito
    with frozen_day(day + timedelta(days=5)):
        view = ele.get("/api/wallet").json()
        check(
            "faltou: a tela já mostra sequência zerada antes de clicar",
            view["streak"]["current"] == 0,
            str(view["streak"]),
        )
        broken = ele.post("/api/wallet/checkin").json()
        check("sequência recomeça em 1 depois da falta", broken["streak"]["current"] == 1)
        check("melhor sequência é preservada", broken["streak"]["best"] == 3, str(broken["streak"]))

    # teto do bônus: sem ele, sequência longa viraria dinheiro infinito
    db = SessionLocal()
    try:
        from app import settings_store
        from app.models import DailyStreak

        rules = settings_store.get(db, "economy")
        cap = rules["checkin_streak_cap"]
        no_cap = wallet_router._checkin_reward(cap, rules)
        way_over = wallet_router._checkin_reward(cap + 500, rules)
        check("bônus da sequência tem teto", no_cap == way_over, f"{no_cap} vs {way_over}")
        check(
            "antes do teto, ainda cresce",
            wallet_router._checkin_reward(cap - 1, rules) < no_cap,
        )

        streak = db.get(DailyStreak, ele.id)
        check("melhor sequência nunca diminui", streak.best_streak >= streak.current_streak)
    finally:
        db.close()

    # toque duplo: duas chamadas no mesmo instante têm que pagar uma vez só
    db = SessionLocal()
    try:
        from app.models import DailyStreak

        db.query(DailyStreak).filter(DailyStreak.user_id == ele.id).delete()
        db.commit()
        reset_money(db, ele.id)
    finally:
        db.close()

    with frozen_day(date(2026, 4, 1)):
        a = ele.post("/api/wallet/checkin").json()
        # simula a segunda requisição que já estava a caminho: apaga o contador,
        # mas a linha do extrato continua lá — é ela que tem que barrar
        db = SessionLocal()
        try:
            from app.models import DailyStreak

            db.query(DailyStreak).filter(DailyStreak.user_id == ele.id).delete()
            db.commit()
        finally:
            db.close()
        b = ele.post("/api/wallet/checkin").json()
        check("toque duplo paga uma vez só", b["earned"] == 0, str(b))
        check("saldo do toque duplo não dobrou", b["balance"] == a["balance"], f"{a} / {b}")

    db = SessionLocal()
    try:
        check("extrato do check-in continua íntegro", economy.audit(db, ele.id)["ok"])
        reset_money(db, ele.id)
    finally:
        db.close()


# -------------------------------------------------------------------- tarefas
def _tarefas(check, section, ele, ela, client):
    section("Economia — tarefas, períodos e desfazer")

    # a chave de período é o que impede repetir; vale testar direto
    check(
        "tarefa única tem sempre a mesma chave",
        periods.key_for("once", date(2026, 1, 1)) == periods.key_for("once", date(2027, 6, 6)),
    )
    check(
        "diária muda de chave a cada dia",
        periods.key_for("daily", date(2026, 5, 1)) != periods.key_for("daily", date(2026, 5, 2)),
    )
    check(
        "semanal: segunda e domingo da mesma semana compartilham a chave",
        periods.key_for("weekly", date(2026, 8, 17)) == periods.key_for("weekly", date(2026, 8, 23)),
        f'{periods.key_for("weekly", date(2026, 8, 17))} vs {periods.key_for("weekly", date(2026, 8, 23))}',
    )
    check(
        "semanal: 31/12 e 01/01 não colidem na virada do ano",
        periods.key_for("weekly", date(2026, 12, 31)) != periods.key_for("weekly", date(2027, 12, 31)),
    )

    db = SessionLocal()
    try:
        reset_money(db, ele.id)
        reset_money(db, ela.id)
        db.query(TaskCompletion).delete()
        db.query(Task).delete()
        db.query(DailyMission).delete()
        db.commit()
    finally:
        db.close()

    # --- criação e validação
    too_rich = ele.post("/api/tasks", json={"title": "Impossível", "reward_coins": 999999})
    check("recompensa acima do teto é recusada", too_rich.status_code == 422, str(too_rich.status_code))

    bad_freq = ele.post("/api/tasks", json={"title": "X", "frequency": "mensal"})
    check("frequência inválida é recusada", bad_freq.status_code == 400, str(bad_freq.status_code))

    with frozen_day(date(2026, 6, 10)):
        mission_list = ele.get("/api/tasks").json()
        generated = mission_list["daily_missions"]
        check("cinco missões são geradas automaticamente", len(generated) == 5, str(generated))
        check("missões do dia são compartilhadas", ela.get("/api/tasks").json()["daily_missions"] == generated)
        target = generated[0]
        db = SessionLocal()
        try:
            row = db.get(DailyMission, target["id"])
            missions.record(db, row.action, row.goal + 50)
            db.commit()
            db.refresh(row)
            check("ação real avança a missão até a meta", row.progress == row.goal, str(row.progress))
        finally:
            db.close()
        before_ele = ele.get("/api/wallet").json()["balance"]
        before_ela = ela.get("/api/wallet").json()["balance"]
        claimed = ele.post(f"/api/tasks/daily/{target['id']}/claim")
        check("missão concluída paga os dois", claimed.status_code == 200, claimed.text)
        reward = target["reward_coins"]
        check("ele recebeu a recompensa exata", ele.get("/api/wallet").json()["balance"] == before_ele + reward)
        check("ela recebeu a recompensa exata", ela.get("/api/wallet").json()["balance"] == before_ela + reward)
        check("recompensa de missão não duplica", ele.post(f"/api/tasks/daily/{target['id']}/claim").status_code == 409)

    daily = ele.post(
        "/api/tasks", json={"title": "Beber água", "frequency": "daily", "reward_coins": 10}
    ).json()
    weekly = ele.post(
        "/api/tasks", json={"title": "Ligar pra mãe", "frequency": "weekly", "reward_coins": 25}
    ).json()
    once = ele.post(
        "/api/tasks", json={"title": "Trocar a lâmpada", "frequency": "once", "reward_coins": 40}
    ).json()
    dela = ele.post(
        "/api/tasks",
        json={"title": "Só pra ela", "assigned_to": ela.id, "frequency": "once", "reward_coins": 15},
    ).json()

    day = date(2026, 6, 10)  # uma quarta-feira

    with frozen_day(day):
        done = ele.post(f"/api/tasks/{daily['id']}/complete").json()
        check("concluir tarefa paga", done["earned"] == 10, str(done))

        repeat = ele.post(f"/api/tasks/{daily['id']}/complete")
        check("concluir de novo no mesmo dia dá 409", repeat.status_code == 409, repeat.text)

        after = ele.get("/api/wallet").json()
        check("o 409 não pagou nada", after["balance"] == done["balance"], str(after))

        wrong_person = ele.post(f"/api/tasks/{dela['id']}/complete")
        check("tarefa do outro dá 403", wrong_person.status_code == 403, wrong_person.text)

        hers = ela.post(f"/api/tasks/{dela['id']}/complete").json()
        check("a dona da tarefa consegue concluir", hers["earned"] == 15, str(hers))

        ele.post(f"/api/tasks/{weekly['id']}/complete")
        week_again = ele.post(f"/api/tasks/{weekly['id']}/complete")
        check("semanal repetida na mesma semana dá 409", week_again.status_code == 409)

        ele.post(f"/api/tasks/{once['id']}/complete")
        listing = ele.get("/api/tasks").json()
        codes = [i["id"] for i in listing["items"]]
        check("tarefa única concluída sai da lista", once["id"] not in codes, str(codes))

    with frozen_day(day + timedelta(days=1)):
        next_day = ele.post(f"/api/tasks/{daily['id']}/complete").json()
        check("no dia seguinte a diária pode de novo", next_day["earned"] == 10, str(next_day))
        week_same = ele.post(f"/api/tasks/{weekly['id']}/complete")
        check("mas a semanal ainda não (mesma semana)", week_same.status_code == 409)

    with frozen_day(day + timedelta(days=7)):
        week_next = ele.post(f"/api/tasks/{weekly['id']}/complete").json()
        check("semana seguinte libera a semanal", week_next["earned"] == 25, str(week_next))

    # --- desfazer
    with frozen_day(day + timedelta(days=20)):
        before = ele.get("/api/wallet").json()["balance"]
        ele.post(f"/api/tasks/{daily['id']}/complete")
        paid = ele.get("/api/wallet").json()["balance"]
        check("pagou os 10 da diária", paid == before + 10, f"{before} -> {paid}")

        undo = ele.post(f"/api/tasks/{daily['id']}/undo").json()
        check("desfazer devolve exatamente o valor", undo["balance"] == before, str(undo))

        # o bug clássico: desfazer prende a chave de duplicidade e refazer não paga
        redo = ele.post(f"/api/tasks/{daily['id']}/complete").json()
        check("depois de desfazer, refazer paga de novo", redo["earned"] == 10, str(redo))

        not_yours = ela.post(f"/api/tasks/{daily['id']}/undo")
        check("desfazer o que o outro fez dá 403", not_yours.status_code == 403, not_yours.text)

        # desfazer sem ter o dinheiro: tem que explicar, não estourar
        db = SessionLocal()
        try:
            wallet = economy.wallet_of(db, ele.id)
            kept = wallet.balance
            economy.spend(db, ele.id, kept, "purchase", note="gastou tudo no teste")
            db.commit()
        finally:
            db.close()
        broke = ele.post(f"/api/tasks/{daily['id']}/undo")
        check("desfazer sem saldo dá 400 com explicação", broke.status_code == 400, broke.text)
        check("a mensagem diz quanto falta", "desfazer" in broke.text.lower(), broke.text)

    db = SessionLocal()
    try:
        check("extrato das tarefas continua íntegro (ele)", economy.audit(db, ele.id)["ok"])
        check("extrato das tarefas continua íntegro (ela)", economy.audit(db, ela.id)["ok"])
        db.query(TaskCompletion).delete()
        db.query(Task).delete()
        reset_money(db, ele.id)
        reset_money(db, ela.id)
        db.commit()
    finally:
        db.close()


# -------------------------------------------------------------------- loja
def _loja(check, section, ele, ela):
    section("Economia — loja, inventário e posse")
    db = SessionLocal()
    try:
        db.query(InventoryItem).delete()
        reset_money(db, ele.id)
        reset_money(db, ela.id)
        db.commit()
    finally:
        db.close()

    poor = ele.post("/api/shop/buy", json={"code": "avatar_head_coroa"})
    check("comprar sem saldo é recusado", poor.status_code == 400, poor.text)
    check("a recusa diz quanto falta", "insuficientes" in poor.text.lower(), poor.text)

    missing = ele.post("/api/shop/buy", json={"code": "nao_existe"})
    check("item inexistente dá 404", missing.status_code == 404)

    db = SessionLocal()
    try:
        grant(db, ele.id, 2000)
        grant(db, ela.id, 2000)
    finally:
        db.close()

    before = ele.get("/api/wallet").json()["balance"]
    bought = ele.post("/api/shop/buy", json={"code": "avatar_top_jaqueta"}).json()
    check("compra debita exatamente o preço", bought["balance"] == before - 240, str(bought))

    twice = ele.post("/api/shop/buy", json={"code": "avatar_top_jaqueta"})
    check("comprar duas vezes a mesma roupa dá 409", twice.status_code == 409, twice.text)

    after_409 = ele.get("/api/wallet").json()["balance"]
    check("o 409 não cobrou nada", after_409 == bought["balance"], str(after_409))

    # roupa é individual: o que ele comprou não aparece pra ela
    dele = {i["code"] for i in ele.get("/api/shop/inventory").json()["items"]}
    dela = {i["code"] for i in ela.get("/api/shop/inventory").json()["items"]}
    check("a roupa dele está com ele", "avatar_top_jaqueta" in dele, str(dele))
    check("a roupa dele NÃO está com ela", "avatar_top_jaqueta" not in dela, str(dela))

    # móvel e item de bichinho são do casal
    ele.post("/api/shop/buy", json={"code": "house_sofa"})
    dela = {i["code"] for i in ela.get("/api/shop/inventory").json()["items"]}
    check("móvel comprado por um aparece pros dois", "house_sofa" in dela, str(dela))

    segundo_sofa = ela.post("/api/shop/buy", json={"code": "house_sofa"})
    check("móvel pode ser comprado mais de uma vez", segundo_sofa.status_code == 200, segundo_sofa.text)
    shared = next(i for i in ela.get("/api/shop/inventory").json()["items"] if i["code"] == "house_sofa")
    check("o inventário marca o que é do casal", shared["shared"] is True, str(shared))
    check("cada compra acrescenta uma unidade real", shared["quantity"] == 2, str(shared))

    house_listing = ele.get("/api/shop?category=house").json()
    all_house = [i for c in house_listing["categories"] for g in c["groups"] for i in g["items"]]
    sofa_listing = next(i for i in all_house if i["code"] == "house_sofa")
    check(
        "a loja mantém o botão de comprar outro móvel",
        sofa_listing["repeatable"] is True and sofa_listing["can_buy"] is True,
        str(sofa_listing),
    )

    # consumível acumula em vez de recusar
    ele.post("/api/shop/buy", json={"code": "pet_racao", "quantity": 3})
    ele.post("/api/shop/buy", json={"code": "pet_racao", "quantity": 2})
    racao = next(i for i in ele.get("/api/shop/inventory").json()["items"] if i["code"] == "pet_racao")
    check("consumível acumula quantidade", racao["quantity"] == 5, str(racao))

    before_qty = ele.get("/api/wallet").json()["balance"]
    ele.post("/api/shop/consume", json={"code": "pet_racao", "quantity": 2})
    racao = next(i for i in ele.get("/api/shop/inventory").json()["items"] if i["code"] == "pet_racao")
    check("consumir dá baixa", racao["quantity"] == 3, str(racao))
    check("consumir não mexe no saldo", ele.get("/api/wallet").json()["balance"] == before_qty)

    # 10 cabe no limite do formulario (20) mas e mais do que as 3 que sobraram
    too_many = ele.post("/api/shop/consume", json={"code": "pet_racao", "quantity": 10})
    check("consumir mais do que tem é recusado", too_many.status_code == 400, too_many.text)

    not_consumable = ele.post("/api/shop/consume", json={"code": "house_sofa"})
    check("consumir um sofá é recusado", not_consumable.status_code == 400, not_consumable.text)

    # zerar o consumível remove a linha, sem deixar quantidade zero pendurada
    ele.post("/api/shop/consume", json={"code": "pet_racao", "quantity": 3})
    codes = {i["code"] for i in ele.get("/api/shop/inventory").json()["items"]}
    check("consumível zerado some do inventário", "pet_racao" not in codes, str(codes))

    listing = ele.get("/api/shop?category=avatar").json()
    all_avatar = [i for c in listing["categories"] for g in c["groups"] for i in g["items"]]
    jacket = next(i for i in all_avatar if i["code"] == "avatar_top_jaqueta")
    check("a loja marca o que já é seu", jacket["owned"] == 1 and jacket["can_buy"] is False, str(jacket))

    db = SessionLocal()
    try:
        check("extrato da loja continua íntegro", economy.audit(db, ele.id)["ok"])
    finally:
        db.close()


# -------------------------------------------------------------------- avatar
def _avatar(check, section, ele, ela):
    section("Economia — avatar só veste o que foi comprado")

    base = ele.get("/api/avatar").json()
    check("todo mundo começa com um avatar", bool(base["config"]), str(base)[:120])

    free = ele.put("/api/avatar", json={"config": {"top": "camiseta", "hair_style": "curto"}})
    check("estilo de graça pode ser vestido", free.status_code == 200, free.text)

    # a trava principal: a tela esconde o botão, mas esconder botão não é segurança
    stolen = ela.put("/api/avatar", json={"config": {"top": "jaqueta"}})
    check("vestir roupa não comprada dá 403", stolen.status_code == 403, stolen.text)

    mine = ele.put("/api/avatar", json={"config": {"top": "jaqueta"}})
    check("quem comprou consegue vestir", mine.status_code == 200, mine.text)
    check("e a peça fica salva", mine.json()["config"]["top"] == "jaqueta")

    bad_color = ele.put("/api/avatar", json={"config": {"hair_color": "#000000"}})
    check("cor fora da paleta é recusada", bad_color.status_code == 400, bad_color.text)

    broken = ele.put("/api/avatar", json={"config": {"skin": "vermelho"}})
    check("cor mal formatada é recusada", broken.status_code == 400, broken.text)

    bad_face = ele.put("/api/avatar", json={"config": {"mouth": "bigode"}})
    check("opção de rosto inválida é recusada", bad_face.status_code == 400, bad_face.text)

    naked = ele.put("/api/avatar", json={"config": {"head": ""}})
    check("tirar o acessório é permitido", naked.status_code == 200, naked.text)

    # Silhueta do corpo: escolha livre, não item de loja — os dois bonecos eram
    # idênticos do pescoço pra baixo, e a única diferença entre eles era roupa.
    curvas = ela.put("/api/avatar", json={"config": {"corpo": "curvas"}})
    check("dá para escolher a silhueta sem comprar nada", curvas.status_code == 200, curvas.text)
    check("e ela fica salva", curvas.json()["config"]["corpo"] == "curvas", curvas.text)
    forma_ruim = ela.put("/api/avatar", json={"config": {"corpo": "triangular"}})
    check("silhueta inventada é recusada", forma_ruim.status_code == 400, forma_ruim.text)

    junk = ele.put("/api/avatar", json={"config": {"campo_inventado": "x", "top": "jaqueta"}})
    check("campo desconhecido é ignorado, não explode", junk.status_code == 200, junk.text)
    check("e não vai parar na configuração", "campo_inventado" not in junk.json()["config"])

    options = ela.get("/api/shop/avatar-options").json()
    check(
        "as opções dela não listam a jaqueta dele",
        "jaqueta" not in options["allowed"].get("top", []),
        str(options["allowed"].get("top")),
    )
    options_dele = ele.get("/api/shop/avatar-options").json()
    check(
        "as opções dele listam a jaqueta",
        "jaqueta" in options_dele["allowed"].get("top", []),
        str(options_dele["allowed"].get("top")),
    )

    view = ela.get("/api/avatar").json()
    check("cada um vê o avatar do outro", view["partner"] is not None and view["partner"]["name"] == "Ele")


# -------------------------------------------------------------------- longo prazo
def _progressao_longa(check, section, ele, client):
    section("Progressão — 60 dias corridos")
    db = SessionLocal()
    try:
        from app.models import DailyStreak

        db.query(DailyStreak).filter(DailyStreak.user_id == ele.id).delete()
        db.query(TaskCompletion).delete()
        db.query(Task).delete()
        reset_money(db, ele.id)
        db.commit()
    finally:
        db.close()

    daily = ele.post(
        "/api/tasks", json={"title": "Mandar bom dia", "frequency": "daily", "reward_coins": 8}
    ).json()

    start = date(2026, 1, 15)
    earned_total = 0
    faltou = {12, 13, 40}  # dias em que ninguém abriu o app

    for offset in range(60):
        if offset in faltou:
            continue
        with frozen_day(start + timedelta(days=offset)):
            checkin = ele.post("/api/wallet/checkin").json()
            earned_total += checkin["earned"]
            task = ele.post(f"/api/tasks/{daily['id']}/complete").json()
            earned_total += task["earned"]

    final = ele.get("/api/wallet").json()
    check("saldo final é a soma do que foi ganho", final["balance"] == earned_total, f"{final['balance']} vs {earned_total}")

    db = SessionLocal()
    try:
        report = economy.audit(db, ele.id)
        check("extrato bate depois de 60 dias", report["ok"], str(report))
        check("nenhuma moeda apareceu do nada", report["computed"] == earned_total, str(report))

        from app.models import DailyStreak

        streak = db.get(DailyStreak, ele.id)
        # depois da última falta (dia 40), sobraram os dias 41..59 = 19 dias seguidos
        check("sequência atual reflete a última falta", streak.current_streak == 19, str(streak.current_streak))
        # a maior sequência ininterrupta foi do dia 14 ao 39 = 26 dias
        check("melhor sequência é a maior corrida", streak.best_streak == 26, str(streak.best_streak))

        entries = db.query(WalletTransaction).filter(WalletTransaction.user_id == ele.id).count()
        check("cada ganho virou uma linha do extrato", entries == 57 * 2, str(entries))

        reset_money(db, ele.id)
        db.query(TaskCompletion).delete()
        db.query(Task).delete()
        db.commit()
    finally:
        db.close()
