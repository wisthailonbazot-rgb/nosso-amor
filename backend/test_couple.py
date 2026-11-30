"""Bateria do chat, dos toques, das datas e do mural.

A parte que merece cuidado aqui é o arquivo que vem de fora. Foto e áudio chegam
do celular e vão parar no disco da VPS — então os casos feios (arquivo que não é
foto, áudio inventado, arquivo grande demais, apagar mensagem e deixar a foto no
disco) têm caso próprio.

Chamado por `smoke_test.py`.
"""

from __future__ import annotations

import io
import os
import shutil
import subprocess
import tempfile
from datetime import date, timedelta

from PIL import Image

from app import settings_store
from app.config import STORAGE_DIR
from app.db import SessionLocal
from app.models import ImportantDate, LoveTap, Message, Moment
from app.routers import couple as couple_router


def foto(size=(900, 600), color=(200, 120, 150)) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", size, color).save(buffer, "JPEG")
    return buffer.getvalue()


def video_curto() -> bytes:
    """MP4 real com imagem e AAC; assinatura inventada não prova transcodificação."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg é obrigatório para o chat de vídeo")
    with tempfile.TemporaryDirectory(prefix="casal-video-test-") as folder:
        path = os.path.join(folder, "iphone.mov")
        result = subprocess.run(
            [
                ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
                "-f", "lavfi", "-i", "color=c=0xe8879b:s=160x120:r=10:d=0.5",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=0.5",
                "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-movflags", "+faststart", path,
            ],
            check=False,
            capture_output=True,
            timeout=30,
        )
        if result.returncode:
            raise RuntimeError(f"não criou vídeo de teste: {result.stderr.decode(errors='replace')}")
        with open(path, "rb") as handle:
            return handle.read()


def limpar(db):
    db.query(Message).delete()
    db.query(LoveTap).delete()
    db.query(ImportantDate).delete()
    db.query(Moment).delete()
    db.commit()


def sem_espera():
    """Desliga o intervalo entre toques, pra testar o resto sem esperar 60s."""

    class _Ctx:
        def __enter__(self):
            self.original = couple_router.TAP_COOLDOWN_SECONDS
            couple_router.TAP_COOLDOWN_SECONDS = 0

        def __exit__(self, *a):
            couple_router.TAP_COOLDOWN_SECONDS = self.original

    return _Ctx()


# ==========================================================================
def run(check, section, Session, client):
    ele = Session(client, "ele", "senha123")
    ela = Session(client, "ela", "senha456")
    db = SessionLocal()
    try:
        limpar(db)
    finally:
        db.close()

    _chat(check, section, ele, ela)
    _arquivos(check, section, ele)
    _toques(check, section, ele, ela)
    _datas(check, section, ele, ela)
    _mural(check, section, ele, ela)

    db = SessionLocal()
    try:
        limpar(db)
    finally:
        db.close()
    _contador_nao_lidas(check, section, ele, ela)


# ------------------------------------------------------------------ chat
def _chat(check, section, ele, ela):
    section("Chat — mensagens, figurinhas e leitura")

    vazia = ele.post("/api/chat", json={"content": "   "})
    check("mensagem vazia é recusada", vazia.status_code == 400, vazia.text)

    primeira = ele.post("/api/chat", json={"content": "oi, tudo bem?"}).json()
    check("mandou texto", primeira["content"] == "oi, tudo bem?", str(primeira))
    check("nasce como não lida", primeira["read"] is False)

    fig_ruim = ele.post("/api/chat", json={"sticker": "banana_dancando"})
    check("figurinha inventada é recusada", fig_ruim.status_code == 400, fig_ruim.text)

    fig = ele.post("/api/chat", json={"sticker": "coracao"}).json()
    check("figurinha válida passa", fig["type"] == "sticker" and fig["sticker"] == "coracao", str(fig))

    resposta = ela.post(
        "/api/chat", json={"content": "tudo! e você?", "reply_to": primeira["id"]}
    ).json()
    check("responder guarda a mensagem citada", resposta["reply_to"] == primeira["id"])

    historico = ele.get("/api/chat").json()
    check("histórico vem em ordem cronológica", historico["items"][0]["id"] == primeira["id"],
          str([i["id"] for i in historico["items"]]))
    check("o histórico traz a lista de figurinhas", len(historico["stickers"]) >= 12)
    check(
        "o pacote novo de figurinhas de casal está completo",
        {"quero_voce", "hoje_tem", "vem_ca", "beijo_pescoco", "debaixo_coberta", "fogo"}
        <= set(historico["stickers"]),
        str(historico["stickers"]),
    )
    check("ele tem 1 não lida (a dela)", historico["unread"] == 1, str(historico["unread"]))

    # --- leitura
    lida = ele.post("/api/chat/read").json()
    check("marcar lidas conta só as do outro", lida["marked"] == 1, str(lida))
    depois = ele.get("/api/chat").json()
    check("agora não há não lidas", depois["unread"] == 0)
    dela = ela.get("/api/chat").json()
    minha = next(m for m in dela["items"] if m["id"] == resposta["id"])
    check("ela vê que a mensagem dela foi lida", minha["read"] is True, str(minha))
    ainda_dela = next(m for m in dela["items"] if m["id"] == primeira["id"])
    check("e a dele continua não lida por ela", ainda_dela["read"] is False, str(ainda_dela))

    # --- reação
    propria = ele.post(f"/api/chat/{primeira['id']}/react", json={"reaction": "❤"})
    check("reagir à própria mensagem é recusado", propria.status_code == 400, propria.text)
    reagiu = ela.post(f"/api/chat/{primeira['id']}/react", json={"reaction": "❤"}).json()
    check("reagir à do outro funciona", reagiu["reaction"] == "❤", str(reagiu))

    # --- apagar
    alheia = ela.delete(f"/api/chat/{primeira['id']}")
    check("apagar mensagem do outro é recusado", alheia.status_code == 403, alheia.text)
    minha_del = ele.delete(f"/api/chat/{primeira['id']}")
    check("apagar a própria funciona", minha_del.status_code == 200)
    sumiu = ele.get("/api/chat").json()
    check(
        "e ela some do histórico",
        primeira["id"] not in [m["id"] for m in sumiu["items"]],
        str([m["id"] for m in sumiu["items"]]),
    )

    # --- paginação
    for i in range(45):
        ele.post("/api/chat", json={"content": f"mensagem {i}"})
    pagina1 = ele.get("/api/chat").json()
    check("página tem 40 mensagens", len(pagina1["items"]) == 40, str(len(pagina1["items"])))
    check("e avisa que há mais", pagina1["has_more"] is True)
    mais_antiga = pagina1["items"][0]["id"]
    pagina2 = ele.get(f"/api/chat?before={mais_antiga}").json()
    check("a segunda página traz mensagens anteriores", len(pagina2["items"]) > 0)
    check(
        "sem repetir nenhuma da primeira",
        not (set(m["id"] for m in pagina1["items"]) & set(m["id"] for m in pagina2["items"])),
    )

    digitando = ele.post("/api/chat/typing")
    check("aviso de digitando responde ok", digitando.status_code == 200)


# ------------------------------------------------------------------ arquivos
def _arquivos(check, section, ele):
    section("Chat — foto, áudio e vídeo (o que vem de fora)")

    enviada = ele.post(
        "/api/chat/image",
        files={"file": ("ferias.jpg", foto(), "image/jpeg")},
        data={"caption": "olha isso"},
    )
    check("foto aceita", enviada.status_code == 200, enviada.text)
    corpo = enviada.json()
    check("veio com legenda", corpo["content"] == "olha isso", str(corpo))
    check("e com miniatura separada", corpo["thumb"] != corpo["media"], str(corpo))

    # a foto é reduzida antes de guardar: 900px vira no máximo o limite do app
    nome = corpo["media"].split("/media/")[1].split("?")[0]
    caminho = os.path.join(STORAGE_DIR, nome)
    check("arquivo existe no disco", os.path.isfile(caminho), caminho)
    with Image.open(caminho) as img:
        check("e foi reduzido, não guardado no tamanho original", max(img.size) <= 1280, str(img.size))

    thumb_nome = corpo["thumb"].split("/media/")[1].split("?")[0]
    thumb_caminho = os.path.join(STORAGE_DIR, thumb_nome)
    with Image.open(thumb_caminho) as img:
        check("miniatura é bem menor", max(img.size) <= 400, str(img.size))

    # tipo é conferido pelos BYTES, não pelo que o navegador disse
    mentiroso = ele.post(
        "/api/chat/image",
        files={"file": ("virus.jpg", b"MZ\x90\x00isto nao e uma foto", "image/jpeg")},
    )
    check(
        "arquivo que se diz foto mas não é, é recusado",
        mentiroso.status_code == 400,
        mentiroso.text,
    )

    gigante = ele.post(
        "/api/chat/image",
        files={"file": ("enorme.jpg", b"\xff\xd8\xff" + b"x" * (13 * 1024 * 1024), "image/jpeg")},
    )
    check("arquivo grande demais é recusado", gigante.status_code == 413, str(gigante.status_code))

    # --- áudio
    audio_ok = ele.post(
        "/api/chat/audio",
        files={"file": ("recado.webm", b"\x1aE\xdf\xa3" + b"\x00" * 500, "audio/webm")},
        data={"duration_ms": "4200"},
    )
    check("áudio webm aceito", audio_ok.status_code == 200, audio_ok.text)
    check("guarda a duração", audio_ok.json()["duration_ms"] == 4200, audio_ok.text)

    audio_ios = ele.post(
        "/api/chat/audio",
        files={"file": ("recado.m4a", b"\x00\x00\x00\x20ftypM4A " + b"\x00" * 300, "audio/mp4")},
    )
    check("áudio antigo do iPhone (m4a) aceito", audio_ios.status_code == 200, audio_ios.text)

    # O gravador atual do iPhone envia WAV PCM para fugir das regressões de MP4
    # do Safari. Além do encoder JS, o caminho HTTP real precisa aceitar e
    # guardar a extensão pelo conteúdo, não pelo nome declarado.
    wav_header = b"RIFF" + (36 + 320).to_bytes(4, "little") + b"WAVEfmt " + b"\x00" * 28
    audio_ios_wav = ele.post(
        "/api/chat/audio",
        files={"file": ("recado.wav", wav_header + b"data" + (320).to_bytes(4, "little") + b"\x00" * 320, "audio/wav")},
        data={"duration_ms": "1000"},
    )
    check("áudio atual do iPhone (WAV) aceito", audio_ios_wav.status_code == 200, audio_ios_wav.text)

    audio_falso = ele.post(
        "/api/chat/audio",
        files={"file": ("recado.webm", b"nao sou audio nenhum", "audio/webm")},
    )
    check("áudio inventado é recusado", audio_falso.status_code == 400, audio_falso.text)

    vazio = ele.post("/api/chat/audio", files={"file": ("nada.webm", b"", "audio/webm")})
    check("arquivo vazio é recusado", vazio.status_code == 400, vazio.text)

    # ---- A ROTA DE DIAGNOSTICO (27/08)
    #
    # Ela alimenta a tela "Audio neste aparelho" do Perfil, que existe porque o
    # dono relatou tres vezes que mandar audio no Android nao funcionava, a
    # ultima ja com o gravador corrigido e pelo navegador no link — e daqui nao
    # da pra saber em qual dos sete passos a coisa para.
    #
    # O que importa neste teste e ela conferir IGUAL ao envio de verdade: um
    # diagnostico que valida diferente do caminho real manda procurar o defeito
    # no lugar errado, que e pior do que nao ter diagnostico.
    antes = len(ele.get("/api/chat").json()["items"])
    # O cabecalho EBML do webm, montado por numero em vez de escape: uma
    # sequencia de escape hexadecimal escrita a mao neste arquivo ja virou byte NULO de
    # verdade uma vez, e byte nulo no meio do fonte faz o Python recusar o
    # modulo inteiro com um erro que nao aponta pra linha.
    EBML = bytes([0x1A, 0x45, 0xDF, 0xA3])
    teste_ok = ele.post(
        "/api/chat/audio/teste",
        files={"file": ("teste.webm", EBML + bytes(400), "audio/webm")},
    )
    check("o teste de audio aceita um webm", teste_ok.status_code == 200, teste_ok.text)
    check("e diz o tipo que reconheceu", teste_ok.json().get("tipo") == "webm", teste_ok.text)
    teste_ruim = ele.post(
        "/api/chat/audio/teste",
        files={"file": ("teste.webm", b"nao sou audio nenhum", "audio/webm")},
    )
    check("e recusa o que nao e audio, igual ao envio", teste_ruim.status_code == 400, teste_ruim.text)
    check(
        "o teste NAO manda nada pra conversa",
        len(ele.get("/api/chat").json()["items"]) == antes,
        "o diagnostico sujou o chat",
    )

    # --- vídeo: entrada parecida com MOV de iPhone, saída única pro Android
    video_ok = ele.post(
        "/api/chat/video",
        files={"file": ("camera-iphone.mov", video_curto(), "video/quicktime")},
        data={"caption": "olha isso"},
    )
    check("vídeo de iPhone é aceito", video_ok.status_code == 200, video_ok.text)
    video_body = video_ok.json()
    check("vídeo sai como mensagem de vídeo", video_body["type"] == "video", str(video_body))
    check("vídeo sai em MP4 para os dois aparelhos", ".mp4?" in video_body["media"], video_body["media"])
    check("vídeo recebe capa separada", video_body["thumb"] != video_body["media"], str(video_body))
    check("vídeo guarda a duração real", 350 <= video_body["duration_ms"] <= 750, str(video_body))
    video_name = video_body["media"].split("/media/")[1].split("?")[0]
    video_thumb_name = video_body["thumb"].split("/media/")[1].split("?")[0]
    video_path = os.path.join(STORAGE_DIR, video_name)
    video_thumb_path = os.path.join(STORAGE_DIR, video_thumb_name)
    check("MP4 normalizado existe", os.path.isfile(video_path), video_path)
    check("capa do vídeo existe", os.path.isfile(video_thumb_path), video_thumb_path)

    video_falso = ele.post(
        "/api/chat/video",
        files={"file": ("mentira.mp4", b"isto nao e video", "video/mp4")},
    )
    check("arquivo que se diz vídeo mas não é, é recusado", video_falso.status_code == 400, video_falso.text)

    # --- apagar mensagem apaga o arquivo junto
    ele.delete(f"/api/chat/{corpo['id']}")
    check(
        "apagar a mensagem apaga a foto do disco",
        not os.path.isfile(caminho),
        "arquivo continua lá",
    )
    check("e a miniatura também", not os.path.isfile(thumb_caminho))
    ele.delete(f"/api/chat/{video_body['id']}")
    check("apagar vídeo apaga o MP4", not os.path.isfile(video_path), video_path)
    check("e apaga a capa do vídeo", not os.path.isfile(video_thumb_path), video_thumb_path)


# ------------------------------------------------------------------ toques
def _toques(check, section, ele, ela):
    section("Casal — toques de saudade")

    tipos = ele.get("/api/couple/taps").json()
    check("a lista de toques vem com rótulo", all(k["label"] for k in tipos["kinds"]), str(tipos["kinds"]))

    inventado = ele.post("/api/couple/taps", json={"type": "tapa"})
    check("toque inventado é recusado", inventado.status_code == 400, inventado.text)

    primeiro = ele.post("/api/couple/taps", json={"type": "heart"})
    check("mandou o coração", primeiro.status_code == 200, primeiro.text)

    # o intervalo existe pra não metralhar o outro de notificação
    seguido = ele.post("/api/couple/taps", json={"type": "heart"})
    check("o mesmo toque em seguida leva 429", seguido.status_code == 429, seguido.text)
    check("com o tempo que falta na mensagem", "s pra mandar" in seguido.text, seguido.text)

    outro_tipo = ele.post("/api/couple/taps", json={"type": "hug"})
    check("mas outro tipo passa na hora", outro_tipo.status_code == 200, outro_tipo.text)

    with sem_espera():
        for kind in ("kiss", "miss", "poke", "thinking"):
            resp = ele.post("/api/couple/taps", json={"type": kind})
            check(f"toque '{kind}' funciona", resp.status_code == 200, resp.text)

    lista = ela.get("/api/couple/taps").json()
    check("ela vê os toques dele", len(lista["items"]) >= 6, str(len(lista["items"])))
    check("marcados como não dela", all(not i["mine"] for i in lista["items"]), "algum veio como dela")
    check("e ainda não vistos", all(not i["seen"] for i in lista["items"]))

    vistos = ela.post("/api/couple/taps/seen").json()
    check("marcar como visto funciona", vistos["marked"] >= 6, str(vistos))
    de_novo = ela.post("/api/couple/taps/seen").json()
    check("marcar de novo não conta nada", de_novo["marked"] == 0, str(de_novo))


# ------------------------------------------------------------------ datas
def _datas(check, section, ele, ela):
    section("Casal — datas importantes")

    # "2026-13-45" tem 10 caracteres: passa no limite do formulário e chega no
    # código. Antes isso virava erro 500; agora é uma recusa limpa.
    invalida = ele.post("/api/couple/dates", json={"title": "X", "day": "2026-13-45"})
    check("data impossível é recusada com 400, não estoura", invalida.status_code == 400, invalida.text)

    comprida = ele.post("/api/couple/dates", json={"title": "X", "day": "trinta de maio"})
    check("texto que nem parece data é barrado no formulário", comprida.status_code == 422,
          str(comprida.status_code))

    hoje = date.today()
    passado = (hoje - timedelta(days=40)).isoformat()
    futuro = (hoje + timedelta(days=10)).isoformat()

    ele.post("/api/couple/dates", json={"title": "Nosso aniversário", "day": passado, "repeat_yearly": True})
    ele.post("/api/couple/dates", json={"title": "Show", "day": futuro, "repeat_yearly": False})
    ele.post(
        "/api/couple/dates",
        json={"title": "Já passou", "day": passado, "repeat_yearly": False},
    )

    lista = ele.get("/api/couple/dates").json()
    por_titulo = {i["title"]: i for i in lista["items"]}

    aniversario = por_titulo["Nosso aniversário"]
    check(
        "data que repete e já passou pula pro ano que vem",
        aniversario["days_until"] > 300,
        str(aniversario),
    )
    check("e conta quantos anos vai fazer", aniversario["years"] == 1, str(aniversario["years"]))

    show = por_titulo["Show"]
    check("data futura conta os dias certos", show["days_until"] == 10, str(show))

    passou = por_titulo["Já passou"]
    check("data única que já passou não tem próxima", passou["next"] is None, str(passou))

    check(
        "a lista vem ordenada pelo que está mais perto",
        lista["items"][0]["title"] == "Show",
        str([i["title"] for i in lista["items"]]),
    )

    # 29 de fevereiro não pode sumir em ano comum
    proxima = couple_router._next_occurrence(date(2024, 2, 29), True, date(2027, 1, 1))
    check(
        "29 de fevereiro em ano comum cai em 1º de março",
        proxima == date(2027, 3, 1),
        str(proxima),
    )
    bissexto = couple_router._next_occurrence(date(2024, 2, 29), True, date(2028, 1, 1))
    check("e em ano bissexto continua no dia 29", bissexto == date(2028, 2, 29), str(bissexto))

    apagou = ele.delete(f"/api/couple/dates/{show['id']}")
    check("apagar data funciona", apagou.status_code == 200)
    check("apagar de novo dá 404", ele.delete(f"/api/couple/dates/{show['id']}").status_code == 404)

    # --- ajustes do casal
    no_futuro = ele.put(
        "/api/couple/settings", json={"start_date": (hoje + timedelta(days=5)).isoformat()}
    )
    check("data de início no futuro é recusada", no_futuro.status_code == 400, no_futuro.text)

    ok = ele.put("/api/couple/settings", json={"start_date": "2025-02-14", "name": "Nós dois"}).json()
    check("ajustes salvos", ok["start_date"] == "2025-02-14" and ok["name"] == "Nós dois", str(ok))

    perfil = ele.put("/api/couple/profile", json={"name": "  Nome   Novo  "})
    check("cada pessoa consegue salvar o próprio nome", perfil.status_code == 200, perfil.text)
    check("o nome é normalizado", perfil.json().get("name") == "Nome Novo", perfil.text)
    check("nome curto demais é recusado", ele.put("/api/couple/profile", json={"name": "x"}).status_code == 422)
    ele.put("/api/couple/profile", json={"name": "Ele"})


# ------------------------------------------------------------------ mural
def _mural(check, section, ele, ela):
    section("Casal — mural de momentos")

    nada = ele.post("/api/couple/moments", data={"caption": "   "})
    check("momento sem texto e sem foto é recusado", nada.status_code == 400, nada.text)

    so_texto = ele.post("/api/couple/moments", data={"caption": "hoje foi um dia bom"})
    check("momento só com texto passa", so_texto.status_code == 200, so_texto.text)

    com_foto = ele.post(
        "/api/couple/moments",
        files={"file": ("praia.jpg", foto(), "image/jpeg")},
        data={"caption": "praia", "happened_on": "2026-01-15"},
    )
    check("momento com foto passa", com_foto.status_code == 200, com_foto.text)

    lista = ela.get("/api/couple/moments").json()
    check("os dois momentos aparecem", len(lista["items"]) == 2, str(len(lista["items"])))
    primeiro = lista["items"][0]
    check("o mais novo vem primeiro", primeiro["caption"] == "praia", str(primeiro))
    check("com a data do acontecido", primeiro["happened_on"] == "2026-01-15", str(primeiro))
    check("e com o nome de quem postou", primeiro["author_name"] == "Ele", str(primeiro))

    reagiu = ela.post(f"/api/couple/moments/{primeiro['id']}/react", json={"reaction": "😍"}).json()
    check("reagir grava", reagiu["reactions"].get(str(ela.id)) == "😍", str(reagiu))
    tirou = ela.post(f"/api/couple/moments/{primeiro['id']}/react", json={"reaction": ""}).json()
    check("reagir com vazio tira a reação", str(ela.id) not in tirou["reactions"], str(tirou))

    alheio = ela.delete(f"/api/couple/moments/{primeiro['id']}")
    check("apagar momento do outro é recusado", alheio.status_code == 403, alheio.text)

    nome = primeiro["media"].split("/media/")[1].split("?")[0]
    caminho = os.path.join(STORAGE_DIR, nome)
    check("a foto do momento está no disco", os.path.isfile(caminho))
    ele.delete(f"/api/couple/moments/{primeiro['id']}")
    check("apagar o momento apaga a foto junto", not os.path.isfile(caminho))


def _contador_nao_lidas(check, section, ele, ela):
    section("Chat — o número de mensagens por ler")

    # Abrir a conversa e marcar como lida sao DUAS chamadas: o historico nao
    # marca nada sozinho, quem marca e `POST /api/chat/read`. E o que a tela faz.
    def abrir(sessao):
        sessao.get("/api/chat")
        sessao.post("/api/chat/read")

    abrir(ele)
    abrir(ela)

    zero = ele.get("/api/chat/unread").json()
    check("com tudo lido, o contador é zero", zero["unread"] == 0, str(zero))

    ela.post("/api/chat", json={"content": "oi, tudo bem?"})
    ela.post("/api/chat", json={"content": "me responde"})
    ela.post("/api/chat", json={"content": "vaaai"})

    dele = ele.get("/api/chat/unread").json()
    check("três mensagens dela contam três pra ele", dele["unread"] == 3, str(dele))

    # A conta e por DESTINATARIO: quem mandou nao tem mensagem por ler.
    dela = ela.get("/api/chat/unread").json()
    check("e zero pra quem mandou", dela["unread"] == 0, str(dela))

    abrir(ele)
    check(
        "abrir a conversa zera o contador",
        ele.get("/api/chat/unread").json()["unread"] == 0,
        str(ele.get("/api/chat/unread").json()),
    )
    check(
        "e não zera o do outro por tabela",
        ela.get("/api/chat/unread").json()["unread"] == 0,
        str(ela.get("/api/chat/unread").json()),
    )

    # o numero da rota leve tem que bater com o do historico completo
    ela.post("/api/chat", json={"content": "mais uma"})
    leve = ele.get("/api/chat/unread").json()["unread"]
    completo = ele.get("/api/chat").json()["unread"]
    check("a rota leve concorda com o histórico", leve == completo, f"{leve} vs {completo}")
    abrir(ele)
