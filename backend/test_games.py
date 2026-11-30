"""Bateria dos jogos que não são do bichinho: memória e batalha naval.

O caso que mais importa aqui não é nenhuma regra do jogo: é o **vazamento**. Na
batalha naval, se a resposta da API trouxer a posição dos navios do outro, o
jogo acabou — não adianta esconder na tela, porque quem quiser abrir o painel do
navegador ganha toda partida. Por isso existe um caso que varre a resposta
inteira, convertida em texto, atrás das casas dos navios do adversário.

O resto cobre o que um app adulterado tentaria: atirar fora da vez, atirar duas
vezes na mesma casa, mandar frota fora do tabuleiro, empilhar navios e ganhar
Coração mais de uma vez por dia.

Chamado por `smoke_test.py`.
"""

from __future__ import annotations

import json

from app.db import SessionLocal
from app.models import MinigameMatch
# Os premios sao lidos do modulo, e nao copiados: numero cravado aqui vira um
# teste que reprova o reajuste de economia em vez de conferir a regra.
from app.routers import games as games_router


def limpar():
    db = SessionLocal()
    try:
        db.query(MinigameMatch).delete()
        db.commit()
    finally:
        db.close()


# Uma frota válida: 4, 3, 3, 2 casas, sem encostar uma na outra.
FROTA_OK = [
    {"linha": 0, "coluna": 0, "tamanho": 4, "horizontal": True},
    {"linha": 2, "coluna": 0, "tamanho": 3, "horizontal": True},
    {"linha": 4, "coluna": 0, "tamanho": 3, "horizontal": True},
    {"linha": 6, "coluna": 0, "tamanho": 2, "horizontal": True},
]
# A do outro, em colunas diferentes, pra os dois testes não se confundirem.
FROTA_OK_2 = [
    {"linha": 0, "coluna": 4, "tamanho": 4, "horizontal": False},
    {"linha": 0, "coluna": 6, "tamanho": 3, "horizontal": False},
    {"linha": 4, "coluna": 6, "tamanho": 3, "horizontal": False},
    {"linha": 5, "coluna": 4, "tamanho": 2, "horizontal": False},
]


def casas_de(navios):
    saida = []
    for n in navios:
        for i in range(n["tamanho"]):
            if n["horizontal"]:
                saida.append([n["linha"], n["coluna"] + i])
            else:
                saida.append([n["linha"] + i, n["coluna"]])
    return saida


def run(check, section, Session, client):
    ele = Session(client, "ele", "senha123")
    ela = Session(client, "ela", "senha456")

    # ------------------------------------------------------------- memória
    section("Jogos — memória: o tabuleiro é o mesmo pros dois")
    limpar()
    dele = ele.get("/api/games/memoria").json()
    dela = ela.get("/api/games/memoria").json()
    check("o tabuleiro do dia é idêntico nos dois celulares", dele["cartas"] == dela["cartas"])
    check("são 8 pares, 16 cartas", len(dele["cartas"]) == 16, str(len(dele["cartas"])))
    contagem = {}
    for carta in dele["cartas"]:
        contagem[carta] = contagem.get(carta, 0) + 1
    check("cada carta aparece exatamente duas vezes", set(contagem.values()) == {2}, str(contagem))
    check("são 8 assuntos diferentes", len(contagem) == 8, str(len(contagem)))

    section("Jogos — memória: placar e prêmio")
    impossivel = ele.post("/api/games/memoria/fim", json={"tentativas": 3, "duration_ms": 20000})
    check("menos tentativas do que pares é recusado", impossivel.status_code == 422, impossivel.text)
    primeira = ele.post("/api/games/memoria/fim", json={"tentativas": 14, "duration_ms": 41000}).json()
    check("a primeira do dia paga", primeira["coins"] == games_router.PREMIO_MEMORIA,
          str(primeira["coins"]))
    segunda = ele.post("/api/games/memoria/fim", json={"tentativas": 9, "duration_ms": 30000}).json()
    # Toda partida paga alguma coisa — jogo que nao rende ninguem repete. O que
    # muda e o VALOR: a primeira do dia vale o cheio, as seguintes o consolo.
    # Sem isso viraria torneira aberta, porque a memoria nao gasta energia de
    # bichinho nenhum e da pra repetir a vontade.
    check("a segunda do dia ainda paga", segunda["coins"] > 0, str(segunda["coins"]))
    check("mas paga menos que a primeira", segunda["coins"] < primeira["coins"],
          f"{segunda['coins']} vs {primeira['coins']}")
    ela.post("/api/games/memoria/fim", json={"tentativas": 11, "duration_ms": 25000})
    lista = ele.get("/api/games/memoria").json()["melhores"]
    check("os dois aparecem na lista do dia", len(lista) == 2, str(lista))
    check("o melhor de cada um é o de menos tentativas", lista[0]["tentativas"] == 9, str(lista))
    check("e a lista sai em ordem", lista[0]["tentativas"] <= lista[1]["tentativas"], str(lista))

    # -------------------------------------------------------- batalha naval
    section("Jogos — naval: abrir a partida")
    limpar()
    aberta = ele.post("/api/games/naval/nova").json()["partida"]
    check("a partida nasce esperando as frotas", aberta["status"] == "waiting", str(aberta["status"]))
    check("quem abriu é o p1", aberta["lado"] == "p1")
    de_novo = ela.post("/api/games/naval/nova").json()["partida"]
    check(
        "o outro entra na MESMA partida, não abre uma segunda",
        de_novo["id"] == aberta["id"],
        f"{de_novo['id']} vs {aberta['id']}",
    )
    check("e entra pelo outro lado", de_novo["lado"] == "p2")
    pid = aberta["id"]

    section("Jogos — naval: frota inventada é recusada")
    fora = ele.post(
        f"/api/games/naval/{pid}/frota",
        json={"navios": [{"linha": 0, "coluna": 6, "tamanho": 4, "horizontal": True},
                         {"linha": 2, "coluna": 0, "tamanho": 3, "horizontal": True},
                         {"linha": 4, "coluna": 0, "tamanho": 3, "horizontal": True},
                         {"linha": 6, "coluna": 0, "tamanho": 2, "horizontal": True}]},
    )
    check("navio saindo do tabuleiro é recusado", fora.status_code == 400, fora.text)
    empilhado = ele.post(
        f"/api/games/naval/{pid}/frota",
        json={"navios": [{"linha": 0, "coluna": 0, "tamanho": 4, "horizontal": True},
                         {"linha": 0, "coluna": 0, "tamanho": 3, "horizontal": True},
                         {"linha": 4, "coluna": 0, "tamanho": 3, "horizontal": True},
                         {"linha": 6, "coluna": 0, "tamanho": 2, "horizontal": True}]},
    )
    check("dois navios na mesma casa é recusado", empilhado.status_code == 400, empilhado.text)
    fraca = ele.post(
        f"/api/games/naval/{pid}/frota",
        json={"navios": [{"linha": 0, "coluna": 0, "tamanho": 2, "horizontal": True},
                         {"linha": 2, "coluna": 0, "tamanho": 2, "horizontal": True},
                         {"linha": 4, "coluna": 0, "tamanho": 2, "horizontal": True},
                         {"linha": 6, "coluna": 0, "tamanho": 2, "horizontal": True}]},
    )
    check("frota com os tamanhos errados é recusada", fraca.status_code == 400, fraca.text)

    section("Jogos — naval: começar")
    p1 = ele.post(f"/api/games/naval/{pid}/frota", json={"navios": FROTA_OK}).json()["partida"]
    check("com uma frota só, a partida ainda não começou", p1["status"] == "waiting")
    check("mas ele já está pronto", p1["lado_pronto"] is True)
    cedo = ele.post(f"/api/games/naval/{pid}/tiro", json={"linha": 0, "coluna": 0})
    check("atirar antes de começar é recusado", cedo.status_code == 409, cedo.text)
    repetida = ele.post(f"/api/games/naval/{pid}/frota", json={"navios": FROTA_OK})
    check("posicionar a frota duas vezes é recusado", repetida.status_code == 409, repetida.text)

    p2 = ela.post(f"/api/games/naval/{pid}/frota", json={"navios": FROTA_OK_2}).json()["partida"]
    check("com as duas frotas, a partida começa", p2["status"] == "in_progress")
    check("quem abriu joga primeiro", p2["sua_vez"] is False)
    check("e o outro vê que é a vez dele", ele.get("/api/games/naval").json()["partida"]["sua_vez"] is True)

    section("Jogos — naval: o tabuleiro do outro NÃO sai do servidor")
    # Este é o caso que decide o jogo. A resposta inteira vira texto e as casas
    # dos navios dela são procuradas lá dentro. Esconder na tela nao esconde
    # nada: quem abrir o painel do navegador leria a resposta e ganharia sempre.
    vista_dele = ele.get("/api/games/naval").json()
    texto = json.dumps(vista_dele, sort_keys=True)
    vazou = [c for c in casas_de(FROTA_OK_2) if json.dumps(c) in texto]
    check(
        "nenhuma casa dos navios dela aparece na resposta dele",
        not vazou,
        f"vazaram {vazou}",
    )
    check(
        "e as casas dos navios DELE aparecem (é o tabuleiro dele)",
        json.dumps(casas_de(FROTA_OK)[0]) in texto,
    )
    # A revelação da frota do outro nasceu em 30/08 pra tela de fim, e é a ÚNICA
    # exceção à regra acima. Ela vale só com a partida acabada, quando não há
    # mais tiro pra dar. Com a partida correndo tem que vir vazia — e a varredura
    # de cima já pegaria o vazamento, mas o caso explícito diz o PORQUÊ, que uma
    # varredura genérica não diz.
    check(
        "e a revelação da frota dele vem vazia enquanto a partida corre",
        vista_dele["partida"]["revelacao"] is None,
        str(vista_dele["partida"]["revelacao"]),
    )

    section("Jogos — naval: a vez e os tiros")
    fora_da_vez = ela.post(f"/api/games/naval/{pid}/tiro", json={"linha": 5, "coluna": 5})
    check("atirar fora da vez é recusado", fora_da_vez.status_code == 409, fora_da_vez.text)

    # Casa vazia no tabuleiro dela: coluna 0 está livre (a frota dela está em 4 e 6).
    erro = ele.post(f"/api/games/naval/{pid}/tiro", json={"linha": 7, "coluna": 0}).json()
    check("tiro na água não acerta", erro["acertou"] is False, str(erro))
    check("e passa a vez", erro["partida"]["sua_vez"] is False, str(erro["partida"]["sua_vez"]))

    ela.post(f"/api/games/naval/{pid}/tiro", json={"linha": 7, "coluna": 7})  # água, devolve a vez
    acerto = ele.post(f"/api/games/naval/{pid}/tiro", json={"linha": 0, "coluna": 4}).json()
    check("tiro em cima do navio acerta", acerto["acertou"] is True, str(acerto))
    check("quem acerta continua jogando", acerto["partida"]["sua_vez"] is True)
    repetido = ele.post(f"/api/games/naval/{pid}/tiro", json={"linha": 0, "coluna": 4})
    check("atirar duas vezes na mesma casa é recusado", repetido.status_code == 409, repetido.text)

    check(
        "o tiro que acertou aparece na vista dele, marcado",
        any(t["acertou"] for t in acerto["partida"]["meus_tiros"]),
        str(acerto["partida"]["meus_tiros"]),
    )
    check(
        "e ela vê o tiro que levou no tabuleiro dela",
        {"linha": 0, "coluna": 4}
        in ela.get("/api/games/naval").json()["partida"]["meu_tabuleiro"]["tiros_recebidos"],
    )

    # ---- A REVISAO, que e o que impede a tela de voltar atras (26/08)
    #
    # Toda jogada tem duas respostas viajando ao mesmo tempo: a do POST do tiro
    # e a do GET que o evento de tempo real dispara nos dois lados. Voltando
    # fora de ordem — e numa rede de celular isso acontece —, a mais velha
    # sobrescrevia a mais nova e o tabuleiro piscava pra tras. A tela agora so
    # aplica vista com revisao MAIOR, e pra isso ela precisa deste numero.
    rev_dele = acerto["partida"].get("revision")
    rev_dela = ela.get("/api/games/naval").json()["partida"].get("revision")
    check("a vista carrega a revisao da partida", isinstance(rev_dele, int), str(rev_dele))
    check("e os dois lados enxergam a MESMA revisao", rev_dele == rev_dela,
          f"{rev_dele} vs {rev_dela}")
    # Que ela SOBE a cada jogada e conferido logo abaixo, no fim da partida: a
    # varredura ate afundar tudo passa por varios tiros, e a revisao do ultimo
    # tem que ser maior que a daqui. Tentar atirar fora de hora so pra medir
    # daria 409, porque acertar mantem a vez — e a regra do jogo manda mais que
    # a conveniencia do teste.

    section("Jogos — naval: afundar e vencer")
    # Ele acerta tudo o que falta da frota dela. Como acertar mantém a vez, dá
    # pra varrer sem passar a bola — que é justamente a regra sendo exercitada.
    restantes = [c for c in casas_de(FROTA_OK_2) if c != [0, 4]]
    ultimo = None
    for linha, coluna in restantes:
        ultimo = ele.post(f"/api/games/naval/{pid}/tiro", json={"linha": linha, "coluna": coluna}).json()
    check("afundar o último navio encerra a partida", ultimo["venceu"] is True, str(ultimo["venceu"]))
    check("com vencedor registrado", ultimo["partida"]["vencedor_id"] == ele.id)
    check("a vitória do dia paga", ultimo["coins"] == games_router.PREMIO_NAVAL, str(ultimo["coins"]))
    check("e ninguém tem mais vez", ultimo["partida"]["sua_vez"] is False)
    check(
        "e a revisão subiu com as jogadas do caminho",
        ultimo["partida"]["revision"] > rev_dele,
        f'{ultimo["partida"]["revision"]} <= {rev_dele}',
    )
    depois = ele.post(f"/api/games/naval/{pid}/tiro", json={"linha": 1, "coluna": 1})
    check("atirar em partida acabada é recusado", depois.status_code == 409, depois.text)

    # ------------------------------------------------- A TELA DE FIM EXISTE
    #
    # Este bloco inteiro nasceu de um defeito medido em 30/08: a tela de fim
    # estava escrita e era INALCANÇÁVEL. `GET /naval` filtrava
    # `status != "finished"`, então no instante do último tiro a partida
    # deixava de existir pros dois apps — quem ganhou via o resultado por uma
    # fração de segundo (o evento de tempo real manda o app buscar de novo, e a
    # busca voltava vazia), e quem PERDEU nunca via nada: a resposta do POST é
    # de quem atirou, e o único caminho dele era o evento.
    #
    # Por isso os dois lados são conferidos aqui, e o do PERDEDOR é o que
    # importa — era o único que não tinha caminho nenhum até a notícia.
    section("Jogos — naval: os DOIS veem quem ganhou")
    visto_vencedor = ele.get("/api/games/naval").json()["partida"]
    check("quem venceu continua vendo a partida depois do fim",
          visto_vencedor is not None)
    check("e ela diz que ele venceu", visto_vencedor["sou_o_vencedor"] is True)
    check("com o prêmio gravado na partida, não só na resposta do tiro",
          visto_vencedor["premio_ganho"] == games_router.PREMIO_NAVAL,
          str(visto_vencedor["premio_ganho"]))
    visto_perdedor = ela.get("/api/games/naval").json()["partida"]
    check("QUEM PERDEU também recebe a partida terminada", visto_perdedor is not None)
    check("e ela diz que ele NÃO venceu", visto_perdedor["sou_o_vencedor"] is False)
    check("quem perdeu não ganha prêmio nenhum", visto_perdedor["premio_ganho"] == 0,
          str(visto_perdedor["premio_ganho"]))
    check("e os dois concordam sobre quem ganhou",
          visto_perdedor["vencedor_id"] == visto_vencedor["vencedor_id"] == ele.id)

    section("Jogos — naval: a frota só é revelada depois do fim")
    check("acabou: o mapa dele vem junto", len(visto_perdedor["revelacao"] or []) == len(FROTA_OK),
          str(visto_perdedor["revelacao"]))
    check("e é a frota DELE mesmo",
          sorted(casas_de(FROTA_OK)) == sorted(
              [c for n in visto_perdedor["revelacao"] for c in n["casas"]]),
          str(visto_perdedor["revelacao"]))

    section("Jogos — naval: fechar é por LADO, não pelos dois")
    # Um "fechar" que valesse pros dois apagaria o resultado da tela de quem
    # ainda não tinha olhado — que é o defeito original voltando por outra porta.
    ele.post(f"/api/games/naval/{pid}/visto")
    check("quem fechou não vê mais a partida", ele.get("/api/games/naval").json()["partida"] is None)
    check("mas o OUTRO continua vendo o resultado",
          ela.get("/api/games/naval").json()["partida"] is not None)
    ela.post(f"/api/games/naval/{pid}/visto")
    check("os dois fecharam: aí sim sai da tela",
          ela.get("/api/games/naval").json()["partida"] is None)

    section("Jogos — naval: a segunda vitória do dia não paga de novo")
    outra = ele.post("/api/games/naval/nova").json()["partida"]
    check("uma partida acabada não bloqueia a próxima", outra["id"] != pid, str(outra["id"]))
    ele.post(f"/api/games/naval/{outra['id']}/frota", json={"navios": FROTA_OK})
    ela.post(f"/api/games/naval/{outra['id']}/frota", json={"navios": FROTA_OK_2})
    fim = None
    for linha, coluna in casas_de(FROTA_OK_2):
        fim = ele.post(f"/api/games/naval/{outra['id']}/tiro", json={"linha": linha, "coluna": coluna}).json()
    check("venceu de novo", fim["venceu"] is True)
    check("a segunda vitória do dia ainda paga", fim["coins"] > 0, str(fim["coins"]))
    check(
        "mas paga menos que a primeira do dia",
        fim["coins"] < 15,
        str(fim["coins"]),
    )

    section("Jogos — naval: a revanche não rouba o resultado de quem não leu")
    # O outro toca "Revanche" enquanto este ainda está lendo o fim da partida. A
    # partida nova é mais recente, e sem a ordem certa em `naval_atual` ela
    # passaria na frente — o resultado sumiria da tela sem ser lido, que é
    # exatamente o defeito de origem, por outra porta.
    limpar()
    quarta = ele.post("/api/games/naval/nova").json()["partida"]
    ele.post(f"/api/games/naval/{quarta['id']}/frota", json={"navios": FROTA_OK})
    ela.post(f"/api/games/naval/{quarta['id']}/frota", json={"navios": FROTA_OK_2})
    for linha, coluna in casas_de(FROTA_OK_2):
        ele.post(f"/api/games/naval/{quarta['id']}/tiro", json={"linha": linha, "coluna": coluna})
    revanche = ele.post("/api/games/naval/nova").json()["partida"]
    check("quem tocou Revanche já leu, e cai na partida nova",
          ele.get("/api/games/naval").json()["partida"]["id"] == revanche["id"])
    pendente = ela.get("/api/games/naval").json()["partida"]
    check("mas quem ainda não leu vê o RESULTADO, e não a revanche",
          pendente["id"] == quarta["id"], f'{pendente["id"]} vs {quarta["id"]}')
    check("e ele diz que ela perdeu", pendente["sou_o_vencedor"] is False)
    ela.post(f"/api/games/naval/{quarta['id']}/visto")
    check("depois de fechar, ela cai na revanche que estava esperando",
          ela.get("/api/games/naval").json()["partida"]["id"] == revanche["id"])
    ele.post(f"/api/games/naval/{revanche['id']}/desistir")

    section("Jogos — naval: desistir")
    limpar()
    terceira = ele.post("/api/games/naval/nova").json()["partida"]
    ele.post(f"/api/games/naval/{terceira['id']}/frota", json={"navios": FROTA_OK})
    ela.post(f"/api/games/naval/{terceira['id']}/frota", json={"navios": FROTA_OK_2})
    largou = ele.post(f"/api/games/naval/{terceira['id']}/desistir").json()["partida"]
    check("desistir encerra a partida", largou["status"] == "finished")
    check("e entrega a vitória pro outro", largou["vencedor_id"] == ela.id, str(largou["vencedor_id"]))
    check("quem desistiu já sabe, e não recebe tela de fim",
          ele.get("/api/games/naval").json()["partida"] is None)
    # Mas o OUTRO precisa: pra ele a partida sumiria sem explicação nenhuma.
    aviso = ela.get("/api/games/naval").json()["partida"]
    check("o outro recebe a tela de fim", aviso is not None)
    check("dizendo que ele venceu", aviso["sou_o_vencedor"] is True)
    check("e que foi por desistência", aviso["por_desistencia"] is True)
    check("vitória por desistência não paga", aviso["premio_ganho"] == 0, str(aviso["premio_ganho"]))
    ela.post(f"/api/games/naval/{terceira['id']}/visto")
    check("depois de fechar não há mais nada na tela",
          ela.get("/api/games/naval").json()["partida"] is None)
    limpar()
