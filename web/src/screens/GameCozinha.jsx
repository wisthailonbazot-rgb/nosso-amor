import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { api } from '../api'
import Icon from '../components/Icon'
import { pararEfeitos } from '../jogoAudio'
import { gestoDoParceiro } from '../somCozinha.js'
import { useSomJogo } from '../useSomJogo'
import { desenharCozinha, estacaoNoPonto, medidas, pontoDaEstacao, pontosDosRotulos } from '../render/cozinha'
import { Painter } from '../render/pixel'
import KitchenStage from '../world/KitchenStage'
import './GameCozinha.css'
import { subscribe } from '../store'

/**
 * Cozinha do Amor — o 5º jogo. Sozinho ou a dois.
 *
 * O projeto inteiro, com a pesquisa que o embasa, está em
 * `docs/jogo-cozinha.md`. Aqui ficam as três coisas que a TELA precisa acertar.
 *
 * ------------------------------------------------- 1. ela não sabe nenhuma regra
 *
 * A tela não decide que a panela queimou, que o pedido venceu ou que o
 * cozinheiro chegou. O estado carrega, pra cada coisa em andamento, a hora em
 * que ela TERMINA — e daqui só sai conta de três entre duas horas conhecidas.
 * Quem aplica transição é o servidor.
 *
 * Se a tela também soubesse a regra, seriam dois donos pro mesmo fato, e o do
 * app é o que a pessoa vê. É o defeito mais caro deste projeto.
 *
 * -------------------------------------- 2. o relógio é o DO SERVIDOR, não o daqui
 *
 * Todo prazo vem em hora de servidor. O relógio do celular pode estar minutos
 * fora — e aí a barra da panela apareceria cheia desde o começo, ou nunca
 * andaria. Cada resposta traz `agora_ms`, e daí sai a diferença que corrige o
 * relógio local. Ver `desvio`.
 *
 * ---------------------------------------- 3. ela sabe o futuro, e não fica perguntando
 *
 * Como todo prazo está no estado, dá pra agendar UMA busca pro instante do
 * próximo prazo, em vez de perguntar de segundo em segundo. Entre um prazo e
 * outro não há o que perguntar: nada muda sozinho.
 */

/**
 * O nome de cada estação, escrito na tela.
 *
 * Existe porque o dono não conseguiu jogar a primeira versão: *"visualmente os
 * negócios são tudo iguais, só muda a cor; é extremamente difícil identificar
 * onde fazer o quê."*
 *
 * A arte foi refeita (cada estação tem silhueta e altura próprias, ver
 * `render/cozinha.js`), mas silhueta só resolve depois que a pessoa já sabe o
 * que a forma quer dizer. Na PRIMEIRA partida ninguém sabe, e nenhum desenho é
 * auto-explicativo. O nome escrito resolve isso de uma vez, e sai do caminho
 * sozinho: quem já aprendeu pode desligar no botão.
 */
const NOMES = {
  tabua: 'tábua', panela: 'fogão', bancada: 'bancada', pratos: 'pratos',
  pia: 'pia', lixo: 'lixo', entrega: 'entrega',
}

const AVISOS = {
  picou: 'pronto',
  cozinhou: 'pronto',
  queimou: 'queimou',
  lavou: 'prato',
  sujou: 'largar',
  perdeu: 'errado',
}

export default function GameCozinha({ telaCheia = false }) {
  const [vista, setVista] = useState(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState(null)
  const [modo, setModo] = useState('tranquilo')
  // Os nomes e a dica ficam no aparelho: quem aprendeu desliga uma vez e não
  // precisa desligar de novo a cada rodada.
  const [rotulos, setRotulos] = useState(() => {
    try { return localStorage.getItem('casal:cozinha-rotulos') !== '0' } catch { return true }
  })
  const [ajuda, setAjuda] = useState(() => {
    try { return localStorage.getItem('casal:cozinha-ajuda') !== '0' } catch { return true }
  })
  const [comoJogar, setComoJogar] = useState(false)

  // A vista fica TAMBÉM numa gaveta porque o laço de animação roda fora do
  // React: um valor capturado por closure congelaria no primeiro quadro.
  const atual = useRef(null)
  const ocupado = useRef(false)
  const leitura = useRef(0)
  const tentarDeNovo = useRef(null)
  const som = useSomJogo('cozinha')
  const montada = useRef(false)

  /**
   * Quanto o relógio deste celular está atrasado (ou adiantado) em relação ao do
   * servidor. Somado a `Date.now()`, dá a hora que os prazos usam.
   */
  const desvio = useRef(0)
  const agoraServidor = useCallback(() => Date.now() + desvio.current, [])

  const aplicar = useCallback((nova) => {
    const anterior = atual.current
    if (!montada.current) return
    if (anterior && nova && (nova.id < anterior.id ||
        (anterior.id === nova.id && anterior.agora_ms > nova.agora_ms))) return
    if (anterior && anterior.id !== nova?.id) pararEfeitos('cozinha')
    if (nova && anterior?.id === nova.id && !anterior.acabou) {
      if (nova.acabou) {
        pararEfeitos('cozinha')
        som('fim')
      } else {
        const gesto = gestoDoParceiro(anterior, nova)
        if (gesto) {
          const parceiro = nova.cozinheiros[nova.meu_lado === 'p1' ? 'p2' : 'p1']
          som(gesto, Math.max(0, parceiro.chega_ms - nova.agora_ms))
        }
        const mesmosAvisos = nova.agora_ms === anterior.agora_ms &&
          JSON.stringify(nova.avisos) === JSON.stringify(anterior.avisos)
        if (!mesmosAvisos) {
          for (const aviso of nova.avisos || []) {
            if (AVISOS[aviso.tipo]) som(AVISOS[aviso.tipo])
          }
        }
      }
    }
    leitura.current++
    clearTimeout(tentarDeNovo.current)
    if (nova) desvio.current = nova.agora_ms - Date.now()
    atual.current = nova
    setVista(nova)
  }, [som])

  const buscar = useCallback(async function ler() {
    const pedido = ++leitura.current
    clearTimeout(tentarDeNovo.current)
    try {
      const r = await api.get('/api/games/cozinha')
      if (pedido !== leitura.current) return
      aplicar(r.partida)
      setErro('')
    } catch {
      if (pedido !== leitura.current) return
      setErro('Conexão interrompida. Retomando a cozinha…')
      tentarDeNovo.current = setTimeout(ler, 2000)
    } finally {
      setCarregando(false)
    }
  }, [aplicar])

  useEffect(() => {
    montada.current = true
    buscar()
    const off = subscribe('game', (d) => { if (d?.jogo === 'cozinha') buscar() })
    const offVolta = subscribe('resumed', () => buscar())
    return () => {
      montada.current = false
      off()
      offVolta()
      leitura.current++
      clearTimeout(tentarDeNovo.current)
    }
  }, [buscar])

  // ------------------------------------------------------- a busca AGENDADA
  //
  // Em vez de perguntar de segundo em segundo, a tela pergunta UMA vez, no
  // instante do proximo prazo. E o que a estrutura do estado permite: nada muda
  // sozinho entre dois prazos.
  //
  // Vale pros dois modos, e nao so pro de dois: sozinho, quem faz a panela
  // queimar tambem e o relogio, e sem isto a comida ficaria cozida pra sempre
  // na tela enquanto o servidor ja a considera perdida.
  useEffect(() => {
    if (!vista || vista.acabou) return
    const prazos = [vista.proximo_evento_ms, vista.fim_ms]
    for (const c of Object.values(vista.cozinheiros)) {
      if (c.chega_ms > vista.agora_ms) prazos.push(c.chega_ms)
      if (c.ocupado_ate_ms) prazos.push(c.ocupado_ate_ms)
    }
    const proximo = Math.min(...prazos.filter(v => v != null))
    const espera = Math.max(120, proximo - agoraServidor() + 120)
    const timer = setTimeout(buscar, espera)
    return () => clearTimeout(timer)
  }, [vista, buscar, agoraServidor])

  // -------------------------------------------------------------- o comando
  async function mandar(lado, estacaoId) {
    if (ocupado.current) return
    ocupado.current = true
    try {
      const r = await api.post(`/api/games/cozinha/${vista.id}/acao`, { lado, estacao: estacaoId })
      aplicar(r.partida)
      if (!montada.current || atual.current?.id !== vista.id || atual.current.acabou) return
      if (r.partida.recusado) {
        setAviso({ tipo: 'warn', texto: r.partida.recusado })
        som('errado')
      } else {
        const resultado = r.partida.resultado
        setAviso(null)
        if (resultado?.som === 'entregue') {
          setAviso({ tipo: 'ok', texto: `+${resultado.pontos} pontos!` })
        } else if (resultado?.som === 'errado') {
          setAviso({ tipo: 'warn', texto: 'Ninguém pediu isso…' })
        }
        if (resultado?.som) {
          const espera = (resultado.chega_ms ?? agoraServidor()) - agoraServidor()
          som(resultado.som, Math.max(0, espera))
        }
      }
    } catch (e) {
      // Jogada que falhou por rede vira AVISO, e não erro: o aviso some no
      // próximo toque, e num jogo de três minutos ninguém vai parar pra ler um
      // erro vermelho — vai tocar de novo, que é a resposta certa mesmo.
      setAviso({ tipo: 'warn', texto: 'Não foi dessa vez — toque de novo' })
    } finally {
      ocupado.current = false
    }
  }

  /**
   * O toque na cozinha.
   *
   * Sozinho existe UM cozinheiro, então não há quem escolher: o servidor
   * resolve com `auto`. A dois, cada um manda no seu.
   *
   * Quando a DICA está apontando justamente a estação tocada, quem vai é o
   * cozinheiro que ela indicou — ela sabe QUEM precisa agir, e a escolha
   * automática não.
   */
  function tocar(x, y) {
    const v = atual.current
    if (!v || v.acabou) return
    const estacao = estacaoNoPonto(v, x, y)
    if (estacao) tocarEstacao(estacao.id)
  }

  function tocarEstacao(id) {
    const v = atual.current
    if (!v || v.acabou) return
    const dica = v.dica
    const ladoSolo = dica?.estacao === id && !dica.esperar ? dica.lado : null
    mandar(v.solo ? (ladoSolo || 'auto') : v.meu_lado, id)
  }

  async function comecar(solo, ritmo = modo) {
    setErro(''); setCarregando(true); setAviso(null)
    try {
      const r = await api.post('/api/games/cozinha/nova', { solo, modo: ritmo })
      aplicar(r.partida)
    } catch (e) { setErro(e.message) }
    setCarregando(false)
  }

  async function encerrar() {
    try {
      const r = await api.post(`/api/games/cozinha/${vista.id}/desistir`)
      aplicar(r.partida)
    } catch (e) { setErro(e.message) }
  }

  /** "Ja li." Quem tira o resultado da tela e o jogador, e nao o servidor. */
  async function fechar() {
    try {
      await api.post(`/api/games/cozinha/${vista.id}/visto`)
      aplicar(null)
      await buscar()
    } catch (e) { setErro(e.message) }
  }

  if (carregando) return <div className="full-center"><div className="spinner" /></div>

  // ------------------------------------------------------------ sem partida
  if (!vista) {
    return (
      <div className="card cozinha-inicio">
        <h2>Abra a cozinha</h2>
        <img className="cozinha-miniatura" src="/cenarios/cozinha-bistro.webp"
          alt="O bistrô da Cozinha do Amor" />
        <fieldset className="cozinha-ritmo">
          <legend>Ritmo do expediente</legend>
          {[['tranquilo', 'Tranquilo'], ['classico', 'Clássico']].map(([valor, nome]) => (
            <label key={valor}>
              <input type="radio" name="ritmo-cozinha" checked={modo === valor} onChange={() => setModo(valor)} />
              {nome}
            </label>
          ))}
        </fieldset>
        <p>{modo === 'tranquilo'
          ? 'Prepare quatro receitas em seis minutos, uma por vez. Comece pela salada. A comida espera na panela e cada entrega abre a próxima comanda.'
          : 'Em três minutos, concilie até três comandas. Entregar cedo dá mais pontos e a comida esquecida no fogão queima.'}</p>
        <button className="btn btn-primary btn-block" onClick={() => comecar(true)}>
          <Icon name="game" size={17} /> Jogar sozinho
        </button>
        <button className="btn btn-ghost btn-block" onClick={() => comecar(false)}>
          <Icon name="heart" size={16} /> Cozinhar a dois
        </button>
        {erro && <p className="notice error">{erro}</p>}
      </div>
    )
  }

  // -------------------------------------------------------------- acabou
  if (vista.acabou) {
    const premio = vista.premio_recebido ?? vista.premio_ganho
    const bom = vista.meta_entregas ? vista.entregues >= vista.meta_entregas : vista.pontos >= 300
    return (
      <div className={`cozinha-fim ${bom ? 'bom' : ''}`}>
        <div className="cozinha-fim-titulo">{bom ? 'Expediente completo!' : 'Fim do expediente'}</div>
        <div className="cozinha-fim-pontos">{vista.pontos}</div>
        <div className="muted small">pontos</div>
        <div className="cozinha-fim-placar">
          <span><strong>{vista.entregues}</strong> entregues</span>
          <span><strong>{vista.perdidos}</strong> perdidos</span>
          <span><strong>{vista.errados}</strong> errados</span>
        </div>
        {premio > 0 ? (
          <div className="naval-fim-premio">
            <strong>+{premio}</strong>
            <span>{premio === 1 ? 'Coração' : 'Corações'}</span>
          </div>
        ) : (
          <p className="muted small naval-fim-nota">
            Entregue um pedido para ganhar Corações.
          </p>
        )}
        <div className="naval-fim-botoes">
          <button className="btn btn-primary btn-block" onClick={() => comecar(vista.solo, vista.modo)}>
            <Icon name="game" size={17} /> De novo
          </button>
          <button className="btn btn-ghost btn-block" onClick={fechar}>
            <Icon name="check" size={16} /> Fechar
          </button>
        </div>
        {erro && <p className="notice error">{erro}</p>}
      </div>
    )
  }

  // -------------------------------------------------------------- jogando
  const dica = vista.dica
  const parceiroAge = !vista.solo && dica?.lado && dica.lado !== vista.meu_lado
  const chef = vista.cozinheiros[dica?.lado || vista.meu_lado]
  const andando = chef?.chega_ms > vista.agora_ms
  const esperar = !dica || dica.esperar || dica.estacao == null || parceiroAge || andando
  const proximo = parceiroAge ? `Vez de ${vista.parceiro?.name || 'quem joga com você'} · ${dica.texto}`
    : andando ? 'Chegando à estação…' : dica?.texto || 'A próxima comanda está chegando…'
  const meuChef = vista.cozinheiros[vista.meu_lado]
  const mao = meuChef.mao_ms > vista.agora_ms ? meuChef.mao_antes : meuChef.mao
  const naMao = mao?.ing === 'prato'
    ? (mao.montado.length ? 'prato com ' + mao.montado.map(i => vista.ingredientes[i.ing].nome).join(' e ') : 'prato vazio')
    : vista.ingredientes[mao?.ing]?.nome
  const tranquilo = vista.modo === 'tranquilo'
  return (
    <div className={`cozinha ${telaCheia ? 'cheia' : ''}`}>
      <div className="cozinha-hud">
        <Relogio fim={vista.fim_ms} agora={agoraServidor} />
        <span>{tranquilo ? `${vista.entregues}/${vista.meta_entregas} entregues` : 'Clássico'}</span>
        <span className="cozinha-pontos">{vista.pontos} pts</span>
        <span className="muted small">
          {vista.solo ? 'sozinho' : (vista.parceiro?.name ? `com ${vista.parceiro.name}` : 'a dois')}
        </span>
      </div>

      {/* A DICA. Ela responde "e agora?", que foi exatamente o que faltou na
          primeira versão. Vem calculada do servidor, porque saber o próximo
          passo exige conhecer as receitas — regra do jogo, um dono só. */}
      {ajuda && (
        <div className="cozinha-guia">
          <span>{esperar ? 'Aguarde' : 'Próximo passo'}</span>
          <button type="button" disabled={esperar} onClick={() => tocarEstacao(dica.estacao)}>
            {proximo}
          </button>
        </div>
      )}
      {aviso && <p role="status" className={`notice ${aviso.tipo} cozinha-aviso`}>{aviso.texto}</p>}

      <KitchenStage vista={vista} agoraServidor={agoraServidor} aoEstacao={tocarEstacao}
        rotulos={rotulos} ajuda={ajuda} telaCheia={telaCheia}
        fallback={<Palco vista={vista} atual={atual} agoraServidor={agoraServidor} aoTocar={tocar}
          rotulos={rotulos} ajuda={ajuda} telaCheia={telaCheia} />} />

      {/* As comandas ficam ABAIXO do palco, e isso e economia de tela.
          O dono: "a tela do jogo usa apenas a parte de cima e desperdica a tela
          toda". Medido: sobravam ~145 px mortos entre os botoes e a barra de
          navegacao. Com as comandas ali, o jogo sobe ~90 px e o vazio quase
          some — e elas continuam a um olhar de distancia, como o trilho de
          pedidos de uma cozinha de verdade. */}
      <div className="cozinha-mao">Na sua mão · <strong>{naMao || 'livre'}</strong></div>
      <FilaDePedidos vista={vista} agora={agoraServidor} />

      <div className="cozinha-ajustes">
        <button
          className={`btn-chip ${ajuda ? 'ligado' : ''}`}
          onClick={() => { const v = !ajuda; setAjuda(v); try { localStorage.setItem('casal:cozinha-ajuda', v ? '1' : '0') } catch { /* aba privada */ } }}
        >
          {ajuda ? 'Dica ligada' : 'Dica desligada'}
        </button>
        <button
          className={`btn-chip ${rotulos ? 'ligado' : ''}`}
          onClick={() => { const v = !rotulos; setRotulos(v); try { localStorage.setItem('casal:cozinha-rotulos', v ? '1' : '0') } catch { /* aba privada */ } }}
        >
          {rotulos ? 'Nomes ligados' : 'Nomes desligados'}
        </button>
        <button className="btn-chip" onClick={() => setComoJogar(true)}>Como jogar</button>
        <button className="btn-chip" onClick={encerrar}>Encerrar</button>
      </div>
      {comoJogar && (
        <ComoJogar
          vista={vista}
          aoFechar={() => setComoJogar(false)}
        />
      )}
      {erro && <p className="notice error">{erro}</p>}
    </div>
  )
}

function Relogio({ fim, agora }) {
  const [, tique] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tique(t => t + 1), 500)
    return () => clearInterval(timer)
  }, [])
  const segundos = Math.max(0, Math.ceil((fim - agora()) / 1000))
  return <span className="cozinha-relogio">{Math.floor(segundos / 60)}:{String(segundos % 60).padStart(2, '0')}</span>
}

/**
 * A fila de pedidos, com a contagem de cada um.
 *
 * Um relógio próprio de 250 ms, e não o estado do jogo: a barra tem que descer
 * suave mesmo quando nada acontece na cozinha, e re-renderizar a tela inteira
 * quatro vezes por segundo pra isso seria caro. Aqui só este pedaço redesenha.
 */
function FilaDePedidos({ vista, agora }) {
  const [, tique] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tique((v) => v + 1), 250)
    return () => clearInterval(t)
  }, [])
  const t = agora()
  return (
    <div className="cozinha-pedidos">
      {vista.pedidos.length === 0 && (
        <div className="cozinha-pedido vazio"><span className="muted small">sem pedidos…</span></div>
      )}
      {vista.pedidos.map((p) => {
        const receita = vista.receitas[p.receita]
        const total = p.vence_ms - p.nasce_ms
        const sobra = Math.max(0, Math.min(1, (p.vence_ms - t) / total))
        return (
          <div key={p.id} className={`cozinha-pedido ${vista.modo !== 'tranquilo' && sobra < 0.25 ? 'apertado' : ''}`}>
            <strong>{receita?.nome}</strong>
            {/* A RECEITA ESCRITA, e não só as bolinhas coloridas.
                O dono pediu: "nas comandas coloque o nome ao invés só da cor,
                fica meio confuso de achar certas coisas; coloque a receita".
                Ele está certo pelo mesmo motivo das estações: cor sozinha não
                diz nada — e aqui é pior, porque tomate e carne são dois tons de
                vermelho num círculo de 11 px.
                A bolinha fica, mas como reforço: ela é a ponte visual entre a
                comanda e o ingrediente desenhado na cozinha. */}
            <ul className="cozinha-receita">
              {(receita?.itens || []).map(([ing, estado], i) => (
                <li key={i}>
                  <span
                    className={`cozinha-bolinha ${estado}`}
                    style={{ background: vista.ingredientes[ing]?.cor }}
                  />
                  {receita.rotulos?.[i] || `${vista.ingredientes[ing]?.nome} ${estado}`}
                </li>
              ))}
            </ul>
            {vista.modo !== 'tranquilo' && <div className="cozinha-pedido-barra">
              <span style={{ width: `${sobra * 100}%` }} />
            </div>}
          </div>
        )
      })}
    </div>
  )
}


/**
 * O palco: o canvas isométrico e o laço de animação.
 *
 * ------------------------------------------------- por que é um componente
 *
 * Ele existe separado por um defeito medido no navegador, e não por organização.
 *
 * Quando o canvas e o laço moravam no componente de cima, os efeitos que os
 * preparam rodavam na PRIMEIRA renderização — em que a tela ainda mostra o
 * carregador e o `<canvas>` não existe. As refs vinham nulas, os efeitos saíam
 * pela porta dos fundos, e quando o canvas finalmente aparecia as dependências
 * deles não tinham mudado (a cozinha é sempre 7×5), então **eles nunca mais
 * rodavam**.
 *
 * O estrago não dava erro nenhum: o canvas ficava com os 300×150 de fábrica,
 * esticados por CSS até 578×386. Medido exatamente assim. A cozinha aparecia
 * borrada e fora de escala, e a conta do toque errava a estação, porque a arte e
 * a caixa na tela tinham tamanhos diferentes.
 *
 * Sendo um componente próprio, ele **monta junto com o canvas**: quando os
 * efeitos rodam, as refs já existem. É a solução do React pra isso, e não um
 * `setTimeout` esperando o elemento aparecer.
 */
function Palco({ vista, atual, agoraServidor, aoTocar, rotulos, ajuda, telaCheia }) {
  const holder = useRef(null)
  const canvas = useRef(null)
  const painter = useRef(null)
  const [escala, setEscala] = useState(0)

  const m = medidas(vista.largura, vista.altura)

  useLayoutEffect(() => {
    const caixa = holder.current
    if (!caixa) return
    /**
     * A escala olha a LARGURA **e a ALTURA**, e a altura foi o que faltava.
     *
     * A primeira versão só cabia pela largura. Em pé isso passa (a arte é ~2:1,
     * então a largura é sempre o lado apertado), mas **deitado ela estourava**:
     * medido em 812×375, o canvas saía 530×410 e terminava em 728 — trezentos e
     * cinquenta pixels abaixo do fim da tela. Deitar o celular, que devia ser a
     * melhor forma de jogar um jogo 2:1, era a pior.
     *
     * `RESERVA` é o que fica embaixo do palco e precisa continuar visível: a
     * fileira de botões e a barra de navegação. Sem descontar isso, o canvas
     * cresce até esconder o "Encerrar".
     */
    const RESERVA = telaCheia ? 56 : 150
    const medir = () => {
      const disponivel = caixa.clientWidth
      if (!disponivel) return
      const alturaLivre = window.innerHeight - caixa.getBoundingClientRect().top - RESERVA
      const porLargura = disponivel / m.width
      // O piso de 140 px existe pro caso de a medida sair negativa (acontece no
      // instante da montagem, e com o celular deitado antes de o CSS de tela
      // baixa entrar). Sem ele, `porAltura` virava um numero absurdo e o canvas
      // sumia; com ele, o pior caso e um canvas pequeno, e nao um canvas
      // quebrado.
      const porAltura = Math.max(140, alturaLivre) / m.height
      const cabe = Math.min(porLargura, porAltura)
      // Escala INTEIRA quando dá (meio pixel de arte vira franja em pixel art),
      // e fração quando nem 1× cabe — a cozinha inteira TEM que aparecer de uma
      // vez: numa rodada de 3 minutos, rolar a tela pra achar a panela é perder
      // a rodada.
      setEscala(cabe >= 1 ? Math.min(3, Math.floor(cabe)) : cabe)
    }
    medir()
    const obs = new ResizeObserver(medir)
    obs.observe(caixa)
    // Girar o celular não muda a largura do container na hora certa; a janela é
    // quem avisa.
    window.addEventListener('resize', medir)
    window.addEventListener('orientationchange', medir)
    return () => {
      obs.disconnect()
      window.removeEventListener('resize', medir)
      window.removeEventListener('orientationchange', medir)
    }
  }, [m.width, m.height, telaCheia])

  useEffect(() => {
    const c = canvas.current
    if (!c) return
    if (!painter.current) painter.current = new Painter(c)
    painter.current.resize(m.width, m.height)
    let vivo = true
    let quadro = 0
    const pintar = (t) => {
      const v = atual.current
      if (v) desenharCozinha(painter.current, v, agoraServidor(), t)
    }
    const laco = (t) => {
      if (!vivo) return
      pintar(t)
      quadro = requestAnimationFrame(laco)
    }
    // Um quadro DESENHADO NA HORA antes do primeiro `requestAnimationFrame`:
    // ele não roda em aba que o navegador não está compondo, e quem volta pro
    // app encontraria um retângulo vazio. Mesma lição do cômodo da casa.
    pintar(performance.now())
    quadro = requestAnimationFrame(laco)
    return () => { vivo = false; cancelAnimationFrame(quadro) }
  }, [m.width, m.height, agoraServidor, atual])

  function clique(evento) {
    const caixa = canvas.current.getBoundingClientRect()
    const ponto = evento.changedTouches?.[0] || evento
    // Do pixel da TELA pro pixel da ARTE. Sem esta divisão o toque cairia na
    // estação errada em qualquer escala diferente de 1 — que é o caso do celular.
    aoTocar(
      (ponto.clientX - caixa.left) / (caixa.width / m.width),
      (ponto.clientY - caixa.top) / (caixa.height / m.height),
    )
  }

  // Os nomes e o realce vão numa camada de HTML POR CIMA do canvas, e não
  // desenhados dentro dele. Texto em canvas de pixel art sai borrado (fonte
  // suavizada sobre arte de borda dura); em HTML ele é texto de verdade, cresce
  // com o ajuste de fonte do sistema e o leitor de tela enxerga.
  //
  // `pointer-events: none` na camada é obrigatório: sem isso as etiquetas comem
  // o toque e o jogo inteiro para de responder.
  const dica = vista.dica
  const alvo = ajuda && dica?.estacao != null ? pontoDaEstacao(vista, dica.estacao) : null

  return (
    <div className="cozinha-palco" ref={holder}>
      <div className="cozinha-cena" style={{ width: escala ? m.width * escala : '100%' }}>
        <canvas
          ref={canvas}
          className="cozinha-canvas"
          style={{
            // Enquanto a medida não saiu, o canvas fica invisível em vez de
            // aparecer no tamanho errado e pular quando a medida chegar.
            width: escala ? m.width * escala : '100%',
            height: escala ? m.height * escala : 'auto',
            visibility: escala ? 'visible' : 'hidden',
          }}
          onClick={clique}
        />
        {escala > 0 && (
          <div className="cozinha-camada" aria-hidden="true">
            {alvo && (
              <span
                className={`cozinha-alvo ${dica.esperar ? 'esperando' : ''} ${dica.urgente ? 'urgente' : ''}`}
                style={{ left: alvo.x * escala, top: alvo.y * escala }}
              />
            )}
            {rotulos && pontosDosRotulos(vista, NOMES, escala).map((r) => (
              <span
                key={r.id}
                className={`cozinha-rotulo ${dica?.estacao === r.id && ajuda ? 'apontado' : ''}`}
                style={{ left: r.x * escala, top: r.y * escala }}
              >
                {r.texto}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}


/**
 * "Como jogar" — o cartão que faltava.
 *
 * O dono abriu a primeira versão e não conseguiu começar: *"não deu pra
 * entender o que é pra fazer"*. Não havia lugar nenhum no app explicando o
 * fluxo, e um jogo com oito estações e quatro receitas não se descobre sozinho
 * no meio de uma rodada de três minutos.
 *
 * Ele mostra a CADEIA, que é a única coisa que precisa ser entendida uma vez:
 * pegar → preparar → montar no prato → entregar. O resto o jogo ensina jogando,
 * e a dica cobre o "e agora?" em cada passo.
 */
function ComoJogar({ vista, aoFechar }) {
  const passos = [
    ['Pegue', 'Toque numa despensa (as altas, no fundo) e o cozinheiro busca o ingrediente. Ele carrega uma coisa por vez.'],
    ['Prepare', vista.modo === 'tranquilo' ? 'Pique na tábua e cozinhe no fogão. Quando a comida ficar pronta, ela pode esperar na panela.' : 'Pique na tábua ou cozinhe no fogão. Retire a comida pronta antes que queime.'],
    ['Monte', 'Pegue um prato na estante e junte os ingredientes prontos. Tanto faz levar o prato até a comida ou a comida até o prato.'],
    ['Entregue', 'Leve o prato montado até o balcão de entrega, o do vão e da sineta, antes do tempo do pedido acabar.'],
    ['Lave', 'Os pratos são poucos. Depois de entregar eles voltam sujos pra pia, e alguém precisa largar tudo e ir lavar.'],
  ]
  return (
    <div className="cozinha-comojogar" role="dialog" aria-label="Como jogar">
      <h2>Como jogar</h2>
      <ol className="cozinha-passos">
        {passos.map(([titulo, texto], i) => (
          <li key={titulo}>
            <span className="cozinha-passo-n">{i + 1}</span>
            <div><strong>{titulo}.</strong> {texto}</div>
          </li>
        ))}
      </ol>

      <h3>Os pedidos</h3>
      <p className="muted small">
        Cada um mostra as bolinhas do que ele leva. <strong>Bolinha redonda</strong> é
        o ingrediente inteiro, <strong>quadrada</strong> é picado, e a que tem um
        anel branco dentro é cozido.
      </p>
      <div className="cozinha-cardapio">
        {Object.entries(vista.receitas).map(([codigo, r]) => (
          <div key={codigo} className="cozinha-cardapio-item">
            <strong>{r.nome}</strong>
            <div className="cozinha-pedido-itens">
              {r.itens.map(([ing, estado], i) => (
                <span key={i} className={`cozinha-bolinha ${estado}`}
                      style={{ background: vista.ingredientes[ing]?.cor }} />
              ))}
            </div>
            <span className="muted small">
              {(r.rotulos || r.itens.map(([ing, e]) => `${vista.ingredientes[ing]?.nome} ${e}`)).join(' + ')}
            </span>
          </div>
        ))}
      </div>

      <p className="muted small">
        O botão <strong>Próximo passo</strong> manda seu cozinheiro à estação indicada. Você também pode tocar diretamente na cozinha.
      </p>
      <button className="btn btn-primary btn-block" onClick={aoFechar}>Entendi</button>
    </div>
  )
}
