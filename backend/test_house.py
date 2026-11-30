"""Bateria da casa: a planta, o editor e as travas de posse.

O que esta sendo protegido aqui e progressao: movel custa Coracoes, e o editor
manda uma LISTA inteira de moveis de uma vez. Se o servidor confiasse nessa
lista, duplicar uma linha antes de salvar encheria a casa de sofas de graca — e
ninguem perceberia, porque a tela mostraria exatamente o que foi mandado.

Por isso quase todo caso aqui e um "nao": nao cabe, nao e seu, nao e desse
comodo, ja esta em outro lugar, alguem mexeu antes de voce.

Chamado por `smoke_test.py`. Nao roda sozinho.
"""

from __future__ import annotations

from app import economy
from app.db import SessionLocal
from app.models import HouseMess, InventoryItem, Room, RoomLayout, ShopItem


def _db():
    return SessionLocal()


def reset_house() -> None:
    """Comeca a bateria da casa vazia: sem movel comprado e sem arranjo salvo.

    As baterias anteriores compram coisa de casa pra testar a LOJA, e sem isto
    o primeiro caso daqui ("por um sofa que nao e seu") passaria a testar outra
    coisa — um teste que ainda diz "ok" enquanto mede o que nao devia e pior do
    que teste nenhum.
    """
    db = _db()
    try:
        house_ids = [i.id for i in db.query(ShopItem).filter(ShopItem.category == "house").all()]
        db.query(InventoryItem).filter(InventoryItem.item_id.in_(house_ids)).delete(
            synchronize_session=False
        )
        db.query(RoomLayout).delete()
        db.query(HouseMess).delete()
        db.commit()
    finally:
        db.close()


def grant(user_id: int, amount: int) -> None:
    db = _db()
    try:
        economy.earn(db, user_id, amount, "admin", note="preparo do teste")
        db.commit()
    finally:
        db.close()


def plan(session) -> dict:
    return session.get("/api/house").json()


def room_of(body: dict, code: str) -> dict:
    return next(r for r in body["rooms"] if r["code"] == code)


def put(session, code: str, revision: int, items, floor="", wall=""):
    return session.put(
        f"/api/house/room/{code}/layout",
        json={"revision": revision, "items": items, "floor": floor, "wall": wall},
    )


def item(code: str, col: int, row: int, direction: int = 0) -> dict:
    return {"code": code, "col": col, "row": row, "dir": direction}


def buy(session, code: str, quantity: int = 1):
    return session.post("/api/shop/buy", json={"code": code, "quantity": quantity})


def dirty_cell(room_code: str, col: int, row: int) -> int:
    """Poe uma sujeira exatamente onde o teste quer, pra examinar UMA regra."""
    db = _db()
    try:
        room = db.query(Room).filter(Room.code == room_code).first()
        mess = HouseMess(room_id=room.id, col=col, row=row, kind="poop")
        db.add(mess)
        db.commit()
        return mess.id
    finally:
        db.close()


# ==========================================================================
def run(check, section, Session, client):
    ele = Session(client, "ele", "senha123")
    ela = Session(client, "ela", "senha456")
    reset_house()

    _planta(check, section, ele)
    _desbloqueio(check, section, ele, ela)
    _posse(check, section, ele)
    _encaixe(check, section, ele)
    _um_movel_um_lugar(check, section, ele)
    _acabamento(check, section, ele)
    _dentro_e_fora(check, section, ele)
    _sujeira_atrapalha(check, section, ele)
    _dois_editando(check, section, ele, ela)


# -------------------------------------------------------------------- planta
def _planta(check, section, ele):
    section("Casa — a planta com vários cômodos")

    body = plan(ele)
    codes = {r["code"] for r in body["rooms"]}
    posicoes = {r["code"]: (r["x"], r["y"]) for r in body["rooms"]}
    check(
        "planta aprovada: cozinha e varanda ao fundo; sala e quarto na frente",
        posicoes == {"cozinha": (8, 10), "varanda": (18, 10), "sala": (8, 18),
                     "quarto": (18, 18), "quintal": (8, 0)},
        str(posicoes),
    )
    check("a casa tem vários cômodos", len(body["rooms"]) >= 5, str(sorted(codes)))
    db = _db()
    try:
        room_count = db.query(Room).count()
        layout_count = db.query(RoomLayout).count()
        check(
            "a primeira abertura grava o layout-padrao de todos os comodos",
            layout_count == room_count,
            f"{layout_count} layouts para {room_count} comodos",
        )
    finally:
        db.close()
    check("com sala, quarto, cozinha e varanda", {"sala", "quarto", "cozinha", "varanda"} <= codes, str(sorted(codes)))
    check("e o quintal, que é área de fora", room_of(body, "quintal")["outdoor"] is True)
    check("os cômodos de dentro não são área de fora", room_of(body, "sala")["outdoor"] is False)

    check("existem portas entre os cômodos", len(body["doors"]) >= 3, str(len(body["doors"])))
    check(
        "toda porta liga dois cômodos que existem",
        all({d["a"], d["b"]} <= codes for d in body["doors"]),
        str(body["doors"]),
    )

    # A planta e um retangulo por comodo numa grade so. Se dois se sobrepusessem,
    # a parede interna seria desenhada em cima de um comodo e o avatar andaria
    # atravessando movel — e o erro so apareceria na tela, torto, sem explicacao.
    dentro = [r for r in body["rooms"] if not r["outdoor"]]
    colisao = None
    for i, a in enumerate(dentro):
        for b in dentro[i + 1:]:
            if (
                a["x"] < b["x"] + b["w"] and b["x"] < a["x"] + a["w"]
                and a["y"] < b["y"] + b["h"] and b["y"] < a["y"] + a["h"]
            ):
                colisao = (a["code"], b["code"])
    check("nenhum cômodo se sobrepõe na planta", colisao is None, str(colisao))

    check("cada cômodo já vem com piso e parede", all(r["floor"] and r["wall"] for r in body["rooms"]))
    check("e com revisão pra controlar quem salvou por último", all(r["revision"] >= 1 for r in body["rooms"]))
    check(
        "o quintal começa com chão de grama",
        room_of(body, "quintal")["floor"] == "grama",
        room_of(body, "quintal")["floor"],
    )


def _desbloqueio(check, section, ele, ela):
    section("Casa — abrir cômodo custa Corações")

    body = plan(ele)
    quarto = room_of(body, "quarto")
    check("o quarto começa trancado", quarto["unlocked"] is False)
    check("e tem preço", quarto["unlock_price"] == 600, str(quarto["unlock_price"]))

    # zera a carteira dele pra conferir a recusa por saldo
    db = _db()
    try:
        from app.models import WalletTransaction

        db.query(WalletTransaction).filter(WalletTransaction.user_id == ele.id).delete()
        economy.wallet_of(db, ele.id).balance = 0
        db.commit()
    finally:
        db.close()

    pobre = ele.post("/api/house/room/quarto/unlock")
    check("sem Corações, não abre", pobre.status_code == 400, pobre.text)
    check("e o quarto continua trancado", room_of(plan(ele), "quarto")["unlocked"] is False)

    grant(ele.id, 5000)
    antes = plan(ele)["balance"]
    abriu = ele.post("/api/house/room/quarto/unlock")
    check("com saldo, abre", abriu.status_code == 200, abriu.text)
    check("e cobra o preço exato", abriu.json()["balance"] == antes - 600, f"{antes} -> {abriu.json()['balance']}")
    check("o quarto ficou aberto", room_of(plan(ele), "quarto")["unlocked"] is True)
    check("e o outro também vê aberto", room_of(plan(ela), "quarto")["unlocked"] is True)

    de_novo = ele.post("/api/house/room/quarto/unlock")
    check("abrir o mesmo cômodo duas vezes é recusado", de_novo.status_code == 409, de_novo.text)
    check(
        "e não cobra de novo",
        plan(ele)["balance"] == antes - 600,
        str(plan(ele)["balance"]),
    )

    fantasma = ele.post("/api/house/room/porao/unlock")
    check("cômodo que não existe dá 404", fantasma.status_code == 404, fantasma.text)

    relatorio = _db()
    try:
        check("a carteira continua batendo com o extrato", economy.audit(relatorio, ele.id)["ok"])
    finally:
        relatorio.close()


# -------------------------------------------------------------------- posse
def _posse(check, section, ele):
    section("Casa — só entra na casa o que foi comprado")

    sala = room_of(plan(ele), "sala")
    negado = put(ele, "sala", sala["revision"], [item("house_sofa", 1, 1)])
    check("pôr um sofá que não é seu é recusado", negado.status_code == 403, negado.text)

    inventado = put(ele, "sala", sala["revision"], [item("house_trono_de_ouro", 0, 0)])
    check("item que não existe é recusado", inventado.status_code == 400, inventado.text)

    grant(ele.id, 6000)
    check("comprar o sofá funciona", buy(ele, "house_sofa").status_code == 200)

    sala = room_of(plan(ele), "sala")
    posto = put(ele, "sala", sala["revision"], [item("house_sofa", 1, 1)])
    check("com o sofá comprado, ele entra", posto.status_code == 200, posto.text)

    salvo = posto.json()["room"]["items"][0]
    # O tamanho NAO veio do app: a tela nem manda `w`/`d`. Se mandasse, um sofá
    # de 3x1 chegaria como 1x1 e caberia em qualquer buraco da casa.
    check("o tamanho do sofá vem do catálogo (3x1)", (salvo["w"], salvo["d"]) == (3, 1), str(salvo))
    check("e a forma do desenho também", salvo["shape"] == "sofa", salvo["shape"])
    check("a revisão subiu", posto.json()["room"]["revision"] == sala["revision"] + 1, posto.text)

    check("o sofá ficou salvo", len(room_of(plan(ele), "sala")["items"]) == 1)


def _encaixe(check, section, ele):
    section("Casa — o móvel tem que caber")

    sala = room_of(plan(ele), "sala")
    rev = sala["revision"]

    fora = put(ele, "sala", rev, [item("house_sofa", 8, 1)])
    check("sofá de 3 células passando da parede é recusado", fora.status_code == 400, fora.text)
    check("e a recusa explica o motivo", "cabe" in fora.json().get("detail", ""), fora.text)

    # girado, o mesmo sofa ocupa 1x3 — e passa a caber onde nao cabia
    girado = put(ele, "sala", rev, [item("house_sofa", 8, 1, 1)])
    check("girado, o mesmo sofá cabe", girado.status_code == 200, girado.text)
    salvo = girado.json()["room"]["items"][0]
    check("girar troca largura por profundidade", (salvo["w"], salvo["d"]) == (1, 3), str(salvo))

    rev = girado.json()["room"]["revision"]
    fundo = put(ele, "sala", rev, [item("house_sofa", 8, 6, 1)])
    check("girado, ele também não pode passar do fundo", fundo.status_code == 400, fundo.text)

    check("comprar a mesa funciona", buy(ele, "house_mesa").status_code == 200)
    rev = room_of(plan(ele), "sala")["revision"]
    empilhado = put(
        ele, "sala", rev, [item("house_sofa", 0, 0), item("house_mesa", 1, 0)]
    )
    check("móvel em cima de móvel é recusado", empilhado.status_code == 400, empilhado.text)
    check("e diz em cima de quem", "Sofá" in empilhado.json().get("detail", ""), empilhado.text)

    lado_a_lado = put(
        ele, "sala", rev, [item("house_sofa", 0, 0), item("house_mesa", 3, 2)]
    )
    check("encostados sem invadir, passa", lado_a_lado.status_code == 200, lado_a_lado.text)
    check("os dois ficaram", len(lado_a_lado.json()["room"]["items"]) == 2, lado_a_lado.text)

    bloqueou_porta = put(
        ele, "sala", lado_a_lado.json()["room"]["revision"],
        [item("house_sofa", 3, 0), item("house_mesa", 3, 2)],
    )
    check("móvel na passagem da porta é recusado", bloqueou_porta.status_code == 400, bloqueou_porta.text)
    check("e a recusa fala da porta", "porta" in bloqueou_porta.json().get("detail", ""), bloqueou_porta.text)


def _um_movel_um_lugar(check, section, ele):
    section("Casa — cada unidade comprada só ocupa UM lugar")

    rev = room_of(plan(ele), "sala")["revision"]
    dobrado = put(
        ele, "sala", rev, [item("house_sofa", 0, 0), item("house_sofa", 0, 3)]
    )
    check(
        "o mesmo sofá duas vezes no cômodo é recusado",
        dobrado.status_code == 403,
        dobrado.text,
    )
    check("e a recusa diz quantos vocês têm", "só têm 1" in dobrado.json().get("detail", ""), dobrado.text)

    check("comprar uma segunda unidade funciona", buy(ele, "house_sofa").status_code == 200)
    sala = room_of(plan(ele), "sala")
    dois = put(
        ele,
        "sala",
        sala["revision"],
        [item("house_sofa", 0, 0), item("house_sofa", 0, 3), item("house_mesa", 3, 2)],
    )
    check("duas unidades compradas podem ficar no mesmo cômodo", dois.status_code == 200, dois.text)

    # E a conta vale na CASA inteira, nao por comodo: as duas unidades ja estao
    # na sala, portanto uma terceira copia no quarto ainda seria duplicacao.
    quarto = room_of(plan(ele), "quarto")
    noutro = put(ele, "quarto", quarto["revision"], [item("house_sofa", 0, 0)])
    check(
        "não nasce uma terceira cópia grátis em outro cômodo",
        noutro.status_code == 403,
        noutro.text,
    )

    # Tirando UMA unidade da sala, exatamente uma fica livre pro quarto.
    rev = room_of(plan(ele), "sala")["revision"]
    tirou = put(ele, "sala", rev, [item("house_sofa", 0, 0), item("house_mesa", 3, 2)])
    check("tirar o sofá da sala funciona", tirou.status_code == 200, tirou.text)
    quarto = room_of(plan(ele), "quarto")
    mudou = put(ele, "quarto", quarto["revision"], [item("house_sofa", 0, 0)])
    check("e agora ele cabe no quarto", mudou.status_code == 200, mudou.text)
    check(
        "a sala ficou com uma unidade e a mesa",
        [i["code"] for i in room_of(plan(ele), "sala")["items"]] == ["house_sofa", "house_mesa"],
        str(room_of(plan(ele), "sala")["items"]),
    )

    trancado = put(ele, "cozinha", 1, [])
    check("cômodo trancado não aceita arrumação", trancado.status_code == 400, trancado.text)


def _acabamento(check, section, ele):
    section("Casa — piso e parede também se compram")

    sala = room_of(plan(ele), "sala")
    negado = put(ele, "sala", sala["revision"], [], floor="madeira")
    check("piso que não é seu é recusado", negado.status_code == 403, negado.text)

    negada = put(ele, "sala", sala["revision"], [], wall="rosa")
    check("parede que não é sua também", negada.status_code == 403, negada.text)

    check("comprar o piso de madeira funciona", buy(ele, "house_piso_madeira").status_code == 200)
    check("comprar a parede rosa funciona", buy(ele, "house_parede_rosa").status_code == 200)

    sala = room_of(plan(ele), "sala")
    trocou = put(ele, "sala", sala["revision"], sala["items"], floor="madeira", wall="rosa")
    check("comprados, os dois entram", trocou.status_code == 200, trocou.text)
    check("o piso mudou", trocou.json()["room"]["floor"] == "madeira", trocou.text)
    check("e a parede também", trocou.json()["room"]["wall"] == "rosa", trocou.text)

    disponivel = plan(ele)
    check("a lista de pisos mostra o que dá pra usar", "madeira" in disponivel["floors"], str(disponivel["floors"]))
    check("acabamento não aparece duplicado", len(disponivel["floors"]) == len(set(disponivel["floors"])), str(disponivel["floors"]))
    check("e não mostra o que não foi comprado", "ceramica" not in disponivel["floors"], str(disponivel["floors"]))

    check(
        "o catálogo do editor só traz o que vocês têm",
        {c["code"] for c in disponivel["catalog"]} == {"house_sofa", "house_mesa"},
        str([c["code"] for c in disponivel["catalog"]]),
    )
    check(
        "e traz o tamanho de cada um, pro editor não chutar",
        all("w" in c and "d" in c and "shape" in c for c in disponivel["catalog"]),
        str(disponivel["catalog"]),
    )


def _dentro_e_fora(check, section, ele):
    section("Casa — o quintal é área de fora")

    check("comprar a rede funciona", buy(ele, "house_rede").status_code == 200)
    check("comprar a geladeira funciona", buy(ele, "house_geladeira").status_code == 200)

    sala = room_of(plan(ele), "sala")
    dentro = put(ele, "sala", sala["revision"], sala["items"] + [item("house_rede", 6, 5)])
    check("rede de descanso dentro da sala é recusada", dentro.status_code == 400, dentro.text)

    quintal = room_of(plan(ele), "quintal")
    fora = put(ele, "quintal", quintal["revision"], [item("house_geladeira", 2, 2)])
    check("geladeira no meio do quintal é recusada", fora.status_code == 400, fora.text)

    quintal = room_of(plan(ele), "quintal")
    certo = put(ele, "quintal", quintal["revision"], [item("house_rede", 2, 2)])
    check("a rede no quintal passa", certo.status_code == 200, certo.text)
    check("e fica salva lá", len(room_of(plan(ele), "quintal")["items"]) == 1)

    sala = room_of(plan(ele), "sala")
    geladeira = put(ele, "sala", sala["revision"], sala["items"] + [item("house_geladeira", 7, 6)])
    check("a geladeira dentro de casa passa", geladeira.status_code == 200, geladeira.text)


def _sujeira_atrapalha(check, section, ele):
    section("Casa — sujeira do bichinho ocupa lugar")

    sujo = dirty_cell("quarto", 5, 5)
    quarto = room_of(plan(ele), "quarto")
    check("a sujeira aparece no cômodo", any(m["id"] == sujo for m in quarto["mess"]), str(quarto["mess"]))

    check("comprar a cadeira funciona", buy(ele, "house_cadeira").status_code == 200)
    quarto = room_of(plan(ele), "quarto")
    em_cima = put(ele, "quarto", quarto["revision"], quarto["items"] + [item("house_cadeira", 5, 5)])
    check("não dá pra tapar a sujeira com um móvel", em_cima.status_code == 400, em_cima.text)
    check("e a recusa manda limpar", "limpa" in em_cima.json().get("detail", "").lower(), em_cima.text)

    ele.post(f"/api/pet/mess/{sujo}/clean")
    quarto = room_of(plan(ele), "quarto")
    limpo = put(ele, "quarto", quarto["revision"], quarto["items"] + [item("house_cadeira", 5, 5)])
    check("depois de limpar, o móvel entra", limpo.status_code == 200, limpo.text)


def _dois_editando(check, section, ele, ela):
    section("Casa — os dois arrumando ao mesmo tempo")

    sala = room_of(plan(ele), "sala")
    rev = sala["revision"]

    dele = put(ele, "sala", rev, sala["items"])
    check("quem salvou primeiro passa", dele.status_code == 200, dele.text)

    # ela abriu a tela ANTES e ainda esta com a revisao velha na mao
    dela = put(ela, "sala", rev, [])
    check(
        "quem salvou com a revisão velha leva 409 em vez de apagar o do outro",
        dela.status_code == 409,
        dela.text,
    )
    check(
        "e o arranjo do primeiro continua lá",
        len(room_of(plan(ele), "sala")["items"]) == len(sala["items"]),
        str(room_of(plan(ele), "sala")["items"]),
    )

    # recarregando, ela consegue salvar
    fresca = room_of(plan(ela), "sala")
    agora = put(ela, "sala", fresca["revision"], fresca["items"])
    check("recarregando, ela salva normalmente", agora.status_code == 200, agora.text)

    registro = _db()
    try:
        layout = (
            registro.query(RoomLayout)
            .join(Room, Room.id == RoomLayout.room_id)
            .filter(Room.code == "sala")
            .first()
        )
        check("e fica registrado quem mexeu por último", layout.updated_by == ela.id, str(layout.updated_by))
    finally:
        registro.close()
