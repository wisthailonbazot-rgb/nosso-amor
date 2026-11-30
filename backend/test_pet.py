"""Bateria do bichinho.

Esta e a parte do app onde bug some sem ninguem ver: o bichinho continua com
uma cara plausivel na tela e so meses depois alguem percebe que ele nunca teve
fome de verdade, ou que a comida sumia sem alimentar.

O tempo aqui e simulado do jeito mais honesto possivel: em vez de trocar o
relogio do processo, o teste **empurra `last_decay_at` pra tras no banco**. E
exatamente o que acontece na vida real quando ninguem abre o app por dois dias,
e passa pelo mesmo caminho de codigo, sem nenhum atalho.

Chamado por `smoke_test.py`. Nao roda sozinho.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier

from app import economy, pet_care
from app.routers import pet as pet_router
from app.clock import utcnow
from app.db import SessionLocal
from app.models import DailyMission, HouseMess, Pet, PetInteraction, Room, RoomLayout, ShopItem, User


# ------------------------------------------------------------------ ferramentas
def _db():
    return SessionLocal()


def pet_row(db) -> Pet:
    return db.query(Pet).order_by(Pet.id).first()


def rewind(hours: float) -> None:
    """Finge que o app ficou `hours` horas fechado."""
    db = _db()
    try:
        pet = pet_row(db)
        pet.last_decay_at = (pet.last_decay_at or utcnow()).replace(tzinfo=None) - timedelta(
            hours=hours
        )
        db.commit()
    finally:
        db.close()


def set_stats(**values) -> None:
    """Poe o bichinho num estado exato pra examinar UMA regra por vez."""
    db = _db()
    try:
        pet = pet_row(db)
        for key, value in values.items():
            setattr(pet, key, value)
        pet.decay_residue = {}
        pet.mess_debt = 0.0
        pet.last_decay_at = utcnow().replace(tzinfo=None)
        db.commit()
    finally:
        db.close()


def clear_cooldowns() -> None:
    """Finge que as horas de descanso do brinquedo passaram.

    O descanso do brinquedo e contado contra o relogio de verdade, entao nao da
    pra simular ele empurrando `last_decay_at`. Zerar aqui e o equivalente a
    esperar — nao pula regra nenhuma do cuidado em si.
    """
    db = _db()
    try:
        pet = pet_row(db)
        pet.toy_cooldowns = {}
        pet.last_petted_at = None
        db.commit()
    finally:
        db.close()


def wipe_mess() -> None:
    db = _db()
    try:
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


def give_item(code: str, quantity: int = 1) -> None:
    """Compra pelo caminho normal seria mais lento; aqui o que importa e o pet."""
    from app.models import InventoryItem

    db = _db()
    try:
        item = db.query(ShopItem).filter(ShopItem.code == code).first()
        owner = None if item.category in ("pet", "house") else 1
        row = (
            db.query(InventoryItem)
            .filter(InventoryItem.item_id == item.id, InventoryItem.user_id.is_(None))
            .first()
        )
        if row is None:
            db.add(InventoryItem(user_id=owner, item_id=item.id, quantity=quantity))
        else:
            row.quantity += quantity
        db.commit()
    finally:
        db.close()


def stats_of(session) -> dict:
    return session.get("/api/pet").json()["pet"]["stats"]


# ==========================================================================
def run(check, section, Session, client):
    ele = Session(client, "ele", "senha123")
    ela = Session(client, "ela", "senha456")

    _escolha(check, section, ele, ela)
    _na_casa(check, section, ele, ela)
    _adocao_na_loja(check, section, ele, ela)
    _decaimento(check, section, ele)
    _residuo(check, section, ele)
    _castigo(check, section, ele)
    _sujeira(check, section, ele, ela)
    _doente(check, section, ele)
    _cuidados(check, section, ele)
    _brinquedo_e_carinho(check, section, ele)
    _acessorio(check, section, ele, ela)
    _jogo(check, section, ele)
    _niveis(check, section)
    _minijogos(check, section, ele, ela)
    _escovar_e_chamar(check, section, ele, ela)
    _soltar(check, section, ele, ela)
    _abandono_longo(check, section, ele)


# -------------------------------------------------------------------- escolha
def _escolha(check, section, ele, ela):
    section("Bichinho — escolher a espécie")

    antes = ele.get("/api/pet").json()["pet"]
    check("comeca sem bichinho escolhido", antes["chosen"] is False, str(antes["chosen"]))
    check("e o humor reflete isso", antes["mood"] == "novo", antes["mood"])
    for route in ("brush", "call"):
        check(f"{route} exige adoção", ele.post(f"/api/pet/{route}?pet_id={antes['id']}").status_code == 400)

    catalogo = ele.get("/api/pet/species").json()["species"]
    check("tem varias especies pra escolher", len(catalogo) >= 5, str(len(catalogo)))
    check(
        "cada especie mostra o ritmo antes da escolha",
        all(set(s["traits"]) >= {"hunger", "mess_rate"} for s in catalogo),
    )
    ritmos = {s["code"]: s["traits"]["hunger"] for s in catalogo}
    check(
        "as especies nao tem o mesmo ritmo (nao e so skin)",
        len(set(ritmos.values())) > 1,
        str(ritmos),
    )

    ruim = ele.post("/api/pet/choose", json={"species": "unicornio", "name": "X"})
    check("especie inventada e recusada", ruim.status_code == 400, ruim.text)

    escolhido = ele.post("/api/pet/choose", json={"species": "gato", "name": "Mingau"})
    check("escolheu o gato", escolhido.status_code == 200, escolhido.text)
    pet = escolhido.json()["pet"]
    check("nasce com nome", pet["name"] == "Mingau", pet["name"])
    check("nasce com tudo em 80", all(v == 80 for v in pet["stats"].values()), str(pet["stats"]))
    check("nasce filhote no nivel 1", pet["level"] == 1 and pet["stage"] == "filhote", str(pet))
    check("e o desenho recebe o crescimento em zero", pet["growth"] == 0.0, str(pet.get("growth")))
    check("nasce sem sujeira", pet["mess_count"] == 0, str(pet["mess_count"]))

    de_novo = ele.post("/api/pet/choose", json={"species": "cachorro", "name": "Outro"})
    check("trocar de especie e recusado", de_novo.status_code == 409, de_novo.text)

    dela = ela.get("/api/pet").json()["pet"]
    check("o bichinho e dos dois", dela["name"] == "Mingau", str(dela["name"]))

    renomeado = ele.patch("/api/pet", json={"name": "Mingau II"})
    check("renomear pode", renomeado.json()["pet"]["name"] == "Mingau II", renomeado.text)
    ele.patch("/api/pet", json={"name": "Mingau"})


def _na_casa(check, section, ele, ela):
    section("Bichinho — mora e circula pela casa")

    casa = ele.get("/api/house").json()
    check("a casa traz o bichinho para desenhar", casa["pet"]["chosen"] is True, str(casa["pet"]))
    check("ele começa em um cômodo aberto", casa["pet"]["room_code"] == "sala", str(casa["pet"]))

    mudou = ele.post("/api/pet/move", json={"room_code": "quintal"})
    check("dá para chamar o bichinho para outro cômodo", mudou.status_code == 200, mudou.text)
    check("o outro também vê onde ele está", ela.get("/api/house").json()["pet"]["room_code"] == "quintal")

    voltou = ele.post("/api/pet/move", json={"room_code": "sala"})
    check("ele volta para a sala", voltou.json()["pet"]["room_code"] == "sala", voltou.text)


def _adocao_na_loja(check, section, ele, ela):
    """Adotar MAIS UM bichinho.

    O comportamento mudou de proposito: antes `/adopt` trocava a especie do
    unico bichinho, mantendo nome e progressao. Agora cada licenca traz um
    bichinho NOVO, com a vida dele, e a troca entre eles e de graca.
    """
    section("Bichinho — mais de um na casa")

    negado = ele.post("/api/pet/adopt", json={"species": "cachorro"})
    check("não adota espécie que não comprou", negado.status_code == 403, negado.text)

    gato = ele.get("/api/pet").json()["pet"]
    check("por enquanto mora um só", len(ele.get("/api/pet").json()["pets"]) == 1)

    give_item("pet_especie_cachorro")
    adotado = ele.post("/api/pet/adopt", json={"species": "cachorro", "name": "Bidu"})
    check("a licença traz um bichinho novo", adotado.status_code == 200, adotado.text)
    novo_pet = adotado.json()["pet"]
    check("com espécie própria", novo_pet["species"] == "cachorro", adotado.text)
    check("com nome próprio", novo_pet["name"] == "Bidu", adotado.text)
    check("e é outro bichinho, não o mesmo", novo_pet["id"] != gato["id"], f"{novo_pet['id']} vs {gato['id']}")
    check("o novo já entra como ativo", ela.get("/api/pet").json()["pet"]["id"] == novo_pet["id"])

    lista = ele.get("/api/pet").json()["pets"]
    check("agora são dois na casa", len(lista) == 2, str(lista))
    check("só um está ativo", sum(1 for p in lista if p["active"]) == 1, str(lista))

    # o primeiro continua existindo, com a progressao dele intacta
    antigo = next(p for p in lista if p["id"] == gato["id"])
    check("o primeiro não foi apagado", antigo["species"] == gato["species"], str(antigo))
    check("nem perdeu o nome", antigo["name"] == gato["name"], str(antigo))

    # a licenca e consumida: uma compra, um bichinho
    de_novo = ele.post("/api/pet/adopt", json={"species": "cachorro"})
    check("a mesma licença não adota duas vezes", de_novo.status_code == 403, de_novo.text)

    # trocar de bichinho e de graca e nao apaga nada
    voltou = ela.post(f"/api/pet/{gato['id']}/select")
    check("dá para voltar pro primeiro", voltou.status_code == 200, voltou.text)
    check("e ele volta a ser o da tela", voltou.json()["pet"]["id"] == gato["id"], voltou.text)
    check("o outro também vê a troca", ele.get("/api/pet").json()["pet"]["id"] == gato["id"])
    check("bichinho que não existe é recusado", ela.post("/api/pet/9999/select").status_code == 404)

    # a casa mostra o ativo
    check("a casa acompanha o ativo", ele.get("/api/house").json()["pet"]["species"] == gato["species"])

    # ---------------------------------------------------------------------
    # A garantia que sustenta a feature: quem NAO esta na tela tambem envelhece.
    #
    # Se o inativo congelasse, trocar de bichinho seria o jeito de escapar da
    # fome — bastava deixar o faminto de lado e cuidar do outro. "O bichinho tem
    # que dar trabalho" e decisao travada, e ela precisa valer pros dois.
    db = _db()
    try:
        for p in db.query(Pet).all():
            p.last_decay_at = (p.last_decay_at or utcnow()).replace(tzinfo=None) - timedelta(hours=20)
        db.commit()
        antes = {p.id: p.hunger for p in db.query(Pet).all() if p.species}
    finally:
        db.close()

    ele.get("/api/pet")  # uma leitura qualquer faz o tempo passar pra todos

    db = _db()
    try:
        depois = {p.id: p.hunger for p in db.query(Pet).all() if p.species}
    finally:
        db.close()

    ativo_id = ele.get("/api/pet").json()["pet"]["id"]
    inativos = [i for i in depois if i != ativo_id]
    check(
        "o bichinho que está na tela sente fome",
        depois[ativo_id] < antes[ativo_id],
        f"{antes[ativo_id]} -> {depois[ativo_id]}",
    )
    check(
        "e o que NÃO está na tela também — trocar não congela ninguém",
        all(depois[i] < antes[i] for i in inativos),
        f"{ {i: (antes[i], depois[i]) for i in inativos} }",
    )


# ---------------------------------------------------------------- decaimento
def _decaimento(check, section, ele):
    section("Bichinho — fome e sujeira andam com o relógio")

    set_stats(hunger=100, happiness=100, energy=100, hygiene=100)
    wipe_mess()
    rewind(10)
    depois = stats_of(ele)

    # gato: fome 2.0 * 0.8 = 1.6/h -> 16 pontos em 10h
    check("10 horas fechado tiram a fome exata", depois["hunger"] == 84, str(depois))
    # 0,75/h dá 7,5 em 10h: cai 7 e a metade sobra guardada (ver `_residuo`)
    check("higiene do gato cai devagar (0,75/h)", depois["hygiene"] == 93, str(depois))
    # Energia e a excecao: alimentado, ele DESCANSA e ela sobe 1,5/h.
    check("alimentado, a energia se recupera sozinha", depois["energy"] == 100, str(depois))
    check("alegria do gato cai rápido (1,89/h)", depois["happiness"] == 82, str(depois))

    igual = stats_of(ele)
    check("ler de novo sem tempo passar nao decai duas vezes", igual == depois, str(igual))

    # relogio pra tras nao pode CURAR o bichinho
    rewind(-5)
    check("relógio pra trás não cura", stats_of(ele) == depois, str(stats_of(ele)))


def _residuo(check, section, ele):
    section("Bichinho — o pedaço menor que 1 ponto não pode sumir")

    # Este e o bug que a tela nunca denunciaria: a queda e fracionaria (1,6 ponto
    # por hora), o atributo e inteiro, e a tela le o bichinho o tempo todo. Sem
    # guardar a sobra, cada leitura truncaria o pedaco e o bichinho pararia de
    # ter fome — parecendo perfeitamente normal.
    set_stats(hunger=100, happiness=100, energy=100, hygiene=100)
    wipe_mess()
    for _ in range(60):
        rewind(1 / 60)  # um minuto de cada vez, 60 vezes
        ele.get("/api/pet")
    fatiado = stats_of(ele)["hunger"]

    set_stats(hunger=100, happiness=100, energy=100, hygiene=100)
    wipe_mess()
    rewind(1)
    inteiro = stats_of(ele)["hunger"]

    check(
        "60 leituras de 1 minuto caem igual a 1 leitura de 1 hora",
        fatiado == inteiro,
        f"fatiado={fatiado} inteiro={inteiro}",
    )
    check("e a queda de 1 hora nao e zero", inteiro < 100, str(inteiro))


def _castigo(check, section, ele):
    section("Bichinho — esquecer custa mais caro que só o tempo")

    set_stats(hunger=90, happiness=100, energy=100, hygiene=90)
    wipe_mess()
    rewind(10)
    bem_cuidado = stats_of(ele)["happiness"]

    set_stats(hunger=10, happiness=100, energy=100, hygiene=90)
    wipe_mess()
    rewind(10)
    com_fome = stats_of(ele)["happiness"]

    set_stats(hunger=90, happiness=100, energy=100, hygiene=10)
    wipe_mess()
    rewind(10)
    imundo = stats_of(ele)["happiness"]

    check(
        "com fome, a alegria cai mais rápido",
        com_fome < bem_cuidado,
        f"{com_fome} vs {bem_cuidado}",
    )
    check("sujo, também", imundo < bem_cuidado, f"{imundo} vs {bem_cuidado}")


# ---------------------------------------------------------------- sujeira
def _sujeira(check, section, ele, ela):
    section("Bichinho — ele suja a casa de verdade")

    set_stats(hunger=90, happiness=90, energy=90, hygiene=90)
    wipe_mess()
    rewind(20)
    corpo = ele.get("/api/pet").json()

    # gato: mess_rate 0,6 -> uma sujeira a cada 15h; 20h da 1
    check("20 horas sozinho já sujam a casa", corpo["pet"]["mess_count"] >= 1, str(corpo["pet"]["mess_count"]))
    check("a sujeira tem lugar (cômodo e célula)", all(
        m["room_code"] and m["col"] >= 0 and m["row"] >= 0 for m in corpo["pet"]["mess"]
    ), str(corpo["pet"]["mess"]))
    check(
        "e ela sujou o cômodo onde ele está",
        all(m["room_code"] == corpo["pet"]["room_code"] for m in corpo["pet"]["mess"]),
        str(corpo["pet"]["mess"]),
    )

    casa = ele.get("/api/house").json()
    sala = next(r for r in casa["rooms"] if r["code"] == "sala")
    check("a sujeira aparece na tela da casa", len(sala["mess"]) >= 1, str(sala["mess"]))

    # especie mais sujona suja mais no mesmo tempo
    db = _db()
    try:
        gato = pet_care.species_of(type("P", (), {"species": "gato"})())
        coelho = pet_care.species_of(type("P", (), {"species": "coelho"})())
    finally:
        db.close()
    check(
        "coelho suja mais que gato no mesmo tempo",
        coelho["mess_rate"] > gato["mess_rate"],
        f"{coelho['mess_rate']} vs {gato['mess_rate']}",
    )

    # limpar
    alvo = corpo["pet"]["mess"][0]
    antes_xp = corpo["pet"]["xp"]
    limpou = ela.post(f"/api/pet/mess/{alvo['id']}/clean")
    check("limpar funciona", limpou.status_code == 200, limpou.text)
    check(
        "limpar tira a sujeira da lista",
        all(m["id"] != alvo["id"] for m in limpou.json()["pet"]["mess"]),
        str(limpou.json()["pet"]["mess"]),
    )
    check("e dá experiência pra quem limpou", limpou.json()["pet"]["xp"] > antes_xp, limpou.text)

    de_novo = ela.post(f"/api/pet/mess/{alvo['id']}/clean")
    check("limpar a mesma sujeira duas vezes dá 404", de_novo.status_code == 404, de_novo.text)

    fantasma = ela.post("/api/pet/mess/999999/clean")
    check("limpar sujeira que não existe dá 404", fantasma.status_code == 404, fantasma.text)

    # sujeira demais incomoda o bichinho
    set_stats(hunger=90, happiness=100, energy=90, hygiene=90)
    wipe_mess()
    rewind(200)
    muita = ele.get("/api/pet").json()["pet"]
    check("sujeira acumulada tem teto", muita["mess_count"] <= pet_care.MESS_CAP, str(muita["mess_count"]))
    check(
        "com a casa imunda, o humor denuncia",
        muita["mood"] in ("incomodado", "faminto", "imundo", "triste", "doente"),
        muita["mood"],
    )
    wipe_mess()


# ---------------------------------------------------------------- doente
def _doente(check, section, ele):
    section("Bichinho — descuidar trava a progressão")

    give_item("pet_racao", 20)
    set_stats(hunger=2, happiness=50, energy=50, hygiene=50)
    wipe_mess()
    rewind(5)
    doente = ele.get("/api/pet").json()["pet"]
    check("fome zerada deixa ele doente", doente["sick"] is True, str(doente["stats"]))
    check("e o humor diz isso", doente["mood"] == "doente", doente["mood"])

    xp_antes = doente["xp"]
    comeu = ele.post("/api/pet/feed", json={"code": "pet_racao"})
    check("dá pra alimentar mesmo doente", comeu.status_code == 200, comeu.text)
    check("mas doente não ganha experiência", comeu.json()["pet"]["xp"] == xp_antes, comeu.text)

    # Sarar exige TUDO acima de 40, e não só a barriga: ração enche a fome mas
    # deixa a alegria no chão. O sushi levanta os dois — é o que fecha a conta.
    give_item("pet_sushi", 3)
    so_racao = ele.post("/api/pet/feed", json={"code": "pet_racao"}).json()["pet"]
    check(
        "encher só a barriga não cura",
        so_racao["sick"] is True,
        str(so_racao["stats"]),
    )
    ele.post("/api/pet/feed", json={"code": "pet_sushi"})
    curado = ele.get("/api/pet").json()["pet"]
    check(
        "com tudo acima de 40 ele sara",
        curado["sick"] is False,
        f"{curado['sick']} {curado['stats']}",
    )
    set_stats(hunger=50, happiness=60, energy=60, hygiene=60)
    depois = ele.post("/api/pet/feed", json={"code": "pet_racao"})
    check("e volta a ganhar experiência", depois.json()["pet"]["xp"] > xp_antes, depois.text)


# ---------------------------------------------------------------- cuidados
def _cuidados(check, section, ele):
    section("Bichinho — comida sai do inventário, e só quando serve")

    set_stats(hunger=40, happiness=60, energy=60, hygiene=40)
    wipe_mess()

    sem_ter = ele.post("/api/pet/feed", json={"code": "pet_bolo"})
    check("alimentar com o que não tem é recusado", sem_ter.status_code == 400, sem_ter.text)

    give_item("pet_racao", 2)
    antes = ele.get("/api/pet/items").json()["items"]
    tinha = next(i for i in antes if i["code"] == "pet_racao")["quantity"]

    comeu = ele.post("/api/pet/feed", json={"code": "pet_racao"})
    check("alimentar funciona", comeu.status_code == 200, comeu.text)
    # 40 e o efeito da racao no catalogo; partindo de 40 de fome, chega a 80.
    check("a ração enche a barriga", comeu.json()["pet"]["stats"]["hunger"] == 80, comeu.text)
    check("e rendeu experiência", comeu.json()["xp"] == pet_care.XP["feed"], comeu.text)

    agora = ele.get("/api/pet/items").json()["items"]
    tem = next(i for i in agora if i["code"] == "pet_racao")["quantity"]
    check("a ração saiu do inventário", tem == tinha - 1, f"{tinha} -> {tem}")

    # o caso feio: barriga cheia nao pode consumir o item a toa
    set_stats(hunger=100, happiness=60, energy=60, hygiene=40)
    cheio = ele.post("/api/pet/feed", json={"code": "pet_racao"})
    check("de barriga cheia ele recusa a comida", cheio.status_code == 400, cheio.text)
    sobrou = ele.get("/api/pet/items").json()["items"]
    check(
        "e a ração NÃO foi gasta",
        next(i for i in sobrou if i["code"] == "pet_racao")["quantity"] == tem,
        str(next(i for i in sobrou if i["code"] == "pet_racao")["quantity"]),
    )

    # banho
    give_item("pet_banho_kit", 2)
    set_stats(hunger=80, happiness=60, energy=60, hygiene=30)
    banho = ele.post("/api/pet/bathe", json={"code": "pet_banho_kit"})
    # o kit da 50 de higiene; de 30 chega a 80, e o teto e 100.
    check("banho limpa", banho.json()["pet"]["stats"]["hygiene"] == 80, banho.text)
    check("banho dá a experiência de banho", banho.json()["xp"] == pet_care.XP["bathe"], banho.text)

    set_stats(hunger=80, happiness=60, energy=60, hygiene=100)
    limpo = ele.post("/api/pet/bathe", json={"code": "pet_banho_kit"})
    check("bichinho limpo recusa o banho", limpo.status_code == 400, limpo.text)

    errado = ele.post("/api/pet/feed", json={"code": "pet_bolinha"})
    check("brinquedo não serve de comida", errado.status_code == 400, errado.text)
    nao_existe = ele.post("/api/pet/feed", json={"code": "house_sofa"})
    check("item de casa não serve de comida", nao_existe.status_code == 404, nao_existe.text)


def _brinquedo_e_carinho(check, section, ele):
    section("Bichinho — brincar cansa e o carinho tem hora")

    give_item("pet_bolinha", 1)
    set_stats(hunger=80, happiness=40, energy=80, hygiene=80)
    wipe_mess()

    brincou = ele.post("/api/pet/play", json={"code": "pet_bolinha"})
    check("brincar funciona", brincou.status_code == 200, brincou.text)
    check("a alegria subiu", brincou.json()["pet"]["stats"]["happiness"] == 55, brincou.text)
    check("e gastou energia", brincou.json()["pet"]["stats"]["energy"] == 72, brincou.text)

    itens = ele.get("/api/pet/items").json()["items"]
    bolinha = next(i for i in itens if i["code"] == "pet_bolinha")
    check("brinquedo não some do inventário", bolinha["quantity"] == 1, str(bolinha["quantity"]))
    check("mas fica em descanso", bolinha["ready"] is False, str(bolinha))

    logo = ele.post("/api/pet/play", json={"code": "pet_bolinha"})
    check("brincar de novo na hora é recusado", logo.status_code == 400, logo.text)

    # sem energia nao brinca
    set_stats(hunger=80, happiness=40, energy=3, hygiene=80)
    db = _db()
    try:
        pet = pet_row(db)
        pet.toy_cooldowns = {}
        db.commit()
    finally:
        db.close()
    sem_forca = ele.post("/api/pet/play", json={"code": "pet_bolinha"})
    check("sem energia ele não brinca", sem_forca.status_code == 400, sem_forca.text)

    sem_ter = ele.post("/api/pet/play", json={"code": "pet_varinha"})
    check("brinquedo que não é seu é recusado", sem_ter.status_code == 400, sem_ter.text)

    # carinho de graca, mas com hora marcada
    set_stats(hunger=80, happiness=50, energy=50, hygiene=80)
    db = _db()
    try:
        pet_row(db).last_petted_at = None
        db.commit()
    finally:
        db.close()

    carinho = ele.post("/api/pet/cuddle")
    check("carinho funciona", carinho.status_code == 200, carinho.text)
    check("e vale pouco (4 pontos)", carinho.json()["pet"]["stats"]["happiness"] == 54, carinho.text)

    outro = ele.post("/api/pet/cuddle")
    check(
        "carinho não é botão infinito — tem descanso",
        outro.status_code == 400,
        outro.text,
    )
    check("e a recusa explica quando volta", "min" in outro.json().get("detail", ""), outro.text)

    # ---- CUIDAR PAGA (26/08)
    #
    # Ate aqui o bichinho so tirava dinheiro do casal, e nenhuma das coisas que
    # se faz com ele de graca devolvia nada — cuidar era despesa e so o minigame
    # era renda. O carinho ja tinha descanso de 4 horas, entao ele e o lugar
    # certo pra uma renda por cuidar: a torneira ja esta fechada por um limite
    # que existe por outro motivo.
    check(
        "o carinho paga",
        carinho.json().get("coins") == pet_router.PREMIO_CARINHO,
        str(carinho.json().get("coins")),
    )
    # E paga UMA VEZ POR JANELA, nao por toque. Este e o mesmo cuidado do
    # `match_id` dos minijogos: se a chave de duplicidade fosse o instante, dois
    # toques no mesmo segundo pagariam duas vezes.
    saldo_antes = ele.get("/api/wallet").json()["balance"]
    db = _db()
    try:
        # volta o relogio do carinho, mas NAO o da janela: e o caso de dois
        # toques dentro da mesma janela de 4 horas.
        pet_row(db).last_petted_at = None
        db.commit()
    finally:
        db.close()
    de_novo = ele.post("/api/pet/cuddle")
    check("o carinho volta a ser aceito", de_novo.status_code == 200, de_novo.text)
    check(
        "mas nao paga duas vezes na mesma janela",
        de_novo.json().get("coins") == 0,
        str(de_novo.json().get("coins")),
    )
    check(
        "e o saldo confirma",
        ele.get("/api/wallet").json()["balance"] == saldo_antes,
        str(ele.get("/api/wallet").json()["balance"]),
    )


def _acessorio(check, section, ele, ela):
    section("Bichinho — acessório só se for de vocês")

    negado = ele.post("/api/pet/accessory", json={"code": "pet_chapeu"})
    check("vestir o que não comprou é recusado", negado.status_code == 403, negado.text)

    give_item("pet_chapeu", 1)
    vestiu = ele.post("/api/pet/accessory", json={"code": "pet_chapeu"})
    check("com o chapéu comprado, veste", vestiu.status_code == 200, vestiu.text)
    check(
        "e fica no lugar certo",
        vestiu.json()["pet"]["accessories"].get("head") == "pet_chapeu",
        str(vestiu.json()["pet"]["accessories"]),
    )

    dela = ela.get("/api/pet").json()["pet"]
    check("o outro vê o chapéu", dela["accessories"].get("head") == "pet_chapeu", str(dela["accessories"]))

    tirou = ele.post("/api/pet/accessory", json={"code": "pet_chapeu"})
    check("clicar de novo tira", tirou.json()["pet"]["accessories"].get("head") == "", tirou.text)

    nao_e = ele.post("/api/pet/accessory", json={"code": "pet_racao"})
    check("ração não é acessório", nao_e.status_code == 400, nao_e.text)


def _niveis(check, section):
    section("Bichinho — a conta do nível")

    check("0 de experiência é nível 1", pet_care.level_for(0) == 1)
    check("59 ainda é nível 1", pet_care.level_for(59) == 1)
    check("60 vira nível 2", pet_care.level_for(60) == 2)
    check("60+120 vira nível 3", pet_care.level_for(180) == 3)
    check("179 ainda é nível 2", pet_care.level_for(179) == 2)
    check("o nível tem teto", pet_care.level_for(10**6) == pet_care.MAX_LEVEL)

    passo = pet_care.level_progress(70)
    check("a barra mostra o que falta", passo == {"level": 2, "into": 10, "need": 120, "ratio": round(10 / 120, 3)}, str(passo))

    check("filhote até o 3", pet_care.stage_for(3) == "filhote")
    check("jovem a partir do 4", pet_care.stage_for(4) == "jovem")
    check("adulto a partir do 8", pet_care.stage_for(8) == "adulto")

    # a barra nunca pode passar do fim
    for xp in (0, 1, 59, 60, 61, 179, 180, 5000):
        p = pet_care.level_progress(xp)
        if p["need"] and not (0 <= p["into"] < p["need"]):
            check(f"barra coerente com {xp} de experiência", False, str(p))
            return
    check("a barra fecha certo em toda faixa de experiência", True)

    # ---------------------------------------------------------- crescimento
    # O estágio dá três degraus, e degrau serve pra ESCREVER "jovem" na tela.
    # Pro desenho não serve: o bichinho passaria a vida sem mudar e um dia
    # acordaria com outro corpo. `growth_of` é a mesma progressão como número
    # contínuo, e é ele que o motor de desenho usa pra interpolar a proporção.
    check("filhote recém-adotado começa em zero", pet_care.growth_of(0) == 0.0, str(pet_care.growth_of(0)))
    check("adulto chega em 1", pet_care.growth_of(10**6) == 1.0, str(pet_care.growth_of(10**6)))
    check(
        "e trava em 1 — proporção não passa do adulto",
        pet_care.growth_of(10**9) == 1.0,
        str(pet_care.growth_of(10**9)),
    )

    # Nunca pode andar pra trás: crescimento que diminui viraria o bichinho
    # encolhendo depois de um nível, e ninguém entenderia o motivo.
    anterior = -1.0
    monotono = True
    for xp in range(0, 3000, 17):
        atual = pet_care.growth_of(xp)
        if atual < anterior or not (0.0 <= atual <= 1.0):
            check(f"crescimento coerente com {xp} de experiência", False, f"{anterior} -> {atual}")
            monotono = False
            break
        anterior = atual
    if monotono:
        check("o crescimento só sobe, e sempre entre 0 e 1", True)

    # E cresce DENTRO do nível também: sem isso ele mudaria de corpo em pulos,
    # exatamente o defeito que o número contínuo veio resolver.
    check(
        "cresce também entre um nível e outro",
        pet_care.growth_of(30) > pet_care.growth_of(0),
        f"{pet_care.growth_of(0)} -> {pet_care.growth_of(30)}",
    )
    check(
        "o adulto do desenho bate com o adulto do texto",
        pet_care.growth_of(60 * 30) == 1.0
        and pet_care.stage_for(pet_care.level_for(60 * 30)) == "adulto",
        str(pet_care.growth_of(60 * 30)),
    )


def _escovar_e_chamar(check, section, ele, ela):
    section("Bichinho — escovar e chamar entre dois aparelhos")
    state = ele.get("/api/pet").json()
    pet_id = state["pet"]["id"]
    outro_id = next(p["id"] for p in state["pets"] if p["id"] != pet_id)
    brush = f"/api/pet/brush?pet_id={pet_id}"
    call = f"/api/pet/call?pet_id={pet_id}"
    for url in (brush, call):
        check("cuidado exige sessão", ele.client.post(url).status_code == 401)

    set_stats(hunger=80, happiness=75, energy=80, hygiene=100, sick=False)
    check("escova em pet limpo é recusada", ele.post(brush).status_code == 400)
    set_stats(hygiene=20)
    check("sujeira pesada exige banho", ele.post(brush).status_code == 400)
    for stat in ("energy", "hunger", "happiness", "hygiene"):
        values = dict.fromkeys(pet_care.STATS, 75)
        values[stat] = 10
        set_stats(**values)
        check(f"chamado respeita {stat}", ele.post(call).status_code == 400)
    set_stats(sick=True, hygiene=35)
    check("pet doente precisa de cuidado antes do chamado", ela.post(call).status_code == 400)
    set_stats(hunger=80, happiness=75, energy=80, hygiene=90, sick=False)

    before = ele.get("/api/pet").json()["pet"]
    check("recusas não iniciam descanso", all(not o["ready_at"] for o in before["care"].values()))
    check("ações exigem o alvo visto pela tela", ele.post("/api/pet/brush").status_code == 422)
    check("outro ativo não recebe o cuidado", ela.post(f"/api/pet/call?pet_id={outro_id}").status_code == 409)
    balances = [s.get("/api/wallet").json()["balance"] for s in (ele, ela)]
    with _db() as db:
        progress = db.query(DailyMission.id, DailyMission.progress).order_by(DailyMission.id).all()

    def simultaneous(route):
        barrier = Barrier(2)

        def send(session):
            barrier.wait(timeout=10)
            return session.post(route)

        with ThreadPoolExecutor(max_workers=2) as pool:
            return list(pool.map(send, (ele, ela)))

    for route, action in ((brush, "escovar"), (call, "chamar")):
        replies = simultaneous(route)
        codes = sorted(r.status_code for r in replies)
        check(f"só um {action} simultâneo é aceito e o outro vê o descanso", codes == [200, 409], str(codes))
        accepted = next(r.json() for r in replies if r.status_code == 200)
        expected = {"hygiene": 4} if action == "escovar" else {}
        check(f"efeito real de {action}", accepted["applied"] == expected and accepted["xp"] == 0)
        event = accepted["pet"]["interaction"]
        check(f"cena de {action} identificada", event["action"] == action and event["id"] > 0)
        reload = ela.get("/api/pet").json()["pet"]
        check(f"descanso de {action} compartilhado e persistido",
              reload["care"][action]["ready_at"] == accepted["pet"]["care"][action]["ready_at"]
              and bool(reload["care"][action]["ready_at"]))
        check("reabrir não repete a cena", "interaction" not in reload)
        with _db() as db:
            entries = db.query(PetInteraction).filter_by(pet_id=pet_id, action=action).all()
            check(f"um único registro de {action}", len(entries) == 1 and entries[0].id == event["id"])

    after = ela.get("/api/pet").json()["pet"]
    check("escovar e chamar não dão XP nem gastam energia", after["xp"] == before["xp"] and
          after["stats"] == {**before["stats"], "hygiene": 94})
    check("nenhuma carteira ganhou Corações", balances == [s.get("/api/wallet").json()["balance"] for s in (ele, ela)])
    with _db() as db:
        check("nenhuma missão avançou", progress == db.query(DailyMission.id, DailyMission.progress).order_by(DailyMission.id).all())
    ele.post(f"/api/pet/{outro_id}/select").raise_for_status()
    check("descansos independentes por bichinho", all(not o["ready_at"] for o in ela.get("/api/pet").json()["pet"]["care"].values()))
    check("gesto atrasado no pet que saiu é recusado", ela.post(brush).status_code == 409)
    carinhos = simultaneous(f"/api/pet/cuddle?pet_id={outro_id}")
    check("carinho simultâneo tem um único ganhador", sorted(r.status_code for r in carinhos) == [200, 400])
    rewarded = sum(s.get("/api/wallet").json()["balance"] for s in (ele, ela)) - sum(balances)
    check("o casal recebe apenas um prêmio de carinho", rewarded == pet_router.PREMIO_CARINHO)
    ele.post(f"/api/pet/{pet_id}/select").raise_for_status()
    set_stats(hygiene=98)
    check("trocar e voltar mantém os dois descansos", all(ela.post(url).status_code == 409 for url in (brush, call)))
    with _db() as db:
        for entry in db.query(PetInteraction).filter_by(pet_id=pet_id).filter(PetInteraction.action.in_(pet_care.CARE_INTERVAL)):
            entry.created_at -= pet_care.CARE_INTERVAL[entry.action] + timedelta(seconds=1)
        db.commit()
    check("depois do prazo o outro pode cuidar", all(ela.post(url).status_code == 200 for url in (brush, call)))
    check("escovação respeita o teto de higiene", ela.get("/api/pet").json()["pet"]["stats"]["hygiene"] == 100)


def _jogo(check, section, ele):
    section("Bichinho — jogo de pegar a bolinha")
    clear_cooldowns()
    set_stats(hunger=80, happiness=50, energy=80, hygiene=80)
    before = ele.get("/api/pet").json()["pet"]
    played = ele.post("/api/pet/game", json={"score": 9, "duration_ms": 12000})
    check("partida válida termina", played.status_code == 200, played.text)
    pet = played.json()["pet"]
    check("brincar aumenta alegria", pet["stats"]["happiness"] > before["stats"]["happiness"], str(pet["stats"]))
    check("e gasta energia", pet["stats"]["energy"] == before["stats"]["energy"] - 8, str(pet["stats"]))
    check("e rende experiência", pet["xp"] > before["xp"], str((before["xp"], pet["xp"])))
    repeated = ele.post("/api/pet/game", json={"score": 9, "duration_ms": 12000})
    check("dá pra jogar de novo na hora (o freio é a energia, não o relógio)",
          repeated.status_code == 200, repeated.text)
    impossible = ele.post("/api/pet/game", json={"score": 99, "duration_ms": 100})
    check("pontuação impossível é recusada", impossible.status_code == 422, impossible.text)
    clear_cooldowns()


def _minijogos(check, section, ele, ela):
    section("Bichinho — os minijogos e o prêmio que não é caça-níquel")

    from app.routers import pet as pet_router

    set_stats(hunger=90, happiness=40, energy=90, hygiene=90)
    wipe_mess()
    clear_cooldowns()

    inventado = ele.post("/api/pet/game", json={"game": "xadrez", "score": 3, "duration_ms": 9000})
    check("jogo que não existe é recusado", inventado.status_code == 400, inventado.text)

    batota = ele.post("/api/pet/game", json={"game": "bolinha", "score": 40, "duration_ms": 9000})
    check(
        "placar acima do teto do jogo é recusado",
        batota.status_code == 400,
        batota.text,
    )
    check(
        "e a recusa diz que é impossível",
        "impossível" in batota.json().get("detail", ""),
        batota.text,
    )

    # o mesmo 40 pontos é VÁLIDO na corrida, que tem teto maior
    saldo_antes = ele.get("/api/wallet").json()["balance"]
    corrida = ele.post("/api/pet/game", json={"game": "corrida", "score": 40, "duration_ms": 30000})
    check("a corrida aceita o placar dela", corrida.status_code == 200, corrida.text)
    check("e deixa o bichinho mais alegre", corrida.json()["applied"].get("happiness", 0) > 0, corrida.text)
    check("gastando energia", corrida.json()["pet"]["stats"]["energy"] < 90, corrida.text)
    pago = corrida.json()["coins"]
    check(
        "a partida paga, e o valor acompanha o placar",
        pago == pet_router.PREMIO_MAXIMO,
        f"{pago} (placar cheio devia pagar {pet_router.PREMIO_MAXIMO})",
    )
    check(
        "e caiu na carteira",
        ele.get("/api/wallet").json()["balance"] == saldo_antes + pago,
        str(ele.get("/api/wallet").json()["balance"]),
    )

    # ---- TODA partida paga; o que segura a repeticao e a energia
    saldo = ele.get("/api/wallet").json()["balance"]
    segunda = ele.post("/api/pet/game", json={"game": "corrida", "score": 40, "duration_ms": 30000})
    check("a segunda corrida seguida é aceita", segunda.status_code == 200, segunda.text)
    check("e paga de novo", segunda.json()["coins"] > 0, segunda.text)
    check(
        "o saldo subiu",
        ele.get("/api/wallet").json()["balance"] == saldo + segunda.json()["coins"],
        str(ele.get("/api/wallet").json()["balance"]),
    )

    # placar fraco paga menos: jogar BEM vale mais do que jogar MUITO
    fraquinha = ele.post("/api/pet/game", json={"game": "corrida", "score": 0, "duration_ms": 9000})
    check(
        "placar zero paga o mínimo, não o máximo",
        fraquinha.json()["coins"] == pet_router.PREMIO_MINIMO,
        fraquinha.text,
    )

    # ---- O FREIO: sem energia nao da pra jogar, e a recusa explica
    #
    # E este caso que substitui a antiga trava de "uma vez por dia". Sem ele o
    # jogo vira caca-niquel: bastaria repetir pra imprimir Coracao.
    set_stats(hunger=90, happiness=40, energy=2, hygiene=90)
    saldo_cansado = ele.get("/api/wallet").json()["balance"]
    fraco = ele.post("/api/pet/game", json={"game": "corrida", "score": 5, "duration_ms": 9000})
    check("cansado, ele não joga", fraco.status_code == 409, fraco.text)
    check("e a recusa diz que é cansaço", "cansado" in fraco.json().get("detail", ""), fraco.text)
    check(
        "e nada foi pago",
        ele.get("/api/wallet").json()["balance"] == saldo_cansado,
        str(ele.get("/api/wallet").json()["balance"]),
    )

    # descansado de novo, volta a jogar e a pagar
    set_stats(hunger=90, happiness=40, energy=90, hygiene=90)
    voltou = ele.post("/api/pet/game", json={"game": "corrida", "score": 20, "duration_ms": 20000})
    check("depois de descansar, volta a jogar", voltou.status_code == 200, voltou.text)
    check("e a pagar", voltou.json()["coins"] > 0, voltou.text)

    # a energia acaba de verdade jogando: e o teto natural da torneira
    set_stats(hunger=90, happiness=40, energy=100, hygiene=90)
    partidas = 0
    while partidas < 30:
        r = ele.post("/api/pet/game", json={"game": "corrida", "score": 20, "duration_ms": 20000})
        if r.status_code != 200:
            break
        partidas += 1
    check(
        "de 100 de energia saem poucas partidas (a torneira tem fim)",
        3 <= partidas <= 12,
        f"{partidas} partidas seguidas",
    )

    # o parceiro joga por conta propria
    set_stats(hunger=90, happiness=40, energy=90, hygiene=90)
    dela_antes = ela.get("/api/wallet").json()["balance"]
    dela = ela.post("/api/pet/game", json={"game": "corrida", "score": 20, "duration_ms": 20000})
    check("o outro também recebe pelo que jogou", dela.json()["coins"] > 0, dela.text)
    check(
        "na carteira dele",
        ela.get("/api/wallet").json()["balance"] == dela_antes + dela.json()["coins"],
        str(ela.get("/api/wallet").json()["balance"]),
    )

    relatorio = _db()
    try:
        check("a carteira continua batendo com o extrato", economy.audit(relatorio, ele.id)["ok"])
    finally:
        relatorio.close()


def _soltar(check, section, ele, ela):
    """Dispensar um bichinho — o desfazer que faltava.

    Cada licenca de especie traz um bichinho NOVO, entao comprar a segunda
    licenca de gato deixa dois gatos na fila pra sempre. Sem esta rota nao havia
    saida nenhuma, e foi o que aconteceu com o dono.
    """
    section("Bichinho — dispensar")

    # garante pelo menos dois: adota um pela loja
    antes = ele.get("/api/pet").json()
    if len(antes.get("pets") or []) < 2:
        ele.post("/api/shop/buy", json={"code": "pet_especie_capivara", "quantity": 1})
        ele.post("/api/pet/adopt", json={"species": "capivara"})
        antes = ele.get("/api/pet").json()

    lista = antes["pets"]
    check("ha mais de um bichinho pra este caso", len(lista) >= 2, str(len(lista)))
    ativo = antes["pet"]["id"]
    outro = next(p for p in lista if p["id"] != ativo)

    fantasma = ele.post("/api/pet/999999/soltar")
    check("soltar bichinho que nao existe da 404", fantasma.status_code == 404, fantasma.text)

    solto = ele.post(f"/api/pet/{outro['id']}/soltar")
    check("dispensar um inativo funciona", solto.status_code == 200, solto.text)
    depois = ele.get("/api/pet").json()
    check(
        "ele sai da fila",
        all(p["id"] != outro["id"] for p in depois["pets"]),
        str([p["id"] for p in depois["pets"]]),
    )
    check("e o ativo continua o mesmo", depois["pet"]["id"] == ativo, str(depois["pet"]["id"]))
    check("o outro tambem ve a fila menor", len(ela.get("/api/pet").json()["pets"]) == len(depois["pets"]))

    # soltar o ATIVO passa a vez pro proximo, em vez de deixar a casa sem dono
    if len(depois["pets"]) >= 2:
        soltou_ativo = ele.post(f"/api/pet/{depois['pet']['id']}/soltar")
        check("dispensar o ativo funciona", soltou_ativo.status_code == 200, soltou_ativo.text)
        agora = ele.get("/api/pet").json()
        check(
            "e algum outro assume a tela (a casa nao fica sem dono)",
            agora["pet"]["id"] != depois["pet"]["id"] and agora["pet"]["chosen"],
            str(agora["pet"]["id"]),
        )

    # o ultimo nao vai embora
    while len(ele.get("/api/pet").json()["pets"]) > 1:
        atual = ele.get("/api/pet").json()
        alvo = next(p for p in atual["pets"] if p["id"] != atual["pet"]["id"])
        ele.post(f"/api/pet/{alvo['id']}/soltar")
    sozinho = ele.get("/api/pet").json()
    ultimo = ele.post(f"/api/pet/{sozinho['pet']['id']}/soltar")
    check("dispensar o ULTIMO e recusado", ultimo.status_code == 400, ultimo.text)
    check(
        "e a recusa explica",
        "único" in ultimo.json().get("detail", ""),
        ultimo.text,
    )
    check(
        "ele continua la",
        len(ele.get("/api/pet").json()["pets"]) == 1,
        str(ele.get("/api/pet").json()["pets"]),
    )


def _abandono_longo(check, section, ele):
    section("Bichinho — 30 dias esquecido")

    set_stats(hunger=100, happiness=100, energy=100, hygiene=100)
    wipe_mess()
    rewind(24 * 30)
    largado = ele.get("/api/pet").json()["pet"]

    check("um mês largado zera tudo", all(v == 0 for v in largado["stats"].values()), str(largado["stats"]))
    check("e ele fica doente", largado["sick"] is True, str(largado["sick"]))
    check(
        "a sujeira não explode em centenas",
        largado["mess_count"] <= pet_care.MESS_CAP,
        str(largado["mess_count"]),
    )

    check("e a energia acaba junto com a fome", largado["stats"]["energy"] == 0, str(largado["stats"]))

    # E da pra recuperar SO com o que o jogo oferece: nao existe estado sem
    # volta. Este bloco e a prova disso — se um dia alguem mexer nas taxas e
    # criar um beco sem saida, e aqui que vai aparecer.
    give_item("pet_sushi", 12)
    give_item("pet_banho_kit", 12)
    # O caminho e o que um dono faria mesmo: limpa, alimenta, deixa descansar
    # (a energia so volta com o tempo) e brinca — brincar e o que levanta a
    # alegria de verdade, porque comida sozinha nao da conta do buraco.
    for _ in range(8):
        for m in ele.get("/api/pet").json()["pet"]["mess"]:
            ele.post(f"/api/pet/mess/{m['id']}/clean")
        ele.post("/api/pet/feed", json={"code": "pet_sushi"})
        ele.post("/api/pet/bathe", json={"code": "pet_banho_kit"})
        clear_cooldowns()
        ele.post("/api/pet/play", json={"code": "pet_bolinha"})
        ele.post("/api/pet/cuddle")
        rewind(10)  # descanso: e assim que a energia volta
        ele.get("/api/pet")
    for m in ele.get("/api/pet").json()["pet"]["mess"]:
        ele.post(f"/api/pet/mess/{m['id']}/clean")
    recuperado = ele.get("/api/pet").json()["pet"]
    check(
        "cuidando, ele volta — não existe estado sem volta",
        recuperado["sick"] is False,
        str(recuperado["stats"]),
    )
    check("e a casa fica limpa", recuperado["mess_count"] == 0, str(recuperado["mess_count"]))

    registros = _db()
    try:
        total = registros.query(PetInteraction).count()
        check("todo cuidado ficou registrado", total > 10, str(total))
    finally:
        registros.close()

    set_stats(hunger=80, happiness=80, energy=80, hygiene=80)
    wipe_mess()
