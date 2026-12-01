import React, {useState} from 'react'
import {createRoot} from 'react-dom/client'
import AlbumBook from '../src/components/album/AlbumBook'
import '../src/components/album/album.css'

const pages=['A','B','C','D'].map(key=>({key,title:key,day:'2026-12-01',body:'',strokes:[],owner_id:1,is_owner:true,shared:false,
  photos:[{id:key,url:'/cenarios/jardim-serra.webp'}]}))
function Fixture(){
  const [open,setOpen]=useState(false),[index,setIndex]=useState(0)
  return <AlbumBook pages={pages} detail={Object.fromEntries(pages.map(p=>[p.key,p]))}
    {...{open,setOpen,index,setIndex}} onEdit={()=>{}} onAdd={()=>{}}/>
}
createRoot(document.querySelector('main')).render(<Fixture/>)
