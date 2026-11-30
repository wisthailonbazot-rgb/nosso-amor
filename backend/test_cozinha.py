"""Bateria da Cozinha do Amor.

O que mais importa aqui não é nenhuma receita: é o **tempo**. Este jogo inteiro
se apoia na ideia de que nada roda em segundo plano e que `avancar()` aplica de
uma vez tudo o que venceu desde a última olhada. Se isso falhar, o jogo congela
sem dar erro — a panela não queima, o pedido não vence, a rodada não acaba, e de
fora parece que está tudo bem.

Por isso a maior parte dos casos aqui **empurra o relógio na mão** em vez de
esperar: é o mesmo método que `test_economy.py` usa pro check-in e o que
`test_pet.py` usa pros 30 dias largado.

O segundo assunto é a fronteira entre solo e a dois: uma partida solo dele não
pode aparecer pra ela, e numa partida a dois ninguém manda no cozinheiro do
outro.

Chamado por `smoke_test.py`.
"""

from __future__ import annotations

from app import cozinha as jogo
from app.db import SessionLocal
from app.models import MinigameMatch
from app.routers import cozinha as rota


def limpar():
    db = SessionLocal()
    try:
        db.query(MinigameMatch).filter(MinigameMatch.game_type == "cozinha").delete()
        db.commit()
    finally:
        db.close()


def estacao_de(estado, tipo, ing=None):
    """A primeira estação de um tipo (opcionalmente de um ingrediente)."""
    for e in estado["estacoes"]:
        if e["tipo"] == tipo and (ing is None or e["ing"] == ing):
            return e
    raise AssertionError(f"nao achei estacao {tipo}:{ing}")


def mandar(estado, lado, estacao, quando):
    """Manda e devolve a hora em que o cozinheiro chegou (a ação vale dali)."""
    r = jogo.mandar(estado, lado, estacao["id"], quando)
    return r["chega_ms"]


def run(check, section, Session, client):
    ele = Session(client, "ele", "senha123")
    ela = Session(client, "ela", "senha456")
    T0 = 1_000_000  # relogio de mentira, em ms: numeros redondos leem melhor

    # =================================================== a mecanica, sem HTTP
    #
    # Estes casos mexem no motor direto. E de proposito: um jogo de tempo testado
    # so por HTTP obrigaria a partida a durar 3 minutos de verdade pra chegar no
    # fim, e um teste que dorme 3 minutos ninguem roda.

    section("Cozinha — a planta e as estações")
    estado = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
    tipos = {e["tipo"] for e in estado["estacoes"]}
    check("a cozinha tem as oito estações", tipos == {
        "d", "tabua", "panela", "bancada", "pratos", "pia", "lixo", "entrega"},
        str(sorted(tipos)))
    check("cinco despensas, uma por ingrediente",
          len([e for e in estado["estacoes"] if e["tipo"] == "d"]) == len(jogo.INGREDIENTES),
          str(len([e for e in estado["estacoes"] if e["tipo"] == "d"])))
    # SOZINHO tem UM cozinheiro. A ideia de dois veio do Overcooked e no papel
    # preserva a mecanica de dividir tarefa — mas na mao de uma pessoa so, o dono
    # relatou que "um boneco atrapalha o outro". Dividir tarefa entre duas
    # pessoas e cooperacao; entre dois bonecos da MESMA pessoa e contabilidade.
    check("sozinho tem UM cozinheiro", list(estado["cozinheiros"]) == ["p1"],
          str(list(estado["cozinheiros"])))
    a_dois = jogo.nova_partida(nivel=1, solo=False, semente=7, inicio_ms=T0)
    check("a dois tem os dois", sorted(a_dois["cozinheiros"]) == ["p1", "p2"],
          str(sorted(a_dois["cozinheiros"])))
    check("e eles nascem em células diferentes",
          (a_dois["cozinheiros"]["p1"]["col"], a_dois["cozinheiros"]["p1"]["row"])
          != (a_dois["cozinheiros"]["p2"]["col"], a_dois["cozinheiros"]["p2"]["row"]))
    ocupadas = jogo.celulas_ocupadas(estado["estacoes"])
    em_cima = [
        lado for lado, c in estado["cozinheiros"].items()
        if (c["col"], c["row"]) in ocupadas
    ]
    check("e nenhum nasce em cima de uma estação", not em_cima, str(em_cima))

    # ---------------------------------------------- TODA estacao tem que ser
    #                                                 alcancavel
    # A primeira planta tinha as duas despensas de canto encostadas em outras
    # estacoes dos dois lados: elas ficaram inalcancaveis, e o jogo NAO AVISA —
    # o toque simplesmente nao faz nada e a pessoa acha que a tela travou.
    # A planta e dado, entao a proxima seria facil de errar do mesmo jeito.
    for nivel in jogo.NIVEIS:
        estacoes = jogo.montar_estacoes(nivel)
        oc = jogo.celulas_ocupadas(estacoes)
        mortas = [
            f'{e["tipo"]}({e["col"]},{e["row"]})'
            for e in estacoes if not jogo._vizinhas_livres(e, oc)
        ]
        check(f"nível {nivel}: toda estação tem uma célula livre ao lado",
              not mortas, str(mortas))
    # A regra de "a bancada precisa de dois acessos" foi RETIRADA de propósito.
    #
    # Ela existia porque um cozinheiro parado no único acesso trancava o outro
    # fora. Agora os cozinheiros não se bloqueiam mais (ver `mandar`), então o
    # motivo acabou — e foi ele que permitiu tirar a bancada do meio do chão, que
    # era onde ela atrapalhava a vista.

    section("Cozinha — um cozinheiro NÃO tranca o outro fora de uma estação")
    # Era defeito de verdade, e o dono viu: "um boneco atrapalha o outro". A
    # celula do outro contava como ocupada, entao uma estacao de acesso unico
    # ficava trancada enquanto ele estivesse parado ali — o toque era recusado e
    # de fora parecia o jogo travando. Numa cozinha apertada dois corpos passam
    # um pelo outro; estacao inalcancavel e defeito, dois bonecos encostados e so
    # aperto.
    dupla = jogo.nova_partida(nivel=1, solo=False, semente=7, inicio_ms=T0)
    ocupadas = jogo.celulas_ocupadas(dupla["estacoes"])
    # acha uma estacao de acesso unico e planta o p2 exatamente nesse acesso
    # A estacao tem que ser uma em que a jogada FUNCIONE por si — senao a recusa
    # vem por outro motivo ("nao ha prato sujo" na pia) e o teste acusa um
    # bloqueio que nao existe. Despensa serve: pegar sempre vale.
    presa = next(
        e for e in dupla["estacoes"]
        if e["tipo"] == "d" and len(jogo._vizinhas_livres(e, ocupadas)) >= 1
    )
    # tranca TODOS os acessos dela com o outro cozinheiro num deles
    ocupadas = jogo.celulas_ocupadas(dupla["estacoes"])
    (unico_col, unico_row) = jogo._vizinhas_livres(presa, ocupadas)[0]
    for campo, valor in (("col", unico_col), ("row", unico_row),
                         ("de_col", unico_col), ("de_row", unico_row)):
        dupla["cozinheiros"]["p2"][campo] = valor
    try:
        jogo.mandar(dupla, "p1", presa["id"], T0)
        passou = True
    except jogo.Recusado as erro:
        passou = False
        detalhe = str(erro)
    check(f'com o outro em cima do único acesso da {presa["tipo"]}, ainda dá pra chegar',
          passou, detalhe if not passou else "")

    section("Cozinha — TODA estação dá pra tocar")
    # ---------------------------------------------------------------------
    # Este caso nasceu de um defeito que o dono achou jogando: *"dos dois fogões
    # só um funciona, tá bugado o outro"*.
    #
    # Os dois fogões sempre funcionaram no motor (conferido: ambos cozinham, e a
    # dica aponta os dois). O que não funcionava era ACERTAR o segundo. O toque
    # escolhia a estação de CENTRO mais próximo, e em isométrico duas estações
    # vizinhas ficam a ~54 px de arte uma da outra — na escala do celular, 32 px
    # entre os dois centros. Um dedo tem uns 44. Metade dos toques caía na
    # errada, e de fora isso é exatamente "um funciona e o outro não".
    #
    # Agora o toque é contra a SILHUETA desenhada, e este teste refaz a mesma
    # geometria em Python pra garantir que cada estação responde por si. Ele mira
    # no TOPO de cada uma — que é onde a comida aparece, onde o nome é pendurado
    # e, portanto, onde a pessoa mira.
    #
    # Ele também trava a PLANTA: uma disposição futura em que alguma estação
    # ficasse completamente coberta por outra reprova aqui.
    TW, TH, TZ = 96, 48, 48
    PAREDE = 3
    ALTURAS = {"d": 1.34, "tabua": 0.62, "panela": 0.57, "bancada": 0.47,
               "pratos": 0.9, "pia": 0.6, "lixo": 0.94, "entrega": 1.23}

    def projetar(col, row, z, origem):
        return (origem[0] + (col - row) * (TW / 2),
                origem[1] + (col + row) * (TH / 2) - z * TZ)

    def silhueta(e, origem):
        """O hexágono que o bloco ocupa na tela: topo + as duas faces visíveis."""
        h = ALTURAS.get(e["tipo"], 0.6)
        c, r = e["col"], e["row"]
        return [projetar(c, r + 1, h, origem), projetar(c, r, h, origem),
                projetar(c + 1, r, h, origem), projetar(c + 1, r, 0, origem),
                projetar(c + 1, r + 1, 0, origem), projetar(c, r + 1, 0, origem)]

    def dentro(x, y, pontos):
        marca = False
        j = len(pontos) - 1
        for i in range(len(pontos)):
            xi, yi = pontos[i]
            xj, yj = pontos[j]
            if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
                marca = not marca
            j = i
        return marca

    for nivel in jogo.NIVEIS:
        estacoes = jogo.montar_estacoes(nivel)
        origem = (round(jogo.ALTURA * (TW / 2)) + 1, round(PAREDE * TZ) + 1)
        # da frente pra trás: quem está na frente é desenhado por cima, e ganha
        da_frente = sorted(estacoes, key=lambda e: -(e["col"] + e["row"]))
        erradas = []
        for e in estacoes:
            x, y = projetar(e["col"] + 0.5, e["row"] + 0.5, ALTURAS.get(e["tipo"], 0.6), origem)
            achou = next((o for o in da_frente if dentro(x, y, silhueta(o, origem))), None)
            if achou is None or achou["id"] != e["id"]:
                erradas.append(f'{e["tipo"]}({e["col"]},{e["row"]})')
        check(f"nível {nivel}: o topo de toda estação responde por si mesmo",
              not erradas, str(erradas))

    section("Cozinha — andar leva tempo, e é isso que faz a distância importar")
    estado = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
    # o p1 nasce em (0,0); a massa fica em (5,0), do outro lado da cozinha
    longe = estacao_de(estado, "d", "massa")
    chegada = mandar(estado, "p1", longe, T0)
    check("ir longe custa tempo", chegada > T0, f"{chegada} vs {T0}")
    check("e o custo é múltiplo do passo",
          (chegada - T0) % jogo.T_PASSO == 0, str(chegada - T0))
    check("a posição de partida é guardada, pro app desenhar o caminho",
          (estado["cozinheiros"]["p1"]["de_col"], estado["cozinheiros"]["p1"]["de_row"])
          != (estado["cozinheiros"]["p1"]["col"], estado["cozinheiros"]["p1"]["row"]))
    # E quem ja esta do lado NAO anda. Parece obvio, mas se toda acao cobrasse um
    # passo minimo, picar dois ingredientes seguidos na mesma tabua ficaria
    # artificialmente lento e o jogo pareceria travado.
    outro = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
    vizinha = estacao_de(outro, "d", "alface")   # (1,0), colada no berco (0,0)
    check("mas quem já está do lado não anda",
          mandar(outro, "p1", vizinha, T0) == T0)

    section("Cozinha — o efeito só aparece na CHEGADA, não no toque")
    # O dono viu: "o objeto que o cozinheiro pega aparece na mao dele enquanto
    # ele ta indo pegar, e bem estranho". Sao TRES casos do mesmo defeito:
    # ele anda ja segurando o que vai pegar, o ingrediente SOME da tabua no
    # instante do toque, e o que ele carrega POUSA no balcao adiantado.
    #
    # A acao continua sendo resolvida na hora (e o que permite recusar na hora,
    # com o motivo), mas o estado passou a carregar o ANTES junto com a hora da
    # virada — e a tela desenha o antes ate a chegada.
    andando = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
    longe = estacao_de(andando, "d", "massa")
    chegada_ms = jogo.mandar(andando, "p1", longe["id"], T0)["chega_ms"]
    mao = andando["cozinheiros"]["p1"]
    check("a caminhada leva tempo de verdade", chegada_ms > T0, f"{chegada_ms} vs {T0}")
    check("o estado final já tem a massa na mão", mao["mao"]["ing"] == "massa")
    check("mas a tela mostra a mão VAZIA enquanto ele anda",
          mao["mao_antes"] is None and mao["mao_ms"] == chegada_ms, str(mao))
    jogo.avancar(andando, chegada_ms - 1)
    check("um milissegundo antes, ainda vale o antes", mao["mao_ms"] is not None)
    jogo.avancar(andando, chegada_ms)
    check("na chegada a foto do antes é apagada",
          mao["mao_ms"] is None and mao["mao_antes"] is None, str(mao))

    # E o mesmo vale pra ESTACAO, nos dois sentidos. A bancada serve pro teste
    # porque ela aceita qualquer coisa (a massa nao se pica, entao a tabua a
    # recusaria — e o que interessa aqui e a hora, nao a regra do preparo).
    banca = estacao_de(andando, "bancada")
    t_larga = mandar(andando, "p1", banca, chegada_ms)
    check("largar também só vale na chegada", banca["item_ms"] == t_larga,
          str(banca["item_ms"]))
    check("e até lá a bancada aparece VAZIA, como estava",
          banca["item_antes"] is None and banca["item"] is not None, str(banca))
    jogo.avancar(andando, t_larga)
    check("chegou: a foto da bancada é apagada",
          banca["item_ms"] is None and banca["item_antes"] is None, str(banca))
    # e agora o contrario: pegar de volta nao pode ESVAZIAR a bancada antes
    t_pega = mandar(andando, "p1", banca, t_larga)
    check("pegar também: a bancada só esvazia na chegada",
          banca["item"] is None and banca["item_antes"]["ing"] == "massa", str(banca))

    section("Cozinha — uma coisa por vez na mão")
    check("pegou a massa", estado["cozinheiros"]["p1"]["mao"]["ing"] == "massa")
    outra = estacao_de(estado, "d", "tomate")
    try:
        jogo.mandar(estado, "p1", outra["id"], chegada)
        check("a mão cheia recusa outro ingrediente", False, "deixou pegar dois")
    except jogo.Recusado:
        check("a mão cheia recusa outro ingrediente", True)

    section("Cozinha — picar: ocupa o cozinheiro e leva tempo")
    # a massa nao se pica, entao este bloco recomeca com alface
    estado = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
    chegada = mandar(estado, "p1", estacao_de(estado, "d", "alface"), T0)
    tabua = estacao_de(estado, "tabua")
    posto = mandar(estado, "p1", tabua, chegada)
    check("a tábua ficou com a alface", tabua["item"]["ing"] == "alface")
    check("e começou a picar", tabua["fase"] == "picando")
    check("com prazo marcado", tabua["fim_ms"] == posto + jogo.T_PICAR)
    check("e o cozinheiro fica ocupado até lá",
          estado["cozinheiros"]["p1"]["ocupado_ate_ms"] == posto + jogo.T_PICAR)
    # AQUI esta o coracao do jogo: nada acontece sozinho. Sem `avancar`, a alface
    # ficaria "picando" pra sempre, e o app mostraria a barra cheia e travada.
    jogo.avancar(estado, posto + jogo.T_PICAR - 1)
    check("um milissegundo antes, ainda está crua", tabua["item"]["estado"] == jogo.CRU)
    jogo.avancar(estado, posto + jogo.T_PICAR)
    check("no prazo, virou picada", tabua["item"]["estado"] == jogo.PICADO,
          tabua["item"]["estado"])
    check("a tábua parou", tabua["fase"] is None and tabua["fim_ms"] is None)
    check("e o cozinheiro se soltou", estado["cozinheiros"]["p1"]["ocupado_ate_ms"] is None)

    section("Cozinha — a panela esquece a comida e QUEIMA")
    estado = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
    t = mandar(estado, "p1", estacao_de(estado, "d", "carne"), T0)
    panela = estacao_de(estado, "panela")
    t = mandar(estado, "p1", panela, t)
    check("a panela começou a cozinhar", panela["fase"] == "cozinhando")
    check("cozinhar NÃO ocupa o cozinheiro (é o que deixa esquecer a comida)",
          estado["cozinheiros"]["p1"]["ocupado_ate_ms"] is None)
    jogo.avancar(estado, t + jogo.T_COZINHAR)
    check("cozinhou", panela["item"]["estado"] == jogo.COZIDO, panela["item"]["estado"])
    check("e já nasce com a hora de queimar marcada",
          panela["fase"] == "queimando" and panela["fim_ms"] == t + jogo.T_COZINHAR + jogo.T_QUEIMAR)
    jogo.avancar(estado, t + jogo.T_COZINHAR + jogo.T_QUEIMAR - 1)
    check("um instante antes ainda dá pra salvar", panela["item"]["estado"] == jogo.COZIDO)
    jogo.avancar(estado, t + jogo.T_COZINHAR + jogo.T_QUEIMAR)
    check("passou do ponto: queimou", panela["item"]["estado"] == jogo.QUEIMADO)

    section("Cozinha — o que queimou não vai pro prato, vai pro lixo")
    t2 = mandar(estado, "p1", panela, t + jogo.T_COZINHAR + jogo.T_QUEIMAR)
    check("dá pra pegar o queimado", estado["cozinheiros"]["p1"]["mao"]["estado"] == jogo.QUEIMADO)
    pratos = estacao_de(estado, "pratos")
    # daqui pra frente este bloco precisa de DOIS cozinheiros: e uma partida a dois
    estado["cozinheiros"]["p2"] = dict(estado["cozinheiros"]["p1"], mao=None)
    try:
        jogo.mandar(estado, "p2", pratos["id"], t2)
        p2_pegou = True
    except jogo.Recusado:
        p2_pegou = False
    check("o outro pega um prato limpo", p2_pegou)
    bancada = estacao_de(estado, "bancada")
    t3 = mandar(estado, "p2", bancada, t2)
    try:
        jogo.mandar(estado, "p1", bancada["id"], t3)
        check("queimado NÃO monta no prato", False, "deixou montar")
    except jogo.Recusado:
        check("queimado NÃO monta no prato", True)
    mandar(estado, "p1", estacao_de(estado, "lixo"), t3)
    check("mas o lixo aceita", estado["cozinheiros"]["p1"]["mao"] is None)

    section("Cozinha — cru não monta (senão bastava entregar tudo cru)")
    estado = jogo.nova_partida(nivel=1, solo=False, semente=7, inicio_ms=T0)
    t = mandar(estado, "p1", estacao_de(estado, "pratos"), T0)
    banc = estacao_de(estado, "bancada")
    t = mandar(estado, "p1", banc, t)
    t = mandar(estado, "p2", estacao_de(estado, "d", "tomate"), t)
    try:
        jogo.mandar(estado, "p2", banc["id"], t)
        check("tomate cru não entra no prato", False, "entrou")
    except jogo.Recusado:
        check("tomate cru não entra no prato", True)
    # o pao nao tem preparo nenhum, entao ELE entra cru — e a excecao que a regra
    # precisa ter, senao hamburguer seria impossivel
    estado2 = jogo.nova_partida(nivel=1, solo=False, semente=7, inicio_ms=T0)
    ta = mandar(estado2, "p1", estacao_de(estado2, "pratos"), T0)
    b2 = estacao_de(estado2, "bancada")
    ta = mandar(estado2, "p1", b2, ta)
    ta = mandar(estado2, "p2", estacao_de(estado2, "d", "pao"), ta)
    mandar(estado2, "p2", b2, ta)
    check("mas o pão, que não tem preparo, entra cru",
          len(b2["item"]["montado"]) == 1, str(b2["item"]))

    section("Cozinha — a ordem de montagem não importa")
    a = jogo._chave([{"ing": "alface", "estado": jogo.PICADO},
                     {"ing": "tomate", "estado": jogo.PICADO}])
    b = jogo._chave([{"ing": "tomate", "estado": jogo.PICADO},
                     {"ing": "alface", "estado": jogo.PICADO}])
    check("salada montada ao contrário é a mesma salada", a == b)
    check("e ela bate com uma receita de verdade", jogo.RECEITA_POR_CHAVE.get(a) == "salada",
          str(jogo.RECEITA_POR_CHAVE.get(a)))
    check("repetido conta: um tomate não é dois",
          jogo._chave([{"ing": "tomate", "estado": jogo.PICADO}])
          != jogo._chave([{"ing": "tomate", "estado": jogo.PICADO}] * 2))

    section("Cozinha — sozinho, o SERVIDOR escolhe quem atende")
    # Este bloco nasceu de um defeito visto jogando no navegador. A escolha
    # morava na tela, pela regra "o livre mais perto" — e com um cozinheiro
    # segurando a alface, tocar na bancada mandava o OUTRO, que chegava de mão
    # vazia e PEGAVA O PRATO. O prato saía da bancada e a salada nunca era
    # montada.
    #
    # Escolher certo exige saber o que cada gesto faz, e isso é regra do jogo. A
    # tela não sabe as regras de propósito, então a escolha veio pra cá, onde ela
    # é feita EXPERIMENTANDO a jogada numa cópia.
    # a dois, porque o caso e justamente a escolha ENTRE dois cozinheiros
    estado = jogo.nova_partida(nivel=1, solo=False, semente=7, inicio_ms=T0)
    estado["proximo_pedido_ms"] = T0 + 10**9
    banc = estacao_de(estado, "bancada")
    banc["item"] = {"ing": "prato", "estado": "limpo", "montado": []}
    # p1 com alface picada na mão; p2 de mão vazia e mais perto da bancada
    estado["cozinheiros"]["p1"]["mao"] = {"ing": "alface", "estado": jogo.PICADO}
    estado["cozinheiros"]["p2"]["col"], estado["cozinheiros"]["p2"]["row"] = banc["col"], banc["row"] + 1
    estado["cozinheiros"]["p2"]["de_col"], estado["cozinheiros"]["p2"]["de_row"] = banc["col"], banc["row"] + 1
    lado, _ = jogo.mandar_auto(estado, banc["id"], T0)
    check("quem vai é quem CONSEGUE, e não quem está mais perto", lado == "p1", lado)
    check("e a alface foi montada no prato",
          len(banc["item"]["montado"]) == 1, str(banc["item"]))
    check("o prato continua na bancada (ninguém o levou embora)",
          banc["item"]["ing"] == "prato", str(banc["item"]))

    # E quando os dois conseguem, aí sim vale o mais perto.
    estado2 = jogo.nova_partida(nivel=1, solo=False, semente=7, inicio_ms=T0)
    estado2["proximo_pedido_ms"] = T0 + 10**9
    alvo = estacao_de(estado2, "d", "massa")
    perto = min(estado2["cozinheiros"],
                key=lambda l: abs(estado2["cozinheiros"][l]["col"] - alvo["col"])
                + abs(estado2["cozinheiros"][l]["row"] - alvo["row"]))
    lado2, _ = jogo.mandar_auto(estado2, alvo["id"], T0)
    check("com os dois livres, vai o mais perto", lado2 == perto, f"{lado2} vs {perto}")

    # E quando NINGUÉM consegue, a recusa tem que explicar o motivo de verdade.
    estado3 = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
    estado3["pratos_limpos"] = 0
    try:
        jogo.mandar_auto(estado3, estacao_de(estado3, "pratos")["id"], T0)
        check("sem prato limpo, a recusa explica", False, "aceitou")
    except jogo.Recusado as erro:
        check("sem prato limpo, a recusa explica", "prato" in str(erro).lower(), str(erro))

    section("Cozinha — entregar uma salada de verdade, do começo ao fim")
    estado = jogo.nova_partida(nivel=1, solo=False, semente=7, inicio_ms=T0)
    # Um pedido de salada, cravado, pra o caso nao depender do sorteio. E a fila
    # e FECHADA (proximo pedido no fim do mundo) pra nenhum pedido nascer no meio
    # do caminho — a primeira versao deste teste nao fez isso, nasceu uma segunda
    # salada mais urgente, e a entrega foi (corretamente) parar nela.
    estado["pedidos"] = [{"id": 1, "receita": "salada", "nasce_ms": T0,
                          "vence_ms": T0 + 60_000, "entregue": False, "perdido": False}]
    estado["proximo_id"] = 2
    estado["proximo_pedido_ms"] = T0 + 10**9
    t = T0
    tabuas = [e for e in estado["estacoes"] if e["tipo"] == "tabua"]
    for lado, ing, tab in (("p1", "alface", tabuas[0]), ("p2", "tomate", tabuas[1])):
        t = mandar(estado, lado, estacao_de(estado, "d", ing), t)
        t = mandar(estado, lado, tab, t)
    jogo.avancar(estado, t + jogo.T_PICAR)
    t = t + jogo.T_PICAR
    check("os dois picaram", all(e["item"]["estado"] == jogo.PICADO for e in tabuas))
    # p1 pega o prato e monta os dois em cima dele, na bancada
    t = mandar(estado, "p1", estacao_de(estado, "pratos"), t)
    banc = estacao_de(estado, "bancada")
    t = mandar(estado, "p1", banc, t)
    t = mandar(estado, "p2", tabuas[0], t)
    t = mandar(estado, "p2", banc, t)
    t = mandar(estado, "p2", tabuas[1], t)
    t = mandar(estado, "p2", banc, t)
    check("o prato tem os dois ingredientes", len(banc["item"]["montado"]) == 2,
          str(banc["item"]))
    t = mandar(estado, "p1", banc, t)
    antes = estado["pontos"]
    t = mandar(estado, "p1", estacao_de(estado, "entrega"), t)
    check("a salada foi entregue", estado["entregues"] == 1, str(estado["entregues"]))
    check("e pagou pontos", estado["pontos"] > antes, f'{antes} -> {estado["pontos"]}')
    # o pedido 1 e o da salada; outros podem ter nascido no `avancar` do meio
    salada = next(p for p in estado["pedidos"] if p["id"] == 1)
    check("o pedido saiu da fila", salada["entregue"] is True, str(salada))
    check("e o prato foi pra fila de lavar", len(estado["pratos_sujos"]) == 1)

    section("Cozinha — com dois pedidos iguais, salva o que está acabando")
    # Faz diferenca de verdade numa rodada apertada: entregar salada com duas
    # saladas na fila tem que salvar a que vai vencer, e nao a que acabou de
    # chegar. Foi assim que este caso nasceu — a primeira versao do teste acima
    # tropecou nisso e o jogo estava certo.
    estado = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
    estado["proximo_pedido_ms"] = T0 + 10**9
    estado["pedidos"] = [
        {"id": 1, "receita": "salada", "nasce_ms": T0, "vence_ms": T0 + 60_000,
         "entregue": False, "perdido": False},
        {"id": 2, "receita": "salada", "nasce_ms": T0, "vence_ms": T0 + 20_000,
         "entregue": False, "perdido": False},
    ]
    estado["cozinheiros"]["p1"]["mao"] = {"ing": "prato", "estado": "limpo", "montado": [
        {"ing": "alface", "estado": jogo.PICADO}, {"ing": "tomate", "estado": jogo.PICADO}]}
    jogo._entregar(estado, estado["cozinheiros"]["p1"], T0 + 1_000)
    atendido = [p["id"] for p in estado["pedidos"] if p["entregue"]]
    check("o pedido mais perto de vencer é o atendido", atendido == [2], str(atendido))

    section("Cozinha — entregar depressa vale mais que entregar em cima da hora")
    def entrega_com_sobra(sobra_ms):
        e = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
        e["pedidos"] = [{"id": 1, "receita": "salada", "nasce_ms": T0,
                         "vence_ms": T0 + sobra_ms, "entregue": False, "perdido": False}]
        e["cozinheiros"]["p1"]["mao"] = {"ing": "prato", "estado": "limpo", "montado": [
            {"ing": "alface", "estado": jogo.PICADO}, {"ing": "tomate", "estado": jogo.PICADO}]}
        jogo._entregar(e, e["cozinheiros"]["p1"], T0)
        return e["pontos"]
    rapido, apertado = entrega_com_sobra(55_000), entrega_com_sobra(500)
    check("com tempo de sobra vale mais", rapido > apertado, f"{rapido} vs {apertado}")
    check("e mesmo em cima da hora nunca vale menos que o cheio",
          apertado >= jogo.RECEITAS["salada"]["pontos"], str(apertado))

    section("Cozinha — o prato errado suja o prato e custa ponto")
    estado = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
    estado["pedidos"] = []
    estado["cozinheiros"]["p1"]["mao"] = {"ing": "prato", "estado": "limpo",
                                          "montado": [{"ing": "pao", "estado": jogo.CRU}]}
    jogo._entregar(estado, estado["cozinheiros"]["p1"], T0)
    check("entregar o que ninguém pediu tira ponto",
          estado["pontos"] == jogo.PONTOS_ERRADO, str(estado["pontos"]))
    check("e suja o prato do mesmo jeito", len(estado["pratos_sujos"]) == 1)

    section("Cozinha — os pratos acabam, e aí ALGUÉM tem que lavar")
    estado = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
    check("a cozinha começa com poucos pratos", estado["pratos_limpos"] == jogo.PRATOS)
    estado["pratos_limpos"] = 0
    try:
        jogo.mandar(estado, "p1", estacao_de(estado, "pratos")["id"], T0)
        check("sem prato limpo, a pilha recusa", False, "deu prato do nada")
    except jogo.Recusado:
        check("sem prato limpo, a pilha recusa", True)
    # um prato entregue volta sujo depois de um tempo, e so ai da pra lavar
    estado["pratos_sujos"] = [T0 + jogo.T_SUJAR]
    pia = estacao_de(estado, "pia")
    check("a pia ainda está vazia", pia.get("sujos", 0) == 0)
    jogo.avancar(estado, T0 + jogo.T_SUJAR)
    check("passado o tempo, o prato volta sujo pra pia", pia.get("sujos", 0) == 1)
    t = mandar(estado, "p1", pia, T0 + jogo.T_SUJAR)
    check("lavar ocupa o cozinheiro (é o que dá peso à escolha)",
          estado["cozinheiros"]["p1"]["ocupado_ate_ms"] == t + jogo.T_LAVAR)
    jogo.avancar(estado, t + jogo.T_LAVAR)
    check("e devolve um prato limpo", estado["pratos_limpos"] == 1,
          str(estado["pratos_limpos"]))

    section("Cozinha — o tempo corre mesmo com o celular no bolso")
    # Este e o caso que prova o desenho inteiro: ninguem tocou em nada por dois
    # minutos, e ainda assim os pedidos nasceram, venceram e a rodada acabou.
    estado = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
    # A janela sai do RITMO, e nao de um numero cravado: o intervalo entre
    # pedidos foi ajustado (e vai ser de novo), e um "3 pedidos em 40 s" escrito
    # na mao vira um teste que reprova o proximo ajuste de equilibrio em vez de
    # conferir a regra. O que importa aqui e que eles nascem SOZINHOS.
    # As duas janelas saem do CATALOGO, e nao de numeros cravados: o ritmo dos
    # pedidos e os prazos foram ajustados (e vao ser de novo), e "3 pedidos em
    # 40 s" escrito na mao vira um teste que reprova o proximo ajuste de
    # equilibrio em vez de conferir a regra.
    #
    #   `janela` = tempo pra nascer mais de um pedido, e ainda ANTES de o
    #              primeiro vencer;
    #   `expira` = tempo pra o primeiro vencer, e ainda ANTES do gongo.
    menor_prazo = min(r["prazo_ms"] for r in jogo.RECEITAS.values())
    janela = int(jogo.PEDIDO_INTERVALO_INICIAL * jogo.FOLGA_SOZINHO * 1.3)
    expira = menor_prazo + 20_000
    assert janela < menor_prazo, "a janela tem que caber antes do primeiro vencimento"
    assert expira < jogo.DURACAO_RODADA, "o vencimento tem que caber antes do gongo"

    jogo.avancar(estado, T0 + janela)
    nasceram = len(estado["pedidos"])
    check("pedidos nasceram sozinhos", nasceram >= 2, f"{nasceram} em {janela/1000:.0f}s")
    check("mas nunca mais que o teto simultâneo",
          sum(1 for p in estado["pedidos"] if not p["entregue"]) <= jogo.PEDIDOS_SIMULTANEOS,
          str(estado["pedidos"]))
    check("e nenhum venceu ainda", estado["perdidos"] == 0, str(estado["perdidos"]))
    jogo.avancar(estado, T0 + expira)
    check("largado, os pedidos vencem e custam pontos", estado["perdidos"] > 0,
          str(estado["perdidos"]))
    check("e os pontos ficaram negativos", estado["pontos"] < 0, str(estado["pontos"]))
    check("a rodada ainda não acabou", estado["acabou"] is False)
    jogo.avancar(estado, T0 + jogo.DURACAO_RODADA)
    check("no gongo, acabou", estado["acabou"] is True)
    abertos_no_fim = [p for p in estado["pedidos"] if not p["entregue"]]
    check("e o que estava aberto no gongo não conta como perdido",
          not abertos_no_fim, str(abertos_no_fim))

    section("Cozinha — avançar duas vezes na mesma hora não cobra duas vezes")
    estado = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
    jogo.avancar(estado, T0 + 130_000)
    pontos, perdidos = estado["pontos"], estado["perdidos"]
    jogo.avancar(estado, T0 + 130_000)
    check("os pontos não mudaram", estado["pontos"] == pontos,
          f"{pontos} -> {estado['pontos']}")
    check("nem a conta de perdidos", estado["perdidos"] == perdidos)

    section("Cozinha — a rodada não aceita jogada depois do gongo")
    try:
        jogo.mandar(estado, "p1", estacao_de(estado, "d", "alface")["id"], T0 + jogo.DURACAO_RODADA + 1)
        check("acabou: não dá mais pra mandar", False, "aceitou")
    except jogo.Recusado:
        check("acabou: não dá mais pra mandar", True)

    section("Cozinha — a DICA leva a receita até o fim, sozinha")
    # ---------------------------------------------------------------------
    # Este e o caso mais importante da bateria, e ele nasceu de uma frase do
    # dono depois de tentar jogar: *"nao deu pra entender o que e pra fazer"*.
    #
    # A dica existe pra responder "e agora?". Entao o teste e literal: seguir a
    # dica, e so ela, do primeiro toque ate a entrega. Se a receita sai, a dica
    # ensina o jogo; se trava, ela mente — e uma dica que mente e pior que
    # nenhuma, porque quem esta perdido segue ate o fim.
    #
    # Ele ja pegou tres defeitos de verdade, e todos eram LACOS:
    #
    #   1. comida queimada entupia a panela e a dica mandava cozinhar pra
    #      sempre, sem nunca dizer pra esvaziar;
    #   2. a dica dizia "pegue o tomate" mas quem atendia era o cozinheiro que
    #      segurava o PRATO — e chegar com um prato nao pega, MONTA. O tomate
    #      picado ia parar num macarrao, que quer cozido, e o prato virava lixo.
    #      Por isso a dica passou a dizer QUEM, e nao so onde;
    #   3. o prato ficava na mao pra sempre (a dica manda pegar e nunca largar),
    #      entao o arranjo "prato na estacao + ingrediente na mao" — o unico que
    #      o planejador conhecia — nunca acontecia.
    for codigo in jogo.RECEITAS:
        estado = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
        estado["proximo_pedido_ms"] = T0 + 10**9   # fila fechada: um pedido so
        estado["pedidos"] = [{
            "id": 1, "receita": codigo, "nasce_ms": T0, "vence_ms": T0 + 10**8,
            "entregue": False, "perdido": False,
        }]
        agora = T0
        toques = 0
        for _ in range(60):
            dica = jogo.proxima_dica(estado)
            if dica is None:
                break
            if dica.get("esperar") or dica["estacao"] is None:
                # "espere" NAO e pra tocar: tocar numa panela cozinhando tira a
                # comida de dentro, e seguir a dica ao pe da letra desfaria o
                # proprio trabalho. So o relogio anda.
                agora += 1000
                jogo.avancar(estado, agora)
                continue
            toques += 1
            lado = dica.get("lado")
            try:
                if lado:
                    jogo.mandar(estado, lado, dica["estacao"], agora)
                else:
                    lado, _ = jogo.mandar_auto(estado, dica["estacao"], agora)
                agora = max(agora, estado["cozinheiros"][lado]["chega_ms"])
            except jogo.Recusado:
                agora += 1500
            jogo.avancar(estado, agora)
        nome = jogo.RECEITAS[codigo]["nome"]
        check(f"{nome}: sai do começo ao fim seguindo só a dica",
              estado["entregues"] == 1, f'entregues={estado["entregues"]}, {toques} toques')
        # O teto subiu de 20 pra 30 quando a cozinha voltou a ser 8x5: mais chao
        # entre as estacoes e mais caminhada, e a dica leva alguns toques a mais.
        # Ele existe pra pegar LACO (a dica dando voltas), nao pra medir
        # eficiencia — 24 toques e um caminho comprido; 60 e defeito.
        check(f"{nome}: e sem enrolar (menos de 30 toques)", toques < 30, str(toques))

    section("Cozinha — DÁ pra dar conta da fila")
    # ---------------------------------------------------------------------
    # O caso que mede o EQUILIBRIO, e ele nasceu de outra frase do dono depois
    # de jogar: *"o tempo para executar cada receita e bem curto, nunca da tempo
    # de fazer"*.
    #
    # Medi antes de mexer, e ele estava certo — mas a causa nao era o prazo de
    # cada pedido, e sim a FILA. Uma receita isolada leva de 11 s a 27 s com
    # prazos de 55 a 90 s (folga de sobra), so que os pedidos chegavam a cada
    # 6 a 11 s e um cozinheiro serve um a cada ~22 s. A fila crescia mais rapido
    # do que qualquer pessoa serve, entao TODO pedido parecia curto: quando se
    # chegava nele, ja estava acabando.
    #
    # > **Medido, jogando PERFEITO pela propria dica:** sozinho entregava 3 ou 4
    # > e PERDIA 4 ou 5 por rodada. Uma pessoa de verdade faz pior.
    #
    # Este teste joga a rodada inteira seguindo so a dica — o TETO do que da pra
    # fazer — e exige que nesse teto nao se perca nada. Se o teto ja perde
    # pedido, a pessoa nao tem chance, e e exatamente o que estava acontecendo.
    #
    # Ele nao mede diversao, mede possibilidade. O ajuste fino (quantos pedidos
    # dao pra fazer em ritmo humano) esta escrito no HANDOFF 9.33.
    def jogar_rodada(solo, semente):
        """Uma rodada inteira, seguindo so a dica. Devolve o estado no fim."""
        estado = jogo.nova_partida(nivel=1, solo=solo, semente=semente, inicio_ms=T0)
        agora = T0
        recusadas = 0
        # O teto de voltas e rede de seguranca: se a dica entrar em laco, o teste
        # para e reprova em vez de travar a bateria inteira. Ja aconteceu — um
        # ping-pong "largue / pegue" rodou 20 vezes em 1 segundo de jogo.
        for _ in range(4000):
            if estado["acabou"]:
                break
            dica = jogo.proxima_dica(estado)
            if dica is None or dica.get("esperar") or dica["estacao"] is None:
                # Nada a fazer agora: pula direto pro proximo acontecimento em
                # vez de andar de 200 em 200 ms (o que levava minutos).
                proximo = jogo._proximo_evento(estado)
                agora = max(agora + 200, min(proximo, estado["fim_ms"])) if proximo else agora + 200
                jogo.avancar(estado, agora)
                continue
            lado = dica.get("lado")
            try:
                if lado:
                    jogo.mandar(estado, lado, dica["estacao"], agora)
                else:
                    lado, _ = jogo.mandar_auto(estado, dica["estacao"], agora)
                agora = max(agora + 50, estado["cozinheiros"][lado]["chega_ms"])
            except jogo.Recusado:
                recusadas += 1
                agora += 200
            jogo.avancar(estado, agora)
        return estado, recusadas

    for solo in (True, False):
        modo = "sozinho" if solo else "a dois"
        piores_perdidos = 0
        menos_entregues = 99
        total_recusadas = 0
        for semente in (7, 99):
            estado, recusadas = jogar_rodada(solo, semente)
            piores_perdidos = max(piores_perdidos, estado["perdidos"])
            menos_entregues = min(menos_entregues, estado["entregues"])
            total_recusadas += recusadas
        check(f"{modo}: jogando pela dica não se perde nenhum pedido",
              piores_perdidos == 0, f"perdeu {piores_perdidos}")
        check(f"{modo}: e dá pra entregar pelo menos 3 numa rodada",
              menos_entregues >= 3, f"entregou {menos_entregues}")
        # Recusa aqui e sintoma de laco: a dica mandando uma jogada impossivel.
        check(f"{modo}: nenhuma dica da rodada inteira foi recusada",
              total_recusadas == 0, str(total_recusadas))

    section("Cozinha — a dica não manda fazer o impossível")
    # Uma dica que aponta pra uma jogada recusada e pior que nenhuma: quem esta
    # perdido toca, nao acontece nada, e conclui que o jogo travou.
    estado = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
    estado["proximo_pedido_ms"] = T0 + 10**9
    estado["pedidos"] = [{"id": 1, "receita": "salada", "nasce_ms": T0,
                          "vence_ms": T0 + 10**8, "entregue": False, "perdido": False}]
    agora = T0
    recusadas = []
    for _ in range(40):
        dica = jogo.proxima_dica(estado)
        if dica is None:
            break
        if dica.get("esperar") or dica["estacao"] is None:
            agora += 1000
            jogo.avancar(estado, agora)
            continue
        lado = dica.get("lado")
        try:
            if lado:
                jogo.mandar(estado, lado, dica["estacao"], agora)
            else:
                lado, _ = jogo.mandar_auto(estado, dica["estacao"], agora)
            agora = max(agora, estado["cozinheiros"][lado]["chega_ms"])
        except jogo.Recusado as erro:
            recusadas.append(f'{dica["texto"]} -> {erro}')
            agora += 1500
        jogo.avancar(estado, agora)
    check("nenhuma dica do caminho foi recusada", not recusadas, str(recusadas))

    section("Cozinha — comida queimada vira a dica MAIS urgente")
    # Sem esta prioridade a panela fica entupida de carvao, nao ha onde cozinhar,
    # e a dica entra em laco mandando cozinhar o que nao tem onde ir. E o ponto
    # exato em que quem esta aprendendo desiste.
    estado = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
    estado["proximo_pedido_ms"] = T0 + 10**9
    estado["pedidos"] = [{"id": 1, "receita": "salada", "nasce_ms": T0,
                          "vence_ms": T0 + 10**8, "entregue": False, "perdido": False}]
    panela = estacao_de(estado, "panela")
    panela["item"] = {"ing": "massa", "estado": jogo.QUEIMADO}
    dica = jogo.proxima_dica(estado)
    check("ela aponta a panela queimada, e não a salada",
          dica["estacao"] == panela["id"], str(dica))
    check("e diz que queimou", "ueimou" in dica["texto"], dica["texto"])
    check("marcada como urgente", dica.get("urgente") is True, str(dica))
    # e depois de pegar, ela manda pro lixo
    lado = dica["lado"]
    jogo.mandar(estado, lado, panela["id"], T0)
    dica2 = jogo.proxima_dica(estado)
    check("com o queimado na mão, ela aponta o lixo",
          dica2["estacao"] == estacao_de(estado, "lixo")["id"], str(dica2))
    check("e manda no cozinheiro que está segurando", dica2["lado"] == lado, str(dica2))

    section("Cozinha — a dica escreve português correto")
    # A dica e a unica parte do jogo que fala. Texto torto ("o alface picado",
    # "salada pronto", "pegue o tomate para cozinhe") tira a confianca de quem
    # esta lendo justamente porque nao entendeu o jogo.
    estado = jogo.nova_partida(nivel=1, solo=True, semente=7, inicio_ms=T0)
    estado["proximo_pedido_ms"] = T0 + 10**9
    estado["pedidos"] = [{"id": 1, "receita": "salada", "nasce_ms": T0,
                          "vence_ms": T0 + 10**8, "entregue": False, "perdido": False}]
    tabua = estacao_de(estado, "tabua")
    tabua["item"] = {"ing": "alface", "estado": jogo.PICADO}
    # com um prato ja em jogo — senao a dica (com razao) manda pegar o prato antes
    estado["cozinheiros"]["p1"]["mao"] = {"ing": "prato", "estado": "limpo", "montado": []}
    texto = jogo.proxima_dica(estado)["texto"]
    check("alface é feminina: 'a alface picada'",
          "a alface picada" in texto, texto)
    estado["cozinheiros"]["p1"]["mao"] = {"ing": "prato", "estado": "limpo", "montado": [
        {"ing": "alface", "estado": jogo.PICADO}, {"ing": "tomate", "estado": jogo.PICADO}]}
    check("e o prato concorda: 'Salada pronta'",
          "Salada pronta" in jogo.proxima_dica(estado)["texto"],
          jogo.proxima_dica(estado)["texto"])

    # ============================================================ agora por HTTP
    section("Cozinha — sozinho: os dois cozinheiros são seus")
    limpar()
    nova = ele.post("/api/games/cozinha/nova", json={"solo": True}).json()["partida"]
    check("a rodada abriu", nova is not None and nova["id"] > 0)
    check("e ela é solo", nova["solo"] is True)
    pid = nova["id"]
    despensa = next(e for e in nova["estacoes"] if e["tipo"] == "d")
    r1 = ele.post(f"/api/games/cozinha/{pid}/acao", json={"lado": "p1", "estacao": despensa["id"]})
    check("mandar o p1 funciona", r1.status_code == 200, r1.text)
    check("e a rodada solo tem um cozinheiro só",
          list(nova["cozinheiros"]) == ["p1"], str(list(nova["cozinheiros"])))
    r2 = ele.post(f"/api/games/cozinha/{pid}/acao", json={"lado": "auto", "estacao": despensa["id"]})
    check("e o 'auto' funciona com um só", r2.status_code == 200, r2.text)

    section("Cozinha — a jogada GRAVA (conferido no banco, não na resposta)")
    # Este bloco existe por causa de um defeito que passou por todos os outros:
    # a resposta do POST saia certa (ela e montada do estado em memoria) e o
    # banco continuava como estava. A partida reiniciava a cada toque, e nenhum
    # teste que olhasse a RESPOSTA veria isso.
    #
    # A licao vale pro proximo: pra saber se gravou, leia do banco.
    db = SessionLocal()
    try:
        gravado = db.get(MinigameMatch, pid).state
    finally:
        db.close()
    check("a mão do p1 ficou gravada no banco",
          gravado["cozinheiros"]["p1"]["mao"] is not None,
          str(gravado["cozinheiros"]["p1"]["mao"]))

    section("Cozinha — a rodada solo dele não aparece pra ela")
    # Sem isto ela cairia dentro da rodada dele, os dois mexendo nos mesmos dois
    # cozinheiros sem entender por que o jogo se mexe sozinho.
    check("ela não vê a partida solo dele",
          ela.get("/api/games/cozinha").json()["partida"] is None)
    proibido = ela.post(f"/api/games/cozinha/{pid}/acao", json={"lado": "p1", "estacao": despensa["id"]})
    check("e nem consegue mandar nela", proibido.status_code == 403, proibido.text)

    section("Cozinha — jogada que não vale não é erro de servidor")
    # Num jogo em que tocar errado e parte de jogar, devolver 4xx faria a tela
    # pintar vermelho de erro a cada toque. Vem 200, com o motivo dentro.
    ocupada = ele.post(f"/api/games/cozinha/{pid}/acao", json={"lado": "p1", "estacao": despensa["id"]})
    check("a mão cheia devolve 200", ocupada.status_code == 200, ocupada.text)
    check("com o motivo em português", "recusado" in ocupada.json()["partida"],
          str(ocupada.json()["partida"].get("recusado")))

    section("Cozinha — ler NÃO grava quando nada mudou")
    # Antes, todo GET avancava o estado, incrementava a revisao e dava commit —
    # mesmo sem nada ter acontecido. Com a busca agendada da tela mais os eventos
    # de tempo real, isso vira escrita constante; no SQLite da bancada deu
    # `database is locked` de verdade, e no Postgres seria so desperdicio.
    db = SessionLocal()
    try:
        rev_antes = db.get(MinigameMatch, pid).revision
    finally:
        db.close()
    for _ in range(3):
        ele.get("/api/games/cozinha")
    db = SessionLocal()
    try:
        rev_depois = db.get(MinigameMatch, pid).revision
    finally:
        db.close()
    check("três leituras seguidas não mexem na revisão",
          rev_depois == rev_antes, f"{rev_antes} -> {rev_depois}")
    # Mas uma JOGADA grava. O alvo depende do que esta na mao: com a mao cheia,
    # tocar na despensa seria RECUSADO — e recusa nao deve gravar mesmo, entao o
    # teste apontaria pro lugar errado. (Foi o que aconteceu na primeira versao
    # deste caso.)
    vista_agora = ele.get("/api/games/cozinha").json()["partida"]
    de_mao_cheia = vista_agora["cozinheiros"]["p1"]["mao"] is not None
    alvo = next(
        e for e in vista_agora["estacoes"]
        if e["tipo"] == ("bancada" if de_mao_cheia else "d")
    )
    ele.post(f"/api/games/cozinha/{pid}/acao", json={"lado": "auto", "estacao": alvo["id"]})
    db = SessionLocal()
    try:
        rev_jogada = db.get(MinigameMatch, pid).revision
    finally:
        db.close()
    check("e uma jogada continua gravando", rev_jogada > rev_depois,
          f"{rev_depois} -> {rev_jogada}")


    section("Cozinha — a dois, ninguém manda no cozinheiro do outro")
    limpar()
    dupla = ele.post("/api/games/cozinha/nova", json={"solo": False}).json()["partida"]
    did = dupla["id"]
    check("a rodada a dois abriu", dupla["solo"] is False)
    dela = ela.get("/api/games/cozinha").json()["partida"]
    check("ela entra sozinha na rodada a dois", dela is not None and dela["id"] == did,
          str(dela))
    check("e o lado dela é o outro", dela["meu_lado"] == "p2", dela["meu_lado"])
    invasao = ela.post(f"/api/games/cozinha/{did}/acao", json={"lado": "p1", "estacao": despensa["id"]})
    check("mandar no cozinheiro do outro é recusado", invasao.status_code == 403, invasao.text)
    seu = ela.post(f"/api/games/cozinha/{did}/acao", json={"lado": "p2", "estacao": despensa["id"]})
    check("mas no dela funciona", seu.status_code == 200, seu.text)

    section("Cozinha — os dois veem a MESMA cozinha")
    # Ao contrario da naval, aqui nao ha nada a esconder: se as duas vistas
    # discordassem, um estaria jogando num tabuleiro que o outro nao ve.
    v_dele = ele.get("/api/games/cozinha").json()["partida"]
    v_dela = ela.get("/api/games/cozinha").json()["partida"]
    check("as estações são as mesmas", v_dele["estacoes"] == v_dela["estacoes"])
    check("os pedidos são os mesmos", v_dele["pedidos"] == v_dela["pedidos"])
    check("mas cada um sabe qual cozinheiro é o seu",
          v_dele["meu_lado"] != v_dela["meu_lado"])

    section("Cozinha — a rodada paga uma vez por dia, e a segunda paga menos")
    limpar()
    p = ele.post("/api/games/cozinha/nova", json={"solo": True}).json()["partida"]
    # Pontos na mao: o objetivo aqui e a REGRA DE PAGAMENTO, e jogar 3 minutos
    # de verdade dentro do smoke nao provaria nada a mais sobre ela.
    db = SessionLocal()
    try:
        linha = db.get(MinigameMatch, p["id"])
        estado_db = dict(linha.state)
        estado_db["pontos"] = 500
        linha.state = estado_db
        db.commit()
    finally:
        db.close()
    fim = ele.post(f"/api/games/cozinha/{p['id']}/desistir").json()["partida"]
    check("a rodada acabou", fim["acabou"] is True)
    check("a primeira do dia paga o cheio", fim["premio_ganho"] == rota.PREMIO_COZINHA,
          str(fim["premio_ganho"]))
    # ------------------------------------------- A TELA DE FIM TEM QUE APARECER
    #
    # Esta e a MESMA armadilha que a batalha naval acabou de sair (HANDOFF 9.29),
    # e este jogo caiu nela igual: `_partida_aberta` filtra
    # `status != "finished"`, que e o filtro certo pra "posso abrir outra?" e o
    # errado pra "o que eu mostro". Encerrando, o evento de tempo real mandava o
    # app buscar, a busca voltava vazia, e o resultado sumia antes de ser lido.
    #
    # Medido no navegador: encerrar com 73 pontos voltava direto pro cartao de
    # comecar, sem mostrar nada.
    depois = ele.get("/api/games/cozinha").json()["partida"]
    check("depois de encerrar, o RESULTADO continua na tela", depois is not None)
    check("com a rodada marcada como acabada", depois and depois["acabou"] is True)
    check("e com os pontos que ela rendeu", depois and depois["pontos"] == 500,
          str(depois and depois["pontos"]))
    ele.post(f"/api/games/cozinha/{p['id']}/visto")
    check("e so sai da tela quando o JOGADOR fecha",
          ele.get("/api/games/cozinha").json()["partida"] is None)

    p2 = ele.post("/api/games/cozinha/nova", json={"solo": True}).json()["partida"]
    check("uma rodada acabada não bloqueia a próxima", p2["id"] != p["id"])
    db = SessionLocal()
    try:
        linha = db.get(MinigameMatch, p2["id"])
        estado_db = dict(linha.state)
        estado_db["pontos"] = 500
        linha.state = estado_db
        db.commit()
    finally:
        db.close()
    fim2 = ele.post(f"/api/games/cozinha/{p2['id']}/desistir").json()["partida"]
    ele.post(f"/api/games/cozinha/{p2['id']}/visto")
    check("a segunda do dia ainda paga", fim2["premio_ganho"] > 0, str(fim2["premio_ganho"]))
    check("mas paga menos que a primeira", fim2["premio_ganho"] < fim["premio_ganho"],
          f'{fim2["premio_ganho"]} vs {fim["premio_ganho"]}')

    section("Cozinha — rodada sem ponto nenhum não paga")
    p3 = ele.post("/api/games/cozinha/nova", json={"solo": True}).json()["partida"]
    fim3 = ele.post(f"/api/games/cozinha/{p3['id']}/desistir").json()["partida"]
    ele.post(f"/api/games/cozinha/{p3['id']}/visto")
    check("desistir sem fazer nada não rende Coração", fim3["premio_ganho"] == 0,
          str(fim3["premio_ganho"]))
    limpar()
