import { mediaUrl } from '../../api'

export const inks = ['#493329', '#b44740', '#326d70', '#bd852c', '#75608b']

export function Ink({ strokes, current }) {
  return <svg className="ab-ink" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
    {(current ? [...strokes, current] : strokes).map((s, i) => s.points.length === 1
      ? <circle key={i} cx={s.points[0][0]} cy={s.points[0][1]} r={s.width * 1.3} fill={s.color}/>
      : <polyline key={i} points={s.points.map(p => p.join(',')).join(' ')} fill="none"
          stroke={s.color} strokeWidth={s.width * 2.6} strokeLinecap="round" strokeLinejoin="round"/>)}
  </svg>
}

export function Paper({ page, number, inside, onEdit, onPhoto, drawing, current }) {
  if (inside) return <div className="ab-endpaper">
    <div className="ab-bookplate"><span aria-hidden="true">✦</span><small>EX LIBRIS</small>
      <strong>Nosso livro<br/>de aventuras</strong><i>Álbum de lembranças</i></div>
  </div>
  return <article className={'ab-paper' + (number % 2 ? ' ab-recto' : ' ab-verso')} data-index={number-1} aria-label={'Página ' + number}
    onClick={onEdit ? e=>{if(!e.target.closest('button'))onEdit()} : undefined}>
    {page && <div className="ab-paper-content">
      <time>{new Date(page.day+'T12:00:00').toLocaleDateString('pt-BR',{day:'numeric',month:'short',year:'numeric'}).replaceAll(' de ', ' ')}</time>
      {page.title && <h2>{page.title}</h2>}
      {page.photos.length > 0 && <div className={'ab-photos ab-n'+page.photos.length}>{page.photos.map(p =>
        <figure key={p.id}>{onPhoto ? <button className="ab-photo-zoom" type="button" aria-label={'Ampliar foto '+(page.photos.indexOf(p)+1)+' da página '+number} onClick={()=>onPhoto(p)}>
          <img draggable="false" src={mediaUrl(p.url)} alt={'Foto colada em '+(page.title || 'uma lembrança')}/></button> :
          <img draggable="false" src={mediaUrl(p.url)} alt={'Foto colada em '+(page.title || 'uma lembrança')}/>}</figure>)}</div>}
      {page.body && <p>{page.body}</p>}
    </div>}
    <Ink strokes={page?.strokes || []} current={current}/>
    {drawing}
    <footer><span>{String(number).padStart(2,'0')}</span>
      {onEdit && <button className="ab-sr" type="button" aria-label={(page?'Editar página ':'Escrever na página ')+number} onClick={onEdit}>{page?'Editar':'Escrever'}</button>}</footer>
  </article>
}
