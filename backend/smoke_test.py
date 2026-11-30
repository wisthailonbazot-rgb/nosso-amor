"""Confere, do zero, se o app continua de pe depois de mexer no backend.

    .venv/Scripts/python.exe smoke_test.py

Sobe a API contra um banco SQLite descartavel, exercita as rotas de verdade
(pelo HTTP, nao chamando funcao interna) e imprime um relatorio. Sai com codigo 1
se qualquer verificacao falhar, entao serve em CI tambem.

Cada etapa do projeto acrescenta um bloco aqui. Nada e considerado pronto sem o
bloco correspondente passando.
"""

from __future__ import annotations

import os
import time
import sys
import tempfile
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

_TMP = tempfile.mkdtemp(prefix="casal_smoke_")
os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(_TMP, 'smoke.db')}"
os.environ["JWT_SECRET"] = "smoke-secret-descartavel-com-mais-de-32-chars"
os.environ["STORAGE_DIR"] = os.path.join(_TMP, "media")
os.environ["USER_A_SLUG"] = "ele"
os.environ["USER_A_NAME"] = "Ele"
os.environ["USER_A_PASSWORD"] = "senha123"
os.environ["USER_B_SLUG"] = "ela"
os.environ["USER_B_NAME"] = "Ela"
os.environ["USER_B_PASSWORD"] = "senha456"
os.environ["CYCLE_OWNER_SLUG"] = "ela"
os.environ["COUPLE_START_DATE"] = "2025-02-14"
os.environ.pop("VAPID_PUBLIC_KEY", None)  # push desligado: o teste nao manda push de verdade
os.environ.pop("VAPID_PRIVATE_KEY", None)

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

PASS, FAIL = 0, 0
_section = ""


def section(name: str) -> None:
    global _section
    _section = name
    print(f"\n--- {name} ---")


def check(label: str, condition: bool, detail: str = "") -> bool:
    global PASS, FAIL
    if condition:
        PASS += 1
        print(f"  ok   {label}")
    else:
        FAIL += 1
        print(f"  FALHA {label}" + (f"  [{detail}]" if detail else ""))
    return bool(condition)


class Session:
    """Um usuario logado, com o token grudado nas chamadas."""

    def __init__(self, client: TestClient, slug: str, password: str):
        self.client = client
        response = client.post("/api/auth/login", json={"slug": slug, "password": password})
        response.raise_for_status()
        body = response.json()
        self.token = body["token"]
        self.user = body["user"]
        self.id = self.user["id"]
        self.headers = {"Authorization": f"Bearer {self.token}"}

    def get(self, url, **kw):
        return self.client.get(url, headers=self.headers, **kw)

    def post(self, url, **kw):
        return self.client.post(url, headers=self.headers, **kw)

    def put(self, url, **kw):
        return self.client.put(url, headers=self.headers, **kw)

    def patch(self, url, **kw):
        return self.client.patch(url, headers=self.headers, **kw)

    def delete(self, url, **kw):
        return self.client.delete(url, headers=self.headers, **kw)


# ------------------------------------------------------------------ etapa 1
def test_infra(client: TestClient) -> None:
    section("Etapa 1 — infraestrutura e login")

    health = client.get("/api/health")
    check("/api/health responde", health.status_code == 200, health.text)

    # O Vite move o bundle final para o <head>. O detector de asset quebrado
    # precisa existir ANTES dele; no fim do <body> havia uma corrida em que o
    # 404 do bundle antigo chegava primeiro e sobrava apenas o fundo rosa.
    index_path = os.path.join(HERE, "..", "web", "index.html")
    with open(index_path, encoding="utf-8") as arquivo:
        index_source = arquivo.read()
    recovery_at = index_source.find("data-casal-recovery")
    app_module_at = index_source.find('type="module" src="/src/main.jsx"')
    check(
        "a recuperacao da tela rosa nasce antes do bundle",
        0 <= recovery_at < app_module_at,
        f"recovery={recovery_at}, modulo={app_module_at}",
    )
    # A regra aqui MUDOU, e a mudanca esta explicada porque ela desfaz uma trava
    # posta de proposito numa rodada anterior.
    #
    # A trava velha era "nao pode olhar o #root": um teste de raiz vazia disparava
    # recarga em aparelho lento, e o app baixava tudo duas vezes. Sao dois males
    # diferentes, e agora os dois aconteceram:
    #
    #   * olhar o #root cedo demais -> recarga falsa (o mal antigo);
    #   * nao olhar nunca -> aparelho preso no fundo rosa pra sempre quando o
    #     JavaScript morre na avaliacao do modulo, ANTES de existir React pra
    #     um ErrorBoundary pegar (o mal de agora, relatado no Android do dono).
    #
    # A regra nova nao e "nao olhar": e olhar TARDE. Doze segundos depois do
    # `load` — nao do inicio — e mais do que qualquer montagem legitima leva,
    # inclusive em 3G ruim, porque o `load` ja significa que todos os recursos
    # chegaram. O que se confere aqui e o PRAZO, que e o que separa a rede de
    # seguranca da recarga falsa.
    import re as _re2

    espera = _re2.search(r"(?:!raiz\.firstElementChild|raiz\.childElementCount === 0)[\s\S]{0,400}?\}, (\d+)\)", index_source)
    check(
        "a recuperacao so olha o #root DEPOIS de um prazo longo",
        bool(espera) and int(espera.group(1)) >= 6000,
        f"prazo encontrado: {espera.group(1) if espera else 'nenhum'} ms",
    )
    check(
        "e ela so age depois do load, nunca durante o carregamento",
        "addEventListener('load'" in index_source
        and index_source.index("addEventListener('load'") < index_source.index("getElementById('root')"),
    )
    public_dir = os.path.join(HERE, "..", "web", "public")
    with open(os.path.join(public_dir, "sw.js"), encoding="utf-8") as arquivo:
        worker_source = arquivo.read()
    with open(os.path.join(HERE, "..", "web", "src", "push.js"), encoding="utf-8") as arquivo:
        push_source = arquivo.read()
    # A versao do cache tem que AVANCAR, e nao ser um numero fixo.
    #
    # Antes esta linha exigia `casal-v6` cravado: subir pra v7 (que e o jeito de
    # apagar a casca velha de quem ficou preso) deixava o smoke vermelho, e um
    # teste que reprova o conserto e um teste que atrapalha. O que importa e que
    # exista uma versao e que ela nunca ande pra tras.
    versao = _re2.search(r"const CACHE = 'casal-v(\d+)'", worker_source)
    check(
        "o service worker tem versao de cache, pra invalidar a casca rosa",
        bool(versao) and int(versao.group(1)) >= 7,
        f"versao: {versao.group(1) if versao else 'nenhuma'}",
    )
    check("a atualizacao do worker ignora cache HTTP", "updateViaCache: 'none'" in push_source)

    # ---------------------------- o 404 guardado nao pode prender o app de novo
    #
    # Esta e a causa medida da tela rosa, e ela tem quatro passos:
    #
    #   1. publicar troca os containers em rolagem; por alguns segundos o
    #      index.html vem de um e o bundle do outro, e o bundle novo da 404;
    #   2. o navegador GUARDA esse 404 no cache HTTP;
    #   3. o `fetch` do worker usava o modo padrao, que consulta esse cache —
    #      entao devolvia o 404 guardado pra sempre, com o servidor ja inteiro
    #      (medido: curl 200 no mesmo endereco em que o navegador dava 404);
    #   4. e a recuperacao nao salvava, porque `caches.delete()` limpa a Cache
    #      API e NAO limpa o cache HTTP.
    #
    # As duas travas abaixo sao os dois consertos, um pra cada ponta.
    js_css = worker_source.split("Rede primeiro tamb", 1)[1]
    check(
        "o worker busca JS/CSS furando o cache HTTP",
        "cache: 'reload'" in js_css,
        "sem isso um 404 guardado prende o aparelho no fundo rosa",
    )
    check(
        "e a recuperacao recarrega num endereco novo",
        "recuperado=" in index_source,
        "location.reload() sozinho re-le o mesmo 404 guardado",
    )

    # ------------------- a pagina pode usar o proprio microfone e a propria camera
    #
    # O `Permissions-Policy` do app dizia `microphone=(), camera=()`. Lista vazia
    # NAO e "sem restricao extra": e **nenhuma origem pode**, e a propria pagina
    # esta incluida. Com isso o `getUserMedia` era recusado na hora, sem NUNCA
    # mostrar a pergunta, e `permissions.query` respondia `denied`.
    #
    # Foi a causa de "nao envia audio", e custou um dia inteiro — porque todo
    # lugar onde se procura mostra "liberado": o Chrome nao lista nada em
    # Configuracoes do site (nao e decisao do site, e a politica da PAGINA), a
    # permissao do app do navegador esta concedida, a chave geral do aparelho
    # esta ligada e `enumerateDevices` ainda devolve 1 microfone.
    #
    # E explicava a assimetria que parecia impossivel: no iPhone gravava, porque
    # o Safari nao aplica Permissions-Policy a `getUserMedia` em documento de
    # topo, e o Chrome aplica.
    # ------------------------- o tipo do arquivo e DECLARADO, nao adivinhado
    #
    # A tabela de tipos do sistema muda de maquina: o mesmo `.ogg` saiu como
    # `audio/ogg` no Windows e `text/plain` no container Linux. E a mesma familia
    # do `Permissions-Policy` logo abaixo — funciona na bancada, quebra no ar.
    from app.main import _tipo_do_arquivo

    for nome, esperado in (
        ("a.ogg", "audio/ogg"), ("a.m4a", "audio/mp4"),
        ("a.webm", "audio/webm"), ("a.wav", "audio/wav"),
        ("a.mp4", "video/mp4"), ("a.mov", "video/quicktime"),
    ):
        check(
            f"o tipo de {nome} e declarado por nos",
            _tipo_do_arquivo(nome) == esperado,
            f"deu {_tipo_do_arquivo(nome)!r}, esperado {esperado!r}",
        )

    # ------------------------------- dois toques rapidos nao gravam dois audios
    #
    # `iniciar()` e async: entre o toque e o `setGravando(true)` do fim ha um
    # `await` (pedir o microfone demora). Nessa janela o botao ainda vale, e o
    # segundo toque criava um SEGUNDO gravador — os dois empurrando no mesmo
    # saco de pedacos, o que sai e a mistura de duas codificacoes. Era o "grava
    # dois audios um por cima do outro" do dono.
    #
    # O que se confere aqui e que a tranca e um `ref` (vale na linha seguinte) e
    # nao estado (so vale no proximo render, tarde demais pra uma corrida dentro
    # de um `await`), e que cada gravacao tem o proprio saco de pedacos.
    chat_path = os.path.join(HERE, "..", "web", "src", "screens", "Chat.jsx")
    with open(chat_path, encoding="utf-8") as fonte:
        chat_source = fonte.read()
    chat_router_path = os.path.join(HERE, "app", "routers", "chat.py")
    with open(chat_router_path, encoding="utf-8") as fonte:
        chat_router_source = fonte.read()
    publicar_source = chat_router_source.split("def _publicar_mensagem", 1)[1].split("def nao_lidas", 1)[0]
    check(
        "o tempo real recebe dados prontos, nunca uma sessao SQL em outra thread",
        "publish_por_pessoa" not in publicar_source
        and "for user_id in hub.online_users()" in publicar_source
        and "to_user=user_id" in publicar_source,
        "capturar db/row numa funcao agendada reabre a corrida que dava erro 500 no video",
    )
    abrir = chat_source.split("async function iniciar()", 1)[1].split("async function abrirGravacao", 1)[0]
    # Sem os comentarios: o proprio comentario diz "antes de qualquer `await`",
    # e a busca crua batia nessa palavra em vez de no codigo. A explicacao tem
    # que poder citar o que explica.
    abrir_codigo = _re2.sub("//[^" + chr(10) + "]*", "", abrir)
    check(
        "a tranca do gravador e sincrona (ref), nao estado",
        "ref.current.abrindo" in abrir_codigo
        and abrir_codigo.index("ref.current.abrindo") < abrir_codigo.index("await"),
        "com estado a corrida passa: setState so vale no proximo render",
    )
    recorder_path = os.path.join(HERE, "..", "web", "src", "lib", "audioRecorder.js")
    with open(recorder_path, encoding="utf-8") as fonte:
        recorder_source = fonte.read()
    check(
        "e cada gravacao tem o proprio saco de pedacos",
        recorder_source.count("const chunks = []") >= 2 and "ref.current.chunks.push" not in chat_source,
        "empurrar no saco compartilhado e o que mistura dois audios",
    )
    check(
        "iPhone grava WAV PCM em vez do MP4 fragil do Safari",
        "isIOSDevice(nav)" in recorder_source and "encodeVoiceWav" in recorder_source and "audio/wav" in recorder_source,
    )
    check(
        "chat oferece gravar e escolher video",
        chat_source.count('accept="video/*"') >= 2
        and 'capture="environment"' in chat_source
        and "/api/chat/video" in chat_source,
        "faltou uma entrada de video ou a rota de envio",
    )
    check(
        "video recebido toca dentro da conversa no celular",
        "<video" in chat_source and "playsInline" in chat_source
        and 'preload="metadata"' in chat_source,
        "o componente de reproducao compativel com iPhone/Android sumiu",
    )
    dockerfile_path = os.path.join(HERE, "..", "Dockerfile")
    with open(dockerfile_path, encoding="utf-8") as fonte:
        docker_source = fonte.read()
    check(
        "a imagem de producao tem ffmpeg para normalizar video do iPhone",
        "ffmpeg" in docker_source,
    )
    import subprocess as _subprocess_audio
    audio_test = _subprocess_audio.run(
        ["node", os.path.join(HERE, "..", "web", "test-audio-recorder.mjs")],
        capture_output=True, text=True, timeout=30,
    )
    check("o WAV do iPhone tem cabecalho e amostragem validos", audio_test.returncode == 0,
          audio_test.stdout + audio_test.stderr)

    politica = health.headers.get("permissions-policy", "")
    check(
        "a pagina pode usar o microfone (Permissions-Policy)",
        "microphone=(self)" in politica,
        f"veio: {politica!r} — com microphone=() o navegador nem pergunta",
    )
    check(
        "e pode usar a camera",
        "camera=(self)" in politica,
        f"veio: {politica!r} — e a camera que tira foto na hora",
    )
    check(
        "e ninguem alem da propria pagina",
        "*" not in politica,
        f"veio: {politica!r}",
    )

    config = client.get("/api/config").json()
    slugs = {u["slug"] for u in config["users"]}
    check("tela de login conhece os dois", slugs == {"ele", "ela"}, str(slugs))
    check("push desligado sem chave VAPID", config["push_enabled"] is False)

    bad = client.post("/api/auth/login", json={"slug": "ele", "password": "errada"})
    check("senha errada da 401", bad.status_code == 401, bad.text)

    unknown = client.post("/api/auth/login", json={"slug": "ninguem", "password": "x"})
    check("usuario inexistente da 401 (nao 404)", unknown.status_code == 401, unknown.text)

    naked = client.get("/api/me")
    check("/api/me sem token da 401", naked.status_code == 401, naked.text)

    # rota de API inexistente tem que dar 404 em JSON, nao a pagina do app com 200:
    # devolver HTML aqui faz o app quebrar com erro que nao explica nada
    ghost = client.get("/api/rota-que-nao-existe")
    check("rota de API inexistente da 404", ghost.status_code == 404, str(ghost.status_code))
    check("e nao devolve o HTML do app", "<!doctype html" not in ghost.text.lower(), ghost.text[:80])

    preflight = client.options(
        "/api/house/room/sala/layout",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "PUT",
        },
    )
    check("editor da casa libera PUT no navegador", preflight.status_code == 200, preflight.text)

    # A tela do pet mantem WebSocket aberto enquanto aplica decaimento. O SQLite
    # local precisa esperar uma escrita curta e usar WAL, senao a tela pode ficar
    # vazia com "database is locked" embora producao (PostgreSQL) esteja normal.
    from app.db import engine
    with engine.connect() as connection:
        busy = connection.exec_driver_sql("PRAGMA busy_timeout").scalar()
        journal = connection.exec_driver_sql("PRAGMA journal_mode").scalar()
    check("SQLite espera gravacoes concorrentes", busy >= 30000, str(busy))
    check("SQLite local usa WAL", str(journal).lower() == "wal", str(journal))


def test_push_endereco(client: TestClient, ele: Session, ela: Session) -> None:
    """O aparelho que troca de endereco de push sozinho.

    ISTO E O CONSERTO DE 26/08 do "as vezes o iPhone para de avisar e nunca mais
    volta". A assinatura de push nao e eterna: o proprio sistema a invalida e
    cria outra, e o iOS faz isso com o app fechado. Quando acontece, quem sabe o
    endereco novo e so o service worker — que roda sem pagina, sem token e sem
    `localStorage`. Se ninguem contasse, o servidor ficava mandando pro endereco
    morto ate levar 410 e apagar o registro, e o aparelho ficava mudo pra sempre.

    A rota nao pede token, e nao pode pedir: exigindo login, ela nunca poderia
    ser chamada na unica situacao em que existe pra ser usada. Quem prova a
    identidade e o endereco ANTIGO — uma URL longa e aleatoria que so aquele
    aparelho conhece. Por isso os dois casos abaixo importam tanto quanto o
    caminho feliz: sem endereco antigo conhecido ela tem que RECUSAR, e nunca
    adivinhar um dono (adivinhar mandaria as mensagens do casal pro celular
    errado).
    """
    section("Push — o aparelho que troca de endereco sozinho")

    velho = "https://web.push.apple.com/aparelho-dela-antigo-0001"
    novo_end = "https://web.push.apple.com/aparelho-dela-novo-0002"
    registrou = ela.post(
        "/api/push/subscribe",
        json={"endpoint": velho, "p256dh": "chave-publica-de-teste", "auth": "auth-teste",
              "label": "iPhone"},
    )
    check("o aparelho se registra", registrou.status_code == 200, registrou.text)

    # O caso principal: o service worker avisa, SEM token.
    trocou = client.post(
        "/api/push/resubscribe",
        json={"old_endpoint": velho, "endpoint": novo_end,
              "p256dh": "chave-nova", "auth": "auth-nova"},
    )
    check("o service worker troca o endereco sem token", trocou.status_code == 200, trocou.text)
    check("e a troca e aceita", trocou.json().get("ok") is True, trocou.text)

    aparelhos = ela.get("/api/push/status").json()["devices"]
    check("continua sendo UM aparelho, nao dois", len(aparelhos) == 1, str(aparelhos))
    from app.db import SessionLocal
    from app.models import PushSubscription
    db = SessionLocal()
    try:
        linha = db.query(PushSubscription).filter(PushSubscription.user_id == ela.id).one()
        check("com o endereco novo", linha.endpoint == novo_end, linha.endpoint)
        check("a chave nova entrou junto", linha.p256dh == "chave-nova", linha.p256dh)
        check("e o dono nao mudou", linha.user_id == ela.id, str(linha.user_id))
    finally:
        db.close()

    # Sem endereco antigo conhecido nao ha como saber de quem e: recusa.
    perdido = client.post(
        "/api/push/resubscribe",
        json={"old_endpoint": "", "endpoint": "https://web.push.apple.com/sei-la",
              "p256dh": "x" * 12, "auth": "yyyy"},
    )
    check("sem endereco antigo, recusa", perdido.json().get("ok") is False, perdido.text)
    check(
        "e nao inventa um aparelho novo",
        len(ele.get("/api/push/status").json()["devices"]) == 0,
        str(ele.get("/api/push/status").json()["devices"]),
    )

    # Chamar duas vezes com o mesmo par nao pode duplicar (a rede repete).
    client.post(
        "/api/push/resubscribe",
        json={"old_endpoint": novo_end, "endpoint": novo_end,
              "p256dh": "chave-nova", "auth": "auth-nova"},
    )
    check(
        "repetir a mesma troca nao duplica o aparelho",
        len(ela.get("/api/push/status").json()["devices"]) == 1,
        str(ela.get("/api/push/status").json()["devices"]),
    )

    # Limpa: o resto da bateria conta com os dois sem aparelho registrado.
    ela.post("/api/push/unsubscribe", json={"endpoint": novo_end})


def test_sessions(client: TestClient) -> tuple[Session, Session]:
    section("Etapa 1 — sessao dos dois")
    ele = Session(client, "ele", "senha123")
    ela = Session(client, "ela", "senha456")
    check("os dois entraram", ele.id != ela.id, f"{ele.id} vs {ela.id}")

    me = ele.get("/api/me").json()
    check("/api/me devolve o parceiro", me["partner"]["slug"] == "ela", str(me["partner"]))
    check("saldo comeca zerado", me["balance"] == 0, str(me["balance"]))
    check(
        "contador de dias tem data de inicio",
        me["couple"]["start_date"] == "2025-02-14",
        str(me["couple"]),
    )

    me_ela = ela.get("/api/me").json()
    check("so ela registra ciclo", me_ela["user"]["tracks_cycle"] is True)
    check("ele nao registra ciclo", me["user"]["tracks_cycle"] is False)
    return ele, ela


def test_realtime_delivery(client: TestClient) -> None:
    """Prova a entrega real; testar só o banco deixa o chat parecer pronto."""
    from concurrent.futures import ThreadPoolExecutor, TimeoutError

    section("Etapa 3 — chat chega sem atualizar a página")
    ele = Session(client, "ele", "senha123")
    ela = Session(client, "ela", "senha456")
    with client.websocket_connect(f"/ws?token={ela.token}") as ws:
        sent = ele.post("/api/chat", json={"content": "tempo-real-smoke"})
        check("mensagem foi gravada", sent.status_code == 200, sent.text)

        def receive_chat():
            for _ in range(4):
                message = ws.receive_json()
                if message.get("event") == "chat":
                    return message
            return None

        pool = ThreadPoolExecutor(max_workers=1)
        future = pool.submit(receive_chat)
        try:
            event = future.result(timeout=3)
        except TimeoutError:
            event = None
        finally:
            pool.shutdown(wait=False, cancel_futures=True)
        check("WebSocket recebeu sem recarregar", event is not None, str(event))
        check(
            "evento trouxe a mensagem certa",
            event is not None and event["data"]["message"]["content"] == "tempo-real-smoke",
            str(event),
        )

    # ------------------- o token de midia do evento e de QUEM LE, nao de quem manda
    #
    # O evento ao vivo era montado UMA vez, com o token de quem enviou, e mandado
    # igual pros dois. Quem RECEBIA um audio ficava com um endereco emprestado:
    # tocava enquanto o token do outro valia, e parava depois — enquanto pra quem
    # mandou continuava funcionando. Assimetrico, e recarregar a tela escondia
    # (a leitura normal sempre montou o token certo).
    #
    # Aqui ELE manda um audio e ELA escuta pelo socket: o `sub` do token que
    # chega tem que ser o dela.
    import base64
    import json as _json

    with client.websocket_connect(f"/ws?token={ela.token}") as ws:
        # os primeiros bytes sao o que decide o tipo; o resto e enchimento
        arquivo = b"OggS" + bytes(2048)
        enviado = client.post(
            "/api/chat/audio",
            headers={"Authorization": f"Bearer {ele.token}"},
            files={"file": ("recado.ogg", arquivo, "audio/ogg")},
            data={"duration_ms": "1200"},
        )
        check("audio de teste foi aceito", enviado.status_code == 200, enviado.text[:160])

        def receber_audio():
            for _ in range(6):
                m = ws.receive_json()
                if m.get("event") == "chat" and m["data"]["message"]["type"] == "audio":
                    return m
            return None

        pool = ThreadPoolExecutor(max_workers=1)
        future = pool.submit(receber_audio)
        try:
            evento = future.result(timeout=3)
        except TimeoutError:
            evento = None
        finally:
            pool.shutdown(wait=False, cancel_futures=True)

        check("o audio chegou pelo socket", evento is not None, str(evento)[:160])
        dono = None
        if evento:
            url = evento["data"]["message"]["media"] or ""
            corpo = url.split("token=")[-1].split(".")[1]
            corpo += "=" * (-len(corpo) % 4)
            dono = _json.loads(base64.urlsafe_b64decode(corpo))["sub"]
        check(
            "e o token da midia e de QUEM LE, nao de quem mandou",
            dono == str(ela.id),
            f"token veio para o usuario {dono}, e quem le e o {ela.id}",
        )


def test_seed(client: TestClient) -> None:
    section("Etapa 1 — conteudo semeado")
    from app import catalog
    from app.db import SessionLocal
    from app.models import InventoryItem, Pet, QuizQuestion, Room, RoomLayout, ShopItem

    db = SessionLocal()
    try:
        rooms = db.query(Room).all()
        check("comodos criados", len(rooms) >= 5, str(len(rooms)))
        sala = next((r for r in rooms if r.code == "sala"), None)
        check("sala ja vem desbloqueada", sala is not None and sala.unlocked)
        # A partir da Etapa 4 o QUINTAL tambem nasce aberto: a area de fora e o
        # comeco do caminho pra rua, e cobrar por ela travaria o mapa do bairro.
        check(
            "so sala e quintal vem abertos",
            sorted(r.code for r in rooms if r.unlocked) == ["quintal", "sala"],
            str(sorted(r.code for r in rooms if r.unlocked)),
        )
        check(
            "os comodos de dentro sao pagos",
            all(r.unlock_price > 0 for r in rooms if not r.unlocked),
            str([(r.code, r.unlock_price) for r in rooms if not r.unlocked]),
        )
        check(
            "a varanda tem uma porta real para o quintal",
            any({d["a"], d["b"]} == {"varanda", "quintal"} for d in catalog.DOORS),
            str(catalog.DOORS),
        )
        house_source = open(os.path.join(HERE, "..", "web", "src", "screens", "House.jsx"), encoding="utf-8").read()
        check(
            "a casa usa uma planta unica, nao um cenario por comodo",
            "<HouseLotCanvas" in house_source and "<RoomCanvas" not in house_source and "<PropertyCanvas" not in house_source,
            "House.jsx voltou a montar uma tela separada",
        )
        import subprocess
        geometry = subprocess.run(
            ["node", os.path.join(HERE, "..", "web", "test-house-plan.mjs")],
            capture_output=True, text=True, timeout=30,
        )
        check("geometria e caminhos reais nas 8 ampliacoes", geometry.returncode == 0,
              geometry.stdout + geometry.stderr)
        city = subprocess.run(
            ["node", os.path.join(HERE, "..", "web", "test-city-map.mjs")],
            capture_output=True, text=True, timeout=30,
        )
        check("a cidade liga todos os lugares por ruas caminhaveis", city.returncode == 0,
              city.stdout + city.stderr)
        furniture_audit = subprocess.run(
            ["node", os.path.join(HERE, "..", "web", "test-furniture-audit.mjs")],
            capture_output=True, text=True, timeout=30,
        )
        check("todos os moveis passam a auditoria nas quatro rotacoes", furniture_audit.returncode == 0,
              furniture_audit.stdout + furniture_audit.stderr)

        city_canvas = open(
            os.path.join(HERE, "..", "web", "src", "render", "CityCanvas.jsx"),
            encoding="utf-8",
        ).read()
        check(
            "a cidade tem moradores, carros, ceu e praca em movimento",
            all(nome in city_canvas for nome in (
                "WALKERS", "drawCar", "drawSkyLife", "drawPlazaLife", "partnerAvatar",
            )),
            "alguma das camadas de vida da cidade sumiu",
        )
        check(
            "um erro de ator nao encerra o laco animado da cidade",
            "try {" in city_canvas
            and "if(alive)frame=requestAnimationFrame(render)" in city_canvas
            and "alive=false" in city_canvas,
            "uma excecao de desenho voltaria a congelar todos os objetos",
        )

        items = db.query(ShopItem).filter(ShopItem.active.is_(True)).all()
        by_cat = {}
        for item in items:
            by_cat[item.category] = by_cat.get(item.category, 0) + 1
        check("loja tem as tres categorias", set(by_cat) == {"pet", "avatar", "house"}, str(by_cat))
        check("nenhum item de graca por engano", all(i.price > 0 for i in items))
        check("perguntas do quiz semeadas", db.query(QuizQuestion).count() >= 15)
        check("pet existe e ainda sem especie", (db.query(Pet).first() or Pet()).species == "")
        starter=(db.query(RoomLayout).filter(RoomLayout.room_id==sala.id).first() or RoomLayout()).grid_data or {}
        starter_codes={entry["code"] for entry in starter.get("items",[])}
        check("sala inicial já tem o básico",{"house_sofa","house_mesa","house_caminha_pet","house_comedouro"}<=starter_codes,str(starter_codes))
        check("os móveis básicos pertencem ao casal",db.query(InventoryItem).filter(InventoryItem.user_id.is_(None)).count()>=4)

        # Loja nao pode vender cartão vazio. O catálogo é Python e o renderer é
        # JS, então esta ponte explícita barra item novo sem arte já no smoke.
        import re
        from app import catalog
        furniture_path = os.path.join(HERE, "..", "web", "src", "render", "furniture.js")
        with open(furniture_path, encoding="utf-8") as source:
            javascript = source.read()
        shape_block = javascript.split("export const SHAPES = {", 1)[1].split("\n}", 1)[0]
        drawn = set(re.findall(r"^\s{2}([a-zA-Z0-9_]+)\(", shape_block, re.MULTILINE))
        sold = {
            item["metadata"]["shape"]
            for item in catalog.SHOP_ITEMS
            if item["category"] == "house" and ":" not in item["metadata"]["shape"]
        }
        check("todo móvel vendido tem desenho", sold <= drawn, str(sorted(sold - drawn)))

        # A TRAVA VOLTOU AO LADO DE ORIGEM, e as duas viradas ficam registradas
        # porque juntas contam a historia inteira:
        #
        #   1. era "so nossos desenhos" e proibia `drawKenneyItem`;
        #   2. o dono pediu pra experimentar o kit Kenney, e ela virou "tenta o
        #      Kenney primeiro, cai no nosso quando o PNG nao vem";
        #   3. ele viu rodando e mandou remover — "nao funcionaram direito".
        #
        # O passo 3 nao e recuo: e a alternativa testada de verdade, no ar, e
        # descartada por quem usa. A caminha do bichinho virava travesseiro azul,
        # o quadro virava espelho de banheiro, os PNGs nao aceitam a cor por item
        # (a loja vende o mesmo movel em cores) e o que nao tinha equivalente
        # ficava desenhado por codigo do lado do que tinha — dois estilos na
        # mesma sala.
        #
        # A trava existe pra que ninguem (inclusive eu) reintroduza isso sem um
        # motivo novo. Se um dia houver, e so mudar aqui de novo — com o porque.
        check(
            "a casa usa somente os nossos moveis desenhados",
            "drawKenneyItem" not in javascript and "furnitureKenney" not in javascript,
            "o kit externo voltou; ver secao 9.27 do HANDOFF antes de manter",
        )
        kenney_dir = os.path.join(HERE, "..", "web", "public", "kenney-furniture")
        check(
            "e os PNGs do kit nao ficaram esquecidos no disco",
            not os.path.isdir(kenney_dir),
            kenney_dir,
        )

        # A MESMA ponte, pras cartas do jogo da memoria.
        #
        # Aqui a arte e ARQUIVO (a unica do app que e), e arquivo faltando nao da
        # erro: o `<img>` nao carrega e sobra um quadrado branco. Duas cartas em
        # branco viram um par que ninguem consegue distinguir das outras duas em
        # branco — o jogo parece quebrado sem nada no console pra explicar.
        from app.routers.games import CARTAS

        cartas_dir = os.path.join(HERE, "..", "web", "public", "cartas")
        no_disco = {
            nome[:-5]
            for nome in os.listdir(cartas_dir)
            if nome.endswith(".webp")
        } if os.path.isdir(cartas_dir) else set()
        check(
            "toda carta da memoria tem imagem no disco",
            set(CARTAS) <= no_disco,
            str(sorted(set(CARTAS) - no_disco)),
        )
        check(
            "e nenhuma imagem sobrando sem carta",
            no_disco <= set(CARTAS),
            str(sorted(no_disco - set(CARTAS))),
        )
        check("o baralho tem mais assuntos do que cabe numa rodada", len(CARTAS) > 8, str(len(CARTAS)))

        # A MESMA ponte, pras duas ilustracoes do fim da batalha naval.
        #
        # Sao as unicas imagens de arquivo do app fora as cartas, e valem pela
        # mesma razao: geradas por IA, sem estado e sem grade pra encaixar. E
        # falham do mesmo jeito CALADO — a tela de fim aparece com um buraco no
        # lugar da ilustracao e nada no console explica. O `<img>` esta escrito
        # na mao no `GameNaval.jsx`, entao aqui a lista e conferida contra o
        # que o JSX realmente pede, e nao contra uma copia que poderia
        # envelhecer sozinha.
        jsx = os.path.join(HERE, "..", "web", "src", "screens", "GameNaval.jsx")
        with open(jsx, encoding="utf-8") as fonte:
            texto = fonte.read()
        import re as _re

        pedidas = set(_re.findall(r"'/(naval-[a-z]+\.webp)'", texto))
        publico = os.path.join(HERE, "..", "web", "public")
        faltando = sorted(n for n in pedidas if not os.path.isfile(os.path.join(publico, n)))
        check("a tela de fim da naval pede as duas ilustracoes", len(pedidas) == 2, str(sorted(pedidas)))
        check("e as duas estao no disco", not faltando, str(faltando))

        # ------------------------------------------- o som de jogo tem arquivo
        #
        # A MESMA ponte, agora pro audio — e ele falha ainda mais calado que a
        # imagem. `tocarEfeito` devolve `false` quando o arquivo nao vem, e o
        # bipe sintetizado assume: o jogo continua funcionando, ninguem ve erro
        # nenhum, e o pacote de sons simplesmente nunca toca. E a rede de
        # seguranca fazendo o defeito desaparecer, que e o pior tipo de defeito.
        #
        # Por isso a lista sai do CODIGO (`jogoAudio.js`), e nao de uma copia
        # aqui que envelheceria sozinha na primeira vez que alguem acrescentasse
        # um som.
        audio_js = os.path.join(HERE, "..", "web", "src", "jogoAudio.js")
        with open(audio_js, encoding="utf-8") as fonte:
            texto_audio = fonte.read()
        sons = set(_re.findall(r"'(/sons/[A-Za-z0-9/_-]+\.ogg)'", texto_audio))
        check("jogoAudio declara os sons de jogo", len(sons) >= 6, str(sorted(sons)))

        pet_audio_js = os.path.join(HERE, "..", "web", "src", "petAudio.js")
        with open(pet_audio_js, encoding="utf-8") as fonte:
            texto_pet_audio = fonte.read()
        sons_pet = set(_re.findall(r"'(/sons/[A-Za-z0-9/_-]+\.ogg)'", texto_pet_audio))
        passos_pet = {f"/sons/bichos/passo-{n}.ogg" for n in range(1, 5)}
        check(
            "as seis especies tem voz gravada e os passos tem quatro variacoes",
            all(f"{especie}:" in texto_pet_audio for especie in (
                "gato", "cachorro", "coelho", "passaro", "capivara", "dragao",
            ))
            and len(sons_pet) >= 12
            and "[1, 2, 3, 4].map" in texto_pet_audio,
            str(sorted(sons_pet | passos_pet)),
        )
        sons |= sons_pet | passos_pet
        sem_arquivo = sorted(
            caminho for caminho in sons
            if not os.path.isfile(os.path.join(publico, caminho.lstrip("/")))
        )
        check("e todo som declarado tem arquivo no disco", not sem_arquivo, str(sem_arquivo))

        # O credito nao pode ficar so num comentario: comentario some em refatoracao,
        # e ai a origem e a licenca de cada arquivo se perdem. O arquivo de creditos
        # e versionado de proposito.
        creditos = os.path.join(publico, "sons", "CREDITOS.md")
        check("os sons tem arquivo de creditos", os.path.isfile(creditos))
        if os.path.isfile(creditos):
            with open(creditos, encoding="utf-8") as fonte:
                texto_creditos = fonte.read()
            nao_creditados = sorted(
                caminho for caminho in sons
                if os.path.basename(caminho) not in texto_creditos
            )
            check("e todo som esta creditado", not nao_creditados, str(nao_creditados))

        house_canvas = open(
            os.path.join(HERE, "..", "web", "src", "render", "HouseLotCanvas.jsx"),
            encoding="utf-8",
        ).read()
        with open(os.path.join(HERE, "..", "web", "src", "world", "lotResidents.js"), encoding="utf-8") as source:
            resident_motion = source.read()
        with open(os.path.join(HERE, "..", "web", "src", "world", "lotWorld.js"), encoding="utf-8") as source:
            house_world = source.read()
        check(
            "o som de passo acompanha celulas realmente percorridas",
            all("'pet-step'" in renderer and "traffic.update(" in renderer for renderer in (house_canvas, house_world))
            and "walk.footDistance+=moved" in resident_motion and "onStep?.(pet.species)" in resident_motion,
            "a planta e a casa 3D precisam usar os passos por distância do mesmo morador",
        )

        pet_router = open(
            os.path.join(HERE, "app", "routers", "pet.py"), encoding="utf-8"
        ).read()
        pet_items = pet_router.split('def items(', 1)[1].split(
            "# ------------------------------------------------------------------ escolha", 1
        )[0]
        check(
            "a lista de itens do pet e somente leitura e nao disputa o decay",
            "apply_decay" not in pet_items and "db.commit()" not in pet_items,
            "GET /api/pet e /api/pet/items abrem juntos; duas gravacoes travam o SQLite",
        )
        # Duas sessões HTTP e um banco descartável próprio. Exercita o
        # conflito de escrita e verifica também que o carinho só paga uma vez.
        from test_pet_read_concurrency import PetReadConcurrency

        caso = PetReadConcurrency("test_cuddle_while_other_profile_opens_pet")
        resultado = caso.run()
        check(
            "a abertura do pet durante o carinho le o estado confirmado e preserva uma recompensa",
            resultado.wasSuccessful() and resultado.testsRun == 1,
            "\n".join(trace for _, trace in resultado.errors + resultado.failures),
        )

        # --------------------------- funcao usada e nao definida no desenho
        #
        # O empacotador pega import que nao existe, mas NAO pega uma funcao
        # local que sumiu: isso vira `ReferenceError` so na hora de desenhar, e
        # a tela inteira do jogo cai com "Alguma coisa quebrou aqui".
        #
        # Aconteceu DUAS vezes na mesma sessao, e pela mesma razao: eu reescrevi
        # blocos grandes por script e a faixa substituida levou junto uma funcao
        # que estava no meio dela (`visivel`, `pontosDosRotulos`). A build passou
        # nas duas, e so o navegador reclamou.
        #
        # Este verificador e pequeno de proposito — ele nao entende JavaScript,
        # so procura `nome(` que nao tenha `nome` definido no arquivo nem vindo
        # de um import. Isso ja cobre o defeito que aconteceu, que e o que
        # importa.
        GLOBAIS_JS = {
            "Math", "Object", "Array", "Map", "Set", "Number", "String", "Boolean",
            "JSON", "Date", "document", "window", "requestAnimationFrame",
            "cancelAnimationFrame", "isNaN", "parseInt", "parseFloat", "Promise",
            "ResizeObserver", "if", "for", "while", "switch", "catch", "return",
            "typeof", "function", "new", "of", "in", "do",
            # nao sao funcoes: sao cor e endereco dentro de texto de CSS
            "rgba", "rgb", "url",
        }
        render_dir = os.path.join(HERE, "..", "web", "src", "render")
        for nome_arq in ("cozinha.js", "naval.js"):
            caminho = os.path.join(render_dir, nome_arq)
            if not os.path.isfile(caminho):
                continue
            with open(caminho, encoding="utf-8") as fonte:
                bruto = fonte.read()
            limpo = _re.sub(r"/\*.*?\*/", " ", bruto, flags=_re.S)
            limpo = _re.sub(r"//[^\n]*", " ", limpo)
            definidos = set(_re.findall(r"function\s+(\w+)\s*\(", limpo))
            definidos |= set(_re.findall(r"(?:const|let|var)\s+(\w+)\s*=", limpo))
            for bloco in _re.findall(r"import\s*\{([^}]*)\}", limpo):
                definidos |= {n.strip().split(" as ")[-1].strip() for n in bloco.split(",") if n.strip()}
            for bloco in _re.findall(r"(?:const|let)\s*\{([^}]*)\}\s*=", limpo):
                definidos |= {n.strip().split(":")[-1].strip() for n in bloco.split(",") if n.strip()}
            chamados = {m.group(1) for m in _re.finditer(r"(?<![.\w$])([a-z_$][\w$]*)\s*\(", limpo)}
            faltando = sorted(c for c in chamados if c not in definidos and c not in GLOBAIS_JS)
            check(f"{nome_arq}: nenhuma funcao usada sem existir", not faltando, str(faltando))

        # ------------------------------- o bilhete de volta do push (o "ack")
        #
        # O dono relatou que as notificacoes nao funcionam nem no Android nem no
        # iPhone, mesmo com a permissao dada. Do lado do servidor tudo parecia
        # certo — e parecia mesmo, porque "enviado" so quer dizer que o servico
        # de push ACEITOU. A Apple aceita e depois decide se mostra.
        #
        # O `ack` fecha esse buraco: cada push leva um numero, o service worker
        # devolve dizendo se conseguiu mostrar, e agora isso fica GUARDADO (antes
        # ia so pro log, e log ninguem le do celular). E o que permite a tela de
        # Perfil separar tres falhas que pareciam iguais.
        from app import push as push_mod

        push_mod.registrar_envio("abc123", 1, 2)
        antes = push_mod.ver_ack("abc123", 1)
        check("o envio fica registrado esperando resposta",
              antes is not None and antes["mostrou"] is None, str(antes))
        check("e diz quantos aparelhos aceitaram", antes["aceitos"] == 2, str(antes))
        check("mas so o dono enxerga", push_mod.ver_ack("abc123", 2) is None)
        push_mod.anotar_ack("abc123", True, "completa", "")
        depois = push_mod.ver_ack("abc123", 1)
        check("o aparelho confirma que mostrou", depois["mostrou"] is True, str(depois))
        check("ack desconhecido nao inventa resposta",
              push_mod.ver_ack("nao-existe", 1) is None)
        # O teto impede que um app que nunca responde faca o dicionario crescer
        # pra sempre.
        for i in range(push_mod._ACKS_TETO + 15):
            push_mod.registrar_envio(f"lixo{i}", 1, 1)
        check("a lista de bilhetes tem teto",
              len(push_mod._ACKS) <= push_mod._ACKS_TETO, str(len(push_mod._ACKS)))

        # ------------------------------------- toda estacao tem nome escrito
        #
        # O dono nao conseguiu jogar a primeira versao da cozinha: "visualmente
        # os negocios sao tudo iguais, so muda a cor". A resposta foi silhueta
        # propria por estacao MAIS o nome escrito na tela.
        #
        # Um tipo de estacao sem nome no mapa `NOMES` nao da erro: ele cai no
        # `|| r.tipo` e aparece na tela como o CODIGO ("tabua", "d"), que e pior
        # do que nao ter nome nenhum — parece defeito. E o dia em que alguem
        # acrescentar uma estacao nova e exatamente o dia em que isso acontece.
        from app.cozinha import NIVEIS, montar_estacoes

        cozinha_jsx = os.path.join(HERE, "..", "web", "src", "screens", "GameCozinha.jsx")
        with open(cozinha_jsx, encoding="utf-8") as fonte:
            texto_cozinha = fonte.read()
        bloco = _re.search(r"const NOMES = \{(.*?)\}", texto_cozinha, _re.S)
        nomeados = set(_re.findall(r"(\w+):", bloco.group(1))) if bloco else set()
        # a despensa e a excecao: ela usa o nome do INGREDIENTE, nao um fixo
        tipos = {
            e["tipo"] for nivel in NIVEIS for e in montar_estacoes(nivel)
        } - {"d"}
        check("a tela tem nome pra toda estacao da cozinha",
              tipos <= nomeados, str(sorted(tipos - nomeados)))

        # O ciclo de import entre `sound.js` e `jogoAudio.js` NAO pode voltar.
        #
        # `sound.js` importa `jogoAudio.js` (e ele quem reparte `playSound`), entao
        # a volta fecharia o ciclo. Ciclo de modulo nao estoura na hora: funciona
        # ate o empacotador mudar a ordem de avaliacao, e ai um lado nasce
        # `undefined` e o som some SEM ERRO NENHUM na tela. O contexto de audio e
        # entregue por `usarContexto`, e a seta aponta pra um lado so.
        check(
            "jogoAudio nao importa de volta o sound.js",
            "from './sound'" not in texto_audio,
            "voltou o ciclo de import",
        )
        check(
            "e o contexto de audio e entregue, nao importado",
            "usarContexto" in texto_audio,
        )
        # ------------------------------------- o navio encaixa na casa (iPhone)
        #
        # No iPhone do dono a naval saia com os navios GIGANTES, atravessando o
        # tabuleiro por cima dos botoes. A arte estava certa — a bancada media a
        # proporcao e a emenda e dava verde. O defeito era de LAYOUT, e tinha
        # duas causas, as duas da mesma familia que este projeto ja pagou varias
        # vezes: DOIS DONOS pro mesmo fato.
        #
        # 1. Os navios eram desenhados numa SEGUNDA grade sobreposta (`.naval-
        #    frota`), com as medidas do tabuleiro repetidas. Duas grades podem
        #    discordar — e discordavam: as imagens dos navios sao elementos
        #    substituidos, tem tamanho proprio, e esse tamanho entra na conta do
        #    tamanho da trilha. Medido no navegador com o codigo antigo, as
        #    linhas de uma grade de 8 saiam
        #    `37,875 37,875 37,875 37,875 37,875 40 40,75 37,875`.
        # 2. O tabuleiro em tela cheia nao saia quadrado (`height: 100%` +
        #    `width: auto`, com `max-width` cortando a largura sem recalcular a
        #    altura): 355 x 511 num aparelho de 375. As oito linhas dividiam 511
        #    enquanto as oito colunas dividiam 355, e a casa (que tinha
        #    proporcao PROPRIA) ficava de 40px dentro de uma linha de 59,5px.
        #    O navio ocupa a LINHA — entao saia uma vez e meia mais alto.
        #
        # A medida de verdade e no navegador e mora na aba Naval do `/lab`, que
        # monta o `Tabuleiro` real e compara a caixa do navio com a uniao das
        # casas. Aqui ficam as CAUSAS, que sao de codigo e nao precisam de tela.
        naval_jsx = texto  # ja lido acima, pras duas ilustracoes do fim
        with open(os.path.join(HERE, "..", "web", "src", "styles.css"), encoding="utf-8") as fonte:
            # Sem os comentarios: a explicacao do conserto CITA os nomes errados
            # (`.naval-frota`, `width: auto`) e precisa poder cita-los. O que
            # nao pode e a regra estar valendo.
            css = _re.sub(r"/\*.*?\*/", "", fonte.read(), flags=_re.S)
        # O desenho do navio tem que entrar como FUNDO. Procurar por "<img" seria
        # frouxo (a tela de fim tem uma imagem legitima) e procurar perto do nome
        # da classe tambem, porque o nome aparece antes no comentario. O que
        # separa os dois casos sem ambiguidade e o COMO o `src` e usado: como
        # atributo de imagem, ou como fundo.
        check(
            "o navio nao e uma imagem (imagem tem tamanho proprio e incha a trilha)",
            "backgroundImage: `url(${src})`" in naval_jsx and "src={src}" not in naval_jsx,
            "voltou o <img> no navio: o tamanho intrinseco dele volta a inflar a linha",
        )
        check(
            "e ele mora na MESMA grade das casas, sem camada sobreposta",
            "naval-frota" not in naval_jsx and "naval-frota" not in css,
            "voltou a segunda grade por cima do tabuleiro",
        )
        check(
            "as casas tem posicao explicita (senao o navio empurra o preenchimento)",
            "gridColumn: c + 1" in naval_jsx and "gridRow: l + 1" in naval_jsx,
            "sem posicao explicita, um navio no meio desloca as casas seguintes",
        )
        regra_grade = css.split(".naval-grade {")[1].split("}")[0]
        check(
            "a grade declara as LINHAS, e nao as deixa por conta do conteudo",
            "grid-template-rows: repeat(var(--lado), 1fr)" in regra_grade,
            "sem isso a linha recebe a sobra de altura e fica maior que a casa",
        )
        regra_casa = css.split(".naval-casa {")[1].split("}")[0]
        check(
            "e a casa nao tem proporcao propria (quem manda e a trilha)",
            "aspect-ratio" not in regra_casa,
            "dois donos pro tamanho da casa: a proporcao e a trilha",
        )
        regra_cheia = css.split(".naval.cheia .naval-mar .naval-grade {")[1].split("}")[0]
        check(
            "em tela cheia o tabuleiro sai quadrado pelo lado que faltar",
            "min(100cqw, 100cqh)" in regra_cheia and "width: auto" not in regra_cheia,
            "voltou a receita que quebra a proporcao quando a tela e alta",
        )
        # ------------------------------------------- o quadrado verde nao volta
        #
        # Ele apareceu TRES vezes, e as tres com a mesma forma: um fato do
        # cenario com DOIS donos. O chao (9.14), a cor chapada do campo (9.15) e
        # agora o FUNDO da caixa — um `linear-gradient(#dcead9 ...)` no CSS, que
        # e o fundo de duas faixas de antes da ilha ser desenhada e que ninguem
        # apagou quando a cena passou a ser pintada em canvas. Ele so aparecia na
        # sobra da caixa, e a sobra era enorme porque o palco esticava ate a
        # altura da lista de itens.
        #
        # Nao da pra medir pixel daqui, mas da pra travar as duas causas: o CSS
        # nao pode voltar a ter fundo proprio, e o palco nao pode voltar a
        # esticar. Sao duas linhas, e sao exatamente as duas que estavam erradas.
        css_path = os.path.join(HERE, "..", "web", "src", "styles.css")
        with open(css_path, encoding="utf-8") as fonte:
            css = fonte.read()
        # Sem os comentarios: a explicacao do conserto CITA o gradiente errado,
        # e ela tem que poder citar. O que nao pode e o gradiente estar valendo.
        css = _re.sub(r"/\*.*?\*/", "", css, flags=_re.S)
        check(
            "o palco do bichinho nao tem fundo proprio (o quadrado verde)",
            "linear-gradient(#dcead9" not in css and "linear-gradient(#e4d9e4" not in css,
            "voltou o gradiente chapado no .pet-stage",
        )
        check(
            "e o palco nao estica atras da lista de itens",
            "height: 100%;" not in css.split(".pet-arena .pet-stage {")[1].split("}")[0],
            "o .pet-arena .pet-stage voltou a esticar",
        )
        pet_canvas = os.path.join(HERE, "..", "web", "src", "render", "PetCanvas.jsx")
        with open(pet_canvas, encoding="utf-8") as fonte:
            pcanvas = fonte.read()
        check(
            "e a cena desenha na altura da caixa, nao em 108 cravado",
            "painter.resize(128 * res, altura * res)" in pcanvas,
            "a caixa de referencia voltou a ser fixa",
        )

        # ------------------------------------------- o microfone tem UMA tabela
        #
        # A traducao do "por que o microfone recusou" existia em dois lugares:
        # no chat e no diagnostico. Duas listas parecidas e diferentes pro mesmo
        # fato — a familia de defeito que este projeto ja pagou caro (o prompt
        # com dois donos, o chao com dois numeros, o fundo com dois donos logo
        # acima). Agora mora em `lib/microfone.js`, e as duas telas pedem de la.
        micro_path = os.path.join(HERE, "..", "web", "src", "lib", "microfone.js")
        check("existe a fonte unica do microfone", os.path.isfile(micro_path), micro_path)
        with open(micro_path, encoding="utf-8") as fonte:
            micro = fonte.read()
        check(
            "ela sabe LER o estado guardado da permissao",
            "navigator.permissions" in micro and "denied" in micro,
            "sem isso nao da pra separar 'fechou a pergunta' de 'esta bloqueado'",
        )
        # ------------------------------------------ o pedido vem DENTRO do toque
        #
        # Esta e a trava do defeito que eu mesmo criei e o dono pegou: a versao
        # anterior consultava `navigator.permissions.query()` ANTES de pedir o
        # microfone. Consultar e uma Promise — e um `await` antes do
        # `getUserMedia` tira o pedido de dentro do gesto, que e a condicao pro
        # navegador MOSTRAR a pergunta (armadilha 9 do HANDOFF). De quebra, com
        # o estado lido como "denied" o codigo nem tentava, entao a pergunta
        # nunca teria como aparecer nem quando ainda apareceria.
        #
        # A conferencia e simples e direta ao ponto: dentro de `pedirMicrofone`,
        # `getUserMedia` tem que vir ANTES de qualquer `await estadoDoMicrofone`.
        corpo = micro.split("export async function pedirMicrofone()")[1]
        # O `await navigator.mediaDevices.getUserMedia` inteiro, e nao so o nome:
        # o nome tambem aparece na guarda `if (!navigator.mediaDevices?.
        # getUserMedia)`, que vem sempre antes de tudo — procurar so por ele
        # daria verde mesmo com a consulta na frente do pedido de verdade.
        pos_pedido = corpo.find("await navigator.mediaDevices.getUserMedia")
        pos_consulta = corpo.find("await estadoDoMicrofone")
        check(
            "o microfone e pedido DENTRO do toque, sem consulta na frente",
            pos_pedido >= 0 and (pos_consulta < 0 or pos_pedido < pos_consulta),
            "voltou a consultar a permissao antes de pedir: o modal nao aparece",
        )
        check(
            "e existe o botao que so abre a pergunta",
            "export async function abrirPergunta" in micro,
            "sem ele o unico caminho ate a pergunta e o teste de 7 passos",
        )
        # --------------------------------------- a trava tem TRES andares, nao um
        #
        # `NotAllowedError` sai igual de tres coisas diferentes: a chave geral do
        # microfone do Android (vale pro aparelho inteiro), a permissao de app do
        # navegador (vale pra todos os sites dele) e a permissao do site. As duas
        # primeiras ATRAVESSAM navegador — foi o dono que percebeu, testando em
        # mais de um, enquanto eu chamava as tres de "bloqueado para este
        # endereco" com toda a confianca.
        #
        # `enumerateDevices()` e o que separa: zero entrada de audio significa que
        # o sistema nao esta entregando microfone nenhum, e ai a trava esta ABAIXO
        # do site. Sem essa medida a mensagem volta a ser chute.
        check(
            "o diagnostico mede quantos microfones o sistema entrega",
            "enumerateDevices" in micro and "entradasDeAudio" in micro,
            "sem isso nao da pra separar a chave do aparelho da permissao do site",
        )
        for andar in ("'geral'", "'app'"):
            check(
                f"e sabe apontar o andar {andar}",
                f"comoLiberar(onde, {andar})" in micro,
                "voltou a tratar toda recusa como permissao de site",
            )
        # O cadeado do Samsung Internet abre "Informacoes de privacidade", que
        # tem conexao, rastreadores e cookies — e NAO tem permissoes. Mandar pra
        # uma tela que nao existe foi o erro concreto da rodada passada.
        check(
            "e nao manda pro cadeado no Samsung Internet",
            "Samsung Internet" in micro and "Permissoes de site" not in micro,
            "conferir o caminho do Samsung Internet",
        )
        check(
            "o motivo carrega o nome do erro do navegador",
            "erro: nome" in micro,
            "sem o nome do erro na tela, o diagnostico a distancia volta a ser chute",
        )
        for tela, arquivo in (
            ("o chat", os.path.join("screens", "Chat.jsx")),
            ("o diagnostico", "audioDiag.js"),
        ):
            caminho = os.path.join(HERE, "..", "web", "src", arquivo)
            with open(caminho, encoding="utf-8") as fonte:
                texto_tela = fonte.read()
            check(
                f"{tela} pede o microfone pela fonte unica",
                "pedirMicrofone" in texto_tela,
                arquivo,
            )
            check(
                f"e {tela} nao tem tabela propria de erro do microfone",
                "NotReadableError" not in texto_tela,
                arquivo,
            )

        # A MESMA ponte, pras pecas de avatar.
        #
        # Era a unica arte vendida que nao tinha conferencia automatica. Cabelo,
        # roupa ou acessorio liberado no catalogo sem desenho em `avatar.js` nao
        # da erro nenhum: o `drawAvatar` faz `if (HAIR[c.hair_style])` e passa
        # adiante em silencio. Na pratica a pessoa compra, veste, e o boneco fica
        # exatamente igual ao que era — sem cabelo, sem camisa, sem aviso.
        avatar_path = os.path.join(HERE, "..", "web", "src", "render", "avatar.js")
        with open(avatar_path, encoding="utf-8") as source:
            avatar_js = source.read()

        def _desenhos(nome_do_bloco):
            bloco = avatar_js.split("const " + nome_do_bloco + " = {", 1)[1].split("\n}\n", 1)[0]
            return set(re.findall(r"^\s{2}([a-zA-Z0-9_]+): ", bloco, re.MULTILINE))

        desenhado_por_slot = {
            "hair": _desenhos("HAIR"),
            "top": _desenhos("TOPS"),
            "bottom": _desenhos("BOTTOMS"),
            "shoes": _desenhos("SHOES"),
            "head": _desenhos("HEAD_ACC"),
            "extra": _desenhos("EXTRA_ACC"),
        }
        faltando = []
        for item in catalog.SHOP_ITEMS:
            if item["category"] != "avatar":
                continue
            slot = item["metadata"]["slot"]
            estilo = item["metadata"]["style"]
            if estilo not in desenhado_por_slot.get(slot, set()):
                faltando.append(slot + ":" + estilo)
        check("toda peca de avatar vendida tem desenho", not faltando, str(sorted(faltando)))

        # E o que ja vem vestido de graca tambem: sem isto, um estilo padrao
        # renomeado deixaria TODO mundo sem aquela peca, do zero.
        gratis_sem_arte = [
            slot + ":" + estilo
            for slot, estilos in catalog.FREE_AVATAR_STYLES.items()
            for estilo in estilos
            if estilo not in desenhado_por_slot.get(slot, set())
        ]
        check("e o que ja vem de graca tambem", not gratis_sem_arte, str(sorted(gratis_sem_arte)))

        avatar_fractional = subprocess.run(
            ["node", os.path.join(HERE, "..", "web", "test-avatar-fractional.mjs")],
            capture_output=True, text=True, timeout=30,
        )
        check(
            "avatar em coordenada fracionaria nao derruba a animacao da cidade",
            avatar_fractional.returncode == 0,
            avatar_fractional.stdout + avatar_fractional.stderr,
        )

        # E todo estilo desenhado tem NOME no editor.
        #
        # `label()` cai no proprio codigo quando falta a entrada, entao o corte
        # novo aparecia escrito "trancas", em minusculo, no meio de "Cacheado" e
        # "Moicano" — feio e sem erro nenhum pra denunciar.
        editor_path = os.path.join(HERE, "..", "web", "src", "screens", "AvatarEditor.jsx")
        with open(editor_path, encoding="utf-8") as source:
            editor_js = source.read()
        rotulos = set(
            re.findall(
                r"([a-z_]+): '",
                editor_js.split("const LABEL = {", 1)[1].split("\n}", 1)[0],
            )
        )
        sem_nome = sorted(
            estilo
            for estilos in desenhado_por_slot.values()
            for estilo in estilos
            if estilo not in rotulos
        )
        check("todo estilo desenhado tem nome no editor", not sem_nome, str(sem_nome))

        silhuetas_js = set(
            re.findall(
                r"^  ([a-z]+):",
                avatar_js.split("const SILHUETAS = {", 1)[1].split("\n}", 1)[0],
                re.MULTILINE,
            )
        )
        check(
            "a silhueta do avatar tem as duas formas no motor",
            {"reto", "curvas"} <= silhuetas_js,
            str(sorted(silhuetas_js)),
        )

        # A MESMA ponte, pro motor de animacao do bichinho.
        #
        # O catalogo de especies e Python; o esqueleto, as proporcoes e os ciclos
        # de passo sao JS. Especie liberada na loja sem plano de corpo no motor
        # cairia no `ESPECIES.gato` de reserva e apareceria como um gato com o
        # nome errado — sem erro no console e sem quadrado vazio pra denunciar,
        # que e o pior tipo de defeito de arte que ja apareceu aqui.
        rig_path = os.path.join(HERE, "..", "web", "src", "render", "petRig.js")
        with open(rig_path, encoding="utf-8") as source:
            rig_js = source.read()
        plano_block = rig_js.split("export const ESPECIES = {", 1)[1].split("\n}", 1)[0]
        com_plano = set(re.findall(r"^\s{2}([a-zA-Z0-9_]+): \{", plano_block, re.MULTILINE))
        especies = {s["code"] for s in catalog.PET_SPECIES}
        check(
            "toda especie do catalogo tem plano de corpo no motor",
            especies <= com_plano,
            str(sorted(especies - com_plano)),
        )
        check(
            "e nenhum plano sobrando sem especie",
            com_plano <= especies,
            str(sorted(com_plano - especies)),
        )

        clipes_block = rig_js.split("export const CLIPES = {", 1)[1].split("\n}\n", 1)[0]
        clipes = set(re.findall(r"^\s{2}([a-zA-Z0-9_]+): \{", clipes_block, re.MULTILINE))
        # Estas sao as acoes que o resto do app REALMENTE pede: o comodo, a tela
        # do bichinho, o jogo de corrida e o `petProps`. Faltar uma delas nao
        # quebra nada — cai no `parado`, e o bichinho fica plantado no chao
        # enquanto a barra da tela diz que ele esta comendo.
        exigidas = {
            "parado", "andar", "correr", "pular", "saltitar", "sentar", "deitar",
            "dormir", "comer", "beber", "roer", "banho", "brincar", "feliz",
            "triste", "doente", "voar", "planar", "cocar", "rolar", "implorar",
            "cavar",
        }
        check("todo clipe de animacao usado pelo app existe", exigidas <= clipes, str(sorted(exigidas - clipes)))

        alias_block = rig_js.split("export const ALIAS = {", 1)[1].split("\n}", 1)[0]
        apontados = set(re.findall(r"'([a-z]+)'", alias_block))
        check(
            "nenhum apelido de acao aponta pra clipe que nao existe",
            apontados <= clipes | set(re.findall(r"([a-z]+):", alias_block)),
            str(sorted(apontados - clipes)),
        )

        # A MESMA ponte, pras figurinhas. A lista branca do chat é Python e o
        # desenho é JS: sem esta conferência, liberar uma figurinha no servidor
        # sem desenhar (ou desenhar sem liberar) só apareceria como um quadrado
        # vazio no seletor — e o nome só faltaria pra quem fosse procurar.
        from app.routers.chat import STICKERS

        stickers_path = os.path.join(HERE, "..", "web", "src", "render", "stickers.js")
        with open(stickers_path, encoding="utf-8") as source:
            sticker_js = source.read()
        desenho_block = sticker_js.split("export const STICKERS = {", 1)[1].split("\n}", 1)[0]
        desenhadas = set(re.findall(r"^\s{2}([a-zA-Z0-9_]+)\(", desenho_block, re.MULTILINE))
        rotulo_block = sticker_js.split("export const STICKER_LABEL = {", 1)[1].split("\n}", 1)[0]
        nomeadas = set(re.findall(r"^\s{2}([a-zA-Z0-9_]+):", rotulo_block, re.MULTILINE))

        oferecidas = set(STICKERS)
        check(
            "toda figurinha oferecida pelo chat tem desenho",
            oferecidas <= desenhadas,
            str(sorted(oferecidas - desenhadas)),
        )
        check(
            "e tem nome pra aparecer no seletor",
            oferecidas <= nomeadas,
            str(sorted(oferecidas - nomeadas)),
        )
        # E todas no MESMO material.
        #
        # `Sticker` cai na figurinha de pixel quando nao existe a versao
        # redonda, e essa queda foi de proposito — permitiu converter uma a uma
        # sem buraco na tela. So que a transicao acabou deixando 18 redondas e
        # 20 de pixel LADO A LADO no seletor, e era isso a reclamacao sobre a
        # qualidade das figurinhas: nao que as de pixel fossem ruins, e sim que
        # metade do pacote era de outro material. Agora que as 38 estao
        # convertidas, esta linha impede a mistura de voltar sem ninguem notar.
        hd_path = os.path.join(HERE, "..", "web", "src", "render", "stickersHD.jsx")
        with open(hd_path, encoding="utf-8") as source:
            hd_js = source.read()
        hd_bloco = hd_js.split("export const STICKERS_HD = {", 1)[1].split("\n}\n", 1)[0]
        com_hd = set(re.findall(r"^  ([a-z_]+):", hd_bloco, re.MULTILINE))
        check(
            "toda figurinha esta na versao redonda (sem mistura com as de pixel)",
            oferecidas <= com_hd,
            str(sorted(oferecidas - com_hd)),
        )

        # E nenhuma figurinha usa um desenho que nao existe no arquivo.
        #
        # Esta linha nasceu de um erro real cometido aqui: uma das figurinhas
        # novas chamava `<Zzz>` e o auxiliar se chama `Zezinho`. Em JSX, nome de
        # componente que nao existe nao e um desenho faltando — e um
        # `ReferenceError` na hora de renderizar, e como as figurinhas sao
        # montadas na abertura do modulo, o app inteiro abria EM BRANCO. Foi a
        # bancada `/lab` que denunciou, no console; aqui fica registrado pra
        # aparecer antes, e sem ninguem precisar abrir o navegador.
        definidos = set(re.findall(r"^function ([A-Z][A-Za-z0-9]*)", hd_js, re.MULTILINE))
        usados = set(re.findall(r"<([A-Z][A-Za-z0-9]*)", hd_bloco))
        check(
            "nenhuma figurinha usa um desenho que nao existe",
            usados <= definidos,
            str(sorted(usados - definidos)),
        )
        check("nenhuma figurinha repetida na lista", len(STICKERS) == len(oferecidas), str(len(STICKERS)))
        check(
            "as 18 figurinhas da referência do dono estão liberadas",
            {"saudade", "vem_ca", "beijo", "toma_amor", "uau", "grudinho", "menstruacao",
             "amo_voce", "cafune", "abraco", "amor_seguro", "amor_protegido", "comemoracao",
             "acabei", "sono_a_dois", "mordida", "meu_dia", "foi_mal"} <= oferecidas,
            str(sorted({"saudade", "vem_ca", "beijo", "toma_amor", "uau", "grudinho",
                        "menstruacao", "amo_voce", "cafune", "abraco", "amor_seguro",
                        "amor_protegido", "comemoracao", "acabei", "sono_a_dois",
                        "mordida", "meu_dia", "foi_mal"} - oferecidas)),
        )
    finally:
        db.close()


def test_seed_is_idempotent(client: TestClient) -> None:
    section("Etapa 1 — rodar o seed de novo nao duplica nem reseta senha")
    from app.db import SessionLocal
    from app.models import Room, RoomLayout, ShopItem, User
    from app import seed as seed_module
    from app.security import verify_password

    db = SessionLocal()
    try:
        before = (db.query(User).count(), db.query(Room).count(), db.query(ShopItem).count())
        # simula o cenario real: a pessoa troca a senha no app e o container reinicia
        ele = db.query(User).filter(User.slug == "ele").first()
        from app.security import hash_password

        ele.password_hash = hash_password("trocada-no-app")
        db.commit()

        previous_origins = {"sala": (6,10), "cozinha": (16,10), "quarto": (6,18),
                            "varanda": (16,18), "quintal": (9,0)}
        def layouts():
            return {row.room_id: (row.revision, row.grid_data)
                    for row in db.query(RoomLayout).all()}
        saved_layouts = layouts()
        for room in db.query(Room).all():
            room.plan_x, room.plan_y = previous_origins[room.code]
        db.commit()
        seed_module.run(db)
        check("restaurar a planta preserva comodo, celula, direcao e revisao da mobilia",
              layouts() == saved_layouts and bool(saved_layouts))

        after = (db.query(User).count(), db.query(Room).count(), db.query(ShopItem).count())
        check("nada duplicou no segundo boot", before == after, f"{before} -> {after}")
        ele = db.query(User).filter(User.slug == "ele").first()
        check(
            "senha trocada no app sobrevive ao deploy",
            verify_password("trocada-no-app", ele.password_hash),
        )
        # devolve a senha original pros testes seguintes
        ele.password_hash = hash_password("senha123")
        db.commit()
    finally:
        db.close()


def test_password_change(client: TestClient) -> None:
    section("Etapa 1 — troca de senha derruba sessao antiga")
    ele = Session(client, "ele", "senha123")
    old_headers = dict(ele.headers)

    wrong = ele.post(
        "/api/auth/password",
        json={"current_password": "chute", "new_password": "novasenha1"},
    )
    check("senha atual errada e recusada", wrong.status_code == 400, wrong.text)

    changed = ele.post(
        "/api/auth/password",
        json={"current_password": "senha123", "new_password": "novasenha1"},
    )
    check("senha trocada", changed.status_code == 200, changed.text)

    stale = client.get("/api/me", headers=old_headers)
    check("token antigo morreu", stale.status_code == 401, stale.text)

    fresh = client.get("/api/me", headers={"Authorization": f"Bearer {changed.json()['token']}"})
    check("token novo funciona", fresh.status_code == 200, fresh.text)

    back = client.post("/api/auth/login", json={"slug": "ele", "password": "senha123"})
    check("senha velha nao entra mais", back.status_code == 401)
    relog = client.post("/api/auth/login", json={"slug": "ele", "password": "novasenha1"})
    check("senha nova entra", relog.status_code == 200, relog.text)
    # volta ao estado inicial
    token = relog.json()["token"]
    client.post(
        "/api/auth/password",
        headers={"Authorization": f"Bearer {token}"},
        json={"current_password": "novasenha1", "new_password": "senha123"},
    )


def test_push_plumbing(client: TestClient) -> None:
    section("Etapa 1 — encanamento do push")
    ele = Session(client, "ele", "senha123")

    status = ele.get("/api/push/status").json()
    check("nenhum aparelho registrado ainda", status["devices"] == [], str(status["devices"]))

    sub = ele.post(
        "/api/push/subscribe",
        json={
            "endpoint": "https://web.push.apple.com/fake-endpoint-do-teste",
            "p256dh": "chave-publica-falsa-do-teste",
            "auth": "auth-falso",
            "label": "iPhone",
        },
    )
    check("aparelho registrado", sub.status_code == 200, sub.text)

    again = ele.post(
        "/api/push/subscribe",
        json={
            "endpoint": "https://web.push.apple.com/fake-endpoint-do-teste",
            "p256dh": "chave-publica-falsa-do-teste-2",
            "auth": "auth-falso",
            "label": "iPhone",
        },
    )
    check("mesmo endpoint atualiza em vez de duplicar", again.status_code == 200)
    status = ele.get("/api/push/status").json()
    check("continua um aparelho so", len(status["devices"]) == 1, str(len(status["devices"])))

    sent = ele.post("/api/push/test").json()
    check("push desligado nao explode", sent.get("sent") == 0, str(sent))

    avisos = ele.get("/api/notifications").json()
    check("mesmo sem push, o aviso fica gravado", avisos["unread"] >= 1, str(avisos))
    ele.post("/api/notifications/read")
    check("marcar como lido zera o contador", ele.get("/api/notifications").json()["unread"] == 0)

    off = ele.post(
        "/api/push/unsubscribe",
        json={"endpoint": "https://web.push.apple.com/fake-endpoint-do-teste"},
    )
    check("aparelho removido", off.json()["removed"] == 1, off.text)


def test_media_guard(client: TestClient) -> None:
    section("Etapa 1 — travas de midia")
    ele = Session(client, "ele", "senha123")
    from app.db import SessionLocal
    from app.models import User
    from app.security import create_media_token

    db = SessionLocal()
    try:
        person = db.get(User, ele.id)
        media_token = create_media_token(person)
    finally:
        db.close()

    # ------------------------------------ a URL da midia nao pode balancar
    #
    # A URL de midia e duas coisas ao mesmo tempo: a identidade do arquivo (o
    # caminho) e a credencial pra abrir (o token). Enquanto o vencimento era
    # "agora + 2h", ele mudava a cada segundo — e com ele o token e a URL
    # inteira. Duas leituras da mesma conversa devolviam enderecos diferentes
    # pra MESMA mensagem.
    #
    # Isso nao e cosmetico: trocar o `src` de um <audio> faz o navegador ABORTAR
    # e recarregar. O audio que a outra pessoa mandou parava no meio ou nem
    # comecava, porque a conversa se re-sincroniza a cada evento do WebSocket e
    # a cada volta pro app. As fotos eram baixadas de novo junto.
    #
    # O vencimento agora e arredondado pra uma janela, entao o payload — e o
    # token — sao identicos entre leituras seguidas.
    db = SessionLocal()
    try:
        person = db.get(User, ele.id)
        primeiro = create_media_token(person)
        time.sleep(1.1)
        segundo = create_media_token(person)
    finally:
        db.close()
    check(
        "o token de midia e o MESMO em duas leituras seguidas",
        primeiro == segundo,
        "voltou a mudar a cada chamada: o audio recarrega no meio",
    )
    # E continua sendo curto: arredondar nao pode virar token eterno.
    import jwt as _jwt

    from app.config import JWT_ALGORITHM, JWT_SECRET
    from app.security import MEDIA_TOKEN_JANELA_MIN

    carga = _jwt.decode(primeiro, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    vida_h = (carga["exp"] - time.time()) / 3600
    check(
        "e continua curto (nao virou token eterno)",
        0 < vida_h <= 2 + MEDIA_TOKEN_JANELA_MIN / 60 + 0.1,
        f"vida de {vida_h:.2f}h",
    )

    naked = client.get("/media/qualquer.jpg")
    check("midia sem token da 401", naked.status_code == 401, naked.text)

    session_token = client.get(f"/media/qualquer.jpg?token={ele.token}")
    check(
        "token de sessao nao abre midia",
        session_token.status_code == 401,
        session_token.text,
    )

    missing = client.get(f"/media/nao-existe.jpg?token={media_token}")
    check("arquivo inexistente da 404", missing.status_code == 404, missing.text)

    # Travessia de pasta. A barra codificada vira multi-segmento e nem chega no
    # handler (o SPA responde), mas a BARRA INVERTIDA sobrevive como um segmento
    # so — e no Windows o normpath a trata como separador. E esse o caso que
    # precisa ser barrado, e o unico que testa o guarda de verdade.
    for payload in ("..%5C..%5Capp%5Cconfig.py", "..%2F..%2Fapp%2Fconfig.py", "....//config.py"):
        response = client.get(f"/media/{payload}?token={media_token}")
        leaked = "JWT_SECRET" in response.text or "DATABASE_URL" in response.text
        check(f"nao vaza codigo-fonte por '{payload}'", not leaked, response.text[:120])

    # e a mesma chamada, direto no handler, sem o cliente normalizar nada
    from fastapi import HTTPException

    from app.main import media as media_handler

    db = SessionLocal()
    try:
        for payload in ("../app/config.py", "..\\app\\config.py", "../../etc/passwd"):
            try:
                media_handler(name=payload, token=media_token, db=db)
                check(f"handler recusa '{payload}'", False, "devolveu arquivo")
            except HTTPException as exc:
                check(f"handler recusa '{payload}'", exc.status_code == 404, str(exc.status_code))
    finally:
        db.close()


def test_wallet_ledger() -> None:
    section("Etapa 1 — carteira nao aceita saldo torto")
    from app import economy
    from app.db import SessionLocal
    from app.models import User

    db = SessionLocal()
    try:
        user = db.query(User).filter(User.slug == "ele").first()
        economy.earn(db, user.id, 100, "admin", note="teste")
        check("creditou", economy.balance(db, user.id) == 100)

        economy.spend(db, user.id, 30, "purchase", note="teste")
        check("debitou", economy.balance(db, user.id) == 70)

        try:
            economy.spend(db, user.id, 1000, "purchase")
            check("gastar mais do que tem e recusado", False, "nao levantou erro")
        except Exception as exc:
            check("gastar mais do que tem e recusado", "insuficientes" in str(exc), str(exc))

        db.rollback()
        first = economy.try_earn(db, user.id, 50, "daily_checkin", dedupe_key="checkin:1:hoje")
        second = economy.try_earn(db, user.id, 50, "daily_checkin", dedupe_key="checkin:1:hoje")
        check("recompensa repetida e barrada pelo banco", first is not None and second is None)

        report = economy.audit(db, user.id)
        check("saldo bate com o extrato", report["ok"], str(report))
        db.rollback()
    finally:
        db.close()


def main() -> int:
    with TestClient(app) as client:
        test_infra(client)
        test_sessions(client)
        test_realtime_delivery(client)
        test_seed(client)
        test_seed_is_idempotent(client)
        test_password_change(client)
        test_push_plumbing(client)
        test_push_endereco(client, Session(client, 'ele', 'senha123'), Session(client, 'ela', 'senha456'))
        test_media_guard(client)
        test_wallet_ledger()

        import test_economy
        import test_cycle
        import test_couple
        import test_pet
        import test_house
        import test_games
        import test_cozinha

        test_economy.run(check, section, Session, client)
        test_cycle.run(check, section, Session, client)
        test_couple.run(check, section, Session, client)
        test_pet.run(check, section, Session, client)
        test_house.run(check, section, Session, client)
        test_games.run(check, section, Session, client)
        test_cozinha.run(check, section, Session, client)

    print(f"\n{'=' * 46}")
    print(f"  {PASS} ok, {FAIL} falha(s)")
    print("=" * 46)
    return 1 if FAIL else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        traceback.print_exc()
        sys.exit(1)
