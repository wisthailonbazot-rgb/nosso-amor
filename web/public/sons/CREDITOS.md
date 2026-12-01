# Sons deste app

Os sons daqui são GRAVAÇÕES DE VERDADE, e não síntese. Cada arquivo tem dono, e
o crédito vive aqui — não some num commit.

## Por que gravado, e não sintetizado

A síntese continua existindo e continua sendo a **reserva** de tudo o que está
aqui: se um arquivo não existir, não baixar, ou o navegador não souber tocar, o
app emite o som sintetizado no lugar e ninguém fica mudo esperando rede.

O motivo de ter arquivo é o mesmo escrito em `src/petAudio.js`: **quem escreve
este app não escuta.** Explosão, água e afundamento são timbre puro, e não existe
número que diga se um ruído soa como onda ou como chiado. Ajustar timbre no
escuro já falhou duas vezes neste projeto (o miado do gato). Som gravado tira a
questão do meu ouvido e põe no ouvido de quem gravou.

O que dava pra medir, foi medido — ver a nota dos jingles abaixo.

## Bichinho

| Arquivo | O que é | Fonte | Autor | Licença |
|---|---|---|---|---|
| `gato-miado.ogg` | miado de gato, 0,8 s | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Meow.ogg) | Dan Crosby | **CC BY-SA 3.0** |
| `bichos/cachorro-1.ogg`, `cachorro-2.ogg`, `cachorro-3.ogg` | três latidos recortados, volume normalizado | [Wikimedia Commons — Ladrido perro](https://commons.wikimedia.org/wiki/File:Ladrido_perro.ogg) | Edo.pt2 | **CC0 1.0** |
| `bichos/passaro-1.ogg`, `passaro-2.ogg` | cantos de periquito recortados, volume normalizado | [Wikimedia Commons — Budgerigar chirping](https://commons.wikimedia.org/wiki/File:Budgerigar_chirping.ogg) | mary905 | **Domínio público** |
| `bichos/coelho-1.ogg`, `coelho-2.ogg` | grunhidos e guinchos de coelho recortados, mono 32 kHz | [Wikimedia Commons — Rabbit oinks and squeaks](https://commons.wikimedia.org/wiki/File:Rabbit_oinks_and_squeaks.wav) | kessir | **CC0 1.0** |
| `bichos/capivara-1.ogg`, `capivara-2.ogg` | vocalizações de capivara recortadas de vídeo, mono 32 kHz | [Wikimedia Commons — Capivara nadando e vocalizando](https://commons.wikimedia.org/wiki/File:Capivara_nadando_e_vocalizando.ogv) | Sávio Freire Bruno | **CC BY-SA 4.0** |
| `bichos/dragao-1.ogg`, `dragao-2.ogg` | silvos reais de jacaré usados no dragão, recortados | [Wikimedia Commons — Alligatorhiss](https://commons.wikimedia.org/wiki/File:Alligatorhiss.ogg) | U.S. Fish and Wildlife Service | **Domínio público (obra do governo dos EUA)** |
| `bichos/passo-1.ogg`, `passo-2.ogg`, `passo-3.ogg`, `passo-4.ogg` | quatro impactos curtos usados como passos, com volume reduzido | `footstep00`, `footstep02`, `footstep06`, `footstep09` de [Kenney — RPG Audio](https://kenney.nl/assets/rpg-audio) | Kenney | **CC0** |

As faixas novas foram recortadas, convertidas para Ogg Vorbis mono em 32 kHz,
normalizadas e receberam fades curtos. A capivara é uma adaptação sob CC BY-SA
4.0; os arquivos derivados `capivara-1.ogg` e `capivara-2.ogg` permanecem sob a
mesma licença. Os demais recortes mantêm as licenças indicadas na tabela.

### Cópias MP3 das vozes e dos passos

Cada um dos 16 Ogg da tabela de bichinhos tem uma cópia MP3 com o mesmo nome-base e na mesma pasta. O PCM foi extraído de cada Ogg pelo decodificador Vorbis do Firefox na taxa original e codificado por LAME em VBR. Isso preserva a duração declarada inclusive nos passos curtos. A conversão mantém canais, ganho e afinação. Os dois silvos usam qualidade 0 e as demais tomadas usam qualidade 3.

O miado `gato-miado.mp3` é a tomada de Dan Crosby sob [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). As cópias `capivara-1.mp3` e `capivara-2.mp3` derivam das tomadas de Sávio Freire Bruno sob [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). As demais cópias seguem os créditos e licenças da linha correspondente na tabela.

Os MP3 somam **186.412 bytes**. Aparelhos com suporte a Vorbis continuam usando o Ogg. Quando uma tomada recebida não pode ser decodificada, o jogo tenta o MP3 daquela tomada.

## Microsons do palco e do jardim

Os arquivos em `foley/` são recortes mono em MP3, 32 kHz e 48 kb/s. Cada gesto alterna duas tomadas. O pacote inteiro ocupa 85.824 bytes. Cada tomada é carregada na primeira vez que aquele comportamento ocorre. As gravações têm licença [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

| Arquivos | Som e edição | Autor e gravação de origem |
|---|---|---|
| `ronrom-1/2.mp3` | Duas respirações do gato Shu durante o ronrom. Recortes iniciados em 10,08 e 15,12 s. | rareguy27 · [Cat purr.wav](https://freesound.org/people/rareguy27/sounds/690620/) |
| `escova-1/2.mp3` | Duas passadas de uma escova de gato pelo pelo. Usamos o canal central (esquerdo na matriz MS original). | Sadiquecat · [Brushing cat - MS RAW](https://freesound.org/people/Sadiquecat/sounds/807199/) |
| `roer-1/2.mp3` | Mordidas reais de um coelho comendo vegetais, em 5,11 e 16,16 s. | BeeProductive · [rabbit eating.wav](https://freesound.org/people/BeeProductive/sounds/380890/) |
| `folhas-1/2.mp3` | Movimento de grama, gravado em estúdio, para a procura entre as folhas. | Wigglesworth · [Rustling grass](https://freesound.org/people/Wigglesworth/sounds/767220/) |
| `asas-1/2.mp3` | Duas decolagens curtas de pombos. | Alva Majo (5ro4) · [pigeons flying wings noise.wav](https://freesound.org/people/5ro4/sounds/701283/) |
| `bola-1/2.mp3` | Dois contatos de bola de tênis em piso de madeira com carpete fino, usados na patada. | SirBagel · [Generic Soft Wood/Floor Hits](https://freesound.org/people/SirBagel/sounds/732813/) |
| `agua-1/2.mp3` | Pequenos respingos recortados de `cozinha/lavar.ogg` e `naval/agua.ogg`. | rubberduck · [40 CC0 water/splash/slime SFX](https://opengameart.org/content/40-cc0-water-splash-slime-sfx) |
| `deitar-1/2.mp3` | Contato abafado da pata seguido de tecido cedendo. Montagem de `bichos/passo-1/2.ogg` e `cozinha/pegar.ogg`. | Kenney · [RPG Audio](https://kenney.nl/assets/rpg-audio) |

Edição dos recortes do Freesound a partir das prévias públicas de alta qualidade. Todos receberam filtragem, suavização das pontas e ajuste de dinâmica. A faixa de voz do gato continua em `gato-miado.ogg`, com os créditos próprios da tabela acima.

## Ambiência dos cômodos

| Arquivo | Origem e edição |
|---|---|
| `ambiente/vitrola.mp3` | **Luz na janela**, miniatura instrumental original composta e sintetizada para o jogo. Melodia em ré maior, baixo dedilhado, duas frases e uma pausa antes da volta. |
| `ambiente/fonte.mp3` | Textura contínua montada com pequenos trechos sobrepostos e filtrados de `cozinha/lavar.ogg`, de rubberduck. [Gravação de origem, CC0](https://opengameart.org/content/40-cc0-water-splash-slime-sfx) |
| `ambiente/silencio.mp3` | 300 ms de silêncio digital gerado para liberar o reprodutor nativo durante o gesto. |

## Batalha naval

| Arquivo | O que é | Original | Fonte | Autor | Licença |
|---|---|---|---|---|---|
| `naval/acerto.ogg` | tiro no casco | `explosionCrunch_000` | [Kenney — Sci-fi Sounds](https://kenney.nl/assets/sci-fi-sounds) | Kenney | **CC0** |
| `naval/afunda.ogg` | navio afundando | `lowFrequency_explosion_000` | [Kenney — Sci-fi Sounds](https://kenney.nl/assets/sci-fi-sounds) | Kenney | **CC0** |
| `naval/agua.ogg` | tiro na água | `splash_09` | [OpenGameArt — 40 CC0 water/splash/slime SFX](https://opengameart.org/content/40-cc0-water-splash-slime-sfx) | rubberduck | **CC0** |
| `naval/vitoria.ogg` | fanfarra de vitória | `jingles_HIT15` | [Kenney — Music Jingles](https://kenney.nl/assets/music-jingles) | Kenney | **CC0** |
| `naval/derrota.ogg` | fim de partida | `jingles_STEEL07` | [Kenney — Music Jingles](https://kenney.nl/assets/music-jingles) | Kenney | **CC0** |
| `naval/tema.ogg` | música de fundo, laço de 16,6 s | `A Brand New Wisdom` | [OpenGameArt — Short Loops Background Music Pack](https://opengameart.org/content/short-loops-background-music-pack) | hernandack | **CC0** |

## Cozinha do Amor

| Arquivo | O que é | Original | Fonte | Autor | Licença |
|---|---|---|---|---|---|
| `cozinha-tema.ogg` | música de fundo, em laço | `Swinging Sweet` | [OpenGameArt — Short Loops Background Music Pack](https://opengameart.org/content/short-loops-background-music-pack) | hernandack | **CC0** |
| `cozinha/picar.ogg` | faca na tábua | `chop` | [Kenney — RPG Audio](https://kenney.nl/assets/rpg-audio) | Kenney | **CC0** |
| `cozinha/panela.ogg` | panela no fogão | `metalPot3` | [Kenney — RPG Audio](https://kenney.nl/assets/rpg-audio) | Kenney | **CC0** |
| `cozinha/pegar.ogg` | pegar/largar | `cloth2` | [Kenney — RPG Audio](https://kenney.nl/assets/rpg-audio) | Kenney | **CC0** |
| `cozinha/prato.ogg` | prato na bancada | `impactPlate_light_002` | [Kenney — Impact Sounds](https://kenney.nl/assets/impact-sounds) | Kenney | **CC0** |
| `cozinha/lavar.ogg` | água na pia | `splash_15` | [OpenGameArt — 40 CC0 water/splash/slime SFX](https://opengameart.org/content/40-cc0-water-splash-slime-sfx) | rubberduck | **CC0** |
| `cozinha/entregue.ogg` | pedido entregue | `jingles_NES12` | [Kenney — Music Jingles](https://kenney.nl/assets/music-jingles) | Kenney | **CC0** |
| `cozinha/errado.ogg` | prato errado / pedido perdido | `jingles_HIT04` | [Kenney — Music Jingles](https://kenney.nl/assets/music-jingles) | Kenney | **CC0** |
| `cozinha/queimou.ogg` | comida queimada | `jingles_SAX11` | [Kenney — Music Jingles](https://kenney.nl/assets/music-jingles) | Kenney | **CC0** |
| `cozinha/fim.ogg` | fim do expediente | `jingles_NES00` | [Kenney — Music Jingles](https://kenney.nl/assets/music-jingles) | Kenney | **CC0** |

O vocabulário do RPG Audio caiu bem demais aqui pra ser coincidência: `chop`,
`knifeSlice` e `metalPot` são exatamente os gestos deste jogo. Os quatro jingles
seguem o mesmo critério medido dos da naval — `entregue` é dos que mais **sobem**
de tom (+243 Hz), `errado` e `queimou` dos que mais **descem** (−355 e −370 Hz), e
`fim` é o jingle mais longo do pacote, que é o que uma fanfarra de encerramento
pede.

### Como os dois jingles foram escolhidos, já que ninguém aqui ouviu

O pacote da Kenney traz 85 jingles com nome numerado — `jingles_HIT15`,
`jingles_STEEL07` — e nenhum diz "vitória" ou "derrota". Escolher no escuro seria
chute, então foram **medidos**: centroide espectral quadro a quadro (Goertzel, 24
faixas log-espaçadas de 150 Hz a 3 kHz, quadros de 100 ms, silêncio descartado),
comparando o primeiro terço com o último.

Vitória sobe de tom; derrota desce. Isso é número, não gosto. Os dois escolhidos
foram os **extremos** entre os que têm pelo menos 0,8 s de som de verdade:

| | escolhido | começo → fim | variação |
|---|---|---|---|
| vitória | `jingles_HIT15` | 557 Hz → 771 Hz | **+214 Hz** |
| derrota | `jingles_STEEL07` | 719 Hz → 442 Hz | **−277 Hz** |

É a mesma disciplina da bancada `/lab`: medir o que dá pra medir sem ouvido, e
ser honesto sobre o resto. **Se algum som não agradar, a troca é trocar o
arquivo** — os nomes em `src/jogoAudio.js` não mudam.

## As músicas foram reduzidas

Os dois temas vieram em estéreo, 44,1 kHz, 128–160 kbps. Foram reconvertidos para
**mono, 32 kHz, 72 kbps**, o que corta o peso pela metade sem diferença audível
num alto-falante de celular — e este app é um PWA que a pessoa baixa pelo 4G.

## O que as licenças exigem, em português

**CC0** é domínio público: não pede nada. O crédito acima é cortesia, e fica
porque saber de onde veio cada arquivo tem valor mesmo quando não é obrigatório.

O miado de Dan Crosby e suas cópias acompanham o jogo sob [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). As tomadas de capivara de Sávio Freire Bruno e seus recortes em Ogg e MP3 acompanham o jogo sob [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). A tabela identifica as fontes e a seção de conversão registra as alterações feitas para o jogo.

## Álbum de aventuras

O arquivo `foley.mp3` reúne amostras locais com volume ajustado e pequenos recortes para a escrita. A capa e as folhas usam bookOpen, bookClose, bookFlip1–3 e bookPlace1–2 de Kenney. [50 RPG sound effects, CC0](https://opengameart.org/content/50-rpg-sound-effects)

Os sons de lápis e borracha são pencil_write de NachtmahrTV e pencil_erase de damsur, reunidos por AntumDeluge. [Pencil Sounds, CC0](https://opengameart.org/content/pencil-sounds)

## Outros recursos do jogo

Os sons do Kenney estão identificados nas tabelas acima. A edição 3D da casa também utiliza modelos do Furniture Kit que o dono forneceu em novembro. A relação por peça está em [Recursos dos móveis](../modelos/moveis/RECURSOS.md).
