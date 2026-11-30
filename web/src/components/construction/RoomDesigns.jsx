import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react'
import {api} from '../../api'
import {subscribe} from '../../store'

export default function RoomDesigns({draft, savedRevision, refreshHouse, onOpen}) {
  const [expanded,setExpanded] = useState(false)
  const [designs,setDesigns] = useState(null)
  const [name,setName] = useState('')
  const [busy,setBusy] = useState(false)
  const [message,setMessage] = useState('')
  const [deleting,setDeleting] = useState(null)
  const request = useRef(0)
  const currentDraft = useRef(null)
  const working = useRef(false)
  const path = '/api/house/room/' + encodeURIComponent(draft.code) + '/designs'
  useLayoutEffect(() => {
    currentDraft.current = draft
    return () => { currentDraft.current = null }
  }, [draft])

  const list = useCallback(async () => {
    const number = ++request.current
    try {
      const result = await api.get(path)
      if (request.current === number) setDesigns(result.designs)
    } catch (e) {
      if (request.current === number) setMessage(e.message)
    }
  }, [path])
  useEffect(() => {
    if (!expanded) return
    list()
    const changes = subscribe('house_design', event => { if (event.room_code === draft.code) list() })
    const resume = subscribe('resumed', list)
    return () => { request.current++; changes(); resume() }
  }, [expanded,list,draft.code])

  async function act(action) {
    if (working.current) return
    working.current = true
    setBusy(true)
    setMessage('')
    try {
      await action()
    } catch (e) {
      if (currentDraft.current) {
        setMessage(e.message)
        if (e.status === 404) { setDeleting(null); await list() }
        if (e.status === 409) await refreshHouse().catch(() => {})
      }
    } finally {
      working.current = false
      if (currentDraft.current) setBusy(false)
    }
  }

  function create(event) {
    event.preventDefault()
    act(async () => {
      const project = await api.post(path,{name:name.trim(),revision:draft.revision})
      if (!currentDraft.current) return
      setName('')
      setMessage('Projeto “' + project.name + '” guardado para vocês.')
      await list()
    })
  }
  function open(id) {
    act(async () => {
      const project = await api.get(path + '/' + id + '?revision=' + draft.revision)
      const fresh = await refreshHouse()
      if (!currentDraft.current) return
      if (!fresh || fresh.rooms.find(r => r.code === draft.code)?.revision !== draft.revision) {
        setMessage('A casa foi atualizada. Confira a versão salva antes de abrir o projeto.')
        return
      }
      if (currentDraft.current !== draft || !onOpen(project)) {
        setMessage('O rascunho mudou. Abra o projeto novamente para comparar.')
        return
      }
      setMessage('Projeto aberto como rascunho. Desfazer recupera a edição anterior.')
    })
  }
  function remove(id) {
    act(async () => {
      await api.del(path + '/' + id)
      if (!currentDraft.current) return
      setDeleting(null)
      setMessage('Projeto excluído.')
      await list()
    })
  }
  const stale = draft.revision !== savedRevision
  return <details className="room-designs" onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>Projetos do cômodo</summary>
    {expanded && <>
      <form onSubmit={create}>
        <label className="field"><span>Nome do projeto</span>
          <input value={name} onChange={e => setName(e.target.value)} maxLength={60} required/>
        </label>
        <button className="btn btn-sm" disabled={busy || stale || !name.trim()}>Guardar decoração salva</button>
      </form>
      <p className="construction-hint">O projeto guarda a decoração salva para os dois. Para incluir mudanças do rascunho, salve a reforma antes de criar o projeto.</p>
      {designs === null ? !message && <p role="status">Carregando projetos…</p> :
        !designs.length ? <p>Nenhum projeto guardado neste cômodo.</p> :
        <ul>{designs.map(project => <li key={project.id}>
          <strong>{project.name}</strong>
          {deleting === project.id ? <div role="group" aria-label={'Excluir ' + project.name}>
            <span>Excluir “{project.name}” para os dois?</span>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setDeleting(null)}>Manter projeto</button>
            <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => remove(project.id)}>Confirmar exclusão</button>
          </div> : <div>
            <button type="button" className="btn btn-sm" aria-label={'Abrir ' + project.name + ' como rascunho'}
              disabled={busy || stale} onClick={() => open(project.id)}>Abrir rascunho</button>
            <button type="button" className="btn btn-sm" aria-label={'Excluir ' + project.name}
              disabled={busy} onClick={() => setDeleting(project.id)}>Excluir</button>
          </div>}
        </li>)}</ul>}
      {message && <p role="status">{message}</p>}
    </>}
  </details>
}
