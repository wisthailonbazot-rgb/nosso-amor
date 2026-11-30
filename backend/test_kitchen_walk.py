import unittest

from app import cozinha


class KitchenWalkTests(unittest.TestCase):
    def test_every_station_can_be_reached_without_crossing_furniture(self):
        stations = cozinha.montar_estacoes(1)
        occupied = cozinha.celulas_ocupadas(stations)
        for col in range(cozinha.LARGURA):
            for row in range(cozinha.ALTURA):
                origin = (col, row)
                if origin in occupied or not cozinha._vizinhas_livres({"col": col, "row": row}, occupied):
                    continue
                for station in stations:
                    targets = cozinha._vizinhas_livres(station, occupied)
                    path = cozinha._trajeto_ate_estacao(origin, targets, occupied)
                    self.assertEqual(path[0], origin)
                    self.assertIn(path[-1], targets)
                    self.assertTrue(occupied.isdisjoint(path))
                    self.assertTrue(all(cozinha._distancia(a, b) == 1 for a, b in zip(path, path[1:])))

    def test_legacy_chef_behind_pantry_can_resume(self):
        game = cozinha.nova_partida(1, True, 42, 1000)
        chef = game["cozinheiros"]["p1"]
        chef["col"], chef["row"] = 0, 0
        pantry = next(s for s in game["estacoes"] if s["tipo"] == "d")
        cozinha.mandar(game, "p1", pantry["id"], 1800)
        self.assertNotEqual(tuple(chef["caminho"][0]), (0, 0))
        self.assertEqual(chef["mao"]["ing"], pantry["ing"])

    def test_service_counter_inside_closed_partition(self):
        with self.assertRaises(cozinha.Recusado):
            cozinha._trajeto_ate_estacao((0, 0), [(2, 2)], {(1, 0), (0, 1)})
