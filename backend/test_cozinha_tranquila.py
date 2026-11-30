"""Regressões isoladas da cozinha. Execute este arquivo com o Python do backend."""
import copy
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from fastapi.testclient import TestClient

import test_house_concurrency as fixtures
from app.routers import cozinha as rota
from app import cozinha as jogo
from app.models import MinigameMatch, WalletTransaction


BASE = "/api/games/cozinha"


class CozinhaTranquila(unittest.TestCase):
    disposable_engine = fixtures.HouseConcurrencyTest.disposable_engine

    def test_prato_incompleto_e_preparo_errado_preservam_itens(self):
        estado = jogo.nova_partida(1, True, 5, 1000, modo="tranquilo")
        jogo.avancar(estado, 1000)
        chef = estado["cozinheiros"]["p1"]
        for mao, tipo in [
            ({"ing": "prato", "estado": "limpo", "montado": [{"ing": "alface", "estado": "picado"}]}, "entrega"),
            ({"ing": "pao", "estado": "cru"}, "tabua"),
        ]:
            chef["mao"] = mao
            antes = copy.deepcopy(estado)
            estacao = next(e for e in estado["estacoes"] if e["tipo"] == tipo)
            with self.assertRaises(jogo.Recusado):
                jogo.mandar(estado, "p1", estacao["id"], 1000)
            self.assertEqual(antes, estado)

    def test_panela_pode_esperar_e_comanda_dura_ate_o_fim(self):
        estado = jogo.nova_partida(1, True, 2, 1000, modo="tranquilo")
        jogo.avancar(estado, 1000)
        panela = next(e for e in estado["estacoes"] if e["tipo"] == "panela")
        estado["cozinheiros"]["p1"]["mao"] = {"ing": "massa", "estado": "cru"}
        jogo.mandar(estado, "p1", panela["id"], 1000)
        with self.assertRaises(jogo.Recusado):
            jogo.mandar(estado, "p1", panela["id"], 2000)
        jogo.avancar(estado, estado["fim_ms"] - 1)
        self.assertEqual(panela["item"]["estado"], jogo.COZIDO)
        self.assertEqual(len(estado["pedidos"]), 1)
        jogo.avancar(estado, estado["fim_ms"])
        self.assertTrue(estado["acabou"])
        self.assertEqual((estado["pontos"], estado["perdidos"]), (0, 0))

    def test_dupla_simultanea_abre_uma_partida_e_preserva_as_duas_maos(self):
        fixtures.HouseConcurrencyTest.setUp(self)
        self.app.include_router(rota.router)
        race = fixtures.HouseConcurrencyTest.race
        respostas = race(self, [("POST", BASE + "/nova", {"solo": False})] * 2)
        vistas = [r.json()["partida"] for r in respostas]
        self.assertEqual(vistas[0]["id"], vistas[1]["id"])
        url = f"{BASE}/{vistas[0]['id']}/acao"
        pedidos = []
        for vista, ingrediente in zip(vistas, ["alface", "tomate"]):
            estacao = next(e for e in vista["estacoes"] if e["ing"] == ingrediente)
            pedidos.append(("POST", url, {"lado": vista["meu_lado"], "estacao": estacao["id"]}))
        for resposta in race(self, pedidos):
            self.assertIsNone(resposta.json()["partida"].get("recusado"))
        with self.sessions() as db:
            estado = db.get(MinigameMatch, vistas[0]["id"]).state
            self.assertCountEqual([c["mao"]["ing"] for c in estado["cozinheiros"].values()], ["alface", "tomate"])

    def test_expedientes_pela_api(self):
        fixtures.HouseConcurrencyTest.setUp(self)
        self.app.include_router(rota.router)
        with TestClient(self.app, headers=self.headers[0]) as ele, TestClient(self.app, headers=self.headers[1]) as ela:
            perfis = {"p1": ele, "p2": ela}
            self.assertEqual(ele.post(BASE + "/nova", json={"modo": "turbo"}).status_code, 422)
            for solo in [True, False]:
                relogio = 1_000_000
                with patch.object(jogo, "agora_ms", side_effect=lambda: relogio):
                    v = ele.post(BASE + "/nova", json={"solo": solo}).json()["partida"]
                    self.assertEqual(v["modo"], "tranquilo")
                    url = BASE + "/" + str(v["id"])
                    if not solo:
                        r = ela.post(url + "/acao", json={"lado": "p1", "estacao": v["dica"]["estacao"]})
                        self.assertEqual(r.status_code, 403)
                    receitas = []
                    lados = set()
                    for _ in range(200):
                        if v["acabou"]:
                            break
                        self.assertLessEqual(len(v["pedidos"]), 1)
                        dica = v["dica"]
                        if v["pedidos"]:
                            receita = v["pedidos"][0]["receita"]
                            if receita not in receitas:
                                receitas.append(receita)
                        if dica and not dica.get("esperar"):
                            lado = dica["lado"]
                            resposta = perfis[lado].post(url + "/acao", json={"lado": lado, "estacao": dica["estacao"]})
                            v = resposta.json()["partida"]
                            self.assertIsNone(v.get("recusado"), (dica, v.get("recusado")))
                            lados.add(lado)
                            relogio = max(relogio, v["resultado"]["chega_ms"])
                        else:
                            relogio = v["proximo_evento_ms"]
                        relogio += 500  # tempo de ler e escolher
                        v = ele.get(BASE).json()["partida"]
                    self.assertTrue(v["acabou"])
                    self.assertEqual(receitas, list(jogo.CARDAPIO_TRANQUILO))
                    self.assertEqual(lados, {"p1"} if solo else {"p1", "p2"})
                    self.assertEqual((v["entregues"], v["pontos"], v["perdidos"], v["errados"]), (4, 410, 0, 0))
                    self.assertEqual(v["premio_recebido"], 35 if solo else 8)
                    with ThreadPoolExecutor(2) as pool:
                        leituras = list(pool.map(lambda _: ele.get(BASE).json()["partida"], range(2)))
                    self.assertEqual([r["premio_ganho"] for r in leituras], [0, 0])
                    if not solo:
                        self.assertEqual(ela.get(BASE).json()["partida"]["premio_recebido"], 35)
                        ela.post(url + "/visto")
                    ele.post(url + "/visto")

            with self.sessions() as db:
                creditos = db.query(WalletTransaction).filter_by(reference="cozinha").all()
                self.assertCountEqual([(tx.user_id, tx.amount) for tx in creditos], [(1, 35), (1, 8), (2, 35)])
            v = ele.post(BASE + "/nova", json={"modo": "classico"}).json()["partida"]
            self.assertEqual(v["fim_ms"] - v["inicio_ms"], jogo.DURACAO_RODADA)
            with self.sessions() as db:
                partida = db.get(MinigameMatch, v["id"])
                legado = dict(partida.state)
                del legado["modo"]
                partida.state = legado
                db.commit()
            retomada = ele.post(BASE + "/nova", json={"modo": "tranquilo"}).json()["partida"]
            self.assertEqual((retomada["id"], retomada["modo"]), (v["id"], "classico"))
            fim = ele.post(f"{BASE}/{v['id']}/desistir").json()["partida"]
            self.assertEqual(fim["premio_recebido"], 0)


if __name__ == "__main__":
    unittest.main()
