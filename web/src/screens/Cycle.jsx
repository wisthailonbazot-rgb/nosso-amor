import { useCallback, useEffect, useRef, useState } from 'react'

import { api, feedback, getToken } from '../api'
import { subscribe, useStore } from '../store'
import Icon from '../components/Icon'
import { addDays, parts, prettyDay, today, toDayString, toLocalDate } from '../lib/dates'

const DIAS_CURTOS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']
const MESES = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
]

const CONFIANCA = {
  'sem dados': { label: 'sem dados ainda', cor: 'var(--ink-faint)' },
  baixa: { label: 'confiança baixa', cor: 'var(--mustard-deep)' },
  média: { label: 'confiança média', cor: 'var(--mustard-deep)' },
  boa: { label: 'confiança boa', cor: 'var(--sage-deep)' },
}

/** Primeiro e último dia do mês que contém `day`, como texto. */
function monthRange(day) {
  const p = parts(day)
  const first = `${p.y}-${String(p.m).padStart(2, '0')}-01`
  const lastDay = new Date(p.y, p.m, 0).getDate()
  const last = `${p.y}-${String(p.m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
  return [first, last]
}

function Calendario({ dias, mes, hoje, onMes, escolherMes, onDia, selecionado, podeAbrir }) {
  const p = parts(mes)
  // quantos espaços vazios antes do dia 1, pra alinhar na coluna certa
  const primeiroDiaSemana = toLocalDate(`${p.y}-${String(p.m).padStart(2, '0')}-01`).getDay()

  return (
    <div className="card">
      <div className="row between" style={{ marginBottom: 10 }}>
        <button className="btn-plain" onClick={() => onMes(-1)} aria-label="Mês anterior">
          <Icon name="back" size={20} />
        </button>
        <strong style={{ fontFamily: 'Baloo 2', fontSize: 18 }}>
          {MESES[p.m - 1]} {p.y}
        </strong>
        <button
          className="btn-plain"
          onClick={() => onMes(1)}
          aria-label="Próximo mês"
          style={{ transform: 'rotate(180deg)' }}
        >
          <Icon name="back" size={20} />
        </button>
      </div>

      <label className="field">
        <span>Ir para o mês</span>
        <input type="month" value={mes.slice(0, 7)}
          onChange={e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) escolherMes(e.target.value + '-01') }} />
      </label>
      <div className="cal-grid">
        {DIAS_CURTOS.map((d, i) => (
          <div key={i} className="cal-head">
            {d}
          </div>
        ))}
        {Array.from({ length: primeiroDiaSemana }).map((_, i) => (
          <div key={`vazio-${i}`} />
        ))}
        {dias.map((dia) => {
          const marcas = dia.marks
          const classes = ['cal-day']
          if (marcas.includes('menstruacao')) classes.push('m-periodo')
          else if (marcas.includes('previsto')) classes.push('m-previsto')
          else if (marcas.includes('ovulacao')) classes.push('m-ovulacao')
          else if (marcas.includes('fertil')) classes.push('m-fertil')
          if (dia.day === hoje) classes.push('m-hoje')
          if (dia.day === selecionado) classes.push('m-escolhido')
          return (
            <button key={dia.day} className={classes.join(' ')} onClick={() => onDia(dia.day)}
              aria-label={prettyDay(dia.day)} aria-pressed={dia.day === selecionado} disabled={!podeAbrir(dia)}>
              {parts(dia.day).d}
              {(dia.has_log || dia.flow != null) && <span className="cal-dot" aria-label="Com registro" />}
            </button>
          )
        })}
      </div>

      <div className="row wrap cal-legend">
        <span>
          <i className="m-periodo" /> menstruação
        </span>
        <span>
          <i className="m-previsto" /> previsto
        </span>
        <span>
          <i className="m-fertil" /> janela fértil
        </span>
        <span>
          <i className="m-ovulacao" /> ovulação
        </span>
      </div>
    </div>
  )
}

const DIA_VAZIO = { flow: 'none', symptoms: [], mood: '', energy: null, notes: '' }
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b)

function RegistroDoDia({ dia, opcoes, aoSalvar, aoFechar }) {
  const [log, setLog] = useState(null)
  const [original, setOriginal] = useState(null)
  const [tentativa, setTentativa] = useState(0)
  const [conflito, setConflito] = useState(false)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    api.get(`/api/cycle/day/${dia}`, { signal: controller.signal }).then(r => {
      if (controller.signal.aborted) return
      const registro = r.log || DIA_VAZIO
      setOriginal(registro)
      setLog(registro)
      setConflito(false)
      setErro('')
    }).catch(e => { if (!controller.signal.aborted) setErro(feedback(e, 'Não foi possível carregar o registro.')) })
    return () => controller.abort()
  }, [dia, tentativa])

  const alteracoes = log && Object.fromEntries(Object.keys(DIA_VAZIO)
    .filter(k => !igual(log[k], original[k])).map(k => [k, log[k]]))

  function alterna(sintoma) {
    setLog((l) => ({
      ...l,
      symptoms: l.symptoms.includes(sintoma)
        ? l.symptoms.filter((s) => s !== sintoma)
        : [...l.symptoms, sintoma],
    }))
  }

  async function salvar() {
    setSalvando(true)
    setErro('')
    try {
      const endpoint = `/api/cycle/day/${dia}`
      const expected = Object.fromEntries(Object.keys(alteracoes).map(k => [k, original[k]]))
      const resposta = await api.put(endpoint, {...alteracoes, expected})
      setOriginal(resposta.log)
      setLog(resposta.log)
      aoSalvar(dia)
    } catch (e) {
      setConflito(e.status === 409)
      setErro(e.status === 409 ? 'Esse campo mudou em outra edição. Seu rascunho continua aqui.' : feedback(e, 'Não foi possível salvar o registro.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="card tilt-2">
      <div className="row between" style={{ marginBottom: 10 }}>
        <strong style={{ fontFamily: 'Baloo 2' }}>{prettyDay(dia)}</strong>
        <button className="btn-plain" onClick={aoFechar} aria-label="Fechar">
          <Icon name="close" size={18} />
        </button>
      </div>

      {erro && <div className="alert alert-error" role="alert">{erro}
        {(!log || conflito) && <button onClick={() => setTentativa(v => v + 1)}>
          {conflito ? 'Recarregar registro' : 'Tentar novamente'}
        </button>}
      </div>}
      {!log && !erro && <p role="status">Carregando registro…</p>}
      {log && <fieldset disabled={salvando} style={{border: 0, margin: 0, padding: 0}}>

      <p className="card-title">Fluxo</p>
      <div className="row wrap" style={{ gap: 7 }}>
        {opcoes.flow.map((f) => (
          <button
            key={f.code}
            aria-pressed={log.flow === f.code}
            className={log.flow === f.code ? 'btn-primary btn-sm' : 'btn-ghost btn-sm'}
            onClick={() => setLog({ ...log, flow: f.code })}
          >
            {f.label}
          </button>
        ))}
      </div>

      <p className="card-title" style={{ marginTop: 16 }}>
        Como você está
      </p>
      <div className="row wrap" style={{ gap: 7 }}>
        {opcoes.moods.map((m) => (
          <button
            key={m}
            aria-pressed={log.mood === m}
            className={log.mood === m ? 'btn-primary btn-sm' : 'btn-ghost btn-sm'}
            onClick={() => setLog({ ...log, mood: log.mood === m ? '' : m })}
          >
            {m}
          </button>
        ))}
      </div>

      <p className="card-title" style={{ marginTop: 16 }}>
        Energia
      </p>
      <div className="row" style={{ gap: 7 }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            className={log.energy === n ? 'btn-accent btn-sm' : 'btn-ghost btn-sm'}
            aria-pressed={log.energy === n}
            onClick={() => setLog({ ...log, energy: log.energy === n ? null : n })}
            style={{ flex: 1 }}
          >
            {n}
          </button>
        ))}
      </div>

      <p className="card-title" style={{ marginTop: 16 }}>
        Sintomas
      </p>
      <div className="row wrap" style={{ gap: 6 }}>
        {opcoes.symptoms.map((s) => (
          <button
            key={s}
            aria-pressed={log.symptoms.includes(s)}
            className={log.symptoms.includes(s) ? 'btn-primary btn-sm' : 'btn-ghost btn-sm'}
            onClick={() => alterna(s)}
          >
            {s}
          </button>
        ))}
      </div>

      <label className="field" style={{ marginTop: 16 }}>
        <span>Anotação</span>
        <textarea
          rows={3}
          maxLength={2000}
          value={log.notes || ''}
          onChange={(e) => setLog({ ...log, notes: e.target.value })}
          placeholder="alguma coisa que você queira lembrar"
        />
      </label>

      <button className="btn-primary btn-block" onClick={salvar} disabled={salvando || conflito || !Object.keys(alteracoes).length}>
        Salvar o dia
      </button>
      </fieldset>}
    </div>
  )
}

function PeriodoNoDia({ dia, revisao, ocupado, mudar }) {
  const [periodo, setPeriodo] = useState(undefined)
  const [erro, setErro] = useState('')
  const [tentativa, tentar] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setPeriodo(undefined)
    setErro('')
    api.get(`/api/cycle/periods?before=${addDays(dia, 1)}&limit=1`, {signal: controller.signal})
      .then(r => { if (!controller.signal.aborted) setPeriodo(r.items[0] || null) })
      .catch(e => { if (!controller.signal.aborted) setErro(feedback(e, 'Não foi possível carregar o histórico.')) })
    return () => controller.abort()
  }, [dia, revisao, tentativa])
  if (erro) return <div role="alert" className="alert alert-error">{erro}{' '}
    <button onClick={() => tentar(v => v + 1)}>Recarregar período</button></div>
  if (periodo === undefined) return null
  const inicio = periodo?.start_day
  const dentro = inicio === dia || (periodo?.end_day && dia <= periodo.end_day)
  function apagar() {
    if (window.confirm(`Apagar o período iniciado em ${prettyDay(inicio)}? As anotações dos dias serão mantidas.`)) {
      mudar(periodo, 'Período apagado.', true)
    }
  }
  return <section className="card" aria-label="Período no dia escolhido">
    <strong>Menstruação em {prettyDay(dia)}</strong>
    {periodo && <p>Início em {prettyDay(inicio)} · {periodo.end_day ? 'fim em ' + prettyDay(periodo.end_day) : 'sem fim registrado'}</p>}
    <div className="row wrap">
      {!dentro && <button className="btn-ghost" disabled={ocupado}
        onClick={() => mudar({start_day: dia}, 'Início registrado.')}>Marcar início neste dia</button>}
      {periodo && periodo.end_day !== dia && <button className="btn-ghost" disabled={ocupado}
        onClick={() => mudar({start_day: inicio, end_day: dia}, 'Fim da menstruação registrado.')}>Definir fim neste dia</button>}
      {(dentro || (periodo && !periodo.end_day)) && <button className="btn-plain" disabled={ocupado} onClick={apagar}>Apagar período</button>}
    </div>
  </section>
}

function DiaCompartilhado({dia, opcoes, registroDeHoje}) {
  const [log, setLog] = useState(null)
  const [erro, setErro] = useState('')
  const [tentativa, tentar] = useState(0)
  useEffect(() => {
    if (registroDeHoje !== undefined) return
    const controller = new AbortController()
    api.get('/api/cycle/day/' + dia, {signal: controller.signal}).then(r => {
      if (!controller.signal.aborted) { setLog(r.log); setErro('') }
    }).catch(e => { if (!controller.signal.aborted) { setLog(null); setErro(feedback(e, 'Não foi possível carregar o registro.')) } })
    return () => controller.abort()
  }, [dia, tentativa, registroDeHoje])
  if (erro) return <div role="alert" className="alert alert-error">{erro}{' '}
    <button onClick={() => tentar(v => v + 1)}>Recarregar dia</button></div>
  const registro = registroDeHoje ?? log
  if (!registro) return null
  return <div className="card">
    <strong>{prettyDay(dia)}</strong>
    <p>Fluxo: {opcoes.flow.find(f => f.code === registro.flow)?.label}</p>
    {registro.mood && <p>Humor: {registro.mood}</p>}
    {registro.energy != null && <p>Energia: {registro.energy}</p>}
    {registro.symptoms?.length > 0 && <p>Sintomas: {registro.symptoms.join(', ')}</p>}
    {registro.notes && <p>{registro.notes}</p>}
  </div>
}

export default function Cycle() {
  const [dados, setDados] = useState(null)
  const [cal, setCal] = useState(null)
  const [mesEscolhido, setMes] = useState(null)
  const share = useStore(s => s.cyclePrivacy?.share)
  const verificacao = useRef(null)
  const hoje = dados?.today || today()
  const mes = mesEscolhido || hoje
  const [dia, setDia] = useState(null)
  const [status, setStatus] = useState(null)
  const [erroCarga, setErroCarga] = useState('')
  const [periodos, setPeriodos] = useState(null)
  const [ocupado, setOcupado] = useState(false)
  const [revisao, setRevisao] = useState(0)
  const [verFontes, setVerFontes] = useState(false)

  const carregar = useCallback(() => setRevisao(v => v + 1), [])

  useEffect(() => {
    function invalidarLeitura() {
      if (!useStore.getState().user?.tracks_cycle) {
        setDados(null)
        setCal(null)
        setDia(null)
      }
    }
    const off = subscribe('cycle', evento => {
      if (evento?.reason === 'privacy') invalidarLeitura()
      carregar()
    })
    const offResume = subscribe('resumed', () => { invalidarLeitura(); carregar() })
    return () => { off(); offResume() }
  }, [carregar])

  useEffect(() => {
    const controller = new AbortController()
    const {signal} = controller
    async function ler() {
      const visao = await api.get('/api/cycle', {signal})
      if (signal.aborted) return
      setDados(visao)
      if (!visao.available) {
        setDia(null)
        setCal(null)
        setPeriodos(null)
      } else {
        if (!visao.is_owner && visao.privacy !== useStore.getState().cyclePrivacy?.share) {
          setCal(null)
          setDia(null)
          const token = getToken()
          if (!verificacao.current || verificacao.current.token !== token) {
            const promise = useStore.getState().refreshMe().finally(() => {
              if (verificacao.current?.promise === promise) verificacao.current = null
            })
            verificacao.current = {token, promise}
          }
          await verificacao.current.promise
          if (signal.aborted || token !== getToken()) return
          if (visao.privacy !== useStore.getState().cyclePrivacy?.share) {
            throw new Error('O compartilhamento mudou durante a consulta. Confira novamente.')
          }
          // A atualização do store inicia outra leitura com a preferência confirmada.
          if (share !== visao.privacy) return
        }
        const mesLido = mesEscolhido || visao.today || today()
        const [de, ate] = monthRange(mesLido)
        const [calendario, periodos] = await Promise.all([
          api.get(`/api/cycle/calendar?start=${de}&end=${ate}`, {signal}),
          visao.is_owner ? api.get('/api/cycle/periods', {signal}) : null,
        ])
        if (signal.aborted) return
        setCal({...calendario, mes: mesLido})
        setPeriodos(periodos?.items ?? null)
      }
      setErroCarga('')
    }
    ler().catch(e => {
      if (signal.aborted) return
      setErroCarga(feedback(e, 'Não foi possível atualizar o calendário. Tente novamente.'))
      setCal(null)
      setPeriodos(null)
      setDados(anterior => anterior?.is_owner ? anterior : null)
    })
    return () => controller.abort()
  }, [mesEscolhido, revisao, share])

  function mudarMes(delta) {
    setMes(anterior => {
      const p = parts(anterior || hoje)
      return toDayString(new Date(p.y, p.m - 1 + delta, 1, 12))
    })
    setDia(null)
  }

  async function mudarPeriodo(periodo, mensagem, apagar = false) {
    setOcupado(true)
    setStatus(null)
    try {
      if (apagar) await api.del('/api/cycle/period/' + periodo.start_day)
      else await api.post('/api/cycle/period', periodo)
      setPeriodos(null)
      setStatus({ kind: 'ok', text: mensagem })
      carregar()
    } catch (e) {
      setStatus({ kind: 'error', text: feedback(e, 'Não foi possível atualizar o período.') })
      carregar()
    } finally { setOcupado(false) }
  }

  async function mudarPrivacidade(share) {
    const token = getToken()
    setOcupado(true)
    setStatus(null)
    try {
      const confirmado = await api.put('/api/cycle/privacy', { share })
      if (getToken() !== token) return
      useStore.getState().setCyclePrivacy(confirmado.share)
      setDados(visao => visao && {...visao, privacy: confirmado.share})
      carregar()
    } catch (e) {
      setStatus({kind: 'error', text: feedback(e, 'Não foi possível alterar o compartilhamento.')})
    } finally { setOcupado(false) }
  }

  const falha = erroCarga && <div role="alert" className="alert alert-error">{erroCarga}{' '}
    <button onClick={carregar}>Tentar novamente</button></div>
  if (!dados) {
    if (falha) return <><h1 className="screen-title">Ciclo</h1>{falha}</>
    return (
      <div className="full-center">
        <div className="spinner" />
      </div>
    )
  }

  if (!dados.available) {
    return (
      <>
        <h1 className="screen-title">Ciclo</h1>
        <div className="card center muted">{dados.reason === 'O ciclo está privado.' ? 'O ciclo está privado.' : dados.reason === 'Ninguém está registrando ciclo neste app.' ? 'Ninguém está registrando ciclo neste app.' : 'O ciclo está indisponível.'}</div>
      </>
    )
  }

  if (!dados.is_owner && (!['resumo', 'completo'].includes(share) || share !== dados.privacy)) {
    return <><h1 className="screen-title">Ciclo</h1><div className="card center muted">
      {share === 'nada' ? 'O ciclo está privado.' : 'Atualizando compartilhamento…'}
    </div>{falha}</>
  }
  const conf = CONFIANCA[dados.confidence] || CONFIANCA['sem dados']
  const dias = cal?.mes === mes && cal.privacy === dados.privacy && cal.is_owner === dados.is_owner ? cal.days : []
  const completo = !dados.is_owner && dados.privacy === 'completo'
  const diaCompartilhado = completo && dias.some(item => item.day === dia && item.has_log)

  return (
    <>
      <h1 className="screen-title">Ciclo</h1>

      {falha}
      {status && (
        <div role={status.kind === 'ok' ? 'status' : 'alert'} className={`alert alert-${status.kind === 'ok' ? 'ok' : 'error'}`}>{status.text}</div>
      )}

      {/* ------------------------------------------------ fase atual */}
      <div className="card rose tilt" style={{ paddingTop: 20 }}>
        <div className="tape" />
        <div className="center">
          <div className="muted small">
            {dados.is_owner ? 'você está na fase' : `${dados.owner_name} está na fase`}
          </div>
          <h2 style={{ fontSize: 26, margin: '2px 0 4px' }}>{dados.phase.name}</h2>
          {dados.cycle_day && <div className="muted small">dia {dados.cycle_day} do ciclo</div>}
        </div>

        <p className="small" style={{ marginBottom: 6 }}>
          {dados.phase.about}
        </p>
        {dados.phase.energy && (
          <p className="small muted" style={{ margin: 0 }}>
            Nessa fase, {dados.phase.energy}.
          </p>
        )}
      </div>

      {/* ------------------------------------------------ o que ele vê */}
      {!dados.is_owner && dados.partner_note && (
        <div className="card sage">
          <p className="card-title">Como ajudar hoje</p>
          <p className="small" style={{ margin: 0 }}>
            {dados.partner_note}
          </p>
        </div>
      )}

      {/* ------------------------------------------------ previsão */}
      <div className="card">
        <div className="row between" style={{ marginBottom: 10 }}>
          <p className="card-title" style={{ margin: 0 }}>
            Previsão
          </p>
          <span className="pill flat tiny" style={{ color: conf.cor }}>
            {conf.label}
          </span>
        </div>

        {dados.predicted_next_start ? (
          <>
            <div className="row between small">
              <span className="muted">Próxima menstruação</span>
              <strong>
                {prettyDay(dados.predicted_next_start, { short: true })}
                {dados.days_until_next >= 0
                  ? ` · em ${dados.days_until_next} dia${dados.days_until_next === 1 ? '' : 's'}`
                  : ` · ${Math.abs(dados.days_until_next)} dia(s) de atraso`}
              </strong>
            </div>
            <div className="row between small" style={{ marginTop: 6 }}>
              <span className="muted">Janela fértil</span>
              <strong>
                {prettyDay(dados.fertile_start, { short: true })} a{' '}
                {prettyDay(dados.fertile_end, { short: true })}
              </strong>
            </div>
            <div className="row between small" style={{ marginTop: 6 }}>
              <span className="muted">Ciclo típico</span>
              <strong>
                {dados.cycle_length} dias
                {dados.cycle_variation != null && ` (varia ${dados.cycle_variation})`}
              </strong>
            </div>
          </>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>
            Registre o começo da menstruação por alguns meses e a previsão aparece aqui.
          </p>
        )}
      </div>

      {/* ------------------------------------------------ avisos */}
      {dados.warnings?.length > 0 &&
        dados.warnings.map((w, i) => (
          <div key={i} className="alert alert-info">
            {w}
          </div>
        ))}

      {/* ------------------------------------------------ botões da dona */}
      {dados.is_owner && (
        <div className="row" style={{ gap: 8, marginBottom: 14 }}>
          <button className="btn-primary grow" onClick={() => mudarPeriodo({start_day: hoje}, 'Registrado. A previsão já se ajustou.')}
            disabled={ocupado || !periodos || periodos[0]?.start_day === hoje}>
            <Icon name="flower" size={17} /> Começou hoje
          </button>
          {periodos?.[0] && !periodos[0].end_day && (
            <button className="btn-ghost" disabled={ocupado} onClick={() => mudarPeriodo(
              {start_day: periodos[0].start_day, end_day: hoje}, 'Fim da menstruação registrado.')}>
              Acabou
            </button>
          )}
        </div>
      )}

      {/* ------------------------------------------------ calendário */}
      <Calendario
        dias={dias}
        podeAbrir={item => dados.is_owner ? item.day <= hoje :
          completo && item.has_log}
        mes={mes}
        hoje={hoje}
        escolherMes={novo => { setMes(novo); setDia(null) }}
        onMes={mudarMes}
        onDia={(d) => setDia(d === dia ? null : d)}
        selecionado={dia}
      />

      {dia && dados.is_owner && (
        <RegistroDoDia
          key={dia}
          dia={dia}
          opcoes={dados.options}
          aoSalvar={data => {
            setStatus({ kind: 'ok', text: `Registro de ${prettyDay(data)} salvo.` })
            carregar()
          }}
          aoFechar={() => setDia(null)}
        />
      )}

      {dados.is_owner && dia && <PeriodoNoDia key={'periodo-' + dia} dia={dia} revisao={revisao} ocupado={ocupado} mudar={mudarPeriodo}/>}
      {diaCompartilhado && <DiaCompartilhado key={dia} dia={dia} opcoes={dados.options}
        registroDeHoje={dia === hoje ? dados.today_log : undefined}/>}

      {/* ------------------------------------------------ privacidade */}
      {dados.is_owner && (
        <div className="card">
          <p className="card-title">O que o {'{parceiro}'.replace('{parceiro}', 'outro')} vê</p>
          <div className="stack">
            {[
              ['resumo', 'Só o resumo', 'Fase atual, previsão e como ajudar. Sem sintoma nem anotação.'],
              ['completo', 'Tudo', 'Inclusive sintomas, humor e o que você escreveu.'],
              ['nada', 'Nada', 'O módulo some pra ele por completo.'],
            ].map(([code, titulo, texto]) => (
              <button
                key={code}
                disabled={ocupado || dados.privacy === code}
                aria-pressed={dados.privacy === code}
                className={dados.privacy === code ? 'btn-primary' : 'btn-ghost'}
                onClick={() => mudarPrivacidade(code)}
                style={{ flexDirection: 'column', alignItems: 'flex-start', textAlign: 'left', gap: 2 }}
              >
                <span>{titulo}</span>
                <span className="tiny" style={{ fontWeight: 400, opacity: 0.85 }}>
                  {texto}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ------------------------------------------------ base clínica */}
      <div className="card">
        <p className="small" style={{ marginTop: 0 }}>
          {dados.disclaimer}
        </p>
        <button className="btn-ghost btn-sm" onClick={() => setVerFontes((v) => !v)}>
          {verFontes ? 'Esconder as fontes' : 'De onde vêm essas contas'}
        </button>
        {verFontes && (
          <div className="stack" style={{ marginTop: 12 }}>
            {dados.sources.map((s) => (
              <a
                key={s.id}
                href={s.url}
                target="_blank"
                rel="noreferrer"
                className="card tight"
                style={{ marginBottom: 0, textDecoration: 'none' }}
              >
                <div style={{ fontWeight: 700, fontSize: 14 }}>{s.label}</div>
                <div className="muted tiny">{s.detail}</div>
              </a>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
