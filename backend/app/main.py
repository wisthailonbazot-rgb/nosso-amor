import os
from contextlib import ExitStack
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import update
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import MutableHeaders

from . import migrations, seed
from .chat_audio_compat import compatible_audio, recover_audio_cache
from .clock import utcnow
from .config import CORS_ORIGINS, EXPOSE_DOCS, STORAGE_DIR
from .db import Base, SessionLocal, engine, get_db
from .models import User
from .realtime import hub
from .routers import auth as auth_router
from .routers import album, house_designs, pet_recreation, pet_routines
from .routers import (
    avatar, chat, couple, cozinha, cycle, games, house, pet, push_routes, shop, tasks, wallet,
)
from .security import user_from_token

app = FastAPI(
    title="App do Casal",
    version="0.1.0",
    # a documentacao interativa expoe o mapa inteiro da API; fica desligada em producao
    docs_url="/docs" if EXPOSE_DOCS else None,
    redoc_url=None,
    openapi_url="/openapi.json" if EXPOSE_DOCS else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=False,  # o app manda o token no header, nunca em cookie
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    max_age=600,
)


def _set_security_headers(headers, caminho, status_code):
    headers["X-Content-Type-Options"] = "nosniff"
    headers["X-Frame-Options"] = "DENY"
    headers["Referrer-Policy"] = "no-referrer"
    # ------------------------------------------------ Permissions-Policy
    #
    # ESTE CABEÇALHO PROIBIA O MICROFONE DO PRÓPRIO APP. Foi a causa de "não
    # envia áudio", que custou um dia inteiro de caça.
    #
    # A lista vazia `microphone=()` NÃO quer dizer "sem restrição extra": quer
    # dizer **nenhuma origem pode**, e a própria página está incluída nisso. Com
    # ela, `getUserMedia` é recusado na hora com `NotAllowedError`, sem NUNCA
    # mostrar a pergunta, e `navigator.permissions.query` responde `denied`.
    #
    # E o rastro apontava pro lugar errado de um jeito quase perfeito:
    #
    #   * o Chrome não lista nada em "Configurações do site → Microfone", porque
    #     não é uma decisão do site — é a política que a PÁGINA declarou;
    #   * a permissão do app do navegador continua concedida;
    #   * a chave geral do aparelho continua ligada;
    #   * `enumerateDevices` ainda devolve 1 microfone.
    #
    # Ou seja: todo lugar onde se procura mostra "está liberado", e mesmo assim
    # é negado. O dono chegou a abrir a tela do Chrome pra provar que não havia
    # bloqueio nenhum — e não havia mesmo.
    #
    # E explica a assimetria que parecia impossível: no iPhone dela gravava. O
    # Safari não aplica Permissions-Policy a `getUserMedia` em documento de topo;
    # o Chrome aplica. Mesmo site, mesma conta, resultados opostos por navegador.
    #
    # `self` é o valor certo aqui: a PÁGINA pode pedir (e o navegador ainda
    # pergunta ao dono do aparelho, que é a trava que importa), e ninguém mais —
    # nenhum iframe de terceiro herda nada. Câmera junto, pela mesma razão: é ela
    # que tira foto na hora no chat e no mural.
    headers["Permissions-Policy"] = "geolocation=(), microphone=(self), camera=(self)"
    # o service worker so pode ser servido da raiz, senao nao controla o app inteiro
    if caminho.endswith("sw.js"):
        headers["Cache-Control"] = "no-cache"
        headers["Service-Worker-Allowed"] = "/"

    # ------------------------------------------------------------ cache
    #
    # O index.html NAO PODE ser guardado, e os arquivos de /assets podem ser
    # guardados pra sempre. Nao e afinacao de desempenho: e o que impede o app
    # de parar de abrir.
    #
    # O nome do arquivo em /assets e um resumo do conteudo (index-ABC123.js), e
    # cada deploy apaga os antigos. O index.html e o unico lugar que diz QUAL
    # deles carregar. Servido sem `Cache-Control`, como estava, o navegador
    # aplica cache por adivinhacao — e o iPhone e o mais agressivo nisso,
    # principalmente aberto pela Tela de Inicio. Resultado: o aparelho guardava
    # um index.html velho, que apontava pra um bundle que o deploy seguinte ja
    # tinha apagado. O HTML carregava, o script dava 404 e o app abria EM
    # BRANCO — sem erro visivel, e so no celular, porque no computador eu
    # recarregava forcado o tempo todo.
    #
    # Como o nome do arquivo de /assets muda quando o conteudo muda, guardar ele
    # pra sempre e seguro: versao nova e outro nome, nunca o mesmo.
    if caminho.startswith("/assets/"):
        headers["Cache-Control"] = (
            "public, max-age=31536000, immutable" if status_code < 400 else "no-store"
        )
    elif caminho.startswith("/media/"):
        headers["Cache-Control"] = "private, no-store"
    elif caminho.startswith("/api/couple/album"):
        headers["Cache-Control"] = "private, no-store"
    elif caminho.startswith("/api"):
        pass  # a API ja decide sozinha; midia tem token na URL
    elif not caminho.endswith("sw.js"):
        # o resto e a casca do app (index.html, manifesto, icones)
        headers["Cache-Control"] = "no-cache, must-revalidate"


class SecurityHeaders:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        # Só intercepta os cabeçalhos. O envio de cada bloco de mídia, até o
        # último byte do Range, continua dentro do tempo de vida da requisição.
        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                _set_security_headers(MutableHeaders(scope=message), scope["path"], message["status"])
            await send(message)

        await self.app(scope, receive, send_with_headers)


app.add_middleware(SecurityHeaders)


for module in (auth_router, push_routes, wallet, tasks, shop, avatar, cycle, chat, couple, pet, house, games, cozinha):
    app.include_router(module.router)
app.include_router(push_routes.avisos)
app.include_router(pet_routines.router)
app.include_router(pet_recreation.router)
app.include_router(house_designs.router)
app.include_router(album.router)


@app.on_event("startup")
def startup() -> None:
    Base.metadata.create_all(bind=engine)
    applied = migrations.run(engine)
    if applied:
        print(f"[migracao] ajustes aplicados: {', '.join(applied)}")

    os.makedirs(STORAGE_DIR, exist_ok=True)
    recover_audio_cache(STORAGE_DIR)

    db = SessionLocal()
    try:
        seed.run(db)
    finally:
        db.close()


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "at": utcnow().isoformat()}


# ------------------------------------------------------------------ tempo real
def _record_presence(user_id: int) -> None:
    # A primeira operação desta transação é uma escrita. Assim duas conexões
    # simultâneas podem aguardar a vez mesmo com o SQLite em WAL.
    with SessionLocal.begin() as db:
        db.execute(update(User).where(User.id == user_id).values(last_seen_at=utcnow()))


@app.websocket("/ws")
@app.websocket("/api/couple/album/events")
async def websocket_endpoint(ws: WebSocket, token: str = "") -> None:
    """Canal unico do app.

    O token vai na query porque a API de WebSocket do navegador nao deixa mandar
    header. E o mesmo token da sessao, e a conexao e wss:// em producao — nao
    trafega em claro. O `?token=` fica no log do proxy, o que e aceitavel aqui:
    sao dois usuarios e o servidor e nosso.
    """
    try:
        with SessionLocal() as db:
            user_id = user_from_token(db, token or None).id
    except HTTPException:
        await ws.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    await run_in_threadpool(_record_presence, user_id)
    await hub.connect(user_id, ws)
    try:
        while True:
            # o cliente so manda ping; tudo que importa vem do servidor
            await ws.receive_text()
            await ws.send_json({"event": "pong", "data": None})
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        await hub.disconnect(user_id, ws)
        await run_in_threadpool(_record_presence, user_id)


# ------------------------------------------------------------------ midia
def _media_resources():
    with ExitStack() as resources:
        yield resources


@app.get("/media/{name}")
def media(name: str, token: str = "", db: Session = Depends(get_db), compat: str = "",
          resources: ExitStack = Depends(_media_resources, scope="request")):
    """Foto do chat e do mural.

    Exige token de midia na URL porque <img src> nao manda header. O token de midia
    nao abre a API — ver `security.create_media_token`.
    """
    user = user_from_token(db, token or None, expected_type="media")
    if name.startswith(".") or any(c in name for c in ("/", "\\", ":")):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Arquivo nao encontrado")
    candidate = album.media_file(name, Path(STORAGE_DIR), user, db)
    if candidate.is_symlink() or not candidate.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Arquivo nao encontrado")
    if compat == "aac":
        db.close()  # A conversão pode aguardar a vez, sem ocupar uma conexão SQL.
        cached = resources.enter_context(compatible_audio(candidate))
        return FileResponse(cached, media_type="audio/mp4")
    return FileResponse(candidate, media_type=_tipo_do_arquivo(candidate))


# ------------------------------------------------- o tipo do arquivo servido
#
# NAO deixar o `FileResponse` adivinhar sozinho. A tabela de tipos do sistema
# muda de maquina pra maquina — aqui no Windows o `.ogg` sai como `audio/ogg`, e
# no container Linux o mesmo arquivo saiu como `text/plain`. Isso e exatamente a
# forma de defeito que custou o dia de hoje: funciona na bancada, quebra no ar,
# e o rastro nao explica.
#
# Entao o tipo do que a gente mesmo publica e declarado aqui, e o palpite do
# sistema fica so pro resto.
TIPOS = {
    ".ogg": "audio/ogg",
    ".oga": "audio/ogg",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".wav": "audio/wav",
    ".webm": "audio/webm",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".webp": "image/webp",
    ".glb": "model/gltf-binary",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".webmanifest": "application/manifest+json",
}


def _tipo_do_arquivo(caminho: str) -> str | None:
    """O tipo declarado por nos; `None` deixa o FastAPI adivinhar."""
    return TIPOS.get(os.path.splitext(caminho)[1].lower())


# ------------------------------------------------------------------ o app
# O mesmo build roda no navegador e dentro do APK.
personal_album_dir = os.environ.get("PERSONAL_ALBUM_DIR", os.path.join(os.path.dirname(__file__), "personal_album"))
if os.path.isfile(os.path.join(personal_album_dir, "index.html")):
    app.mount("/api/album-pessoal", StaticFiles(directory=personal_album_dir, html=True), name="personal_album")

STATIC_DIR = os.path.join(os.path.dirname(__file__), "static")
if os.path.isdir(STATIC_DIR):
    assets_dir = os.path.join(STATIC_DIR, "assets")
    if os.path.isdir(assets_dir):
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str):
        # Rota de API que nao existe tem que dar 404, nao a pagina do app.
        #
        # Sem isto, chamar um endpoint errado (ou um que ainda nao subiu no deploy)
        # devolve o HTML do app com status 200; o app tenta ler aquilo como dados,
        # nao consegue, e quebra numa tela branca com erro que nao diz nada. Ja
        # aconteceu aqui: o servidor estava com o codigo velho e a tela inicial
        # morreu com "Cannot read properties of undefined".
        if full_path.startswith(("api/", "media/")) or full_path == "api":
            raise HTTPException(status.HTTP_404_NOT_FOUND, f"Rota não existe: /{full_path}")

        candidate = os.path.normpath(os.path.join(STATIC_DIR, full_path))
        if full_path and candidate.startswith(STATIC_DIR) and os.path.isfile(candidate):
            return FileResponse(candidate, media_type=_tipo_do_arquivo(candidate))
        if full_path.startswith(("modelos/", "cenarios/", "sons/", "fonts/")):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Arquivo do jogo não encontrado.")
        return FileResponse(os.path.join(STATIC_DIR, "index.html"))
