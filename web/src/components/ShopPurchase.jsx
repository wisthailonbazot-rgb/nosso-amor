import {useRef,useState} from 'react'
import Icon from './Icon'

const quantities=Array.from({length:20},(_,i)=>i+1)

function pendingOrder(key){
  try{
    const order=JSON.parse(sessionStorage.getItem(key))
    if(order?.id && quantities.includes(order.quantity))return order
  }catch{/* o modo privado ainda permite comprar */}
  return null
}

function orderId(){
  const bytes=crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
}

export default function ShopPurchase({item,owner,balance,busy,onBuy}){
  const key='casal.compra.'+owner+'.'+item.code
  const [attempt,setAttempt]=useState(()=>pendingOrder(key))
  const [quantity,setQuantity]=useState(1)
  const sending=useRef(false)
  const units=attempt?.quantity ?? quantity
  const price=units*item.price
  async function submit(){
    if(sending.current || busy)return
    sending.current=true
    const order=attempt || {id:orderId(),quantity:units}
    setAttempt(order)
    try{sessionStorage.setItem(key,JSON.stringify(order))}catch{/* reserva na memória */}
    if(await onBuy(item,order)){
      setAttempt(null)
      try{if(pendingOrder(key)?.id===order.id)sessionStorage.removeItem(key)}catch{/* já removida */}
    }
    sending.current=false
  }
  return <div className="shop-buy-stack">
    {item.repeatable && <label className="shop-quantity">
      <span>Quantidade</span>
      <select aria-label={'Quantidade de '+item.name} value={units} disabled={busy || !!attempt}
        onChange={event=>setQuantity(Number(event.target.value))}>
        {quantities.map(n=><option key={n} value={n}>{n}</option>)}
      </select>
    </label>}
    {item.owned>0 && item.repeatable && <span className="tiny muted center">no inventário: {item.owned}</span>}
    <button className={balance>=price || attempt ? 'btn-accent btn-sm' : 'btn-ghost btn-sm'}
      disabled={busy || (!attempt && balance<price)} onClick={submit}>
      {attempt && !busy ? 'Retomar compra' : units>1 ? 'Comprar '+units : item.repeatable && item.owned>0 ? 'Comprar outro' : 'Comprar'}
      {' · '}<Icon name="heart" size={13} filled/>{price}
    </button>
  </div>
}
