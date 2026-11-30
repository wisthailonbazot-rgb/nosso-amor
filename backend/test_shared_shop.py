"""Compras da decoração e adoções feitas pelos dois moradores da mesma casa."""
import unittest
from unittest.mock import patch

import test_pet_routines as fixtures
from app.models import InventoryItem, Pet, ShopItem, Wallet, WalletTransaction
from app.routers import pet, shop


class SharedShopTests(unittest.TestCase):
    disposable_engine = fixtures.RoutineTests.disposable_engine
    race = fixtures.RoutineTests.race

    def setUp(self):
        fixtures.RoutineTests.setUp(self)
        self.app.include_router(shop.router)
        self.app.include_router(pet.router)
        with self.sessions.begin() as db:
            for wallet in db.query(Wallet):
                wallet.balance = 10000
        for obj, name in [(shop, "publish"), (pet, "publish"), (shop.push, "send_to_user")]:
            mock = patch.object(obj, name)
            mock.start()
            self.addCleanup(mock.stop)

    def test_two_purchases_of_same_sofa_deliver_both_units(self):
        action = ("POST", "/api/shop/buy", {"code": "house_sofa"})
        answers = self.race([action, action])
        self.assertEqual([r.status_code for r in answers], [200, 200])
        with self.sessions() as db:
            item = db.query(ShopItem).filter_by(code="house_sofa").one()
            rows = db.query(InventoryItem).filter_by(item_id=item.id, user_id=None).all()
            self.assertEqual([row.quantity for row in rows], [2])
            self.assertEqual([w.balance for w in db.query(Wallet)], [10000-item.price]*2)

    def test_retry_of_three_units_returns_receipt_then_a_new_order_buys_again(self):
        self.headers[1] = self.headers[0]
        body = {"code": "house_sofa", "quantity": 3, "request_id": "f703205e-dd44-45be-939a-b3a46d70a901"}
        replies = self.race([("POST", "/api/shop/buy", body)]*2)
        self.assertEqual([r.status_code for r in replies], [200, 200])
        self.assertEqual(replies[0].json(), replies[1].json())
        self.assertEqual(replies[0].json()["quantity"], 3)
        with self.sessions() as db:
            self.assertEqual(db.query(InventoryItem).one().quantity, 3)
            self.assertEqual(db.query(WalletTransaction).filter_by(source="purchase").count(), 1)
        next_order = {**body, "request_id": "23cfd971-f07b-45ad-90d9-21e2f4ec1735"}
        self.assertEqual(self.client.post("/api/shop/buy", json=next_order).status_code, 200)
        with self.sessions() as db:
            self.assertEqual(db.query(InventoryItem).one().quantity, 6)

    def test_separate_legacy_rows_can_supply_one_order(self):
        with self.sessions.begin() as db:
            item = db.query(ShopItem).filter_by(code="pet_racao").one()
            db.add_all([InventoryItem(item_id=item.id, quantity=1), InventoryItem(item_id=item.id, quantity=2)])
        response = self.client.post("/api/shop/consume",json={"code":"pet_racao","quantity":2})
        self.assertEqual(response.status_code,200,response.text)
        with self.sessions() as db:
            self.assertEqual(db.query(InventoryItem).one().quantity,1)

    def test_last_license_redeems_once_and_keeps_other_pets(self):
        with self.sessions.begin() as db:
            item = db.query(ShopItem).filter_by(code="pet_especie_gato").one()
            db.add(InventoryItem(item_id=item.id, quantity=1))
            before = db.query(Pet).count()
        action = ("POST", "/api/pet/adopt", {"species": "gato"})
        answers = self.race([action, action])
        self.assertEqual(sorted(r.status_code for r in answers), [200, 403])
        with self.sessions() as db:
            self.assertEqual(db.query(Pet).count(), before+1)
            self.assertEqual(db.query(Pet).filter_by(active=True).count(), 1)
            self.assertEqual(db.query(InventoryItem).count(), 0)

    def test_two_tabs_cannot_spend_the_same_balance_twice(self):
        self.headers[1] = self.headers[0]
        with self.sessions.begin() as db:
            items = db.query(ShopItem).filter(ShopItem.code.in_(["house_sofa", "house_poltrona"])).all()
            funds = max(item.price for item in items)
            db.get(Wallet, 1).balance = funds
        answers = self.race([("POST", "/api/shop/buy", {"code": code}) for code in ("house_sofa", "house_poltrona")])
        self.assertEqual(sorted(r.status_code for r in answers), [200, 400])
        with self.sessions() as db:
            payment = db.query(WalletTransaction).filter_by(source="purchase").one()
            self.assertEqual(db.get(Wallet, 1).balance, funds-payment.amount)
            self.assertEqual(db.query(InventoryItem).count(), 1)
